"""Agent 端跨模块回归测试（2026-12 审查补充）。

覆盖：
- WebSocket 握手预共享密钥（PSK）校验；
- 全局并发信号量在 queue_timeout=0 时的快速路径；
- agent_secret 的 ${credential:...} 模板解析。
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from taskpps.services.agent_manager import AgentManager


def _mock_ws(handshake_data: dict):
    ws = AsyncMock()
    ws.accept = AsyncMock()
    ws.send_json = AsyncMock()
    ws.close = AsyncMock()
    ws.receive_json = AsyncMock(return_value={"type": "handshake_request", "data": handshake_data})
    return ws


def _write_agent(project_dir, filename: str, content: str):
    agents_dir = project_dir / "agents"
    agents_dir.mkdir(parents=True, exist_ok=True)
    (agents_dir / filename).write_text(content, encoding="utf-8")


class TestHandshakeSecret:
    @pytest.mark.asyncio
    async def test_rejects_wrong_secret_when_configured(self, tmp_project, db_engine):
        _write_agent(
            tmp_project,
            "secure.yaml",
            "id: secure-agent\n"
            "name: secure\n"
            "host: 127.0.0.1\n"
            "port: 22\n"
            "agent_secret: top-secret\n",
        )
        manager = AgentManager()
        ws = _mock_ws(
            {
                "agent_id": "secure-agent",
                "secret": "wrong-secret",
                "version": "1.0.0",
                "hostname": "h",
                "agent_pid": 1,
            }
        )
        with pytest.raises(ValueError):
            await manager.handle_connection(ws)
        ws.close.assert_awaited_once()
        assert manager.get_connection("secure-agent") is None

    @pytest.mark.asyncio
    async def test_accepts_matching_secret(self, tmp_project, db_engine):
        _write_agent(
            tmp_project,
            "secure.yaml",
            "id: secure-agent\nhost: 127.0.0.1\nport: 22\nagent_secret: top-secret\n",
        )
        manager = AgentManager()
        ws = _mock_ws(
            {
                "agent_id": "secure-agent",
                "secret": "top-secret",
                "version": "1.0.0",
                "hostname": "h",
                "agent_pid": 1,
            }
        )
        agent_id, conn = await manager.handle_connection(ws)
        assert agent_id == "secure-agent"
        assert conn is manager.get_connection("secure-agent")

    @pytest.mark.asyncio
    async def test_allows_agent_without_configured_secret(self, tmp_project, db_engine):
        manager = AgentManager()
        ws = _mock_ws(
            {
                "agent_id": "unconfigured-agent",
                "secret": "anything",
                "version": "1.0.0",
                "hostname": "h",
                "agent_pid": 1,
            }
        )
        agent_id, _ = await manager.handle_connection(ws)
        assert agent_id == "unconfigured-agent"

    @pytest.mark.asyncio
    async def test_accepts_resolved_credential_reference_secret(self, tmp_project, db_engine):
        _write_agent(
            tmp_project,
            "secure.yaml",
            "id: secure-agent\nhost: 127.0.0.1\nport: 22\n"
            "agent_secret: ${credential:agent-cred.token}\n",
        )
        creds_dir = tmp_project / "credentials"
        creds_dir.mkdir(parents=True, exist_ok=True)
        (creds_dir / "agent-cred.yaml").write_text("token: resolved-secret\n", encoding="utf-8")

        manager = AgentManager()
        ws = _mock_ws(
            {
                "agent_id": "secure-agent",
                "secret": "resolved-secret",
                "version": "1.0.0",
                "hostname": "h",
                "agent_pid": 1,
            }
        )
        agent_id, _ = await manager.handle_connection(ws)
        assert agent_id == "secure-agent"


class TestGlobalConcurrencyZeroTimeout:
    @pytest.mark.asyncio
    async def test_zero_timeout_succeeds_when_slot_available(self):
        """queue_timeout=0（不等待）时，有空槽必须立即成功，而不是必然 TimeoutError。"""
        manager = AgentManager()
        manager.configure_global_max_concurrent(1)
        await manager.acquire_global(timeout=0)
        manager.release_global()

    @pytest.mark.asyncio
    async def test_zero_timeout_fails_when_full(self):
        manager = AgentManager()
        manager.configure_global_max_concurrent(1)
        await manager.acquire_global(timeout=0)
        try:
            with pytest.raises(TimeoutError):
                await manager.acquire_global(timeout=0)
        finally:
            manager.release_global()


class TestBootstrapSecretResolution:
    def test_credential_reference_is_resolved(self, tmp_project):
        from taskpps.loaders.agent_loader import AgentLoader
        from taskpps.services.agent_bootstrap import _resolve_agent_secret

        agents_dir = tmp_project / "agents"
        agents_dir.mkdir(parents=True, exist_ok=True)
        creds_dir = tmp_project / "credentials"
        creds_dir.mkdir(parents=True, exist_ok=True)
        (creds_dir / "agent-cred.yaml").write_text("token: bootstrap-secret\n", encoding="utf-8")

        loader = AgentLoader(base_dir=agents_dir)
        resolved = _resolve_agent_secret({"agent_secret": "${credential:agent-cred.token}"}, loader)
        assert resolved == "bootstrap-secret"


class TestAgentExecutorCancelAndSlots:
    @pytest.mark.asyncio
    async def test_cancel_while_queued_releases_global_and_cleans_pending(self, tmp_path):
        import asyncio
        import time

        from taskpps.executors.agent_executor import AgentExecutor
        from taskpps.services.agent_manager import AgentConnection

        manager = AgentManager()
        manager.configure_global_max_concurrent(1)
        ws = AsyncMock()
        conn = AgentConnection("agent-1", ws, _manager=manager)
        conn.last_heartbeat = time.time()
        manager._connections["agent-1"] = conn

        # 先占满 per-agent 槽位，让 execute 卡在 acquire_agent 排队
        await manager.acquire_agent("agent-1", 1, 0)
        executor = AgentExecutor(
            "agent-1", manager, {"max_parallel": 1, "queue_timeout": 30}
        )
        task = asyncio.create_task(
            executor.execute(
                command="echo hi", env={}, log_path=tmp_path / "task.log"
            )
        )
        # 等到 global 槽位已被占用（进入排队）
        for _ in range(50):
            if manager._global_semaphore is not None and manager._global_semaphore._value == 0:
                break
            await asyncio.sleep(0.01)
        assert manager._global_semaphore._value == 0

        await executor.cancel()
        result = await asyncio.wait_for(task, timeout=3)
        assert result.exit_code == -1
        # global 槽位必须归还
        assert manager._global_semaphore._value == 1
        # pending 记录必须清理
        assert "cmd" not in str(conn._pending_commands)
        assert conn._pending_commands == {}
        manager.release_agent("agent-1")

    @pytest.mark.asyncio
    async def test_max_parallel_zero_does_not_keyerror(self):
        manager = AgentManager()
        await manager.acquire_agent("agent-1", 0, 0)
        manager.release_agent("agent-1")
