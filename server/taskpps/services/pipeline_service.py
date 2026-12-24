from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from taskpps.config import (
    build_log_path,
    build_pipeline_log_path,
    build_retry_log_path,
    compute_pipeline_id,
    compute_pipeline_version,
    get_logs_dir,
    get_pipelines_dir,
    get_project_workdir_by_id,
)
from taskpps.db.engine import get_session_factory
from taskpps.db.repository import (
    ArtifactRepository,
    ProjectRepository,
    RetryRecordRepository,
    RunRepository,
    TaskRunRepository,
)
from taskpps.domain.context import ExecutionContext, apply_overrides
from taskpps.domain.dag import DAG, DAGCycleError
from taskpps.domain.pipeline import ResolvedPipeline, ResolvedTask
from taskpps.engine.retry_runner import RetryRunner, get_active_retry_runner
from taskpps.engine.runner import PipelineRunner
from taskpps.i18n import t
from taskpps.loaders.pipeline_loader import (
    PipelineLoader,
    extract_top_env,
    resolve_task_env_vars,
    substitute_env_vars,
)
from taskpps.naming import generate_display_name

logger = logging.getLogger("taskpps.services.pipeline_service")
from taskpps.models.run import RunStatus, TaskRun, TaskStatus
from taskpps.schemas.pipeline import PipelineYAML
from taskpps.schemas.run import DependencyNode


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


async def _resolve_operator_nicknames(
    session: Any, usernames: set[str]
) -> dict[str, str]:
    """批量将触发运行的 username 映射为展示用 nickname。

    设计决策：JWT 仅携带 sub(username) 不携带 nickname，故读 runs 时按需
    查 users 表做映射；一次性批量查询避免 N+1。传入空集合直接返回空 dict。
    """
    if not usernames:
        return {}
    from sqlalchemy import select

    from taskpps.models.user import User

    result = await session.execute(
        select(User.username, User.nickname).where(User.username.in_(usernames))
    )
    return {row[0]: row[1] for row in result.fetchall()}


def _compute_duration_ms(
    started_at: datetime | None,
    finished_at: datetime | None,
    server_now: datetime | None = None,
) -> int | None:
    """计算耗时（毫秒），避免前端使用本地 Date.now() 时受浏览器时钟偏差影响。

    已开始但未结束时使用服务端当前时间；未开始则返回 None。
    """
    if started_at is None:
        return None
    start = _ensure_utc(started_at)
    if start is None:
        return None
    end = _ensure_utc(finished_at) or server_now or datetime.now(timezone.utc)
    return max(0, int((end - start).total_seconds() * 1000))


def _summarize_failed_tasks(task_runs: list[TaskRun]) -> str | None:
    """按子流水线汇总当前仍失败的任务，用于重试版本切换后重算 run.error。

    为什么不在切换版本后保留旧 run.error：
    - run.error 是流水线结束时写入的一次性快照；重试通过并自动/手动选中新版本后，
      任务状态已变成成功，但旧失败原因仍会留在 run.error 中，前端状态徽章的
      悬浮提示会继续显示已解决的失败。
    - 仍处于 partial/failed 时也不能保留旧摘要：旧摘要可能包含已经重试通过的
      任务名，必须按当前任务状态重新聚合，保证失败原因与任务树一致。
    """
    failed_by_subpipeline: dict[str, list[str]] = {}
    for task in task_runs:
        if task.status != TaskStatus.FAILED:
            continue
        sub_name = task.subpipeline_name or "pipeline"
        failed_by_subpipeline.setdefault(sub_name, []).append(task.task_name)
    if not failed_by_subpipeline:
        return None
    return "; ".join(
        f"SubPipeline '{sub_name}' failed: {', '.join(task_names)}"
        for sub_name, task_names in failed_by_subpipeline.items()
    )


async def _resolve_project_name(project_id: str | None) -> str | None:
    """根据 project_id 查找项目名称，名称为空时用 workdir 最后一段路径作为回退。"""
    if project_id is None:
        return None
    async with get_session_factory()() as session:
        project = await ProjectRepository(session).get_project(project_id)
    if project is None:
        return None
    if project.name:
        return project.name
    # 名称为空时用 workdir 最后一段路径
    return Path(project.workdir).name or None


async def _batch_resolve_project_names(project_ids: set[str | None]) -> dict[str | None, str | None]:
    """批量解析 project_id -> project_name 映射，避免 N+1 查询。"""
    ids_to_query = {pid for pid in project_ids if pid is not None}
    if not ids_to_query:
        return {None: None}

    result: dict[str | None, str | None] = {None: None}
    async with get_session_factory()() as session:
        repo = ProjectRepository(session)
        for pid in ids_to_query:
            project = await repo.get_project(pid)
            if project is None:
                result[pid] = None
            elif project.name:
                result[pid] = project.name
            else:
                result[pid] = Path(project.workdir).name or None
    return result


def _extract_env_overrides(params: dict[str, Any]) -> dict[str, str]:
    """从 override params 中提取所有环境变量（支持 nested 和 dot-path 两种格式）"""
    result: dict[str, str] = {}
    # 1) nested: params["config"]["env"]
    nested_config = params.get("config")
    if isinstance(nested_config, dict):
        env = nested_config.get("env")
        if isinstance(env, dict):
            result.update(env)
    # 2) dot-path: params["config.env"]
    dotpath_env = params.get("config.env")
    if isinstance(dotpath_env, dict):
        result.update(dotpath_env)
    # 3) task-level env: params['tasks["name"].env']
    for key, val in params.items():
        if isinstance(val, dict) and key.startswith('tasks["') and key.endswith('"].env'):
            result.update(val)
    return result


class PipelineService:
    # Per-pipeline asyncio.Lock to make the max_concurrent_runs check and run
    # creation atomic within a single event loop. The dict is class-level
    # so it is shared across PipelineService instances within one process.
    # NOTE: with gunicorn's multi-worker setup, this only protects against
    # concurrent calls handled by the same worker. Cross-worker safety
    # relies on a single-writer-per-pipeline pattern at the DB layer; that
    # constraint is enforced by SQLite's BEGIN IMMEDIATE behavior in the
    # underlying session when status is updated to 'running' on the runner.
    _pipeline_locks: dict[str, asyncio.Lock] = {}

    def __init__(self):
        self.loader = PipelineLoader()

    @classmethod
    def _get_pipeline_lock(cls, pipeline_id: str) -> asyncio.Lock:
        lock = cls._pipeline_locks.get(pipeline_id)
        if lock is None:
            lock = asyncio.Lock()
            cls._pipeline_locks[pipeline_id] = lock
        return lock

    # Phase 2 (2026-07): definition_id 替代 pipeline_file 文件路径
    # create_run 通过 UUID 查 pipeline_definitions 获取 file_path，再走 loader.load
    async def create_run(
        self,
        definition_id: str,
        params: dict[str, Any] | None = None,
        project_id: str | None = None,
        operator: str | None = None,
    ) -> dict:
        from taskpps.db.repository import PipelineDefinitionRepository

        async with get_session_factory()() as session:
            def_repo = PipelineDefinitionRepository(session)
            d = await def_repo.get(definition_id)
            if d is None:
                raise ValueError(f"Definition not found: {definition_id}")
            # v2 (2026-12): 禁止用任意 project_id 覆盖 definition 所属项目——否则会加载
            # 另一个项目的同名 pipeline 文件，run 历史/definition 关联全部错位。
            if project_id is not None and d.project_id and project_id != d.project_id:
                raise ValueError(
                    f"Project mismatch: definition {definition_id} belongs to project {d.project_id}"
                )
            pipeline_file = d.file_path
            project_id = project_id or d.project_id

        try:
            # v2 (2026-12): 这里只传运行参数 env。此前把 settings.env 也拷进 loader_env，
            # 导致全局 settings.env 覆盖流水线 config.env（与文档约定优先级相反），
            # 并且会让 resolve_task_env_vars 把它误认为最高优先级的运行参数。
            # settings.env / os.environ 由 loader 的变量解析按更低优先级兜底。
            loader_env: dict[str, str] = {}
            if params:
                config_env = _extract_env_overrides(params)
                if config_env:
                    loader_env.update(config_env)

            # Phase 2 (2026-07): 项目必须已注册，不存在的项目直接报错
            project_workdir = get_project_workdir_by_id(project_id)
            if not project_workdir:
                raise ValueError(f"Project not found: {project_id}")

            loader = PipelineLoader(base_dir=get_pipelines_dir(project_workdir))
            spec = loader.load(pipeline_file, loader_env, project_workdir=project_workdir)
        except FileNotFoundError as e:
            raise ValueError(str(e)) from e
        except Exception as e:
            raise ValueError(t("Failed to load pipeline: {error}", error=str(e))) from e

        if params:
            pipeline_data = spec.model_dump()
            try:
                overridden = apply_overrides(pipeline_data, params)
                spec = PipelineYAML(**overridden)
            except Exception as e:
                raise ValueError(t("Failed to apply overrides: {error}", error=str(e))) from e

        resolved = ResolvedPipeline.from_yaml(spec, pipeline_file=pipeline_file)

        for sub in resolved.subpipelines:
            try:
                # v2 (2026-12): 校验时必须使用与运行器一致的隐式顺序策略。
                # DAG(implicit_sequential=True) 会直接改写 task.depends_on，若 parallel
                # 子流水线也走默认值，校验阶段就会把无 depends_on 的任务串成链，
                # 真正执行时并行策略失效。
                dag = DAG(sub.tasks, implicit_sequential=(sub.config.execution_strategy != "parallel"))
                dag.topological_sort()
            except (DAGCycleError, ValueError) as e:
                raise ValueError(t("SubPipeline '{name}': {error}", name=sub.name, error=str(e))) from e

        pipeline_id = compute_pipeline_id(pipeline_file)
        pipeline_version = compute_pipeline_version(
            pipeline_file,
            pipelines_dir=get_pipelines_dir(project_workdir) if project_workdir else None,
        )

        async with self._get_pipeline_lock(pipeline_id):
            return await self._create_run_locked(
                resolved=resolved,
                pipeline_file=pipeline_file,
                definition_id=definition_id,
                params=params,
                pipeline_id=pipeline_id,
                pipeline_version=pipeline_version,
                project_id=project_id,
                project_workdir=str(project_workdir) if project_workdir else None,
                operator=operator,
            )

    async def _create_run_locked(
        self,
        *,
        resolved: ResolvedPipeline,
        pipeline_file: str,
        definition_id: str,
        params: dict[str, Any] | None,
        pipeline_id: str,
        pipeline_version: str,
        project_id: str | None = None,
        project_workdir: str | None = None,
        operator: str | None = None,
    ) -> dict:
        # The caller is expected to hold PipelineService._get_pipeline_lock(pipeline_id).
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)

            # Enforce max_concurrent_runs (atomic with run creation under the per-pipeline lock)
            max_concurrent_runs = resolved.top_config.max_concurrent_runs
            if max_concurrent_runs is not None and max_concurrent_runs > 0:
                active_count = await run_repo.count_runs(pipeline_id=pipeline_id, status="running")
                active_count += await run_repo.count_runs(pipeline_id=pipeline_id, status="pending")
                if active_count >= max_concurrent_runs:
                    raise ValueError(
                        t(
                            "Cannot start pipeline: max_concurrent_runs={max} reached ({active} active runs)",
                            max=max_concurrent_runs,
                            active=active_count,
                        )
                    )

            last_run = await run_repo.get_last_run_by_pipeline(pipeline_id)
            version_changed = (
                last_run is not None
                and last_run.pipeline_version != ""
                and last_run.pipeline_version != pipeline_version
            )

            display_name = generate_display_name()

            run = await run_repo.create_run(
                pipeline_name=resolved.name,
                pipeline_file=pipeline_file,
                pipeline_id=pipeline_id,
                pipeline_version=pipeline_version,
                params=params,
                project_id=project_id,
                display_name=display_name,
                definition_id=definition_id,
                operator=operator,
            )

            task_run_ids = {}

            for sub in resolved.subpipelines:
                for task in sub.tasks:
                    qualified_name = f"{sub.name}.{task.name}"
                    log_path = build_log_path(pipeline_id, pipeline_version, run.id, qualified_name)
                    task_run = await task_repo.create_task_run(
                        run_id=run.id,
                        task_name=qualified_name,
                        task_type=task.task_type,
                        subpipeline_name=sub.name,
                        log_path=str(log_path),
                    )
                    task_run_ids[qualified_name] = task_run.id

        # v2 (2026-09): 修复 issue #210 — 原实现在此先算 src 再被下方覆盖，但旧算法用进程 CWD
        # 解析相对 file_path 后再 relative_to(pipelines_dir)，生产环境 CWD==项目根目录时
        # 对任意相对路径恒抛 ValueError（'test/test.yaml' is not in the subpath of ...），
        # 且此时 run 已入库，留下永久 pending 的孤儿运行记录。
        # 相对路径直接用 pipelines_dir 拼接即可；绝对路径拼接时 Path 语义会自动覆盖左侧。
        pipelines_dir = get_pipelines_dir(Path(project_workdir) if project_workdir else None)
        p = Path(pipeline_file)
        if len(p.parts) > 0 and p.parts[0] == pipelines_dir.name:
            p = Path(*p.parts[1:])
        src = pipelines_dir / p
        raw_yaml = ""
        if src.exists():
            raw_yaml = src.read_text(encoding="utf-8")
        await self._save_pipeline_snapshot(run.id, raw_yaml)

        context = ExecutionContext(
            pipeline=resolved,
            run_id=run.id,
            env=_extract_env_overrides(params) if params else {},
            project_workdir=project_workdir,
        )

        runner = PipelineRunner(run_id=run.id, pipeline=resolved, context=context)
        runner._task_run_ids = task_run_ids
        runner._pipeline_id = pipeline_id
        runner._pipeline_version = pipeline_version

        from taskpps.engine.runner import _active_runs

        _active_runs[run.id] = runner

        asyncio_task = asyncio.create_task(runner.run())
        asyncio_task.add_done_callback(self._handle_run_error)

        return {
            "id": run.id,
            "pipeline_name": run.pipeline_name,
            "pipeline_id": pipeline_id,
            "pipeline_version": pipeline_version,
            "version_changed": version_changed,
            "status": run.status,
            "display_name": display_name,
            # 前端触发成功后要跳到被触发流水线自己的详情页；运行历史页的触发弹窗没有项目上下文，
            # 必须由创建接口把目标坐标带回来，避免再发一次查询或猜 project_id。
            "project_id": project_id,
            "definition_id": definition_id,
        }

    @staticmethod
    async def _save_pipeline_snapshot(run_id: str, raw_yaml: str) -> None:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            await run_repo.update_snapshot(run_id, raw_yaml)

    @staticmethod
    def _write_cancel_signal(pipeline_id: str, pipeline_version: str, run_id: str) -> None:
        logs_dir = get_logs_dir()
        v = pipeline_version or "unknown"
        signal_dir = logs_dir / pipeline_id / f"v_{v}" / "builds" / run_id
        signal_dir.mkdir(parents=True, exist_ok=True)
        (signal_dir / ".cancel-requested").touch()

    @staticmethod
    def _handle_run_error(task: asyncio.Task):
        try:
            task.result()
        except asyncio.CancelledError:
            import logging

            logging.getLogger("taskpps").info(t("Pipeline run was cancelled"))
        except Exception as e:
            import logging

            logging.getLogger("taskpps").error(t("Pipeline run failed unexpectedly: {error}", error=str(e)))

    async def get_run(self, run_id: str) -> dict | None:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)

            run = await run_repo.get_run(run_id)
            if run is None:
                return None

            tasks = await task_repo.list_task_runs(run_id)

            params = {}
            if isinstance(run.params, str):
                with contextlib.suppress(json.JSONDecodeError, TypeError):
                    params = json.loads(run.params)
            elif isinstance(run.params, dict):
                params = run.params

            console_log_path = ""
            if run.pipeline_id and run.pipeline_version:
                console_log_path = str(build_pipeline_log_path(run.pipeline_id, run.pipeline_version, run.id))

            project_name = await _resolve_project_name(getattr(run, "project_id", None))
            server_now = datetime.now(timezone.utc)

            # 解析触发人展示名（nickname）；operator 为空表示历史/系统触发
            operator = getattr(run, "operator", None)
            operator_map = await _resolve_operator_nicknames(session, {operator} if operator else set())

            return {
                "id": run.id,
                "pipeline_name": run.pipeline_name,
                "pipeline_file": run.pipeline_file,
                "pipeline_id": run.pipeline_id,
                "pipeline_version": run.pipeline_version,
                "project_id": getattr(run, "project_id", None),
                "project_name": project_name,
                "display_name": getattr(run, "display_name", ""),
                "status": run.status,
                "operator": operator,
                "operator_nickname": operator_map.get(operator) if operator else None,
                "error": getattr(run, "error", None),
                "params": params,
                "console_log_path": console_log_path,
                "started_at": _ensure_utc(run.started_at),
                "finished_at": _ensure_utc(run.finished_at),
                "created_at": _ensure_utc(run.created_at),
                "duration_ms": _compute_duration_ms(run.started_at, run.finished_at, server_now),
                "tasks": [
                    {
                        "id": t.id,
                        "run_id": t.run_id,
                        "task_name": t.task_name,
                        "subpipeline_name": t.subpipeline_name,
                        "task_type": t.task_type,
                        "status": t.status,
                        "exit_code": t.exit_code,
                        "error": getattr(t, "error", None),
                        "log_path": t.log_path,
                        "started_at": _ensure_utc(t.started_at),
                        "finished_at": _ensure_utc(t.finished_at),
                        "created_at": _ensure_utc(t.created_at),
                        "duration_ms": _compute_duration_ms(t.started_at, t.finished_at, server_now),
                    }
                    for t in tasks
                ],
                "task_summary": {},
            }

    async def list_runs(
        self,
        pipeline: str | None = None,
        status: str | None = None,
        project_id: str | None = None,
        definition_id: str | None = None,
        active: bool | None = None,
        limit: int = 50,
        offset: int = 0,
        search: str | None = None,
        created_after: datetime | None = None,
        created_before: datetime | None = None,
    ) -> dict:
        # 服务端分页：列表查询和总数统计必须使用同一组筛选条件，否则分页器总数会失真
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            runs = await run_repo.list_runs(
                pipeline=pipeline,
                status=status,
                project_id=project_id,
                definition_id=definition_id,
                active=active,
                limit=limit,
                offset=offset,
                search=search,
                created_after=created_after,
                created_before=created_before,
            )

            # 批量获取任务状态摘要（一条聚合 SQL，避免 N+1 查询）
            run_ids = [r.id for r in runs]
            task_summaries = await run_repo.get_task_summaries(run_ids)

            # 批量解析 project_name（避免 N+1 查询）
            project_ids = {getattr(r, "project_id", None) for r in runs}
            project_name_map = await _batch_resolve_project_names(project_ids)

            # 批量解析触发人展示名（避免 N+1 查询）
            operators = {getattr(r, "operator", None) for r in runs} - {None}
            operator_nickname_map = await _resolve_operator_nicknames(session, operators)

            server_now = datetime.now(timezone.utc)
            items = []
            for run in runs:
                params = {}
                if isinstance(run.params, str):
                    with contextlib.suppress(json.JSONDecodeError, TypeError):
                        params = json.loads(run.params)
                elif isinstance(run.params, dict):
                    params = run.params

                console_log_path = ""
                if run.pipeline_id and run.pipeline_version:
                    console_log_path = str(build_pipeline_log_path(run.pipeline_id, run.pipeline_version, run.id))

                project_name = project_name_map.get(getattr(run, "project_id", None))

                items.append(
                    {
                        "id": run.id,
                        "pipeline_name": run.pipeline_name,
                        "pipeline_file": run.pipeline_file,
                        "pipeline_id": run.pipeline_id,
                        "pipeline_version": run.pipeline_version,
                        "project_id": getattr(run, "project_id", None),
                        "project_name": project_name,
                        "display_name": getattr(run, "display_name", ""),
                        "status": run.status,
                        "operator": getattr(run, "operator", None),
                        "operator_nickname": operator_nickname_map.get(getattr(run, "operator", None)),
                        "error": getattr(run, "error", None),
                        "params": params,
                        "console_log_path": console_log_path,
                        "started_at": _ensure_utc(run.started_at),
                        "finished_at": _ensure_utc(run.finished_at),
                        "created_at": _ensure_utc(run.created_at),
                        "duration_ms": _compute_duration_ms(run.started_at, run.finished_at, server_now),
                        "tasks": [],
                        "task_summary": task_summaries.get(run.id, {}),
                    }
                )
            total = await run_repo.count_runs(
                pipeline=pipeline,
                status=status,
                project_id=project_id,
                definition_id=definition_id,
                active=active,
                search=search,
                created_after=created_after,
                created_before=created_before,
            )
            return {"items": items, "total": total}

    async def get_run_filter_options(self) -> dict:
        """返回历史运行中出现过的项目与流水线，供运行历史筛选下拉使用。

        为什么单独提供接口：列表改为服务端分页后，前端只持有当前页数据，
        再从列表结果推导筛选项会丢失历史项目/流水线。
        """
        async with get_session_factory()() as session:
            pairs = await RunRepository(session).list_distinct_project_pipelines()

        project_ids = {pid for pid, _pipeline_name in pairs}
        project_name_map = await _batch_resolve_project_names(project_ids)

        grouped: dict[str | None, set[str]] = {}
        for project_id, pipeline_name in pairs:
            grouped.setdefault(project_id, set())
            if pipeline_name:
                grouped[project_id].add(pipeline_name)

        projects = [
            {
                "project_id": project_id,
                "project_name": project_name_map.get(project_id),
                "pipelines": sorted(pipeline_names),
            }
            for project_id, pipeline_names in grouped.items()
        ]
        # 默认项目（project_id 为空）排在最后，其余按展示名稳定排序
        projects.sort(
            key=lambda item: (
                item["project_id"] is None,
                (item["project_name"] or item["project_id"] or "").lower(),
            )
        )
        return {"projects": projects}

    async def get_run_stats(self, pipeline: str | None = None, project_id: str | None = None) -> dict:
        from taskpps.models.run import RunStatus

        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            status_counts = await run_repo.count_runs_by_status(pipeline=pipeline, project_id=project_id)
            total = sum(status_counts.values())
            return {
                "total": total,
                **{s.value: status_counts.get(s.value, 0) for s in RunStatus},
            }

    async def cancel_run(self, run_id: str) -> bool:
        from taskpps.engine.runner import get_active_runner

        runner = get_active_runner(run_id)
        if runner:
            await runner.cancel()
            return True

        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)

            run = await run_repo.get_run(run_id)
            if run is None:
                return False

            if run.status in ("pending", "running"):
                # 写入跨 Worker 取消信号文件，让其他 Worker 上的 runner 能检测到
                self._write_cancel_signal(run.pipeline_id, run.pipeline_version, run_id)

                # 不设置 finished_at — 让 runner 在实际终止时设置真实结束时间
                await run_repo.update_run_status(run_id, "cancelled")
                await task_repo.cancel_pending_tasks(run_id)
                return True

            return False

    async def cancel_retry_run(self, run_id: str) -> bool:
        """取消正在进行的重试运行（RetryRunner）。"""
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            if await run_repo.get_run(run_id) is None:
                return False

        runner = get_active_retry_runner(run_id)
        if runner is None:
            return False

        await runner.cancel()
        return True

    async def delete_run(self, run_id: str) -> bool:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)
            retry_repo = RetryRecordRepository(session)
            artifact_repo = ArtifactRepository(session)

            target = await run_repo.get_run(run_id)
            if not target:
                return False

            self._delete_run_logs(target)
            self._delete_run_artifact_files(run_id)
            await retry_repo.delete_retries_for_run(run_id)
            await artifact_repo.delete_artifacts_for_run(run_id)
            await task_repo.delete_tasks_for_run(run_id)
            deleted = await run_repo.delete_run_by_id(run_id)
            return deleted > 0

    async def clean_runs(self, older_than: int | None = None, keep: int | None = None, force: bool = False) -> dict:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)
            retry_repo = RetryRecordRepository(session)
            artifact_repo = ArtifactRepository(session)

            deleted_logs = 0

            async def _delete_related(run) -> None:
                nonlocal deleted_logs
                deleted_logs += self._delete_run_logs(run)
                self._delete_run_artifact_files(run.id)
                await retry_repo.delete_retries_for_run(run.id)
                await artifact_repo.delete_artifacts_for_run(run.id)
                await task_repo.delete_tasks_for_run(run.id)

            if force:
                runs = await run_repo.list_runs(limit=10000)
                for run in runs:
                    await _delete_related(run)
                deleted_runs = await run_repo.delete_all_runs()
            elif older_than:
                cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=older_than)
                runs = await run_repo.list_runs(limit=10000)
                for run in runs:
                    if run.created_at and run.created_at < cutoff:
                        await _delete_related(run)
                deleted_runs = await run_repo.delete_runs_older_than(older_than)
            elif keep is not None:
                # v2 (2026-12): keep=0 是合法参数（清空全部），旧代码 `elif keep:`
                # 把 0 当 False 直接返回 0 删除，且即使删除也不会清理关联数据。
                runs = await run_repo.list_runs(limit=10000)
                to_delete = runs if keep == 0 else runs[keep:]
                for run in to_delete:
                    await _delete_related(run)
                deleted_runs = await run_repo.delete_runs_keep(keep)
            else:
                return {"deleted_runs": 0, "deleted_logs": 0}

            return {"deleted_runs": deleted_runs, "deleted_logs": deleted_logs}

    def _delete_run_logs(self, run) -> int:
        logs_dir = get_logs_dir()
        count = 0

        if run.pipeline_version:
            run_dir = logs_dir / run.pipeline_id / f"v_{run.pipeline_version}" / "builds" / run.id
        else:
            log_rel_dir = Path(run.pipeline_file).with_suffix("") if run.pipeline_file else Path("unknown")
            run_dir = logs_dir / log_rel_dir / run.id

        if run_dir.exists():
            for item in run_dir.iterdir():
                if item.is_dir():
                    log_file = item / "task.log"
                    if log_file.exists():
                        count += 1
            shutil.rmtree(run_dir, ignore_errors=True)
        return count

    def _delete_run_artifact_files(self, run_id: str) -> None:
        """删除该 run 的 artifact 磁盘目录（logs/artifacts/<run_id>）。"""
        artifact_dir = get_logs_dir() / "artifacts" / run_id
        if artifact_dir.exists():
            shutil.rmtree(artifact_dir, ignore_errors=True)

    async def retry_run(
        self,
        run_id: str,
        tasks: list[str] | None = None,
        subpipeline: str | None = None,
        include_upstream: bool = False,
        command_overrides: dict[str, str] | None = None,
        cwd_overrides: dict[str, str] | None = None,
        retry_execution_strategy: str = "parallel",
    ) -> dict:
        command_overrides = command_overrides or {}
        cwd_overrides = cwd_overrides or {}
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)
            retry_repo = RetryRecordRepository(session)

            run = await run_repo.get_run(run_id)
            if run is None:
                raise ValueError("Run not found")
            if run.status == RunStatus.RUNNING:
                raise ValueError(t("Run is still running, cannot retry"))

            if tasks and subpipeline:
                raise ValueError("Cannot specify both tasks and subpipeline")

            # v2 (2026-07): 提取 run_params 和 project_workdir 用于 substitute_env_vars，
            # 使重试时快照中的模板变量能被解析
            run_params = json.loads(run.params) if isinstance(run.params, str) else (run.params or {})
            # v2 (2026-12): run 模型没有 project_workdir 字段，按 project_id 查询项目目录，
            # 否则多项目场景下重试/变量解析会读默认项目的 credentials/agents。
            project_workdir = await self._resolve_run_project_workdir(run)
            resolved = self._load_resolved_pipeline(
                run,
                env=_extract_env_overrides(run_params),
                project_workdir=Path(project_workdir) if project_workdir else None,
            )
            if resolved is None:
                if not run.pipeline_id:
                    raise ValueError(t("Run has no pipeline snapshot, retry is not available"))
                raise ValueError(
                    t("Pipeline snapshot not found, retry is not available. The snapshot may have been cleaned up.")
                )

            task_targets: list[str] = []
            if tasks:
                task_targets = tasks
            elif subpipeline:
                sub_obj = resolved.get_subpipeline_by_name(subpipeline)
                if sub_obj is None:
                    raise ValueError(f"SubPipeline '{subpipeline}' not found")
                task_targets = [f"{subpipeline}.{t.name}" for t in sub_obj.tasks]
            else:
                raise ValueError("Must specify either tasks or subpipeline")

            if include_upstream:
                qualified_tasks = self._build_qualified_tasks_with_subpipeline_deps(resolved)
                dag = DAG(qualified_tasks, implicit_sequential=False)
                upstream_set: set[str] = set()
                for t_name in task_targets:
                    upstream_set |= dag.get_dependencies(t_name)
                for t_name in task_targets:
                    upstream_set.discard(t_name)
                task_targets = list(upstream_set) + task_targets
                task_levels = dag.get_execution_levels()
                task_targets.sort(key=lambda n: next((i for i, lev in enumerate(task_levels) if n in lev), 999))

            # 校验 overrides 只作用于本次重试的目标任务（fail fast，避免改错任务被静默忽略）
            unknown_override_tasks = (set(command_overrides) | set(cwd_overrides)) - set(task_targets)
            if unknown_override_tasks:
                raise ValueError(
                    t(
                        "Override task(s) not among retry targets: {tasks}",
                        tasks=", ".join(sorted(unknown_override_tasks)),
                    )
                )

            all_task_runs = await task_repo.list_task_runs(run_id)
            task_run_map = {tr.task_name: tr for tr in all_task_runs}

            for t_name in task_targets:
                if t_name not in task_run_map:
                    raise ValueError(f"Task '{t_name}' not found in run")

                # 对于 cancelled 状态的 run，跳过已成功的 task
                if run.status == RunStatus.CANCELLED and task_run_map[t_name].status == TaskStatus.SUCCESS:
                    continue

                existing = await retry_repo.list_retries_by_task(run_id, t_name)
                pending = [r for r in existing if r.status == TaskStatus.PENDING or r.status == TaskStatus.RUNNING]
                if pending:
                    raise ValueError(t("Task has a retry already in progress"))

                # invoke/plugin 任务没有可编辑的 shell 命令，override 不支持时快速失败
                task_obj = self._find_qualified_task(resolved, t_name)
                if task_obj is not None:
                    if t_name in command_overrides and task_obj.task_type in ("invoke", "plugin"):
                        raise ValueError(
                            t(
                                "Command override is not supported for task type '{type}'",
                                type=task_obj.task_type,
                            )
                        )
                    if t_name in cwd_overrides and task_obj.task_type == "invoke":
                        raise ValueError(
                            t(
                                "Working directory override is not supported for task type '{type}'",
                                type=task_obj.task_type,
                            )
                        )

            context = ExecutionContext(
                pipeline=resolved,
                run_id=run_id,
                env=_extract_env_overrides(run_params),
                project_workdir=project_workdir,
            )

            retry_records = []
            for t_name in task_targets:
                # 对于 cancelled 状态的 run，跳过已成功的 task
                if run.status == RunStatus.CANCELLED and task_run_map[t_name].status == TaskStatus.SUCCESS:
                    continue

                tr = task_run_map[t_name]
                task_obj = self._find_qualified_task(resolved, t_name)

                # 记录展示/执行用的默认命令与 cwd（command/commands/steps 统一成可读文本），
                # 再应用用户在重试弹窗中的覆盖值；original_command 保留未编辑前的默认值
                env_dict = context.get_task_env(task_obj) if task_obj else {}
                default_cmd = self._task_display_command(task_obj, env_dict) if task_obj else ""
                resolved_cmd = command_overrides.get(t_name, default_cmd)
                default_cwd = self._task_cwd(task_obj, context, env_dict) if task_obj else ""
                task_cwd = cwd_overrides.get(t_name, default_cwd)

                retry_version = await retry_repo.get_next_retry_version(run_id, t_name)
                log_path = build_retry_log_path(
                    run.pipeline_id,
                    run.pipeline_version,
                    run_id,
                    t_name,
                    retry_version,
                )

                record = await retry_repo.create_retry_record(
                    run_id=run_id,
                    task_run_id=tr.id,
                    task_name=t_name,
                    subpipeline_name=tr.subpipeline_name,
                    retry_version=retry_version,
                    command=resolved_cmd,
                    original_command=default_cmd,
                    cwd=task_cwd,
                    log_path=str(log_path),
                )
                retry_records.append(record)

        max_concurrent_runs = resolved.top_config.max_concurrent_runs
        runner = RetryRunner(
            run_id=run_id,
            pipeline=resolved,
            context=context,
            max_parallel=max_concurrent_runs,
            execution_strategy=retry_execution_strategy,
        )

        task_plan = [
            {
                "name": r.task_name,
                "command": r.command,
                "cwd": r.cwd,
                # 标记命令是否来自用户编辑：是则 RetryRunner 把整段文本作为一条命令执行，
                # 不再按原 commands/steps 分段（保证“所见即所跑”）
                "command_override": r.task_name in command_overrides,
                "retry_record_id": r.id,
                "log_path": r.log_path,
            }
            for r in retry_records
        ]

        # Issue #98: 重试在后台执行，API 立即返回，避免前端按钮一直转圈
        async def _run_and_finalize():
            await runner.retry_tasks(task_plan)
            async with get_session_factory()() as session:
                retry_repo = RetryRecordRepository(session)
                for r in retry_records:
                    record = await retry_repo.get_retry_record(r.id)
                    if record and record.status == TaskStatus.SUCCESS:
                        await self._auto_select_latest_retry(session, run_id, r.task_name)

        _retry_task = asyncio.create_task(_run_and_finalize())

        return {
            "run_id": run_id,
            "retry_records": [
                {
                    "id": r.id,
                    "task_name": r.task_name,
                    "retry_version": r.retry_version,
                    "status": r.status.value if hasattr(r.status, "value") else r.status,
                    "command": r.command,
                    "cwd": r.cwd,
                    "log_path": r.log_path,
                }
                for r in retry_records
            ],
        }

    async def _auto_select_latest_retry(self, session, run_id: str, task_name: str) -> None:
        from taskpps.db.repository import RetryRecordRepository, TaskRunRepository

        retry_repo = RetryRecordRepository(session)
        task_repo = TaskRunRepository(session)

        records = await retry_repo.list_retries_by_task(run_id, task_name)
        if not records:
            return

        latest = max(records, key=lambda r: r.retry_version)
        if latest.status != TaskStatus.SUCCESS:
            return
        await self._select_retry_report_internal(session, run_id, task_name, latest.id)

    async def _select_retry_report_internal(
        self,
        session,
        run_id: str,
        task_name: str,
        selected_retry_id: str | None,
    ) -> dict:
        from taskpps.db.repository import RetryRecordRepository, RunRepository, TaskRunRepository

        retry_repo = RetryRecordRepository(session)
        run_repo = RunRepository(session)
        task_repo = TaskRunRepository(session)

        # selected_retry_id=None 表示选择 v0（原始版本）
        if selected_retry_id is not None:
            selected = await retry_repo.get_retry_record(selected_retry_id)
            if selected is None:
                raise ValueError(t("Retry record not found"))
            if selected.task_name != task_name or selected.run_id != run_id:
                raise ValueError("Retry record does not match task/run")

        task_runs = await task_repo.list_task_runs(run_id)
        tr = next((t for t in task_runs if t.task_name == task_name), None)
        if tr is None:
            raise ValueError(f"Task run '{task_name}' not found")

        tr.selected_retry_id = selected_retry_id
        if selected_retry_id is not None:
            # 首次选择重试版本前，把当前（v0 原始）状态快照下来，切回 v0 时用于恢复
            if tr.original_status is None:
                tr.original_status = tr.status
                tr.original_exit_code = tr.exit_code
                tr.original_error = tr.error
                tr.original_log_path = tr.log_path
                tr.original_started_at = tr.started_at
                tr.original_finished_at = tr.finished_at
            # Issue #99: 将选中重试版本的执行结果同步到 task run，
            # 确保左侧任务树状态、退出码、错误和日志路径都反映最终版本。
            tr.status = selected.status
            tr.exit_code = selected.exit_code
            tr.error = selected.error
            tr.log_path = selected.log_path
            tr.started_at = selected.started_at
            tr.finished_at = selected.finished_at
        elif tr.original_status is not None:
            # v2 (2026-12): selected_retry_id=None 表示选回 v0；旧实现只改了
            # selected_retry_id 而不恢复状态，v0 永远显示最近一次重试结果。
            tr.status = tr.original_status
            tr.exit_code = tr.original_exit_code
            tr.error = tr.original_error
            tr.log_path = tr.original_log_path
            tr.started_at = tr.original_started_at
            tr.finished_at = tr.original_finished_at
        session.add(tr)
        await session.commit()

        all_tr = await task_repo.list_task_runs(run_id)
        run = await run_repo.get_run(run_id)
        if run:
            # v2 (2026-12): 选择报告版本后重算 run 状态；旧实现只在全成功时改 SUCCESS，
            # 选中失败重试后 run 仍显示 success。仅当所有任务已终态时重算。
            terminal = all(t.status not in (TaskStatus.PENDING, TaskStatus.RUNNING) for t in all_tr)
            if terminal and all_tr:
                if all(t.status in (TaskStatus.SUCCESS, TaskStatus.SKIPPED) for t in all_tr):
                    new_status = RunStatus.SUCCESS
                elif any(t.status in (TaskStatus.SUCCESS, TaskStatus.SKIPPED) for t in all_tr):
                    new_status = RunStatus.PARTIAL
                elif all(t.status == TaskStatus.CANCELLED for t in all_tr) and run.status == RunStatus.CANCELLED:
                    new_status = RunStatus.CANCELLED
                else:
                    new_status = RunStatus.FAILED
                # v2 (2026-12-23): 失败原因必须与重算后的任务状态同步更新。
                # 全部成功时清空旧错误；partial/failed 时按当前失败任务重新聚合，
                # 避免已重试通过的任务仍出现在状态徽章提示与失败原因横幅中。
                # 取消状态保持原错误（可能有取消前遗留信息，非本次重试切换的核心场景）。
                if new_status == RunStatus.SUCCESS:
                    new_error: str | None = None
                elif new_status in (RunStatus.FAILED, RunStatus.PARTIAL):
                    new_error = _summarize_failed_tasks(list(all_tr)) or run.error
                else:
                    new_error = run.error
                if run.status != new_status or run.error != new_error:
                    run.status = new_status
                    run.error = new_error
                    session.add(run)
                    await session.commit()

        ver_label = selected.retry_version if selected_retry_id and selected else 0
        logger.info(t("Selected retry report for '{task}': version {ver}", task=task_name, ver=ver_label))
        return {"task_name": task_name, "selected_retry_id": selected_retry_id}

    async def select_retry_report(self, run_id: str, task_name: str, selected_retry_id: str | None) -> dict:
        async with get_session_factory()() as session:
            return await self._select_retry_report_internal(session, run_id, task_name, selected_retry_id)

    async def batch_select_retry_report(self, run_id: str, selections: dict[str, str]) -> dict:
        async with get_session_factory()() as session:
            for task_name, retry_id in selections.items():
                await self._select_retry_report_internal(session, run_id, task_name, retry_id)
            return {"selected": selections}

    async def get_retry_versions(self, run_id: str) -> dict:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            retry_repo = RetryRecordRepository(session)
            task_repo = TaskRunRepository(session)

            records = await retry_repo.list_retries_by_run(run_id)
            task_runs = await task_repo.list_task_runs(run_id)
            run = await run_repo.get_run(run_id)

        # v0（首次执行）的 command/cwd 不在 task_runs 表内，从运行时快照解析
        v0_meta = (
            self._resolve_v0_task_meta(run, await self._resolve_run_project_workdir(run))
            if run
            else {}
        )

        # 构建原始 TaskRun 的 v0 条目
        task_run_map: dict[str, TaskRun] = {tr.task_name: tr for tr in task_runs}

        grouped: dict[str, list[dict]] = {}
        for task_name, tr in task_run_map.items():
            if task_name not in grouped:
                grouped[task_name] = []
            # 原始执行作为 v0
            v0_command, v0_cwd = v0_meta.get(task_name, ("", ""))
            # v2 (2026-12): 若当前显示的是某次重试版本，v0 条目仍应使用原始快照字段
            if tr.original_status is not None:
                v0_status = tr.original_status
                v0_exit_code = tr.original_exit_code
                v0_error = tr.original_error
                v0_log_path = tr.original_log_path
                v0_started_at = tr.original_started_at
                v0_finished_at = tr.original_finished_at
            else:
                v0_status = tr.status
                v0_exit_code = tr.exit_code
                v0_error = tr.error
                v0_log_path = tr.log_path
                v0_started_at = tr.started_at
                v0_finished_at = tr.finished_at
            grouped[task_name].append(
                {
                    "id": tr.id,
                    "run_id": tr.run_id,
                    "task_run_id": tr.id,
                    "task_name": tr.task_name,
                    "subpipeline_name": tr.subpipeline_name,
                    "retry_version": 0,
                    "status": v0_status.value if hasattr(v0_status, "value") else v0_status,
                    "command": v0_command,
                    "original_command": v0_command,
                    "cwd": v0_cwd,
                    "log_path": v0_log_path,
                    "exit_code": v0_exit_code,
                    "error": v0_error,
                    "started_at": _ensure_utc(v0_started_at),
                    "finished_at": _ensure_utc(v0_finished_at),
                    "created_at": _ensure_utc(tr.created_at),
                }
            )

        for r in records:
            task_name = r.task_name
            if task_name not in grouped:
                grouped[task_name] = []
            grouped[task_name].append(
                {
                    "id": r.id,
                    "run_id": r.run_id,
                    "task_run_id": r.task_run_id,
                    "task_name": r.task_name,
                    "subpipeline_name": r.subpipeline_name,
                    "retry_version": r.retry_version,
                    "status": r.status.value if hasattr(r.status, "value") else r.status,
                    "command": r.command,
                    "original_command": r.original_command,
                    "cwd": r.cwd,
                    "log_path": r.log_path,
                    "exit_code": r.exit_code,
                    "error": r.error,
                    "started_at": _ensure_utc(r.started_at),
                    "finished_at": _ensure_utc(r.finished_at),
                    "created_at": _ensure_utc(r.created_at),
                }
            )

        selected: dict[str, str | None] = {}
        for tr in task_runs:
            selected[tr.task_name] = tr.selected_retry_id

        return {"task_retries": grouped, "selected": selected}

    async def get_retry_record(self, retry_id: str, run_id: str | None = None) -> dict | None:
        async with get_session_factory()() as session:
            retry_repo = RetryRecordRepository(session)
            r = await retry_repo.get_retry_record(retry_id)
            if r is None:
                return None
            # v2 (2026-12): retry 子资源必须校验属于 URL 中的 run，防止跨 run 读取
            if run_id is not None and r.run_id != run_id:
                return None
            return {
                "id": r.id,
                "run_id": r.run_id,
                "task_run_id": r.task_run_id,
                "task_name": r.task_name,
                "subpipeline_name": r.subpipeline_name,
                "retry_version": r.retry_version,
                "status": r.status.value if hasattr(r.status, "value") else r.status,
                "command": r.command,
                "original_command": r.original_command,
                "cwd": r.cwd,
                "log_path": r.log_path,
                "exit_code": r.exit_code,
                "error": r.error,
                "started_at": _ensure_utc(r.started_at),
                "finished_at": _ensure_utc(r.finished_at),
                "created_at": _ensure_utc(r.created_at),
            }

    async def get_retry_command(self, retry_id: str, run_id: str | None = None) -> dict | None:
        async with get_session_factory()() as session:
            retry_repo = RetryRecordRepository(session)
            r = await retry_repo.get_retry_record(retry_id)
            if r is None:
                return None
            if run_id is not None and r.run_id != run_id:
                return None

            resolved_cmd = r.command or r.original_command
            return {
                "retry_id": r.id,
                "task_name": r.task_name,
                "original_command": r.original_command,
                "resolved_command": resolved_cmd,
                "variables": {},
                "editable": r.status == TaskStatus.PENDING,
                "status": r.status.value if hasattr(r.status, "value") else r.status,
            }

    async def update_retry_command(self, retry_id: str, command: str, run_id: str | None = None) -> dict:
        async with get_session_factory()() as session:
            retry_repo = RetryRecordRepository(session)
            r = await retry_repo.get_retry_record(retry_id)
            if r is None:
                raise ValueError(t("Retry record not found"))
            if run_id is not None and r.run_id != run_id:
                raise ValueError(t("Retry record not found"))
            if r.status != TaskStatus.PENDING:
                raise ValueError(t("Retry command can only be edited when pending"))
            await retry_repo.update_retry_command(retry_id, command)
            return {"retry_id": retry_id, "command": command}

    async def get_dependency_tree(self, run_id: str, task_name: str) -> dict:
        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            run = await run_repo.get_run(run_id)
            if run is None:
                raise ValueError("Run not found")

        resolved = self._load_resolved_pipeline(
            run, project_workdir=await self._resolve_run_project_workdir(run)
        )
        if resolved is None:
            if not run.pipeline_id:
                raise ValueError(t("Run has no pipeline snapshot, retry is not available"))
            raise ValueError(
                t("Pipeline snapshot not found, retry is not available. The snapshot may have been cleaned up.")
            )

        parts = task_name.split(".", 1)
        sub_name = parts[0] if len(parts) > 1 else ""
        task_short = parts[1] if len(parts) > 1 else parts[0]

        qualified_tasks = self._build_qualified_tasks_with_subpipeline_deps(resolved)
        dag = DAG(qualified_tasks, implicit_sequential=False)
        deps = dag.get_dependencies(task_name)
        levels = dag.get_execution_levels()

        tree = []
        for level_idx, level in enumerate(levels):
            for t_name in level:
                if t_name == task_name or t_name in deps:
                    is_upstream = t_name in deps
                    tree.append(
                        DependencyNode(
                            name=t_name,
                            depends_on=list(dag.reverse_adjacency.get(t_name, [])),
                            level=level_idx,
                            upstream_of_target=is_upstream,
                            mandatory_if_upstream=is_upstream,
                        )
                    )

        return {
            "target": task_name,
            "subpipeline": sub_name,
            "tree": [n.model_dump() for n in tree],
        }

    def _load_resolved_pipeline(
        self,
        run,
        *,
        env: dict[str, str] | None = None,
        project_workdir: Path | None = None,
    ) -> ResolvedPipeline | None:
        """加载 pipeline 定义用于重试。从 DB snapshot_content 读取执行时保存的快照。

        v2 (2026-07): 增加 substitute_env_vars 调用，使快照中的 ${env.X}/${credential:X.Y}/${agent:X.Y}
        模板在重试路径也被解析。此前仅 PipelineLoader.load() 会做替换，重试路径遗漏了这一步。
        v2 (2026-09): 全局替换后再补一轮「按任务」替换（subpipeline config.env + task.env），
        与快照展示路径 api/runs.py::_resolve_snapshot_vars 完全一致。原实现只做全局替换，
        当 env 值自身再引用别的 env（如 EXEC_CMD="python3 a.py -v ip:${env.testip}"）时，
        子流水线/任务级 env 不参与替换，重试会把 ${env.EXEC_CMD} 甚至内层 ${env.testip} 原样执行。
        """
        import yaml

        if project_workdir is not None and not isinstance(project_workdir, Path):
            # 防御：调用方可能传 project_id 查出的 str 路径
            project_workdir = Path(project_workdir)
        snapshot_content = getattr(run, "snapshot_content", None)
        if not snapshot_content:
            logger.error("Run %s has no snapshot_content in DB", run.id)
            return None

        try:
            data = yaml.safe_load(snapshot_content)
            if data is None:
                logger.error("Pipeline snapshot is empty for run %s", run.id)
                return None

            # 运行参数传入的 env（优先级最高）必须与合并后的替换用 env 分开保存：
            # resolve_task_env_vars 内部会按 config.env < sub config.env < task.env < 运行参数
            # 重新组装任务级 env，若把 config.env 混进去会破坏这个优先级。
            run_env = env or {}
            # 提取 pipeline 自身的 config.env，合并到 env 中
            # 与 PipelineLoader.load() 保持一致：config.env 可在命令中通过 ${env.X} 引用
            config_env = extract_top_env(data)
            if isinstance(config_env, dict) and config_env:
                merged = dict(config_env)
                merged.update(run_env)
            else:
                merged = dict(run_env)

            data = substitute_env_vars(data, merged, project_workdir)
            data = resolve_task_env_vars(data, run_env, project_workdir)

            spec = PipelineYAML(**data)
            return ResolvedPipeline.from_yaml(spec, pipeline_file=run.pipeline_file)
        except Exception:
            import traceback

            logger.error("Failed to parse pipeline snapshot for run %s: %s", run.id, traceback.format_exc())
            return None

    @staticmethod
    async def _resolve_run_project_workdir(run) -> str | None:
        """按 run.project_id 查询项目 workdir（无 project_id/项目不存在返回 None）。"""
        project_id = getattr(run, "project_id", None)
        if not project_id:
            return None
        async with get_session_factory()() as session:
            project = await ProjectRepository(session).get_project(project_id)
        return project.workdir if project else None

    def _resolve_v0_task_meta(self, run, project_workdir: str | None = None) -> dict[str, tuple[str, str]]:
        """解析 v0（首次执行）各任务的展示命令与 cwd，格式：{限定任务名: (command, cwd)}。

        设计决策：task_runs 表不存 command/cwd，v0 的这两个值只能从运行时快照解析，
        以便版本抽屉对 v0 和重试版本用同一口径展示。快照缺失（历史 run 被清理）时
        返回空 dict，调用方按空值展示，不阻断整个版本列表。
        """
        run_params = json.loads(run.params) if isinstance(run.params, str) else (run.params or {})
        env = _extract_env_overrides(run_params)
        if project_workdir is None:
            project_workdir = getattr(run, "project_workdir", None)
        resolved = self._load_resolved_pipeline(
            run,
            env=env,
            project_workdir=Path(project_workdir) if project_workdir else None,
        )
        if resolved is None:
            return {}

        context = ExecutionContext(
            pipeline=resolved,
            run_id=run.id,
            env=env,
            project_workdir=project_workdir,
        )
        meta: dict[str, tuple[str, str]] = {}
        for sub in resolved.subpipelines:
            for task in sub.tasks:
                env_dict = context.get_task_env(task)
                meta[f"{sub.name}.{task.name}"] = (
                    self._task_display_command(task, env_dict),
                    self._task_cwd(task, context, env_dict),
                )
        return meta

    @staticmethod
    def _task_display_command(task: ResolvedTask, env: dict[str, str]) -> str:
        """提取任务用于展示/记录的统一命令文本（与前端弹窗展示格式一致）。

        为什么这么写：command/commands/steps 三类任务形态不同，重试记录需要统一文本；
        该文本不影响执行——steps/commands 仍走 run_steps/run_commands，仅当用户显式
        修改命令（command_override）时才由 RetryRunner 作为整体执行。
        """
        resolver = PipelineService._resolve_template
        if task.command:
            return resolver(task.command, env)
        if task.commands:
            return "\n".join(resolver(cmd, env) for cmd in task.commands)
        if task.steps:
            # 注意：这里刻意不用 "[step N]" 前缀，而是输出可直接执行的 shell 文本
            # （cd X && run），因为用户编辑后 RetryRunner 会把整段文本当一条命令执行，
            # 非 shell 语法会导致编辑过的 steps 重跑失败。
            parts = []
            for step in task.steps:
                run_cmd = resolver(step.run, env)
                if step.cd:
                    parts.append(f"cd {resolver(step.cd, env)} && {run_cmd}")
                else:
                    parts.append(run_cmd)
            return "\n".join(parts)
        return ""

    @staticmethod
    def _task_cwd(task: ResolvedTask, context: ExecutionContext, env: dict[str, str]) -> str:
        """解析任务本次重跑的默认工作目录（显式 cwd 优先，否则留给执行器默认）。

        空串表示“由执行器/上下文决定”；显式 cwd 中的 ${env.X} 与命令一样做模板替换。
        """
        raw = task.cwd or context.get_workspace() or ""
        return PipelineService._resolve_template(raw, env) if raw else ""

    @staticmethod
    def _build_qualified_tasks_with_subpipeline_deps(resolved: ResolvedPipeline) -> list[ResolvedTask]:
        qualified_tasks: list[ResolvedTask] = []
        sub_task_map: dict[str, list[str]] = {}
        for sub in resolved.subpipelines:
            sub_task_names = []
            for _task in sub.tasks:
                qname = f"{sub.name}.{_task.name}"
                sub_task_names.append(qname)
                qt = ResolvedTask(
                    name=qname,
                    task_type=_task.task_type,
                    command=_task.command,
                    commands=_task.commands,
                    depends_on=[f"{sub.name}.{d}" for d in (_task.depends_on or [])],
                )
                qualified_tasks.append(qt)
            sub_task_map[sub.name] = sub_task_names

        for sub in resolved.subpipelines:
            if sub.depends_on:
                for dep_sub_name in sub.depends_on:
                    dep_tasks = sub_task_map.get(dep_sub_name, [])
                    for qt in qualified_tasks:
                        if qt.name.startswith(f"{sub.name}."):
                            qt.depends_on = list(qt.depends_on) + dep_tasks

        return qualified_tasks

    @staticmethod
    def _find_qualified_task(resolved: ResolvedPipeline, qualified_name: str) -> ResolvedTask | None:
        """按 "子流水线.任务" 精确查找任务。

        v2 (2026-12): 旧实现按短任务名 get_task_by_name，多子流水线存在同名任务时
        会命中第一个，导致重试记录的命令/cwd/类型校验取到错误子流水线的任务。
        """
        for sub in resolved.subpipelines:
            for task in sub.tasks:
                if f"{sub.name}.{task.name}" == qualified_name:
                    return task
        return None

    @staticmethod
    def _resolve_template(command: str, env: dict[str, str]) -> str:
        """把命令里的 ${env.X} 占位符解析成最终文本。

        v2 (2026-09): 改为多轮替换（上限 10 轮，与 substitute_env_vars 一致）。
        为什么：env 变量自身可能再引用别的 env 变量（如
        EXEC_CMD="python3 a.py -v ip:${env.testip}"），单轮替换只会展开第一层，
        内层 ${env.testip} 被原样保留在重试记录/展示命令里，与真正执行的命令不一致。
        上限轮次用于兜住自引用/循环引用，避免死循环。
        """
        import re

        if not isinstance(command, str):
            return command

        def _replace(match):
            var_name = match.group(1)
            return env.get(var_name, match.group(0))

        result = command
        for _ in range(10):
            new_result = re.sub(r"\$\{env\.([^}]+)\}", _replace, result)
            if new_result == result:
                break
            result = new_result
        return result

    def list_pipelines(self) -> list[str]:
        all_pipelines = self.loader.load_all()
        return list(all_pipelines.keys())
