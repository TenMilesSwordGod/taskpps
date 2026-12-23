from __future__ import annotations

import asyncio
import contextlib
import hmac
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from fastapi import WebSocket

from taskpps.i18n import t

logger = logging.getLogger(__name__)

HEARTBEAT_INTERVAL = 15
HEARTBEAT_TIMEOUT = 45
HANDSHAKE_TIMEOUT = 10
DISPLAY_GRACE_PERIOD = 300


@dataclass
class PendingCommandInfo:
    """正在执行或等待执行的命令元数据"""

    command_id: str
    command: str = ""
    env: dict[str, str] = field(default_factory=dict)
    cwd: str = ""
    timeout: int = 0
    run_id: str = ""
    task_name: str = ""
    status: str = "queued"  # "queued" | "running"
    queued_at: float = 0.0
    started_at: float = 0.0
    future: asyncio.Future[dict] = field(default_factory=lambda: asyncio.get_event_loop().create_future())


class AgentConnection:
    def __init__(self, agent_id: str, ws: WebSocket, _manager: AgentManager | None = None):
        self.agent_id = agent_id
        self.ws = ws
        self._manager = _manager
        self.hostname = ""
        self.platform = ""
        self.system = ""
        self.arch = ""
        self.ip = ""
        self.agent_version = ""
        self.agent_pid = 0
        self.connected_at = 0.0
        self.last_heartbeat = 0.0
        self.last_command_finished_at = 0.0
        self._pending_commands: dict[str, PendingCommandInfo] = {}
        self._output_callbacks: dict[str, Callable] = {}
        # v1 (2026-07): REPL 补全请求的 future。与 _pending_commands 分离：
        # 补全是瞬时交互，不应占并发槽位、也不应影响 running_commands 计数。
        self._complete_futures: dict[str, asyncio.Future[dict]] = {}
        self._send_lock = asyncio.Lock()
        self._heartbeat_sent_at = 0.0

    async def send_msg(self, msg_type: str, data: dict) -> None:
        async with self._send_lock:
            await self.ws.send_json({"type": msg_type, "data": data})

    async def send_command(
        self, command_id: str, command: str, env: dict[str, str], cwd: str, timeout: int, shell: str = ""
    ) -> None:
        payload = {
            "command_id": command_id,
            "command": command,
            "env": env,
            "cwd": cwd,
            "timeout": timeout,
        }
        # v2 (2026-09): shell 未配置时不发送该字段，保持旧报文与未升级 agent 兼容
        if shell:
            payload["shell"] = shell
        await self.send_msg("exec_command", payload)

    async def send_cancel(self, command_id: str) -> None:
        await self.send_msg("cancel_command", {"command_id": command_id})

    async def send_complete(self, request_id: str, line: str, cursor: int, cwd: str) -> None:
        # v1 (2026-07): REPL 补全请求，走独立消息，agent 端返回 complete_result
        await self.send_msg(
            "complete_request",
            {"request_id": request_id, "line": line, "cursor": cursor, "cwd": cwd},
        )

    def register_complete(self, request_id: str) -> asyncio.Future[dict]:
        """注册补全请求的 future，等待 agent 返回 complete_result。"""
        fut: asyncio.Future[dict] = asyncio.get_event_loop().create_future()
        self._complete_futures[request_id] = fut
        return fut

    def handle_complete_result(self, request_id: str, result: dict) -> None:
        """resolve 补全请求；未注册的 request_id（断线残留）直接忽略。"""
        fut = self._complete_futures.pop(request_id, None)
        if fut and not fut.done():
            fut.set_result(result)

    def fail_all_completes(self) -> None:
        """断连/关闭时失败所有未完成的补全请求，避免端点挂到超时。"""
        for request_id, fut in self._complete_futures.items():
            if not fut.done():
                fut.set_result(
                    {"request_id": request_id, "prefix": "", "candidates": [], "error": "connection lost"}
                )
        self._complete_futures.clear()

    def register_pending(
        self,
        command_id: str,
        command: str = "",
        env: dict[str, str] | None = None,
        cwd: str = "",
        timeout: int = 0,
        run_id: str = "",
        task_name: str = "",
        status: str = "running",
    ) -> asyncio.Future[dict]:
        fut: asyncio.Future[dict] = asyncio.get_event_loop().create_future()
        now = time.time()
        self._pending_commands[command_id] = PendingCommandInfo(
            command_id=command_id,
            command=command,
            env=env or {},
            cwd=cwd,
            timeout=timeout,
            run_id=run_id,
            task_name=task_name,
            status=status,
            queued_at=now,
            started_at=now if status == "running" else 0.0,
            future=fut,
        )
        return fut

    def promote_to_running(self, command_id: str) -> bool:
        """将处于 queued 状态的命令标记为 running。"""
        info = self._pending_commands.get(command_id)
        if info is None:
            return False
        info.status = "running"
        info.started_at = time.time()
        return True

    def resolve_pending(self, command_id: str, result: dict) -> None:
        info = self._pending_commands.pop(command_id, None)
        self._output_callbacks.pop(command_id, None)
        if info and not info.future.done():
            info.future.set_result(result)
        self.last_command_finished_at = time.time()
        if self._manager is not None:
            self._manager._last_execution_times[self.agent_id] = self.last_command_finished_at

    def register_output_callback(self, command_id: str, callback: Callable) -> None:
        self._output_callbacks[command_id] = callback

    def handle_output(self, command_id: str, data: str) -> None:
        cb = self._output_callbacks.get(command_id)
        if cb:
            cb(data)

    def cleanup_command(self, command_id: str) -> None:
        info = self._pending_commands.pop(command_id, None)
        self._output_callbacks.pop(command_id, None)
        if info and not info.future.done():
            info.future.set_result({"exit_code": -1, "signal_name": "", "error": "connection lost"})


class AgentManager:
    _instance: AgentManager | None = None

    def __init__(self):
        self._connections: dict[str, AgentConnection] = {}
        self._active = True
        # Issue #152: 持久化 agent 最后执行时间，防止断连后丢失
        self._last_execution_times: dict[str, float] = {}
        # Issue #78: per-agent 信号量，限制并发命令数
        self._agent_semaphores: dict[str, asyncio.Semaphore] = {}
        # Issue #106: 记录每个 agent 的 max_parallel 配置值，用于信号量升级
        self._agent_max_parallel: dict[str, int] = {}
        # Issue #106: 全局并发信号量
        self._global_semaphore: asyncio.Semaphore | None = None
        self._global_max_concurrent: int = 0

    @classmethod
    def instance(cls) -> AgentManager:
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    @property
    def connections(self) -> dict[str, AgentConnection]:
        return self._connections

    def is_connected(self, agent_id: str) -> bool:
        conn = self._connections.get(agent_id)
        if conn is None:
            return False
        if conn.last_heartbeat < 0:
            return False
        if conn.last_heartbeat <= 0:
            return True
        age = time.time() - conn.last_heartbeat
        return age < DISPLAY_GRACE_PERIOD

    async def handle_connection(
        self, ws: WebSocket, expected_agent_id: str | None = None
    ) -> tuple[str, AgentConnection]:
        try:
            data = await asyncio.wait_for(ws.receive_json(), timeout=HANDSHAKE_TIMEOUT)
        except asyncio.TimeoutError:
            await ws.close(code=4001, reason="handshake timeout")
            raise

        msg_type = data.get("type", "")
        payload = data.get("data", {})

        if msg_type != "handshake_request":
            await ws.close(code=4002, reason="expected handshake_request")
            raise ValueError(t("Expected handshake_request, got {type}", type=msg_type))
        if not isinstance(payload, dict):
            await ws.close(code=4002, reason="invalid handshake payload")
            raise ValueError("Invalid handshake payload")

        agent_id = payload.get("agent_id", "")
        secret = payload.get("secret", "") or ""
        version = payload.get("version", "")

        # v2 (2026-12): 空/非法 agent_id 会让 ws_agent finally 的 `if agent_id` 跳过
        # disconnect，连接与 pending 状态泄漏；握手阶段直接拒绝。
        if not isinstance(agent_id, str) or not agent_id.strip():
            await ws.close(code=4002, reason="invalid agent_id")
            raise ValueError("Invalid agent_id in handshake")

        if expected_agent_id and agent_id != expected_agent_id:
            await ws.close(code=4003, reason=f"agent_id mismatch: expected {expected_agent_id}")
            raise ValueError(f"agent_id mismatch: {agent_id} != {expected_agent_id}")

        # v2 (2026-12): 设计文档第 8 节要求 handshake 携带 agent_id + secret 并由
        # Server 验证预共享密钥；此前读取后直接丢弃，任意客户端都能冒充已配置 Agent。
        # 未配置 agent_secret 的 Agent（以及仅通过 WebSocket 注册的 Agent）保持兼容放行。
        try:
            expected_secret = await self._resolve_expected_secret(agent_id)
        except Exception as exc:
            logger.exception("Failed to verify secret for agent '%s'", agent_id)
            await ws.close(code=4003, reason="agent authentication failed")
            raise ValueError(f"failed to verify agent secret: {agent_id}") from exc
        # compare_digest 对非 ASCII str 会抛 TypeError，统一编码为 bytes 比较
        if expected_secret and not hmac.compare_digest(
            str(secret).encode("utf-8"), expected_secret.encode("utf-8")
        ):
            logger.warning("Agent '%s' handshake rejected: invalid secret", agent_id)
            await ws.close(code=4003, reason="invalid agent secret")
            raise ValueError(f"invalid secret for agent: {agent_id}")

        hostname_info = payload.get("hostname", "") or ""
        agent_pid = payload.get("agent_pid", 0) or 0
        os_name = payload.get("os", "") or ""
        arch_name = payload.get("arch", "") or ""

        await ws.send_json(
            {
                "type": "handshake_response",
                "data": {
                    "agent_id": agent_id,
                    "hostname": hostname_info,
                    "agent_version": version,
                    "agent_pid": agent_pid,
                },
            }
        )

        now = time.time()

        conn = AgentConnection(agent_id, ws, _manager=self)
        conn.hostname = hostname_info
        conn.system = os_name
        conn.arch = arch_name
        conn.platform = f"{os_name}/{arch_name}" if os_name or arch_name else ""
        conn.agent_version = version
        conn.agent_pid = agent_pid
        conn.connected_at = now
        conn.last_heartbeat = now
        # 提取客户端 IP（取代理链中第一个非 trust 头）
        try:
            client = ws.client
            if client and client.host:
                conn.ip = client.host
        except Exception:
            conn.ip = ""

        old = self._connections.pop(agent_id, None)
        if old:
            # 正在进行的补全请求属于旧连接的瞬时交互，重连后不会补发结果，必须立刻失败
            old.fail_all_completes()
            same_process = not (old.agent_pid and agent_pid and old.agent_pid != agent_pid)
            if same_process:
                # 同一 Agent 进程（网络抖动重连）：保留在跑命令，继续把输出/结果路由到新连接
                conn._pending_commands = old._pending_commands
                conn._output_callbacks = old._output_callbacks
            else:
                # v2 (2026-12): agent_pid 变了说明 Agent 进程已重启，旧进程上的命令早已消失。
                # 之前无条件迁移 pending 会让执行器一直等到任务超时（默认 3600s）；
                # 这里立即以 connection lost 结束旧 pending，并清理回调。
                for cid in list(old._pending_commands.keys()):
                    old.cleanup_command(cid)
                old._output_callbacks.clear()
            conn.last_command_finished_at = old.last_command_finished_at
            with contextlib.suppress(Exception):
                await old.ws.close(code=4000, reason="replaced by new connection")

        self._connections[agent_id] = conn
        logger.info(
            "Agent '%s' connected (hostname=%s, platform=%s, version=%s, pid=%d)",
            agent_id,
            hostname_info,
            conn.platform,
            version,
            agent_pid,
        )
        return agent_id, conn

    async def _resolve_expected_secret(self, agent_id: str) -> str:
        """读取该 agent 在项目配置中的 agent_secret（未配置返回空串）。"""
        from taskpps.services.agent_service import AgentService

        return await AgentService().get_expected_secret(agent_id)

    async def disconnect(self, agent_id: str, conn: AgentConnection | None = None) -> None:
        current = self._connections.get(agent_id)
        if conn is not None and current is not conn:
            return
        if current is None:
            return
        current.last_heartbeat = -1
        logger.info("Agent '%s' disconnected (pending commands preserved for reconnect)", agent_id)
        # v1 (2026-07): 补全请求是瞬时交互，断连后 agent 不会补发结果，
        # 立即失败所有未完成的 complete future，避免 HTTP 端点挂到超时。
        current.fail_all_completes()

        # 启动延迟清理任务：如果 agent 在 DISPLAY_GRACE_PERIOD 内未重连，
        # 清理残留的 pending commands 和 output callbacks，避免内存泄漏
        self._schedule_disconnect_cleanup(agent_id)

    def _schedule_disconnect_cleanup(self, agent_id: str) -> None:
        """安排断连 agent 的延迟清理任务。"""
        import asyncio

        async def _cleanup_after_grace():
            await asyncio.sleep(DISPLAY_GRACE_PERIOD)
            conn = self._connections.get(agent_id)
            # 如果 agent 已重连（last_heartbeat > 0），跳过清理
            if conn and conn.last_heartbeat > 0:
                return
            # 清理残留的 pending commands 和 output callbacks
            if conn:
                stale_commands = list(conn._pending_commands.keys())
                if stale_commands:
                    logger.warning(
                        "Agent '%s' did not reconnect within grace period, cleaning %d stale commands",
                        agent_id,
                        len(stale_commands),
                    )
                    for cid in stale_commands:
                        try:
                            conn.cleanup_command(cid)
                        except Exception:
                            logger.exception("Failed to cleanup command %s for agent '%s'", cid, agent_id)
                # Issue #152: 持久化 last_command_finished_at 防止断连后丢失
                if conn.last_command_finished_at > 0:
                    self._last_execution_times[agent_id] = conn.last_command_finished_at
                # 从 _connections 中移除，释放 WebSocket 引用
                self._connections.pop(agent_id, None)
                logger.info("Agent '%s' removed from connections after grace period", agent_id)

        try:
            asyncio.create_task(_cleanup_after_grace())
        except RuntimeError:
            pass  # 事件循环已关闭（服务器关闭期间）

    def get_connection(self, agent_id: str) -> AgentConnection | None:
        return self._connections.get(agent_id)

    def get_last_execution_time(self, agent_id: str) -> float:
        """获取 agent 最后执行时间（持久化层），agent 断连后仍可获取。"""
        return self._last_execution_times.get(agent_id, 0.0)

    # Issue #78: per-agent 并发控制
    # Issue #106: 支持信号量升级和全局并发限制
    async def acquire_agent(self, agent_id: str, max_parallel: int = 1, timeout: float = 300) -> None:
        """获取 agent 的执行槽位。如果 agent 已满，等待直到有空位或超时。

        Args:
            agent_id: agent 标识
            max_parallel: 最大并发命令数（来自 agent YAML 的 max_parallel）
            timeout: 等待超时（秒），0 表示不等待

        Raises:
            TimeoutError: 等待超时
        """
        # v2 (2026-12): 手工 YAML/旧客户端可能传 0、负数或非数字，直接建 Semaphore(0)
        # 或漏建会在下一条 sem = ... 触发 KeyError。统一兜底为至少 1。
        try:
            max_parallel = int(max_parallel)
        except (TypeError, ValueError):
            max_parallel = 1
        if max_parallel < 1:
            max_parallel = 1
        # Issue #106: 信号量升级 - 如果新传入的 max_parallel 大于已记录的值，增加信号量容量
        current_max = self._agent_max_parallel.get(agent_id, 0)
        if max_parallel > current_max:
            self._agent_max_parallel[agent_id] = max_parallel
            if agent_id in self._agent_semaphores:
                # 通过 release() 增加信号量的容量，不影响正在等待的 acquire 调用
                for _ in range(max_parallel - current_max):
                    self._agent_semaphores[agent_id].release()
            else:
                self._agent_semaphores[agent_id] = asyncio.Semaphore(max_parallel)

        sem = self._agent_semaphores[agent_id]
        if timeout <= 0:
            if not sem.locked() and sem._value > 0:
                # 快速路径：有可用槽位
                await sem.acquire()
                return
            raise TimeoutError(t("Agent '{agent}' is busy (max_parallel={max})", agent=agent_id, max=max_parallel))
        try:
            await asyncio.wait_for(sem.acquire(), timeout=timeout)
        except asyncio.TimeoutError:
            raise TimeoutError(t("Agent '{agent}' queue timeout ({timeout}s)", agent=agent_id, timeout=timeout))

    def release_agent(self, agent_id: str) -> None:
        """释放 agent 的执行槽位。"""
        sem = self._agent_semaphores.get(agent_id)
        if sem:
            sem.release()

    # Issue #106: 全局并发限制
    async def acquire_global(self, timeout: float = 300) -> None:
        """获取全局并发槽位。如果全局并发数已满，等待直到有空位或超时。

        Args:
            timeout: 等待超时（秒）

        Raises:
            TimeoutError: 等待超时
        """
        sem = self._global_semaphore
        if sem is None:
            return
        # v2 (2026-12): 与 acquire_agent 的 0 秒快速路径保持一致。
        # asyncio.wait_for(coro, timeout=0) 对尚未调度的 semaphore.acquire() 也会立即
        # 抛 TimeoutError（即使有空槽），导致 queue_timeout=0 时所有命令必然失败。
        if timeout <= 0:
            if not sem.locked() and sem._value > 0:
                await sem.acquire()
                return
            raise TimeoutError(t("Global concurrency limit reached, queue timeout ({timeout}s)", timeout=timeout))
        try:
            await asyncio.wait_for(sem.acquire(), timeout=timeout)
        except asyncio.TimeoutError:
            raise TimeoutError(t("Global concurrency limit reached, queue timeout ({timeout}s)", timeout=timeout))

    def release_global(self) -> None:
        """释放全局并发槽位。"""
        if self._global_semaphore:
            self._global_semaphore.release()

    def configure_global_max_concurrent(self, max_concurrent: int) -> None:
        """配置全局并发限制。0 表示无限制。

        仅在值增大时升级信号量容量，不会缩小。
        """
        if max_concurrent <= 0:
            self._global_semaphore = None
            self._global_max_concurrent = 0
            return
        if max_concurrent > self._global_max_concurrent:
            if self._global_semaphore is not None:
                # 通过 release() 增加容量
                for _ in range(max_concurrent - self._global_max_concurrent):
                    self._global_semaphore.release()
            else:
                self._global_semaphore = asyncio.Semaphore(max_concurrent)
            self._global_max_concurrent = max_concurrent

    async def send_command(
        self,
        agent_id: str,
        command_id: str,
        command: str,
        env: dict[str, str],
        cwd: str,
        timeout: int,
        shell: str = "",
    ) -> None:
        conn = self._connections.get(agent_id)
        if conn is None:
            raise RuntimeError(t("Agent '{agent_id}' not connected", agent_id=agent_id))
        await conn.send_command(command_id, command, env, cwd, timeout, shell=shell)

    async def cancel_command(self, agent_id: str, command_id: str) -> None:
        conn = self._connections.get(agent_id)
        if conn is None:
            return
        await conn.send_cancel(command_id)

    async def send_complete(self, agent_id: str, request_id: str, line: str, cursor: int, cwd: str) -> None:
        conn = self._connections.get(agent_id)
        if conn is None:
            raise RuntimeError(t("Agent '{agent_id}' not connected", agent_id=agent_id))
        await conn.send_complete(request_id, line, cursor, cwd)

    def register_complete(self, agent_id: str, request_id: str) -> asyncio.Future[dict]:
        conn = self._connections.get(agent_id)
        if conn is None:
            fut: asyncio.Future[dict] = asyncio.get_event_loop().create_future()
            fut.set_result({"request_id": request_id, "prefix": "", "candidates": [], "error": "agent not connected"})
            return fut
        return conn.register_complete(request_id)

    def handle_complete_result(self, agent_id: str, request_id: str, result: dict) -> None:
        conn = self._connections.get(agent_id)
        if conn:
            conn.handle_complete_result(request_id, result)

    def fail_all_completes(self, agent_id: str) -> None:
        conn = self._connections.get(agent_id)
        if conn:
            conn.fail_all_completes()

    def cleanup_command(self, agent_id: str, command_id: str) -> None:
        """Issue #66: 清理 pending command，避免 agent 永远显示 running。

        cancel_command 只发取消消息，不清理 _pending_commands。如果 agent
        断连/重启/结果丢失，pending command 永久残留，running_commands 计数
        永不归零。超时/取消/发送失败路径必须调用此方法。
        """
        conn = self._connections.get(agent_id)
        if conn is None:
            return
        conn.cleanup_command(command_id)

    def create_pending(
        self,
        agent_id: str,
        command_id: str,
        command: str = "",
        env: dict[str, str] | None = None,
        cwd: str = "",
        timeout: int = 0,
        run_id: str = "",
        task_name: str = "",
        status: str = "running",
    ) -> asyncio.Future[dict]:
        conn = self._connections.get(agent_id)
        if conn is None:
            fut: asyncio.Future[dict] = asyncio.get_event_loop().create_future()
            fut.set_result({"exit_code": -1, "signal_name": "", "error": "agent not connected"})
            return fut
        return conn.register_pending(command_id, command, env, cwd, timeout, run_id, task_name, status=status)

    def promote_command_to_running(self, agent_id: str, command_id: str) -> bool:
        conn = self._connections.get(agent_id)
        if conn is None:
            return False
        return conn.promote_to_running(command_id)

    def register_output_callback(self, agent_id: str, command_id: str, callback: Callable) -> None:
        conn = self._connections.get(agent_id)
        if conn:
            conn.register_output_callback(command_id, callback)

    async def stop(self) -> None:
        self._active = False
        # On server shutdown there is no chance of an agent reconnecting,
        # so we must actually drop the connections and fail any in-flight
        # pending commands instead of leaving them dangling for a safety-net
        # timeout to catch.
        for agent_id in list(self._connections.keys()):
            conn = self._connections.pop(agent_id, None)
            if conn is None:
                continue
            conn.fail_all_completes()
            for cid in list(conn._pending_commands.keys()):
                conn.cleanup_command(cid)
