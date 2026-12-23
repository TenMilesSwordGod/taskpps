from __future__ import annotations

import asyncio

import pytest

from taskpps.services.trigger_service import TriggerScheduler


class _Trigger:
    def __init__(self, trigger_id: str, enabled: bool = True, schedule: str = "0 * * * *"):
        self.id = trigger_id
        self.enabled = enabled
        self.type = "cron"
        self.definition_id = "def-1"
        self.project_id = None
        self.config = f'{{"schedule": "{schedule}"}}'


@pytest.mark.asyncio
async def test_scheduler_registers_enabled_and_skips_disabled():
    scheduler = TriggerScheduler()
    scheduler.bind_loop(asyncio.get_running_loop())
    scheduler.add(_Trigger("enabled"))
    scheduler.add(_Trigger("disabled", enabled=False))
    try:
        assert "enabled" in scheduler._triggers
        assert "disabled" not in scheduler._triggers
    finally:
        scheduler.stop_all()


@pytest.mark.asyncio
async def test_scheduler_without_loop_does_not_start_threads():
    scheduler = TriggerScheduler()
    scheduler.add(_Trigger("no-loop"))
    assert scheduler._triggers == {}
