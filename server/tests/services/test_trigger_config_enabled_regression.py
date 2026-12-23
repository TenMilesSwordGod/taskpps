from __future__ import annotations

from unittest.mock import patch

import pytest

from taskpps.config import Settings, TriggerConfig
from taskpps.services.plugin_manager import PluginManager


@pytest.mark.asyncio
async def test_config_enabled_false_skips_and_true_without_db_row_starts(db_engine, tmp_project):
    settings = Settings(
        triggers=[
            TriggerConfig(type="cron", schedule="0 * * * *", pipeline="deploy.yaml", enabled=False),
            TriggerConfig(type="cron", schedule="*/5 * * * *", pipeline="deploy.yaml", enabled=True),
        ]
    )
    pm = PluginManager()
    with (
        patch("taskpps.services.plugin_manager.get_settings", return_value=settings),
        patch(
            "taskpps.services.plugin_manager.get_pipelines_dir",
            return_value=tmp_project / "pipelines",
        ),
    ):
        pm.start_triggers(callback=lambda x: None)
    try:
        assert pm.get("cron:0 * * * *:deploy.yaml") is None
        assert pm.get("cron:*/5 * * * *:deploy.yaml") is not None
        assert pm.get("cron:*/5 * * * *:deploy.yaml")._running is True
    finally:
        pm.stop_all()
