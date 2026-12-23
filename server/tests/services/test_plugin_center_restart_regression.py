from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest

from taskpps.services.plugin_center import PluginCenter, PluginInfo


@pytest.mark.asyncio
async def test_restart_does_not_reset_restart_count_or_duplicate_hooks(tmp_path):
    pc = PluginCenter(tmp_path)
    proc = AsyncMock()
    info = PluginInfo(
        name="notifier",
        type="hook",
        version="1.0.0",
        hooks=["on_pipeline_end"],
        binary_path=None,
    )
    with patch.object(pc, "_monitor_process", new=AsyncMock(return_value=None)):
        pc._register(info, proc)
        pc._restart_counts["notifier"] = 2
        # 模拟崩溃后重新注册
        pc._register(info, proc)
        # 计数不能被重置为 0
        assert pc._restart_counts["notifier"] == 2
        # hook 不能重复注册
        assert pc._hook_map["on_pipeline_end"] == ["notifier"]
        for task in pc._monitor_tasks.values():
            task.cancel()
        await __import__("asyncio").gather(*pc._monitor_tasks.values(), return_exceptions=True)


@pytest.mark.asyncio
async def test_shutdown_blocks_restart(tmp_path):
    pc = PluginCenter(tmp_path)
    pc._shutting_down = True
    await pc._load_plugin(tmp_path / "whatever")
    assert pc._plugins == {}
