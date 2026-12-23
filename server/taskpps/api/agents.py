import asyncio
import contextlib
import json
import logging
import time
import uuid
from pathlib import Path

import paramiko
from fastapi import APIRouter, Depends, HTTPException, Request

from taskpps.config import get_settings
from taskpps.services.agent_exec_env import (
    normalize_env,
    normalize_shell,
    normalize_timeout,
    normalize_work_dir,
)

logger = logging.getLogger(__name__)
from fastapi.responses import StreamingResponse
from sse_starlette.sse import EventSourceResponse

from taskpps.auth.dependencies import require_role
from taskpps.i18n import t
from taskpps.loaders.agent_loader import AgentLoader

# --- Agent 配置缓存 ---
# 避免每次 /api/agents/all 请求都从磁盘读取 YAML 文件。
# 前端每 5 秒轮询一次，10 秒 TTL 意味着大部分请求命中缓存。
_agents_cache: tuple[list[dict], list] | None = None
_agents_cache_ts: float = 0.0
_AGENTS_CACHE_TTL: float = 10.0

# --- 网络可达性探测缓存 ---
# 探测一个离线 agent 的 TCP 可达性需要等超时（默认 1.5s）。前端每 5s 轮询 /all，
# 若每次都真连会稳定叠加 1.5s 延迟。这里按 host:port 缓存探测结果，
# 命中即返回；未命中时后台异步刷新，本次响应不阻塞。
_net_status_cache: dict[str, tuple[str, float]] = {}
_NET_STATUS_TTL: float = 20.0
# 保留后台探测任务的引用，避免事件循环回收时抛出 "Task was destroyed" 告警
_net_probe_tasks: set[asyncio.Task] = set()
from taskpps.schemas.agent import (
    AgentCheckRequest,
    AgentCheckResponse,
    AgentCheckResult,
    AgentCompleteRequest,
    AgentCompleteResult,
    AgentConfigCreateRequest,
    AgentConfigUpdateRequest,
    AgentDeployRequest,
    AgentDeployResult,
    AgentExecRequest,
    AgentExecResult,
    AgentHostInfo,
    AgentStatus,
    AgentWithConfig,
    PendingCommandItem,
)
from taskpps.services import agent_config_service
from taskpps.services.agent_manager import AgentManager
from taskpps.services.agent_service import AgentService

router = APIRouter(prefix="/agents", tags=["agents"])

_agent_service = AgentService()


async def _query_all_projects() -> list:
    """查询所有已注册项目。"""
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import ProjectRepository

    async with get_session_factory()() as session:
        repo = ProjectRepository(session)
        return await repo.list_projects()


def _as_bool(value: object, default: bool) -> bool:
    """YAML 布尔兼容解析：CLI 可能写 "false" 字符串，不能直接 bool() 判真。"""
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on")
    return bool(value)


async def _load_agents_from_projects() -> tuple[list[dict], list]:
    """从所有已注册项目加载 agents 配置，返回 (items, projects)。

    items 每项包含 agent cfg + _project_id/_project_name。
    DB 不可用时回退到默认 AgentLoader（仅返回当前 workdir 的 agent）。

    使用 TTL 缓存避免每次请求都读磁盘 YAML 文件。
    """
    global _agents_cache, _agents_cache_ts

    now = time.monotonic()
    if _agents_cache is not None and (now - _agents_cache_ts) < _AGENTS_CACHE_TTL:
        return _agents_cache

    from taskpps.config import get_agents_dir

    projects = await _query_all_projects()

    if not projects:
        loader = AgentLoader()
        agents = loader.load_all()
        result = (
            [
                {**cfg, "id": agent_id, "_project_id": "", "_project_name": "", "_project_workdir": ""}
                for agent_id, cfg in agents.items()
            ],
            [],
        )
        _agents_cache = result
        _agents_cache_ts = now
        return result

    items = []
    for project in projects:
        project_workdir = Path(project.workdir)
        loader = AgentLoader(base_dir=get_agents_dir(project_workdir))
        for agent_id, cfg in loader.load_all().items():
            cfg["id"] = agent_id
            cfg["_project_id"] = project.id
            cfg["_project_name"] = project.name or project.id
            cfg["_project_workdir"] = str(project_workdir)
            items.append(cfg)
    result = (items, projects)
    _agents_cache = result
    _agents_cache_ts = now
    return result


def invalidate_agents_cache() -> None:
    """手动清除 agent 配置缓存（在项目注册/删除时调用）。"""
    global _agents_cache, _agents_cache_ts
    _agents_cache = None
    _agents_cache_ts = 0.0


async def _load_agent_max_parallel_map() -> dict[str, int]:
    """加载所有 agent 的 max_parallel 配置，返回 agent_id -> max_parallel 映射。"""
    try:
        agent_items, _ = await _load_agents_from_projects()
        return {str(cfg.get("id", "")): int(cfg.get("max_parallel", 1) or 1) for cfg in agent_items}
    except Exception:
        return {}


@router.post("/try-connect", response_model=AgentCheckResult)
async def try_connect(body: AgentCheckRequest):
    try:
        result = await _agent_service.try_connect_async(body.agent_id, body.timeout)
        return result
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e


@router.post("/check", response_model=AgentCheckResponse)
async def check(body: AgentCheckRequest):
    try:
        result = await _agent_service.check(body)
        return result
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/check-stream")
async def check_stream(body: AgentCheckRequest):
    async def generate():
        async for chunk in _agent_service.check_stream(body):
            yield chunk

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/status/{agent_id}", response_model=AgentStatus)
async def agent_status(agent_id: str):
    manager = AgentManager.instance()
    max_parallel_map = await _load_agent_max_parallel_map()
    if not manager.is_connected(agent_id):
        return AgentStatus(
            agent_id=agent_id,
            connected=False,
            max_parallel=max_parallel_map.get(agent_id, 1),
        )
    conn = manager.get_connection(agent_id)

    running_count = sum(1 for info in conn._pending_commands.values() if info.status == "running") if conn else 0
    queued_count = sum(1 for info in conn._pending_commands.values() if info.status == "queued") if conn else 0
    return AgentStatus(
        agent_id=agent_id,
        connected=True,
        hostname=conn.hostname if conn else "",
        platform=conn.platform if conn else "",
        system=conn.system if conn else "",
        arch=conn.arch if conn else "",
        ip=conn.ip if conn else "",
        agent_version=conn.agent_version if conn else "",
        agent_pid=conn.agent_pid if conn else 0,
        connected_at=conn.connected_at if conn else 0,
        last_heartbeat=conn.last_heartbeat if conn else 0,
        running_commands=running_count,
        queued_commands=queued_count,
        max_parallel=max_parallel_map.get(agent_id, 1),
    )


@router.get("/{agent_id}/pending-commands", response_model=list[PendingCommandItem])
async def agent_pending_commands(agent_id: str):
    """获取 agent 当前正在执行或等待执行的命令列表（按启动/入队时间排序）"""
    manager = AgentManager.instance()
    conn = manager.get_connection(agent_id)
    if conn is None:
        return []
    now = time.time()
    sorted_commands = sorted(
        conn._pending_commands.values(),
        key=lambda info: info.started_at or info.queued_at or 0,
    )
    return [
        PendingCommandItem(
            command_id=info.command_id,
            command=info.command[:500],
            cwd=info.cwd,
            timeout=info.timeout,
            run_id=info.run_id,
            task_name=info.task_name,
            started_at=info.started_at,
            duration_s=round(now - (info.started_at or info.queued_at), 1)
            if (info.started_at or info.queued_at)
            else 0,
            status=info.status,
        )
        for info in sorted_commands
    ]


@router.get("/list", response_model=list[AgentStatus])
async def agent_list():
    manager = AgentManager.instance()
    max_parallel_map = await _load_agent_max_parallel_map()
    result = []
    for agent_id, conn in manager.connections.items():
        if not manager.is_connected(agent_id):
            continue
        running_count = sum(1 for info in conn._pending_commands.values() if info.status == "running")
        queued_count = sum(1 for info in conn._pending_commands.values() if info.status == "queued")
        result.append(
            AgentStatus(
                agent_id=agent_id,
                connected=True,
                hostname=conn.hostname,
                platform=conn.platform,
                system=conn.system,
                arch=conn.arch,
                ip=conn.ip,
                agent_version=conn.agent_version,
                agent_pid=conn.agent_pid,
                connected_at=conn.connected_at,
                last_heartbeat=conn.last_heartbeat,
                running_commands=running_count,
                queued_commands=queued_count,
                max_parallel=max_parallel_map.get(agent_id, 1),
            )
        )
    return result


# env 值可能含 token/密钥；/agents/all 是 GET 放行（guest 可读）的接口，
# v2 (2026-12): 登录用户（admin/user）都需要回填客户端设置弹窗，返回明文；
# 仅未登录游客返回掩码（保留键名）。
_MASKED_ENV_VALUE = "******"


def _mask_env(env: dict[str, str]) -> dict[str, str]:
    return {key: _MASKED_ENV_VALUE for key in env}


@router.get("/all", response_model=list[AgentWithConfig])
async def agent_all(request: Request):
    """返回所有已注册项目中 yaml 配置的 agent + 实时连接状态（未连接也展示）"""
    manager = AgentManager.instance()
    result: list[AgentWithConfig] = []

    user_state = getattr(request.state, "user", None) or {}
    role = str(user_state.get("role") or "")
    can_view_env = role in ("admin", "user")

    agent_items, _ = await _load_agents_from_projects()
    executor_defaults = get_settings().executor
    for cfg in agent_items:
        agent_id = str(cfg.get("id", "") or "")
        agent_env = normalize_env(cfg.get("env"), agent_id)
        if not can_view_env:
            agent_env = _mask_env(agent_env)
        # v2 (2026-12): 对未单独配置的客户端返回全局默认生效值 + 是否覆盖标记，
        # 避免页面把 null/空白当成默认值展示。
        queue_timeout_override = normalize_timeout(cfg.get("queue_timeout"))
        offline_timeout_override = normalize_timeout(cfg.get("offline_timeout"))
        default_timeout_override = normalize_timeout(cfg.get("default_timeout"), min_value=1)
        item = AgentWithConfig(
            agent_id=agent_id,
            name=str(cfg.get("name", "") or ""),
            description=str(cfg.get("description", "") or ""),
            type=str(cfg.get("type", "") or ""),
            host=str(cfg.get("host", "") or ""),
            port=int(cfg.get("port", 0) or 0),
            source_file=str(cfg.get("_source_file", "") or ""),
            project_id=str(cfg.get("_project_id", "") or ""),
            project_name=str(cfg.get("_project_name", "") or ""),
            max_parallel=int(cfg.get("max_parallel", 1) or 1),
            # 编辑弹窗回填字段（不含任何凭据密文）
            username=str(cfg.get("username", "") or ""),
            credential_id=str(cfg.get("credential_id", "") or ""),
            execution_agent=_as_bool(cfg.get("execution_agent"), default=True),
            agent_auto_bootstrap=_as_bool(cfg.get("agent_auto_bootstrap"), default=True),
            # v2 (2026-09): 回填回连地址，网页端才能看到/修改当前生效的 server_ws_host
            server_ws_host=str(cfg.get("server_ws_host", "") or ""),
            # v2 (2026-09): 回填执行环境；手工 YAML 类型异常时归一化兜底，避免整页 500
            shell=normalize_shell(cfg.get("shell")),
            env=agent_env,
            # v2 (2026-12): 返回生效值而非 None；overridden 标记是否来自 yaml 覆盖
            queue_timeout=(
                queue_timeout_override
                if queue_timeout_override is not None
                else executor_defaults.agent_queue_timeout
            ),
            offline_timeout=(
                offline_timeout_override
                if offline_timeout_override is not None
                else executor_defaults.agent_offline_timeout
            ),
            default_timeout=(
                default_timeout_override
                if default_timeout_override is not None
                else executor_defaults.default_timeout
            ),
            queue_timeout_overridden=queue_timeout_override is not None,
            offline_timeout_overridden=offline_timeout_override is not None,
            default_timeout_overridden=default_timeout_override is not None,
            agent_work_dir=normalize_work_dir(cfg.get("agent_work_dir")),
        )
        if manager.is_connected(agent_id):
            conn = manager.get_connection(agent_id)
            if conn is not None:
                item.connected = True
                item.hostname = conn.hostname
                item.platform = conn.platform
                item.system = conn.system
                item.arch = conn.arch
                item.ip = conn.ip
                item.agent_version = conn.agent_version
                item.agent_pid = conn.agent_pid
                item.connected_at = conn.connected_at
                item.last_heartbeat = conn.last_heartbeat
                item.last_execution_time = conn.last_command_finished_at
                item.running_commands = sum(1 for info in conn._pending_commands.values() if info.status == "running")
                item.queued_commands = sum(1 for info in conn._pending_commands.values() if info.status == "queued")
                item.net_status = "reachable"
        else:
            # Issue #152: agent 未连接时从持久化存储获取历史执行时间
            item.last_execution_time = manager.get_last_execution_time(agent_id)
        result.append(item)

    # 网络可达性探测（单次 TCP 探测，可能等 1.5s 超时）
    async def probe_net(host: str, port: int) -> str:
        if not host or not port:
            return "unknown"
        try:
            fut = asyncio.open_connection(host, port)
            reader, writer = await asyncio.wait_for(fut, timeout=1.5)
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
            del reader
            return "reachable"
        except Exception:
            return "unreachable"

    async def refresh_net_status(key: str, host: str, port: int) -> None:
        """后台刷新单个 host:port 的探测结果到缓存，不阻塞主响应。"""
        status = await probe_net(host, port)
        _net_status_cache[key] = (status, time.monotonic())

    # 填充 net_status：已连接的 agent 前面已置 reachable 跳过；
    # 其余优先用缓存（即时返回），缓存未命中则后台异步探测，本次先保留 unknown，
    # 下一轮轮询（≤5s）即可拿到结果。这样 /all 不再因探测而阻塞 1.5s。
    if result:
        for item in result:
            if item.net_status != "unknown" or not item.host or not item.port:
                continue
            key = f"{item.host}:{item.port}"
            cached = _net_status_cache.get(key)
            if cached is not None and (time.monotonic() - cached[1]) < _NET_STATUS_TTL:
                item.net_status = cached[0]
            else:
                task = asyncio.create_task(refresh_net_status(key, item.host, item.port))
                task.add_done_callback(_net_probe_tasks.discard)
                _net_probe_tasks.add(task)

    return result


async def _find_agent_item(agent_id: str) -> dict | None:
    """按 id 查 agent 配置项（来自 /agents/all 同一份缓存，保证读到最新写盘结果）。"""
    agent_items, _ = await _load_agents_from_projects()
    for item in agent_items:
        if item.get("id") == agent_id:
            return item
    return None


async def _resolve_agent_cwd(agent_id: str) -> str:
    """解析命令/补全的执行目录：请求未指定时回退到 agent 配置的 agent_work_dir。

    v1 (2026-07): 从 exec/exec_stream/complete 三处重复代码提取，
    保证各端点的 cwd 解析行为一致。
    """
    item = await _find_agent_item(agent_id)
    return normalize_work_dir(item.get("agent_work_dir")) if item else ""


async def _resolve_agent_exec_env(agent_id: str) -> tuple[dict[str, str], str]:
    """返回 agent 配置的执行环境 (env, shell)。

    v2 (2026-09): 与流水线执行器口径一致 —— agent env 是默认值，请求 env 覆盖之。
    """
    item = await _find_agent_item(agent_id)
    if item is None:
        return {}, ""
    return normalize_env(item.get("env"), agent_id), normalize_shell(item.get("shell"))


@router.post("/{agent_id}/exec")
async def agent_exec(agent_id: str, body: AgentExecRequest):
    manager = AgentManager.instance()
    if not manager.is_connected(agent_id):
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not connected")
    conn = manager.get_connection(agent_id)

    # Issue #68: 检查 agent 是否正在执行 pipeline 任务，避免手动 exec 中断正在运行的任务
    pipeline_commands = [
        info
        for info in conn._pending_commands.values()
        if info.run_id  # run_id 非空说明是 pipeline 任务
    ]
    if pipeline_commands:
        task_names = ", ".join(info.task_name or info.command_id for info in pipeline_commands)
        raise HTTPException(
            status_code=409,
            detail=f"Agent '{agent_id}' is executing pipeline task(s): {task_names}. "
            f"Please wait for completion or cancel the run first.",
        )

    cwd = body.cwd or await _resolve_agent_cwd(agent_id)
    # v2 (2026-09): 合并 agent yaml 的执行环境，请求 env 覆盖服务器默认值
    agent_env, agent_shell = await _resolve_agent_exec_env(agent_id)
    effective_env = {**agent_env, **(body.env or {})}

    command_id = str(uuid.uuid4())
    start_time = time.monotonic()

    output_chunks: list[str] = []

    def on_output(data: str) -> None:
        output_chunks.append(data)

    conn.register_output_callback(command_id, on_output)
    fut = manager.create_pending(agent_id, command_id)

    try:
        await manager.send_command(
            agent_id,
            command_id,
            body.command,
            effective_env,
            cwd,
            body.timeout,
            shell=agent_shell,
        )
    except Exception as e:
        conn.cleanup_command(command_id)
        raise HTTPException(status_code=500, detail=f"Failed to send command: {e}") from e

    try:
        result = await asyncio.wait_for(fut, timeout=body.timeout + 10)
    except asyncio.TimeoutError:
        await manager.cancel_command(agent_id, command_id)
        manager.cleanup_command(agent_id, command_id)
        return AgentExecResult(
            agent_id=agent_id,
            exit_code=-1,
            stdout="".join(output_chunks),
            error="execution timeout exceeded",
            duration_ms=int((time.monotonic() - start_time) * 1000),
        )
    except asyncio.CancelledError:
        await manager.cancel_command(agent_id, command_id)
        manager.cleanup_command(agent_id, command_id)
        raise

    exit_code = result.get("exit_code", -1)
    signal_name = result.get("signal_name", "")
    error = result.get("error", "")
    duration_ms = int((time.monotonic() - start_time) * 1000)

    # 清理 output callback（resolve_pending 已清理 pending command）
    conn._output_callbacks.pop(command_id, None)

    error_msg = ""
    if signal_name:
        error_msg = f"killed by signal {signal_name}"
    elif error:
        error_msg = error

    return AgentExecResult(
        agent_id=agent_id,
        exit_code=exit_code,
        stdout="".join(output_chunks),
        stderr=error_msg,
        duration_ms=duration_ms,
        error=error_msg or None,
    )


@router.post("/{agent_id}/exec/stream")
async def agent_exec_stream(agent_id: str, body: AgentExecRequest):
    """流式执行命令 — REPL 用途，不占用并发槽位，可与 pipeline 并存。

    通过 SSE 实时推送 stdout/stderr 输出块和最终结果。
    用于 Web REPL 调试场景，绕过 Issue #68 守卫。
    """
    manager = AgentManager.instance()
    if not manager.is_connected(agent_id):
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not connected")
    conn = manager.get_connection(agent_id)

    cwd = body.cwd or await _resolve_agent_cwd(agent_id)
    # v2 (2026-09): Web REPL 同样使用 server 配置的执行环境（与 exec 一致）
    agent_env, agent_shell = await _resolve_agent_exec_env(agent_id)
    effective_env = {**agent_env, **(body.env or {})}

    command_id = str(uuid.uuid4())
    start_time = time.monotonic()

    output_queue: asyncio.Queue[tuple[str, str]] = asyncio.Queue()

    def on_output(data: str) -> None:
        output_queue.put_nowait(("output", data))

    conn.register_output_callback(command_id, on_output)
    fut = manager.create_pending(
        agent_id, command_id, body.command, effective_env, cwd, body.timeout
    )

    try:
        await manager.send_command(
            agent_id, command_id, body.command, effective_env, cwd, body.timeout, shell=agent_shell
        )
    except Exception as e:
        conn.cleanup_command(command_id)
        raise HTTPException(status_code=500, detail=f"Failed to send command: {e}") from e

    async def wait_result():
        try:
            result = await asyncio.wait_for(fut, timeout=body.timeout + 10)
            result["duration_ms"] = int((time.monotonic() - start_time) * 1000)
            await output_queue.put(("result", json.dumps(result)))
        except asyncio.TimeoutError:
            await manager.cancel_command(agent_id, command_id)
            await output_queue.put(
                ("error", json.dumps({"error": "execution timeout exceeded"}))
            )
        except Exception as e:
            await output_queue.put(("error", json.dumps({"error": str(e)})))
        finally:
            manager.cleanup_command(agent_id, command_id)
            conn._output_callbacks.pop(command_id, None)
            await output_queue.put(("done", "{}"))

    result_task = asyncio.create_task(wait_result())

    async def event_generator():
        try:
            while True:
                event_type, data = await output_queue.get()
                if event_type == "done":
                    yield {"event": "done", "data": "{}"}
                    break
                yield {"event": event_type, "data": data}
        finally:
            if not result_task.done():
                # v2 (2026-12): 客户端断开/关闭弹窗时，仅 cancel 本地等待任务不会通知
                # Agent，远端命令会继续跑到结束；这里主动发送 cancel_command 并清理 pending。
                result_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await result_task
                with contextlib.suppress(Exception):
                    await manager.cancel_command(agent_id, command_id)
                manager.cleanup_command(agent_id, command_id)
            conn._output_callbacks.pop(command_id, None)

    return EventSourceResponse(event_generator())


@router.post("/{agent_id}/complete", response_model=AgentCompleteResult)
async def agent_complete(agent_id: str, body: AgentCompleteRequest):
    """Web REPL 补全：转发 complete_request 到 agent，等待 complete_result。

    v1 (2026-07): 补全是瞬时交互，不占并发槽位、不进入 _pending_commands，
    与 exec/stream 一样绕过 Issue #68 守卫，可与 pipeline 并存。
    超时返回 200 + error（前端 UI 静默），而不是 500：超时不是服务故障。
    """
    manager = AgentManager.instance()
    if not manager.is_connected(agent_id):
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not connected")

    cwd = body.cwd or await _resolve_agent_cwd(agent_id)

    request_id = str(uuid.uuid4())
    fut = manager.register_complete(agent_id, request_id)

    try:
        await manager.send_complete(agent_id, request_id, body.line, body.cursor, cwd)
    except Exception as e:
        manager.fail_all_completes(agent_id)
        raise HTTPException(status_code=500, detail=f"Failed to send complete request: {e}") from e

    try:
        result = await asyncio.wait_for(fut, timeout=5)
    except asyncio.TimeoutError:
        manager.fail_all_completes(agent_id)
        return AgentCompleteResult(request_id=request_id, error="completion timeout")
    except asyncio.CancelledError:
        manager.fail_all_completes(agent_id)
        raise

    return AgentCompleteResult(
        request_id=result.get("request_id", request_id),
        prefix=result.get("prefix", ""),
        candidates=result.get("candidates", []),
        error=result.get("error", ""),
    )


@router.post("/deploy", response_model=AgentDeployResult)
async def deploy_agent(body: AgentDeployRequest):
    try:
        from taskpps.config import get_agents_dir, get_credentials_dir
        from taskpps.loaders.agent_loader import AgentLoader
        from taskpps.loaders.credential_loader import CredentialLoader
        from taskpps.services.agent_bootstrap import AgentBootstrap

        # 先从已注册项目查找 agent 配置
        agent_items, _ = await _load_agents_from_projects()
        agent_cfg = None
        project_workdir = None
        for item in agent_items:
            if item.get("id") == body.agent_id:
                agent_cfg = item
                project_workdir = item.get("_project_workdir", "")
                break

        if not agent_cfg:
            raise HTTPException(status_code=404, detail=t("Agent not found: {id}", id=body.agent_id))

        loader = AgentLoader(base_dir=get_agents_dir(Path(project_workdir))) if project_workdir else AgentLoader()

        cred_loader = CredentialLoader(base_dir=get_credentials_dir(Path(project_workdir))) if project_workdir else None

        bootstrap = AgentBootstrap()
        await bootstrap.bootstrap(body.agent_id, agent_loader=loader, credential_loader=cred_loader)
        return AgentDeployResult(success=True, agent_id=body.agent_id)
    except Exception as e:
        detail = str(e)
        status_code = 404 if "not found" in detail.lower() else 500
        raise HTTPException(status_code=status_code, detail=detail) from e


@router.post("/update-deploy", response_model=AgentDeployResult)
async def update_deploy_agent(body: AgentDeployRequest):
    """强制更新已部署 agent 的二进制并重启（仅支持 SSH 类型 agent）。"""
    try:
        from taskpps.config import get_agents_dir, get_credentials_dir
        from taskpps.loaders.agent_loader import AgentLoader
        from taskpps.loaders.credential_loader import CredentialLoader
        from taskpps.services.agent_bootstrap import AgentBootstrap

        agent_items, _ = await _load_agents_from_projects()
        agent_cfg = None
        project_workdir = None
        for item in agent_items:
            if item.get("id") == body.agent_id:
                agent_cfg = item
                project_workdir = item.get("_project_workdir", "")
                break

        if not agent_cfg:
            raise HTTPException(status_code=404, detail=t("Agent not found: {id}", id=body.agent_id))

        loader = AgentLoader(base_dir=get_agents_dir(Path(project_workdir))) if project_workdir else AgentLoader()
        cred_loader = CredentialLoader(base_dir=get_credentials_dir(Path(project_workdir))) if project_workdir else None

        bootstrap = AgentBootstrap()
        await bootstrap.update_deploy(body.agent_id, agent_loader=loader, credential_loader=cred_loader)
        return AgentDeployResult(success=True, agent_id=body.agent_id)
    except Exception as e:
        logger.exception("update_deploy 失败: agent=%s", body.agent_id)
        parts = [f"{type(e).__name__}: {e}"]
        for attr in ("code", "errno", "status"):
            val = getattr(e, attr, None)
            if val is not None:
                parts.append(f"{attr}={val}")
        detail = " | ".join(parts)
        status_code = 404 if "not found" in detail.lower() else 500
        raise HTTPException(status_code=status_code, detail=detail) from e


@router.get("/{agent_id}/host-info", response_model=AgentHostInfo)
async def get_agent_host_info(agent_id: str):
    """获取 agent host 详细信息（CPU/内存/磁盘/内核等）
    - execution-agent 类型：从 ws connection 拿（agent 主动上报，待实现）
    - ssh-* 类型：复用 paramiko + uname/lscpu/free/df 探测
    - 失败返回 error 字段而非 5xx
    """
    from taskpps.services.agent_service import AgentService

    # 先用默认 loader 查找（测试环境会 mock AgentLoader）
    loader = AgentLoader()
    cfg = loader.get(agent_id)

    # 默认 loader 找不到时，从已注册项目扫描
    if not cfg:
        agent_items, _ = await _load_agents_from_projects()
        for item in agent_items:
            if item.get("id") == agent_id:
                cfg = item
                project_workdir = item.get("_project_workdir", "")
                if project_workdir:
                    from taskpps.config import get_agents_dir

                    loader = AgentLoader(base_dir=get_agents_dir(Path(project_workdir)))
                break

    if not cfg:
        raise HTTPException(status_code=404, detail=f"agent {agent_id} not found")

    agent_type = cfg.get("type", "")

    # execution-agent：目前没存 host_info（需要 agent 端主动上报），返回空
    if agent_type in ("execution-agent", "agent", "websocket", "local") or not agent_type.startswith("ssh-"):
        # v2 (2026-09): 原实现直接引用未定义的 manager，execution-agent 查询
        # host-info 必然 NameError→500（既有 bug，测试暴露为 AttributeError）
        conn = AgentManager.instance().get_connection(agent_id)
        info = AgentHostInfo(agent_id=agent_id, source="agent")
        if conn:
            info.hostname = conn.hostname
            info.kernel = conn.platform
        if not conn:
            info.error = "execution agent 未连接或未实现 host info 上报（需 agent 端集成）"
        return info

    # SSH 探测：复用 _check_ssh_auth 的认证方式（key_path / password / username 来自 credential）
    svc = AgentService()
    cred_data = loader.resolve_credential(cfg) or {}

    host = cfg.get("host", "")
    port = int(cfg.get("port", 22) or 22)
    # 优先用 credential 里的 username（参考 _check_ssh_auth）
    username = cred_data.get("username") or cfg.get("username") or "root"
    key_path = cred_data.get("key_path")
    password = cred_data.get("password")

    # 兜底：cfg 自身可能也含 username/password
    if not password:
        password = cfg.get("password")

    if not key_path and not password:
        return AgentHostInfo(
            agent_id=agent_id,
            error="凭据缺少 key_path 或 password（请检查 credential yaml 字段：type=ssh-key 用 key_path；type=password 用 password）",
            source="ssh",
        )

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    connect_kwargs: dict = {}
    if key_path:
        # paramiko key_filename 会自己加载文件，兼容 RSA/Ed25519/ecdsa 等
        connect_kwargs["key_filename"] = key_path
    if password and "key_filename" not in connect_kwargs:
        connect_kwargs["password"] = password
    try:
        await asyncio.to_thread(client.connect, host, port=port, username=username, timeout=5, **connect_kwargs)
    except paramiko.AuthenticationException as e:
        return AgentHostInfo(
            agent_id=agent_id,
            error=f"SSH 认证失败：{e}（username={username}，方法={'私钥' if key_path else '密码'}）",
            source="ssh",
        )
    except Exception as e:
        return AgentHostInfo(agent_id=agent_id, error=f"SSH 连接失败：{e}", source="ssh")
    try:
        data = await asyncio.to_thread(svc._probe_remote_host_info, client, 5)
        data["agent_id"] = agent_id
        data["source"] = "ssh"
        return AgentHostInfo(**data)
    finally:
        with contextlib.suppress(Exception):
            client.close()


# ----------------------------------------------------------------------------
# Agent 配置写接口
#
# 设计决策（为什么单独放在文件尾部）：
# - 读接口（check/all/exec/deploy）历史上面向运维自动化，保持无角色依赖；
#   写接口是本次新增的网页端能力。创建/删除仍挂 require_role("admin")，与凭据 API 一致。
# - v2 (2026-12): 更新接口对登录用户开放，但按字段隔离权限——普通用户仅可修改
#   客户端执行设置（CLIENT_SETTINGS_FIELDS），连接配置/名称等仍仅 admin 可改。
# - 每次写盘后必须 invalidate_agents_cache()，否则 /agents/all 最长 10s 脏读，
#   刚保存的服务器不会出现在列表里，用户会误以为保存失败。
# ----------------------------------------------------------------------------


def _project_workdir_or_404(project_id: str) -> Path:
    from taskpps.config import get_project_workdir_by_id

    workdir = get_project_workdir_by_id(project_id)
    if workdir is None:
        raise HTTPException(status_code=404, detail=f"Project not found: {project_id}")
    return workdir


@router.post("/", dependencies=[Depends(require_role("admin"))], status_code=201)
async def create_agent_config(body: AgentConfigCreateRequest):
    workdir = _project_workdir_or_404(body.project_id)
    try:
        result = agent_config_service.create_agent(workdir, body.model_dump())
        invalidate_agents_cache()
        return result
    except FileExistsError:
        raise HTTPException(status_code=409, detail=f"服务器已存在: {body.id}") from None
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    # v2 (2026-12): 项目配置目录可能被部署层的只读挂载/权限挡住（如 systemd
    # ProtectHome=read-only 且项目目录不在 ReadWritePaths）。此前统一返回
    # "Internal Server Error"，网页端只显示"操作未完成"，无法定位是权限问题；
    # 单独识别 OSError 并返回可操作提示，同时完整记录 traceback 供运维排查。
    except OSError:
        logger.error("创建 agent 配置失败（配置目录不可写）: project=%s id=%s", body.project_id, body.id, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"创建服务器配置失败：项目配置目录不可写（{workdir}/agents），请检查任务服务用户对该目录的写权限",
        ) from None
    except Exception:
        logger.error("创建 agent 配置失败: project=%s id=%s", body.project_id, body.id, exc_info=True)
        raise HTTPException(status_code=500, detail="Internal Server Error") from None


@router.put("/{project_id}/{agent_id}")
async def update_agent_config(
    project_id: str, agent_id: str, body: AgentConfigUpdateRequest, request: Request
):
    workdir = _project_workdir_or_404(project_id)
    updates = body.model_dump(exclude_unset=True)
    # v2 (2026-12): 中间件已保证 PUT 请求有有效 JWT；这里再做字段级权限校验，
    # 防止普通用户借更新接口修改 host/name 等服务器连接配置。
    user_state = getattr(request.state, "user", None) or {}
    role = str(user_state.get("role") or "")
    if role not in ("admin", "user"):
        raise HTTPException(status_code=403, detail="只有登录用户可以修改服务器设置")
    if role != "admin":
        forbidden = sorted(set(updates) - agent_config_service.CLIENT_SETTINGS_FIELDS)
        if forbidden:
            raise HTTPException(
                status_code=403,
                detail=f"普通用户仅可修改客户端执行设置，禁止修改: {', '.join(forbidden)}",
            )
    try:
        result = agent_config_service.update_agent(workdir, project_id, agent_id, updates)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    # v2 (2026-12): 同创建接口：把只读文件系统/权限不足从通用 500 中拆出来，
    # 让网页端直接显示"项目配置目录不可写"而不是无信息量的 Internal Server Error。
    except OSError:
        logger.error("更新 agent 配置失败（配置目录不可写）: project=%s id=%s", project_id, agent_id, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"保存服务器配置失败：项目配置目录不可写（{workdir}/agents），请检查任务服务用户对该目录的写权限",
        ) from None
    except Exception:
        logger.error("更新 agent 配置失败: project=%s id=%s", project_id, agent_id, exc_info=True)
        raise HTTPException(status_code=500, detail="Internal Server Error") from None
    if result is None:
        raise HTTPException(status_code=404, detail=f"服务器不存在: {agent_id}")
    invalidate_agents_cache()
    return result


@router.delete("/{project_id}/{agent_id}", dependencies=[Depends(require_role("admin"))])
async def delete_agent_config(project_id: str, agent_id: str):
    workdir = _project_workdir_or_404(project_id)
    references = agent_config_service.find_agent_pipeline_references(workdir, agent_id)
    if references:
        raise HTTPException(
            status_code=409,
            detail=f"服务器仍被流水线引用，无法删除: {', '.join(references)}",
        )
    # v2 (2026-12): 删除也要写盘（列表文件重写或 unlink），只读目录同样会抛 OSError；
    # 与创建/更新保持一致的错误提示，避免前端只看到通用 500。
    try:
        deleted = agent_config_service.delete_agent(workdir, agent_id)
    except OSError:
        logger.error("删除 agent 配置失败（配置目录不可写）: project=%s id=%s", project_id, agent_id, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"删除服务器失败：项目配置目录不可写（{workdir}/agents），请检查任务服务用户对该目录的写权限",
        ) from None
    if not deleted:
        raise HTTPException(status_code=404, detail=f"服务器不存在: {agent_id}")
    invalidate_agents_cache()
    return {"message": "服务器已删除"}
