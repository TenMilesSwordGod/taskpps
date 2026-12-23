from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from taskpps.db.engine import get_session_factory
from taskpps.db.repository import TriggerRepository

logger = logging.getLogger("taskpps.triggers")


class TriggerScheduler:
    """把 triggers 表中的 cron 触发器接入真实调度。

    v2 (2026-12): 此前 /api/plugins/triggers/ 只写 DB，没有任何调度器读取，
    API 创建后永远不会触发运行。这里复用 CronTrigger，并在主事件循环上调用
    PipelineService.create_run。
    """

    def __init__(self):
        self._loop: asyncio.AbstractEventLoop | None = None
        self._triggers: dict[str, Any] = {}

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def load_from_db(self) -> None:
        if self._loop is None:
            return
        async with get_session_factory()() as session:
            triggers = await TriggerRepository(session).list_triggers()
        for trigger in triggers:
            self.add(trigger)

    def add(self, trigger: Any) -> None:
        trigger_id = getattr(trigger, "id", "")
        if not trigger_id or self._loop is None:
            return
        self.remove(trigger_id)
        if not getattr(trigger, "enabled", False):
            return
        trigger_type = getattr(trigger, "type", "")
        if hasattr(trigger_type, "value"):
            trigger_type = trigger_type.value
        if trigger_type != "cron":
            return
        raw_config = getattr(trigger, "config", "{}") or "{}"
        try:
            config = json.loads(raw_config) if isinstance(raw_config, str) else raw_config
        except (TypeError, json.JSONDecodeError):
            logger.warning("Invalid trigger config for trigger %s", trigger_id)
            return
        schedule = config.get("schedule") if isinstance(config, dict) else None
        if not schedule:
            logger.warning("Trigger %s has no schedule, skipped", trigger_id)
            return
        definition_id = getattr(trigger, "definition_id", "")
        project_id = getattr(trigger, "project_id", None)
        if not definition_id:
            logger.warning("Trigger %s has no definition_id, skipped", trigger_id)
            return
        from taskpps.services.cron_trigger import CronTrigger

        cron = CronTrigger(
            expression=schedule,
            pipeline_file=definition_id,
            callback=lambda _p, tid=trigger_id, did=definition_id, pid=project_id: self._fire(
                tid, did, pid
            ),
        )
        self._triggers[trigger_id] = cron
        cron.start()

    def _fire(self, trigger_id: str, definition_id: str, project_id: str | None) -> None:
        loop = self._loop
        if loop is None or not loop.is_running():
            return
        try:
            future = asyncio.run_coroutine_threadsafe(
                self._run_definition(definition_id, project_id), loop
            )

            def _report(fut):
                exc = fut.exception()
                if exc is not None:
                    logger.error("Trigger %s failed: %s", trigger_id, exc)

            future.add_done_callback(_report)
        except Exception:
            logger.exception("Failed to schedule trigger %s", trigger_id)

    async def _run_definition(self, definition_id: str, project_id: str | None) -> None:
        from taskpps.services.pipeline_service import PipelineService

        try:
            result = await PipelineService().create_run(
                definition_id=definition_id,
                params={},
                project_id=project_id,
                operator="cron",
            )
            logger.info("Trigger started run %s for definition %s", result.get("id"), definition_id)
        except Exception:
            logger.exception("Trigger failed to start definition %s", definition_id)

    def remove(self, trigger_id: str) -> None:
        cron = self._triggers.pop(trigger_id, None)
        if cron is not None:
            try:
                cron.stop()
            except Exception:
                logger.exception("Failed to stop trigger %s", trigger_id)

    def stop_all(self) -> None:
        for trigger_id in list(self._triggers.keys()):
            self.remove(trigger_id)


# 进程级单例：API 写操作与启动加载共用
trigger_scheduler = TriggerScheduler()


class TriggerService:
    async def create_trigger(
        self, type: str, config: dict[str, Any], definition_id: str, enabled: bool = True, project_id: str | None = None
    ):
        async with get_session_factory()() as session:
            repo = TriggerRepository(session)
            trigger = await repo.create_trigger(
                type=type,
                config=config,
                definition_id=definition_id,
                enabled=enabled,
                project_id=project_id,
            )
            try:
                trigger_scheduler.add(trigger)
            except Exception:
                logger.exception("Failed to schedule newly created trigger %s", trigger.id)
            return trigger

    async def list_triggers(self):
        async with get_session_factory()() as session:
            repo = TriggerRepository(session)
            triggers = await repo.list_triggers()
            return triggers

    async def delete_trigger(self, trigger_id: str) -> bool:
        async with get_session_factory()() as session:
            repo = TriggerRepository(session)
            deleted = await repo.delete_trigger(trigger_id)
        if deleted:
            trigger_scheduler.remove(trigger_id)
        return deleted
