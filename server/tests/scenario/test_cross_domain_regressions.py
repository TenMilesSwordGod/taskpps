"""跨 domain 组合场景回归测试（2026-12 审查补充）。

覆盖 loader / domain / engine / service 组合后的真实行为：
- 环境变量模板替换与 when 条件求值；
- 子流水线配置继承到 post 阶段；
- 并行策略与 DAG 校验的相互影响；
- 覆盖参数（params）校验与 legacy options/config 兼容；
- 重试与 post 阶段的状态/环境传递。
"""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from taskpps.domain.context import apply_overrides
from taskpps.domain.pipeline import ResolvedPipeline, ResolvedTask
from taskpps.engine.runner import PipelineRunner, _evaluate_when
from taskpps.executors.base import ExecutorResult
from taskpps.loaders.pipeline_loader import PipelineLoader
from taskpps.schemas.pipeline import PipelineConfig, PipelineYAML
from taskpps.services.pipeline_service import PipelineService


def tmp_log_path(tmp_path):
    log_path = tmp_path / "task.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    return log_path


def _write_pipeline(root, name: str, content: str):
    pipelines_dir = root / "pipelines"
    pipelines_dir.mkdir(parents=True, exist_ok=True)
    (pipelines_dir / name).write_text(content, encoding="utf-8")
    return pipelines_dir


class TestEnvSubstitutionAcrossScopes:
    def test_subpipeline_and_task_env_are_substituted_in_commands(self, tmp_path):
        """子流水线 config.env 与 task.env 都应参与 ${env.X} 替换（此前只剩顶层 env）。"""
        pdir = _write_pipeline(
            tmp_path,
            "p.yaml",
            "name: p\n"
            "config:\n"
            "  env:\n"
            "    TOP: top\n"
            "pipelines:\n"
            "  - name: s1\n"
            "    config:\n"
            "      env:\n"
            "        SUB: sub\n"
            "    tasks:\n"
            "      - name: t1\n"
            "        command: echo ${env.TOP}-${env.SUB}-${env.TASK}\n"
            "        env:\n"
            "          TASK: task\n",
        )
        spec = PipelineLoader(pdir).load("p.yaml")
        task = spec.pipelines[0].tasks[0]
        assert task.command == "echo top-sub-task"

    def test_legacy_options_env_is_substituted_in_tasks(self, tmp_path):
        """v1 旧格式 options.env 也应参与任务命令的模板替换。"""
        pdir = _write_pipeline(
            tmp_path,
            "legacy.yaml",
            "name: legacy\n"
            "options:\n"
            "  env:\n"
            "    V1: v1value\n"
            "tasks:\n"
            "  - name: t1\n"
            "    command: echo ${env.V1}\n"
            "    env:\n"
            "      T1: t1value\n"
            "  - name: t2\n"
            "    command: echo ${env.V1}-${env.T1}\n"
            "    env:\n"
            "      T1: t1value\n",
        )
        spec = PipelineLoader(pdir).load("legacy.yaml")
        assert spec.pipelines[0].tasks[0].command == "echo v1value"
        assert spec.pipelines[0].tasks[1].command == "echo v1value-t1value"

    def test_when_expression_is_not_substituted_and_runtime_env_skips(self, tmp_path):
        """when 表达式应保留到运行时求值；APP_ENV=production 时 staging 条件必须为假。"""
        pdir = _write_pipeline(
            tmp_path,
            "when.yaml",
            'name: when_test\n'
            'config:\n'
            '  env:\n'
            '    APP_ENV: production\n'
            'tasks:\n'
            '  - name: t1\n'
            '    command: echo hi\n'
            '    when: ${env.APP_ENV} == "staging"\n',
        )
        spec = PipelineLoader(pdir).load("when.yaml")
        task = spec.pipelines[0].tasks[0]
        assert task.when == '${env.APP_ENV} == "staging"'
        assert _evaluate_when(task.when, {"APP_ENV": "production"}) is False
        assert _evaluate_when(task.when, {"APP_ENV": "staging"}) is True


class TestSubPipelineConfigInheritance:
    def test_subpipeline_post_tasks_inherit_sub_config(self):
        """子流水线 post 任务应继承子流水线 config（env/timeout/retry），而非仅顶层。"""
        spec = PipelineYAML(
            name="top",
            config={"env": {"TOP": "t"}, "timeout": 10},
            pipelines=[
                {
                    "name": "s1",
                    "config": {"env": {"SUB": "s"}, "timeout": 77, "retry": 2},
                    "tasks": [{"name": "t1", "command": "echo ${env.SUB}"}],
                    "post": {
                        "always": [{"name": "p1", "command": "echo ${env.SUB}-${env.TOP}"}],
                    },
                }
            ],
        )
        resolved = ResolvedPipeline.from_yaml(spec)
        sub = resolved.subpipelines[0]
        post_task = sub.post.always[0]
        assert post_task.env == {"TOP": "t", "SUB": "s"}
        assert post_task.timeout == 77
        assert post_task.retry == 2


class TestDagValidationSideEffects:
    def test_parallel_tasks_keep_independent_after_service_validation(self):
        """允许搜索：create_run 的 DAG 校验不得给 parallel 子流水线的任务补隐式顺序依赖。"""
        spec = PipelineYAML(
            name="p",
            config={"execution_strategy": "parallel"},
            tasks=[
                {"name": "a", "command": "echo a"},
                {"name": "b", "command": "echo b"},
                {"name": "c", "command": "echo c"},
            ],
        )
        resolved = ResolvedPipeline.from_yaml(spec)
        sub = resolved.subpipelines[0]
        # 模拟 create_run 的校验路径（修复前这里默认 implicit_sequential=True）
        from taskpps.domain.dag import DAG

        DAG(sub.tasks, implicit_sequential=(sub.config.execution_strategy != "parallel")).topological_sort()
        assert all(t.depends_on == [] for t in sub.tasks)


class TestApplyOverridesValidation:
    @pytest.mark.parametrize(
        "path,value",
        [
            ('tasks["a"].name', "hacked"),
            ('tasks["a"].command', "echo hacked"),
            ('tasks["a"].depends_on', ["b"]),
            ("tasks.0.name", "hacked"),
        ],
    )
    def test_protected_task_fields_are_rejected(self, path, value):
        data = {
            "name": "p",
            "tasks": [{"name": "a", "command": "echo a"}],
        }
        with pytest.raises(ValueError):
            apply_overrides(data, {path: value})

    def test_legacy_options_pipeline_accepts_config_dotpath(self):
        """前端 ParamsForm 固定发送 config.* 覆盖；v1 options 流水线应映射到 options。"""
        data = {
            "name": "legacy",
            "options": {"timeout": 10, "env": {"K": "v"}},
            "tasks": [{"name": "a", "command": "echo a"}],
        }
        result = apply_overrides(data, {"config.timeout": 120, "config.env": {"K": "new"}})
        assert result["options"]["timeout"] == 120
        assert result["options"]["env"] == {"K": "new"}


@pytest.fixture
def mock_session_factory():
    """与 test_bug_160 相同的轻量 DB mock，足够驱动 runner 流程。"""
    mock_session = MagicMock()
    mock_cm = MagicMock()
    mock_cm.__aenter__ = AsyncMock(return_value=mock_session)
    mock_cm.__aexit__ = AsyncMock(return_value=None)
    mock_sf = MagicMock(return_value=mock_cm)
    with (
        patch("taskpps.engine.runner.get_session_factory", return_value=mock_sf),
        patch("taskpps.engine.runner.RunRepository", return_value=AsyncMock()),
        patch("taskpps.engine.runner.TaskRunRepository", return_value=AsyncMock()),
    ):
        yield


class TestNegativeRetryBoundary:
    @pytest.mark.asyncio
    async def test_negative_retry_still_executes_task_once(self, mock_session_factory):
        """retry 为负数时不能跳过任务并误报成功，应至少执行一次。"""
        task = ResolvedTask(name="t1", task_type="command", command="echo ok", retry=-1)
        pipeline = ResolvedPipeline(
            name="p", tasks=[task], options=PipelineConfig(retry=-1)
        )
        from taskpps.domain.context import ExecutionContext

        ctx = ExecutionContext(pipeline=pipeline, run_id="neg-retry")
        runner = PipelineRunner(run_id="neg-retry", pipeline=pipeline, context=ctx)
        runner._task_run_ids = {"p.t1": "tr1"}

        mock_executor = AsyncMock()
        mock_executor.execute.return_value = ExecutorResult(exit_code=0, stdout="ok")

        with (
            patch("taskpps.engine.runner.create_executor", return_value=mock_executor),
            patch("taskpps.engine.runner.get_logs_dir"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
        ):
            await runner.run()
        assert mock_executor.execute.call_count == 1


class TestPostPhaseStatus:
    @pytest.mark.asyncio
    async def test_pipeline_post_receives_failed_status(self, mock_session_factory, tmp_path):
        """pipeline post 任务环境变量 TASKPPS_PIPELINE_STATUS 应反映失败状态。"""
        from taskpps.domain.context import ExecutionContext
        from taskpps.domain.pipeline import ResolvedPostConfig

        bad = ResolvedTask(name="bad", task_type="command", command="exit 1")
        post_task = ResolvedTask(name="notify", task_type="command", command="echo notify")
        pipeline = ResolvedPipeline(
            name="p",
            tasks=[bad],
            options=PipelineConfig(on_failure="fail"),
        )
        pipeline.post = ResolvedPostConfig(on_fail=[post_task])
        ctx = ExecutionContext(pipeline=pipeline, run_id="post-status")
        runner = PipelineRunner(run_id="post-status", pipeline=pipeline, context=ctx)
        runner._task_run_ids = {"p.bad": "tr1"}
        runner._pipeline_id = "pid"
        runner._pipeline_version = "v1"

        seen_env = []

        async def fake_execute(command, env, log_path, timeout=None, cwd=None):
            seen_env.append(env)
            return ExecutorResult(exit_code=1 if command == "exit 1" else 0)

        mock_executor = AsyncMock()
        mock_executor.execute.side_effect = fake_execute

        with (
            patch("taskpps.engine.runner.create_executor", return_value=mock_executor),
            patch("taskpps.engine.runner.get_logs_dir"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
            patch("taskpps.engine.runner.get_logs_dir", return_value=tmp_path / "logs"),
            patch("taskpps.engine.runner.build_log_path", return_value=tmp_log_path(tmp_path)),
            patch("taskpps.engine.runner.build_pipeline_log_path", return_value=tmp_log_path(tmp_path)),
        ):
            await runner.run()

        post_envs = [e for e in seen_env if e.get("TASKPPS_PIPELINE_STATUS") is not None]
        assert post_envs, "post 任务应被执行"
        assert post_envs[-1]["TASKPPS_PIPELINE_STATUS"] == "failed"


class TestArtifactPathSafety:
    @pytest.mark.asyncio
    async def test_upload_rejects_path_traversal(self, tmp_project, db_engine):
        from taskpps.services.artifact_service import upload_artifacts

        with pytest.raises(ValueError):
            await upload_artifacts("run-safe", "task", [("../../escaped.txt", b"x")])
        with pytest.raises(ValueError):
            await upload_artifacts("run-safe", "../evil", [("ok.txt", b"x")])

    @pytest.mark.asyncio
    async def test_upload_same_path_is_idempotent(self, tmp_project, db_engine):
        from taskpps.services.artifact_service import upload_artifacts

        first = await upload_artifacts("run-dup", "task", [("a.txt", b"one")])
        second = await upload_artifacts("run-dup", "task", [("a.txt", b"two!")])
        assert first[0].path == second[0].path == "a.txt"
        assert second[0].size == 4

    def test_get_artifact_file_path_rejects_traversal(self, tmp_project):
        from taskpps.services.artifact_service import get_artifact_file_path

        assert get_artifact_file_path("run-safe", "../evil", "x.txt") is None
        assert get_artifact_file_path("run-safe", "task", "../../x.txt") is None


class TestLogTailHelper:
    def test_tail_huge_single_line_returns_line(self, tmp_path):
        from taskpps.api.runs import _tail_lines_from_file

        log = tmp_path / "task.log"
        log.write_text("A" * 5000, encoding="utf-8")
        assert _tail_lines_from_file(log, 1) == "A" * 5000

    def test_tail_returns_last_n_lines(self, tmp_path):
        from taskpps.api.runs import _tail_lines_from_file

        log = tmp_path / "task.log"
        log.write_text("l1\nl2\nl3\n", encoding="utf-8")
        assert _tail_lines_from_file(log, 2) == "l2\nl3"


class TestStepExecutorInfraFlag:
    @pytest.mark.asyncio
    async def test_run_commands_preserves_infra_flag(self, tmp_path):
        from taskpps.engine.step_executor import run_commands

        class FakeExecutor:
            async def execute(self, **kwargs):
                return ExecutorResult(exit_code=1, stderr="connection lost", is_infrastructure_failure=True)

        result = await run_commands(
            FakeExecutor(), ["false"], {}, tmp_path / "task.log", 10
        )
        assert result.success is False
        assert result.is_infrastructure_failure is True


class TestAgentDefaultTimeoutFromRunner:
    @pytest.mark.asyncio
    async def test_runner_passes_none_so_agent_default_timeout_applies(self, mock_session_factory, tmp_path):
        from taskpps.domain.context import ExecutionContext
        from taskpps.executors.agent_executor import AgentExecutor

        seen = []

        class CaptureAgentExecutor(AgentExecutor):
            async def execute(self, command, env, log_path, timeout=None, cwd=None):
                seen.append(timeout)
                return ExecutorResult(exit_code=0)

        task = ResolvedTask(name="t1", task_type="command", command="echo ok")
        pipeline = ResolvedPipeline(name="p", tasks=[task], options=PipelineConfig())
        ctx = ExecutionContext(pipeline=pipeline, run_id="agent-timeout")
        runner = PipelineRunner(run_id="agent-timeout", pipeline=pipeline, context=ctx)
        runner._task_run_ids = {"p.t1": "tr1"}
        with (
            patch(
                "taskpps.engine.runner.create_executor",
                return_value=CaptureAgentExecutor("agent-1", MagicMock()),
            ),
            patch("taskpps.engine.runner.get_logs_dir"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
        ):
            await runner.run()
        assert seen == [None]

    @pytest.mark.asyncio
    async def test_runner_passes_explicit_task_timeout(self, mock_session_factory, tmp_path):
        from taskpps.domain.context import ExecutionContext
        from taskpps.executors.agent_executor import AgentExecutor

        seen = []

        class CaptureAgentExecutor(AgentExecutor):
            async def execute(self, command, env, log_path, timeout=None, cwd=None):
                seen.append(timeout)
                return ExecutorResult(exit_code=0)

        task = ResolvedTask(name="t1", task_type="command", command="echo ok", timeout=42)
        pipeline = ResolvedPipeline(name="p", tasks=[task], options=PipelineConfig())
        ctx = ExecutionContext(pipeline=pipeline, run_id="agent-timeout-2")
        runner = PipelineRunner(run_id="agent-timeout-2", pipeline=pipeline, context=ctx)
        runner._task_run_ids = {"p.t1": "tr1"}
        with (
            patch(
                "taskpps.engine.runner.create_executor",
                return_value=CaptureAgentExecutor("agent-1", MagicMock()),
            ),
            patch("taskpps.engine.runner.get_logs_dir"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
        ):
            await runner.run()
        assert seen == [42]


class TestServiceParallelValidation:
    @pytest.mark.asyncio
    async def test_create_run_does_not_turn_parallel_tasks_sequential(
        self, client, db_engine, setup_project, tmp_project
    ):
        from tests.conftest import resolve_def_id

        pdir = tmp_project / "pipelines"
        pdir.mkdir(parents=True, exist_ok=True)
        (pdir / "parallel.yaml").write_text(
            "name: par\n"
            "config:\n"
            "  execution_strategy: parallel\n"
            "tasks:\n"
            "  - name: a\n"
            "    command: echo a\n"
            "  - name: b\n"
            "    command: echo b\n"
            "  - name: c\n"
            "    command: echo c\n",
            encoding="utf-8",
        )
        definition_id = await resolve_def_id(client, "parallel.yaml")

        captured = {}

        class FakeRunner:
            _task_run_ids = {}
            _pipeline_id = ""
            _pipeline_version = ""

            def __init__(self, run_id, pipeline, context):
                captured["pipeline"] = pipeline

            async def run(self):
                return None

        with patch("taskpps.services.pipeline_service.PipelineRunner", FakeRunner):
            await PipelineService().create_run(definition_id)

        tasks = captured["pipeline"].subpipelines[0].tasks
        assert [t.depends_on for t in tasks] == [[], [], []]


class TestRetryQualifiedTaskLookup:
    @pytest.mark.asyncio
    async def test_retry_uses_qualified_task_when_subpipelines_share_task_name(
        self, client, db_engine, setup_project, tmp_project
    ):
        from tests.conftest import resolve_def_id

        pdir = tmp_project / "pipelines"
        pdir.mkdir(parents=True, exist_ok=True)
        (pdir / "duplicate_names.yaml").write_text(
            "name: dup\n"
            "pipelines:\n"
            "  - name: sub1\n"
            "    tasks:\n"
            "      - name: build\n"
            "        command: echo first\n"
            "  - name: sub2\n"
            "    depends_on: [sub1]\n"
            "    tasks:\n"
            "      - name: build\n"
            "        command: echo second\n",
            encoding="utf-8",
        )
        definition_id = await resolve_def_id(client, "duplicate_names.yaml")

        class FakeRunner:
            _task_run_ids = {}
            _pipeline_id = ""
            _pipeline_version = ""

            def __init__(self, run_id, pipeline, context):
                pass

            async def run(self):
                return None

        class FakeRetryRunner:
            def __init__(self, **kwargs):
                pass

            async def retry_tasks(self, plan):
                return {}

        with (
            patch("taskpps.services.pipeline_service.PipelineRunner", FakeRunner),
            patch("taskpps.services.pipeline_service.RetryRunner", FakeRetryRunner),
            patch("taskpps.services.pipeline_service.get_active_retry_runner", return_value=None),
        ):
            run = await PipelineService().create_run(definition_id)
            result = await PipelineService().retry_run(
                run["id"], tasks=["sub2.build"]
            )
        assert result["retry_records"][0]["command"] == "echo second"


class TestRetryVersionSelection:
    @pytest.mark.asyncio
    async def test_selecting_v0_restores_original_task_and_run_status(self, db_engine, clean_db):
        from taskpps.db.engine import get_session_factory
        from taskpps.db.repository import RetryRecordRepository, RunRepository, TaskRunRepository
        from taskpps.models.run import RunStatus, TaskStatus

        async with get_session_factory()() as session:
            run = await RunRepository(session).create_run(pipeline_name="p")
            tr = await TaskRunRepository(session).create_task_run(
                run_id=run.id, task_name="sub.t1", task_type="command", log_path="orig.log"
            )
            await TaskRunRepository(session).update_task_status(
                tr.id, TaskStatus.FAILED, exit_code=1, error="boom", finished_at=datetime.now(timezone.utc)
            )
            retry = await RetryRecordRepository(session).create_retry_record(
                run_id=run.id,
                task_run_id=tr.id,
                task_name="sub.t1",
                subpipeline_name="sub",
                retry_version=1,
                command="echo ok",
                original_command="echo boom",
                log_path="retry.log",
            )
            await RetryRecordRepository(session).update_retry_status(
                retry.id, TaskStatus.SUCCESS, exit_code=0, finished_at=datetime.now(timezone.utc)
            )

        svc = PipelineService()
        await svc.select_retry_report(run.id, "sub.t1", retry.id)
        async with get_session_factory()() as session:
            tr_after = (await TaskRunRepository(session).list_task_runs(run.id))[0]
            assert tr_after.status == TaskStatus.SUCCESS
            assert tr_after.log_path == "retry.log"
            assert (await RunRepository(session).get_run(run.id)).status == RunStatus.SUCCESS

        await svc.select_retry_report(run.id, "sub.t1", None)
        async with get_session_factory()() as session:
            tr_v0 = (await TaskRunRepository(session).list_task_runs(run.id))[0]
            assert tr_v0.status == TaskStatus.FAILED
            assert tr_v0.exit_code == 1
            assert tr_v0.error == "boom"
            assert tr_v0.log_path == "orig.log"
            assert (await RunRepository(session).get_run(run.id)).status == RunStatus.FAILED

    @pytest.mark.asyncio
    async def test_selecting_failed_retry_updates_run_status(self, db_engine, clean_db):
        from taskpps.db.engine import get_session_factory
        from taskpps.db.repository import RetryRecordRepository, RunRepository, TaskRunRepository
        from taskpps.models.run import RunStatus, TaskStatus

        async with get_session_factory()() as session:
            run = await RunRepository(session).create_run(pipeline_name="p")
            await RunRepository(session).update_run_status(run.id, RunStatus.SUCCESS)
            tr = await TaskRunRepository(session).create_task_run(
                run_id=run.id, task_name="sub.t1", task_type="command", log_path="orig.log"
            )
            await TaskRunRepository(session).update_task_status(
                tr.id, TaskStatus.SUCCESS, exit_code=0, finished_at=datetime.now(timezone.utc)
            )
            retry = await RetryRecordRepository(session).create_retry_record(
                run_id=run.id,
                task_run_id=tr.id,
                task_name="sub.t1",
                subpipeline_name="sub",
                retry_version=1,
                command="exit 1",
                original_command="echo ok",
                log_path="retry.log",
            )
            await RetryRecordRepository(session).update_retry_status(
                retry.id, TaskStatus.FAILED, exit_code=1, error="nope", finished_at=datetime.now(timezone.utc)
            )

        await PipelineService().select_retry_report(run.id, "sub.t1", retry.id)
        async with get_session_factory()() as session:
            assert (await RunRepository(session).get_run(run.id)).status == RunStatus.FAILED

    @pytest.mark.asyncio
    async def test_selecting_retry_report_recomputes_run_error(self, db_engine, clean_db):
        """重试通过后清除旧失败原因；切回部分失败版本时重新聚合剩余失败任务。"""
        from taskpps.db.engine import get_session_factory
        from taskpps.db.repository import RetryRecordRepository, RunRepository, TaskRunRepository
        from taskpps.models.run import RunStatus, TaskStatus

        async with get_session_factory()() as session:
            run = await RunRepository(session).create_run(pipeline_name="p")
            await RunRepository(session).update_run_status(
                run.id,
                RunStatus.PARTIAL,
                error="SubPipeline 'sub' failed: sub.t1, sub.t2",
            )
            task_repo = TaskRunRepository(session)
            t1 = await task_repo.create_task_run(
                run_id=run.id, task_name="sub.t1", task_type="command", subpipeline_name="sub"
            )
            t2 = await task_repo.create_task_run(
                run_id=run.id, task_name="sub.t2", task_type="command", subpipeline_name="sub"
            )
            t3 = await task_repo.create_task_run(
                run_id=run.id, task_name="sub.t3", task_type="command", subpipeline_name="sub"
            )
            await task_repo.update_task_status(t1.id, TaskStatus.FAILED, exit_code=1, error="boom")
            await task_repo.update_task_status(t2.id, TaskStatus.FAILED, exit_code=1, error="boom")
            await task_repo.update_task_status(t3.id, TaskStatus.SUCCESS, exit_code=0)

            retry_repo = RetryRecordRepository(session)
            r1 = await retry_repo.create_retry_record(
                run_id=run.id,
                task_run_id=t1.id,
                task_name="sub.t1",
                subpipeline_name="sub",
                retry_version=1,
                command="echo ok",
                original_command="echo boom",
                log_path="retry1.log",
            )
            await retry_repo.update_retry_status(r1.id, TaskStatus.SUCCESS, exit_code=0)
            r2 = await retry_repo.create_retry_record(
                run_id=run.id,
                task_run_id=t2.id,
                task_name="sub.t2",
                subpipeline_name="sub",
                retry_version=1,
                command="echo ok",
                original_command="echo boom",
                log_path="retry2.log",
            )
            await retry_repo.update_retry_status(r2.id, TaskStatus.SUCCESS, exit_code=0)
            run_id = run.id
            r1_id = r1.id
            r2_id = r2.id

        svc = PipelineService()
        await svc.select_retry_report(run_id, "sub.t1", r1_id)
        async with get_session_factory()() as session:
            run_after_partial = await RunRepository(session).get_run(run_id)
            assert run_after_partial.status == RunStatus.PARTIAL
            # 只应剩下仍未通过的 sub.t2，已通过的 sub.t1 不能继续出现在失败原因里
            assert run_after_partial.error == "SubPipeline 'sub' failed: sub.t2"

        await svc.select_retry_report(run_id, "sub.t2", r2_id)
        async with get_session_factory()() as session:
            run_after_success = await RunRepository(session).get_run(run_id)
            assert run_after_success.status == RunStatus.SUCCESS
            assert run_after_success.error is None

        await svc.select_retry_report(run_id, "sub.t1", None)
        async with get_session_factory()() as session:
            run_after_revert = await RunRepository(session).get_run(run_id)
            assert run_after_revert.status == RunStatus.PARTIAL
            assert run_after_revert.error == "SubPipeline 'sub' failed: sub.t1"


class TestRetrySubresourceScoping:
    @pytest.mark.asyncio
    async def test_retry_record_is_scoped_to_run_id(self, db_engine, clean_db):
        from taskpps.db.engine import get_session_factory
        from taskpps.db.repository import RetryRecordRepository, RunRepository, TaskRunRepository

        async with get_session_factory()() as session:
            run_a = await RunRepository(session).create_run(pipeline_name="a")
            run_b = await RunRepository(session).create_run(pipeline_name="b")
            tr = await TaskRunRepository(session).create_task_run(
                run_id=run_a.id, task_name="sub.t1", task_type="command"
            )
            retry = await RetryRecordRepository(session).create_retry_record(
                run_id=run_a.id,
                task_run_id=tr.id,
                task_name="sub.t1",
                subpipeline_name="sub",
                retry_version=1,
                command="echo ok",
                original_command="echo ok",
                log_path="/tmp/x.log",
            )

        svc = PipelineService()
        assert await svc.get_retry_record(retry.id, run_id=run_b.id) is None
        assert await svc.get_retry_command(retry.id, run_id=run_b.id) is None
        with pytest.raises(ValueError):
            await svc.update_retry_command(retry.id, "echo hacked", run_id=run_b.id)


class TestLoaderToRunnerIntegration:
    @pytest.mark.asyncio
    async def test_loaded_pipeline_substitutes_env_before_execution(self, mock_session_factory, tmp_path):
        from taskpps.domain.context import ExecutionContext

        pdir = _write_pipeline(
            tmp_path,
            "env_e2e.yaml",
            "name: env_e2e\n"
            "config:\n"
            "  env:\n"
            "    TOP: top\n"
            "pipelines:\n"
            "  - name: s1\n"
            "    config:\n"
            "      env:\n"
            "        SUB: sub\n"
            "    tasks:\n"
            "      - name: t1\n"
            "        command: echo ${env.TOP}-${env.SUB}-${env.TASK}\n"
            "        env:\n"
            "          TASK: task\n",
        )
        spec = PipelineLoader(pdir).load("env_e2e.yaml")
        resolved = ResolvedPipeline.from_yaml(spec)
        ctx = ExecutionContext(pipeline=resolved, run_id="env-e2e")
        runner = PipelineRunner(run_id="env-e2e", pipeline=resolved, context=ctx)
        runner._task_run_ids = {"s1.t1": "tr1"}

        seen_commands = []

        class CaptureExecutor:
            async def execute(self, command, env, log_path, timeout=None, cwd=None):
                seen_commands.append(command)
                return ExecutorResult(exit_code=0)

        executor = CaptureExecutor()
        with (
            patch("taskpps.engine.runner.create_executor", return_value=executor),
            patch("taskpps.engine.runner.get_logs_dir", return_value=tmp_path / "logs"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
        ):
            await runner.run()
        assert seen_commands == ["echo top-sub-task"]

    @pytest.mark.asyncio
    async def test_loaded_when_false_skips_execution(self, mock_session_factory, tmp_path):
        from taskpps.domain.context import ExecutionContext

        pdir = _write_pipeline(
            tmp_path,
            "when_skip.yaml",
            'name: when_skip\n'
            'config:\n'
            '  env:\n'
            '    APP_ENV: production\n'
            'tasks:\n'
            '  - name: t1\n'
            '    command: echo should-not-run\n'
            '    when: ${env.APP_ENV} == "staging"\n',
        )
        spec = PipelineLoader(pdir).load("when_skip.yaml")
        resolved = ResolvedPipeline.from_yaml(spec)
        sub = resolved.subpipelines[0]
        task = sub.tasks[0]
        assert task.when == '${env.APP_ENV} == "staging"'

        ctx = ExecutionContext(pipeline=resolved, run_id="when-skip")
        runner = PipelineRunner(run_id="when-skip", pipeline=resolved, context=ctx)
        runner._task_run_ids = {f"{sub.name}.t1": "tr1"}
        mock_executor = AsyncMock()
        with (
            patch("taskpps.engine.runner.create_executor", return_value=mock_executor),
            patch("taskpps.engine.runner.get_logs_dir", return_value=tmp_path / "logs"),
            patch("taskpps.engine.runner.get_event_bus"),
            patch("taskpps.engine.runner.get_settings"),
        ):
            await runner.run()
        mock_executor.execute.assert_not_awaited()
