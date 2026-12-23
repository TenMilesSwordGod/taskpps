from __future__ import annotations

import asyncio
import json
import logging
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from taskpps.services.agent_manager import HEARTBEAT_INTERVAL, HEARTBEAT_TIMEOUT, AgentManager

logger = logging.getLogger(__name__)

router = APIRouter()


@router.websocket("/ws/agent")
async def agent_websocket(ws: WebSocket):
    await ws.accept()
    manager = AgentManager.instance()
    agent_id = None
    conn = None

    try:
        agent_id, conn = await manager.handle_connection(ws)

        # v2 (2026-12): 服务端按 HEARTBEAT_INTERVAL 周期性发 heartbeat_request，
        # 不再依赖“连续 45s 没收到任何消息”才发。旧实现下：
        # - Agent 持续输出日志时服务端一直在收消息，永远不发心跳请求；
        # - Agent 侧 ReadJSON 90s 读超时会把这些“只写不读”的空闲连接判定为断线并重连；
        # - 即使 Agent 静默，发送间隔也变成 90s，超过设计心跳超时。
        next_heartbeat_at = time.time()
        while True:
            now = time.time()
            if now >= next_heartbeat_at:
                if conn._heartbeat_sent_at > 0 and (now - conn._heartbeat_sent_at) > HEARTBEAT_TIMEOUT:
                    logger.warning(
                        "Agent '%s' heartbeat timeout (%.0fs), closing connection",
                        agent_id, now - conn._heartbeat_sent_at,
                    )
                    await ws.close(code=4004, reason="heartbeat timeout")
                    break
                try:
                    await conn.send_msg("heartbeat_request", {})
                    # 只在首次未应答时记录时间；未收到回复期间继续每 15s 重发请求，
                    # 但绝不能刷新 _heartbeat_sent_at，否则超时判断永远不成立。
                    if conn._heartbeat_sent_at <= 0:
                        conn._heartbeat_sent_at = now
                    next_heartbeat_at = now + HEARTBEAT_INTERVAL
                except Exception:
                    logger.warning("Agent '%s' heartbeat request send failed", agent_id)
                    break
            wait_timeout = max(0.05, next_heartbeat_at - time.time())
            try:
                raw = await asyncio.wait_for(ws.receive_text(), timeout=wait_timeout)
            except asyncio.TimeoutError:
                continue

            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue

            msg_type = data.get("type", "")
            payload = data.get("data", {})

            if msg_type == "heartbeat_response":
                conn.last_heartbeat = time.time()
                conn._heartbeat_sent_at = 0.0

            elif msg_type == "stdout_chunk" or msg_type == "stderr_chunk":
                conn.handle_output(payload.get("command_id", ""), payload.get("data", ""))

            elif msg_type == "exec_result":
                conn.resolve_pending(payload.get("command_id", ""), payload)

            elif msg_type == "complete_result":
                conn.handle_complete_result(payload.get("request_id", ""), payload)

    except WebSocketDisconnect:
        logger.info("Agent WebSocket disconnected")
    except Exception:
        logger.exception("Agent WebSocket error")
    finally:
        if agent_id:
            await manager.disconnect(agent_id, conn)
