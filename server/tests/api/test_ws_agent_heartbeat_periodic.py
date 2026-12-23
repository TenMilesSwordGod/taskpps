from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import WebSocketDisconnect

from taskpps.api import ws_agent
from taskpps.services.agent_manager import AgentManager


@pytest.mark.asyncio
async def test_server_sends_heartbeat_requests_periodically(monkeypatch):
    """v2 (2026-12): 即使没有入站消息，服务端也应按间隔主动发 heartbeat_request。"""
    monkeypatch.setattr(ws_agent, "HEARTBEAT_INTERVAL", 0.01)
    monkeypatch.setattr(ws_agent, "HEARTBEAT_TIMEOUT", 5)

    manager = AgentManager()
    ws = AsyncMock()
    ws.accept = AsyncMock()
    ws.send_json = AsyncMock()
    ws.close = AsyncMock()
    ws.receive_json = AsyncMock(
        return_value={
            "type": "handshake_request",
            "data": {"agent_id": "agent-hb", "secret": "", "version": "1.0"},
        }
    )
    calls = 0

    async def receive():
        nonlocal calls
        calls += 1
        if calls > 6:
            raise WebSocketDisconnect()
        await asyncio.sleep(0.02)
        raise asyncio.TimeoutError()

    ws.receive_text = receive

    with patch("taskpps.api.ws_agent.AgentManager") as mock_mgr_cls:
        mock_mgr_cls.instance.return_value = manager
        await ws_agent.agent_websocket(ws)

    heartbeat_calls = [
        c for c in ws.send_json.call_args_list if c.args[0].get("type") == "heartbeat_request"
    ]
    assert len(heartbeat_calls) >= 2, "服务端应周期性发送 heartbeat_request"


@pytest.mark.asyncio
async def test_server_closes_when_heartbeat_unanswered(monkeypatch):
    monkeypatch.setattr(ws_agent, "HEARTBEAT_INTERVAL", 0.01)
    monkeypatch.setattr(ws_agent, "HEARTBEAT_TIMEOUT", 0.001)

    manager = AgentManager()
    ws = AsyncMock()
    ws.accept = AsyncMock()
    ws.send_json = AsyncMock()
    ws.close = AsyncMock()
    ws.receive_json = AsyncMock(
        return_value={
            "type": "handshake_request",
            "data": {"agent_id": "agent-dead", "secret": "", "version": "1.0"},
        }
    )

    async def receive():
        await asyncio.sleep(0.02)
        raise asyncio.TimeoutError()

    ws.receive_text = receive

    with patch("taskpps.api.ws_agent.AgentManager") as mock_mgr_cls:
        mock_mgr_cls.instance.return_value = manager
        await asyncio.wait_for(ws_agent.agent_websocket(ws), timeout=2)

    assert any(
        c.kwargs.get("code") == 4004 for c in ws.close.call_args_list
    ), "未应答心跳应按超时关闭连接"
