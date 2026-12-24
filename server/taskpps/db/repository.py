import json
import logging
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from taskpps.models.artifact import Artifact
from taskpps.models.definition import PipelineDefinition
from taskpps.models.project import Project
from taskpps.models.run import PipelineRun, RunStatus, TaskRetryRecord, TaskRun, TaskStatus
from taskpps.models.trigger import Trigger

logger = logging.getLogger("taskpps.db.repository")


def _to_naive_utc(value: datetime) -> datetime:
    """将带时区时间统一转换为无时区 UTC，供 SQLite 中无时区时间列比较。"""
    # 为什么这么写：数据库里的 created_at 以无时区 UTC 存储（参见 delete_runs_older_than 的
    # cutoff 处理），直接拿带时区对象比较会因 SQLite 驱动格式化差异导致边界判断错误。
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _build_run_filter_conditions(
    *,
    pipeline: str | None = None,
    status: str | None = None,
    pipeline_id: str | None = None,
    project_id: str | None = None,
    pipeline_file: str | None = None,
    definition_id: str | None = None,
    active: bool | None = None,
    search: str | None = None,
    created_after: datetime | None = None,
    created_before: datetime | None = None,
) -> list:
    """构建运行列表与总数统计共用的筛选条件，避免两处逻辑漂移。"""
    conditions = []
    if pipeline:
        conditions.append(PipelineRun.pipeline_name == pipeline)
    if pipeline_id:
        conditions.append(PipelineRun.pipeline_id == pipeline_id)
    if pipeline_file:
        conditions.append(PipelineRun.pipeline_file == pipeline_file)
    if status:
        conditions.append(PipelineRun.status == status)
    if project_id:
        conditions.append(PipelineRun.project_id == project_id)
    if definition_id:
        conditions.append(PipelineRun.definition_id == definition_id)
    # 为什么用 active 而不是让前端分别查 pending / running：
    # 页面只需要判断“这条流水线是否还有活跃运行”来锁定编辑，一次查询即可，避免前端并发发两次请求。
    if active:
        conditions.append(PipelineRun.status.in_([RunStatus.PENDING, RunStatus.RUNNING]))
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        # 项目名不在 runs 表内，用子查询匹配，保证关键字搜索覆盖与页面展示一致的字段
        matched_project_ids = select(Project.id).where(
            or_(Project.name.ilike(pattern), Project.workdir.ilike(pattern))
        )
        conditions.append(
            or_(
                PipelineRun.display_name.ilike(pattern),
                PipelineRun.id.ilike(pattern),
                PipelineRun.pipeline_name.ilike(pattern),
                PipelineRun.project_id.ilike(pattern),
                PipelineRun.project_id.in_(matched_project_ids),
            )
        )
    if created_after is not None:
        conditions.append(PipelineRun.created_at >= _to_naive_utc(created_after))
    if created_before is not None:
        conditions.append(PipelineRun.created_at <= _to_naive_utc(created_before))
    return conditions


class RunRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_run(
        self,
        pipeline_name: str,
        pipeline_file: str = "",
        pipeline_id: str = "",
        pipeline_version: str = "",
        *,
        params: dict | None = None,
        project_id: str | None = None,
        display_name: str = "",
        definition_id: str | None = None,
        operator: str | None = None,
    ) -> PipelineRun:
        logger.debug("Creating run: pipeline=%s project=%s operator=%s", pipeline_name, project_id, operator)
        run = PipelineRun(
            pipeline_name=pipeline_name,
            pipeline_file=pipeline_file,
            pipeline_id=pipeline_id,
            pipeline_version=pipeline_version,
            project_id=project_id,
            display_name=display_name,
            definition_id=definition_id,
            params=json.dumps(params or {}),
            status=RunStatus.PENDING,
            operator=operator,
        )
        self.session.add(run)
        await self.session.commit()
        await self.session.refresh(run)
        return run

    async def get_run(self, run_id: str) -> PipelineRun | None:
        result = await self.session.execute(select(PipelineRun).where(PipelineRun.id == run_id))
        return result.scalar_one_or_none()

    async def get_last_run_by_pipeline(self, pipeline_id: str) -> PipelineRun | None:
        result = await self.session.execute(
            select(PipelineRun)
            .where(PipelineRun.pipeline_id == pipeline_id, PipelineRun.pipeline_version != "")
            .order_by(PipelineRun.created_at.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def list_versions(self, pipeline_id: str) -> list[str]:
        result = await self.session.execute(
            select(PipelineRun.pipeline_version)
            .where(PipelineRun.pipeline_id == pipeline_id, PipelineRun.pipeline_version != "")
            .order_by(PipelineRun.created_at.desc())
        )
        return [row[0] for row in result.fetchall()]

    async def delete_runs_by_version(self, pipeline_id: str, version: str) -> int:
        stmt = delete(PipelineRun).where(
            PipelineRun.pipeline_id == pipeline_id,
            PipelineRun.pipeline_version == version,
        )
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount

    async def count_runs(
        self,
        pipeline: str | None = None,
        status: str | None = None,
        pipeline_id: str | None = None,
        project_id: str | None = None,
        pipeline_file: str | None = None,
        definition_id: str | None = None,
        active: bool | None = None,
        search: str | None = None,
        created_after: datetime | None = None,
        created_before: datetime | None = None,
    ) -> int:
        conditions = _build_run_filter_conditions(
            pipeline=pipeline,
            status=status,
            pipeline_id=pipeline_id,
            project_id=project_id,
            pipeline_file=pipeline_file,
            definition_id=definition_id,
            active=active,
            search=search,
            created_after=created_after,
            created_before=created_before,
        )
        stmt = select(func.count(PipelineRun.id)).where(*conditions)
        result = await self.session.execute(stmt)
        return result.scalar() or 0

    async def list_runs(
        self,
        pipeline: str | None = None,
        status: str | None = None,
        project_id: str | None = None,
        limit: int = 50,
        pipeline_file: str | None = None,
        definition_id: str | None = None,
        active: bool | None = None,
        offset: int = 0,
        search: str | None = None,
        created_after: datetime | None = None,
        created_before: datetime | None = None,
    ) -> Sequence[PipelineRun]:
        conditions = _build_run_filter_conditions(
            pipeline=pipeline,
            status=status,
            pipeline_id=None,
            project_id=project_id,
            pipeline_file=pipeline_file,
            definition_id=definition_id,
            active=active,
            search=search,
            created_after=created_after,
            created_before=created_before,
        )
        stmt = select(PipelineRun).where(*conditions)
        # 追加 id 倒序作为稳定排序键，避免同一时间戳下 offset 分页出现重复或漏项
        stmt = stmt.order_by(PipelineRun.created_at.desc(), PipelineRun.id.desc())
        stmt = stmt.offset(offset).limit(limit)
        result = await self.session.execute(stmt)
        return result.scalars().all()

    async def list_distinct_project_pipelines(self) -> list[tuple[str | None, str]]:
        """查询历史运行中出现过的去重 (project_id, pipeline_name) 组合。"""
        # 为什么单独查询：运行历史改为服务端分页后，前端不能再从当前页数据推导筛选下拉选项
        stmt = select(PipelineRun.project_id, PipelineRun.pipeline_name).distinct()
        result = await self.session.execute(stmt)
        return [(row[0], row[1]) for row in result.all()]

    async def list_runs_by_statuses(self, statuses: list[RunStatus]) -> Sequence[PipelineRun]:
        """按状态列表查询 runs（用于恢复停滞运行）。"""
        stmt = select(PipelineRun).where(PipelineRun.status.in_(statuses))
        result = await self.session.execute(stmt)
        return result.scalars().all()

    async def batch_update_stale_tasks(self, run_id: str, target_status: TaskStatus, source_statuses: list[TaskStatus], finished_at: datetime | None = None, error: str | None = None) -> int:
        """批量将指定 run 中处于 source_statuses 的 task 更新为 target_status。"""
        stmt = select(TaskRun).where(TaskRun.run_id == run_id, TaskRun.status.in_(source_statuses))
        result = await self.session.execute(stmt)
        tasks = result.scalars().all()
        count = 0
        for t in tasks:
            t.status = target_status
            if finished_at is not None:
                t.finished_at = finished_at
            if error is not None:
                t.error = error
            count += 1
        return count

    async def batch_update_stale_retries(self, run_id: str, target_status: TaskStatus, source_statuses: list[TaskStatus], finished_at: datetime | None = None, error: str | None = None) -> int:
        """批量将指定 run 中处于 source_statuses 的 retry_record 更新为 target_status。"""
        stmt = select(TaskRetryRecord).where(TaskRetryRecord.run_id == run_id, TaskRetryRecord.status.in_(source_statuses))
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        count = 0
        for r in records:
            r.status = target_status
            if finished_at is not None:
                r.finished_at = finished_at
            if error is not None:
                r.error = error
            count += 1
        return count

    async def get_task_summaries(self, run_ids: list[str]) -> dict[str, dict[str, int]]:
        """批量获取多个 run 的任务状态计数。

        Returns:
            {run_id: {"pending": N, "running": N, "success": N, ...}}
        """
        if not run_ids:
            return {}
        stmt = (
            select(TaskRun.run_id, TaskRun.status, func.count())
            .where(TaskRun.run_id.in_(run_ids))
            .group_by(TaskRun.run_id, TaskRun.status)
        )
        result = await self.session.execute(stmt)
        summaries: dict[str, dict[str, int]] = {rid: {} for rid in run_ids}
        for run_id, status, count in result.fetchall():
            summaries.setdefault(run_id, {})[status] = count
        return summaries

    async def count_runs_by_status(
        self,
        pipeline: str | None = None,
        pipeline_id: str | None = None,
        project_id: str | None = None,
        pipeline_file: str | None = None,
    ) -> dict[str, int]:
        """按状态分组计数运行数量（一条 SQL 聚合）。"""
        stmt = select(PipelineRun.status, func.count(PipelineRun.id)).group_by(PipelineRun.status)
        if pipeline:
            stmt = stmt.where(PipelineRun.pipeline_name == pipeline)
        if pipeline_id:
            stmt = stmt.where(PipelineRun.pipeline_id == pipeline_id)
        if pipeline_file:
            stmt = stmt.where(PipelineRun.pipeline_file == pipeline_file)
        if project_id:
            stmt = stmt.where(PipelineRun.project_id == project_id)
        result = await self.session.execute(stmt)
        return {status: count for status, count in result.fetchall()}

    async def update_run_status(
        self,
        run_id: str,
        status: RunStatus,
        started_at: datetime | None = None,
        finished_at: datetime | None = None,
        error: str | None = None,
    ) -> None:
        logger.debug("Updating run status: id=%s status=%s", run_id, status)
        run = await self.get_run(run_id)
        if run is None:
            logger.debug("update_run_status: run not found id=%s", run_id)
            return
        run.status = status
        if started_at is not None:
            run.started_at = started_at
        if finished_at is not None:
            run.finished_at = finished_at
        if error is not None:
            run.error = error
        await self.session.commit()

    async def delete_runs_older_than(self, days: int) -> int:
        cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days)
        stmt = delete(PipelineRun).where(PipelineRun.created_at < cutoff)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount

    async def delete_runs_keep(self, keep: int) -> int:
        if keep < 0:
            raise ValueError("keep must be non-negative")
        if keep == 0:
            return await self.delete_all_runs()
        # 与 list_runs 的稳定排序保持一致（created_at desc, id desc），
        # 否则时间戳相同的 run 可能“删 A 的日志、保留 B 的行”。
        sub = (
            select(PipelineRun.id)
            .order_by(PipelineRun.created_at.desc(), PipelineRun.id.desc())
            .limit(keep)
        )
        stmt = delete(PipelineRun).where(PipelineRun.id.not_in(sub))
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount

    async def delete_all_runs(self) -> int:
        stmt = delete(PipelineRun)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount

    async def delete_run_by_id(self, run_id: str) -> int:
        stmt = delete(PipelineRun).where(PipelineRun.id == run_id)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount

    async def update_snapshot(self, run_id: str, snapshot_content: str) -> None:
        run = await self.get_run(run_id)
        if run is None:
            return
        run.snapshot_content = snapshot_content
        await self.session.commit()


class TaskRunRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_task_run(
        self, run_id: str, task_name: str, task_type: str = "command", subpipeline_name: str = "", log_path: str = ""
    ) -> TaskRun:
        tr = TaskRun(
            run_id=run_id,
            task_name=task_name,
            subpipeline_name=subpipeline_name,
            task_type=task_type,
            log_path=log_path,
            status=TaskStatus.PENDING,
        )
        self.session.add(tr)
        await self.session.commit()
        await self.session.refresh(tr)
        return tr

    async def get_task_run(self, task_run_id: str) -> TaskRun | None:
        result = await self.session.execute(select(TaskRun).where(TaskRun.id == task_run_id))
        return result.scalar_one_or_none()

    async def get_task_statuses_by_ids(self, task_ids: list[str]) -> dict[str, TaskStatus]:
        """批量查询多个 task_run 的状态，返回 {task_run_id: status}。"""
        if not task_ids:
            return {}
        result = await self.session.execute(
            select(TaskRun.id, TaskRun.status).where(TaskRun.id.in_(task_ids))
        )
        return {row[0]: row[1] for row in result.fetchall()}

    async def list_task_runs(self, run_id: str) -> Sequence[TaskRun]:
        result = await self.session.execute(
            select(TaskRun).where(TaskRun.run_id == run_id).order_by(TaskRun.created_at)
        )
        return result.scalars().all()

    async def update_task_status(
        self,
        task_run_id: str,
        status: TaskStatus,
        exit_code: int | None = None,
        error: str | None = None,
        started_at: datetime | None = None,
        finished_at: datetime | None = None,
    ) -> None:
        tr = await self.get_task_run(task_run_id)
        if tr is None:
            return
        tr.status = status
        if exit_code is not None:
            tr.exit_code = exit_code
        if error is not None:
            tr.error = error
        if started_at is not None:
            tr.started_at = started_at
        if finished_at is not None:
            tr.finished_at = finished_at
        await self.session.commit()

    async def cancel_pending_tasks(self, run_id: str) -> int:
        stmt = select(TaskRun).where(TaskRun.run_id == run_id, TaskRun.status == TaskStatus.PENDING)
        result = await self.session.execute(stmt)
        tasks = result.scalars().all()
        count = 0
        for t in tasks:
            t.status = TaskStatus.CANCELLED
            count += 1
        await self.session.commit()
        return count

    async def update_stuck_tasks(
        self,
        run_id: str,
        status: TaskStatus,
        finished_at: datetime | None = None,
    ) -> int:
        """将指定 run 中仍处于 RUNNING 或 PENDING 的 task 批量更新为终态。

        用于 PipelineRunner.run() 的 finally 兜底，确保异常中断时
        不会有 task 永远卡在"运行中"状态。
        """
        stmt = select(TaskRun).where(
            TaskRun.run_id == run_id,
            TaskRun.status.in_([TaskStatus.RUNNING, TaskStatus.PENDING]),
        )
        result = await self.session.execute(stmt)
        tasks = result.scalars().all()
        count = 0
        for t in tasks:
            t.status = status
            if finished_at is not None:
                t.finished_at = finished_at
            count += 1
        await self.session.commit()
        return count

    async def get_running_tasks(self, run_id: str) -> Sequence[TaskRun]:
        result = await self.session.execute(
            select(TaskRun).where(TaskRun.run_id == run_id, TaskRun.status == TaskStatus.RUNNING)
        )
        return result.scalars().all()

    async def delete_tasks_for_run(self, run_id: str) -> int:
        stmt = delete(TaskRun).where(TaskRun.run_id == run_id)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount


class RetryRecordRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_retry_record(
        self,
        run_id: str,
        task_run_id: str,
        task_name: str,
        subpipeline_name: str,
        retry_version: int,
        command: str,
        original_command: str,
        log_path: str,
        cwd: str = "",
    ) -> TaskRetryRecord:
        record = TaskRetryRecord(
            run_id=run_id,
            task_run_id=task_run_id,
            task_name=task_name,
            subpipeline_name=subpipeline_name,
            retry_version=retry_version,
            command=command,
            original_command=original_command,
            cwd=cwd,
            log_path=log_path,
            status=TaskStatus.PENDING,
        )
        self.session.add(record)
        await self.session.commit()
        await self.session.refresh(record)
        return record

    async def get_retry_record(self, retry_id: str) -> TaskRetryRecord | None:
        result = await self.session.execute(
            select(TaskRetryRecord).where(TaskRetryRecord.id == retry_id)
        )
        return result.scalar_one_or_none()

    async def list_retries_by_task(self, run_id: str, task_name: str) -> Sequence[TaskRetryRecord]:
        result = await self.session.execute(
            select(TaskRetryRecord)
            .where(TaskRetryRecord.run_id == run_id, TaskRetryRecord.task_name == task_name)
            .order_by(TaskRetryRecord.retry_version)
        )
        return result.scalars().all()

    async def list_retries_by_run(self, run_id: str) -> Sequence[TaskRetryRecord]:
        result = await self.session.execute(
            select(TaskRetryRecord)
            .where(TaskRetryRecord.run_id == run_id)
            .order_by(TaskRetryRecord.created_at)
        )
        return result.scalars().all()

    async def update_retry_status(
        self,
        retry_id: str,
        status: TaskStatus,
        exit_code: int | None = None,
        error: str | None = None,
        started_at: datetime | None = None,
        finished_at: datetime | None = None,
    ) -> None:
        record = await self.get_retry_record(retry_id)
        if record is None:
            return
        record.status = status
        if exit_code is not None:
            record.exit_code = exit_code
        if error is not None:
            record.error = error
        if started_at is not None:
            record.started_at = started_at
        if finished_at is not None:
            record.finished_at = finished_at
        await self.session.commit()

    async def update_retry_command(self, retry_id: str, command: str) -> None:
        record = await self.get_retry_record(retry_id)
        if record is None:
            return
        record.command = command
        await self.session.commit()

    async def get_next_retry_version(self, run_id: str, task_name: str) -> int:
        result = await self.session.execute(
            select(func.max(TaskRetryRecord.retry_version))
            .where(TaskRetryRecord.run_id == run_id, TaskRetryRecord.task_name == task_name)
        )
        max_ver = result.scalar()
        return (max_ver or 0) + 1

    async def delete_retries_for_run(self, run_id: str) -> int:
        stmt = delete(TaskRetryRecord).where(TaskRetryRecord.run_id == run_id)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount


class TriggerRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_trigger(
        self, type: str, config: dict, definition_id: str, enabled: bool = True, project_id: str | None = None
    ) -> Trigger:
        trigger = Trigger(
            type=type,
            config=json.dumps(config),
            definition_id=definition_id,
            project_id=project_id,
            enabled=enabled,
        )
        self.session.add(trigger)
        await self.session.commit()
        await self.session.refresh(trigger)
        return trigger

    async def get_trigger(self, trigger_id: str) -> Trigger | None:
        result = await self.session.execute(select(Trigger).where(Trigger.id == trigger_id))
        return result.scalar_one_or_none()

    async def list_triggers(self) -> Sequence[Trigger]:
        result = await self.session.execute(select(Trigger).order_by(Trigger.created_at))
        return result.scalars().all()

    async def delete_trigger(self, trigger_id: str) -> bool:
        trigger = await self.get_trigger(trigger_id)
        if trigger is None:
            return False
        await self.session.delete(trigger)
        await self.session.commit()
        return True


class ProjectRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_project(self, workdir: str, name: str = "") -> Project:
        logger.debug("Creating project: workdir=%s name=%s", workdir, name)
        project = Project(
            name=name,
            workdir=workdir,
        )
        self.session.add(project)
        await self.session.commit()
        await self.session.refresh(project)
        logger.debug("Project created: id=%s workdir=%s", project.id, project.workdir)
        return project

    async def get_project(self, project_id: str) -> Project | None:
        logger.debug("Getting project by id=%s", project_id)
        result = await self.session.execute(select(Project).where(Project.id == project_id))
        return result.scalar_one_or_none()

    async def get_project_by_workdir(self, workdir: str) -> Project | None:
        logger.debug("Querying project by workdir=%s", workdir)
        result = await self.session.execute(select(Project).where(Project.workdir == workdir))
        return result.scalar_one_or_none()

    async def list_projects(self, active_only: bool = True) -> Sequence[Project]:
        logger.debug("Listing projects (active_only=%s)", active_only)
        stmt = select(Project).order_by(Project.registered_at)
        if active_only:
            stmt = stmt.where(Project.active == True)  # noqa: E712
        result = await self.session.execute(stmt)
        return result.scalars().all()

    async def update_project(self, project_id: str, **kwargs) -> Project | None:
        logger.debug("Updating project id=%s kwargs=%s", project_id, kwargs)
        project = await self.get_project(project_id)
        if project is None:
            logger.debug("update_project: not found id=%s", project_id)
            return None
        for key, value in kwargs.items():
            if hasattr(project, key):
                setattr(project, key, value)
        await self.session.commit()
        await self.session.refresh(project)
        logger.debug("Project updated: id=%s", project_id)
        return project

    async def delete_project(self, project_id: str) -> bool:
        logger.debug("Deleting project id=%s", project_id)
        project = await self.get_project(project_id)
        if project is None:
            logger.debug("delete_project: not found id=%s", project_id)
            return False
        await self.session.delete(project)
        await self.session.commit()
        logger.info("Project deleted: id=%s", project_id)
        return True

    async def count_projects(self) -> int:
        logger.debug("Counting projects")
        result = await self.session.execute(select(func.count(Project.id)))
        return result.scalar() or 0


class ArtifactRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_artifact(
        self,
        run_id: str,
        task_name: str,
        path: str,
        size: int = 0,
        content_type: str = "application/octet-stream",
    ) -> Artifact:
        artifact = Artifact(
            run_id=run_id,
            task_name=task_name,
            path=path,
            size=size,
            content_type=content_type,
        )
        self.session.add(artifact)
        await self.session.commit()
        await self.session.refresh(artifact)
        return artifact

    async def upsert_artifact(
        self,
        run_id: str,
        task_name: str,
        path: str,
        size: int = 0,
        content_type: str = "application/octet-stream",
    ) -> Artifact:
        """按 (run_id, task_name, path) 幂等写入；重复上传覆盖元数据而不是抛唯一约束 500。"""
        existing = await self.get_artifact(run_id, task_name, path)
        if existing is not None:
            existing.size = size
            existing.content_type = content_type
            existing.mtime = datetime.now(timezone.utc)
            await self.session.commit()
            await self.session.refresh(existing)
            return existing
        return await self.create_artifact(run_id, task_name, path, size, content_type)

    async def list_artifacts(self, run_id: str) -> list[Artifact]:
        result = await self.session.execute(
            select(Artifact).where(Artifact.run_id == run_id).order_by(Artifact.task_name, Artifact.path)
        )
        return list(result.scalars().all())

    async def get_artifact(self, run_id: str, task_name: str, path: str) -> Artifact | None:
        result = await self.session.execute(
            select(Artifact).where(
                Artifact.run_id == run_id,
                Artifact.task_name == task_name,
                Artifact.path == path,
            )
        )
        return result.scalar_one_or_none()

    async def delete_artifacts_for_run(self, run_id: str) -> int:
        stmt = delete(Artifact).where(Artifact.run_id == run_id)
        result = await self.session.execute(stmt)
        await self.session.commit()
        return result.rowcount


class PipelineDefinitionRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def upsert(
        self,
        project_id: str,
        file_path: str,
        name: str,
        content: str,
        raw_content: str,
        file_hash: str,
    ) -> tuple[PipelineDefinition, bool]:
        # v7 (2026-08): 同 file_path 的行优先复用（含 inactive）。
        # 旧实现只查 active 行：文件短暂非法时 _sync 会 deactivate 旧行，
        # 修复后新建 definition_id，runs 按旧 id 关联导致运行历史在列表中消失。
        stmt = (
            select(PipelineDefinition)
            .where(
                PipelineDefinition.project_id == project_id,
                PipelineDefinition.file_path == file_path,
            )
            .order_by(
                PipelineDefinition.active.desc(),
                PipelineDefinition.updated_at.desc(),
            )
        )
        result = await self.session.execute(stmt)
        existing = result.scalars().first()

        if existing is not None:
            if existing.active and existing.file_hash == file_hash:
                return existing, False
            existing.name = name
            existing.content = content
            existing.raw_content = raw_content
            existing.file_hash = file_hash
            existing.active = True
            existing.updated_at = datetime.now(timezone.utc)
            await self.session.commit()
            await self.session.refresh(existing)
            return existing, True

        definition = PipelineDefinition(
            project_id=project_id,
            file_path=file_path,
            name=name,
            content=content,
            raw_content=raw_content,
            file_hash=file_hash,
        )
        self.session.add(definition)
        await self.session.commit()
        await self.session.refresh(definition)
        return definition, True

    async def deactivate_others(self, project_id: str, active_paths: set[str]) -> int:
        now = datetime.now(timezone.utc)
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id,
            PipelineDefinition.active == True,  # noqa: E712
            PipelineDefinition.file_path.notin_(active_paths),
        )
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        count = 0
        for r in records:
            r.active = False
            r.updated_at = now
            count += 1
        await self.session.commit()
        return count

    async def get(self, definition_id: str) -> PipelineDefinition | None:
        result = await self.session.execute(
            select(PipelineDefinition).where(PipelineDefinition.id == definition_id)
        )
        return result.scalar_one_or_none()

    async def get_by_project_and_file(self, project_id: str, file_path: str) -> PipelineDefinition | None:
        result = await self.session.execute(
            select(PipelineDefinition).where(
                PipelineDefinition.project_id == project_id,
                PipelineDefinition.file_path == file_path,
                PipelineDefinition.active == True,  # noqa: E712
            )
        )
        return result.scalar_one_or_none()

    async def list_by_project(self, project_id: str, active_only: bool = True) -> list[PipelineDefinition]:
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id
        ).order_by(PipelineDefinition.file_path)
        if active_only:
            stmt = stmt.where(PipelineDefinition.active == True)  # noqa: E712
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def rename_file_path(self, project_id: str, old_path: str, new_path: str) -> int:
        """重命名单个流水线定义的 file_path。

        为什么原地改 file_path 而不删旧建新：definition_id 被 runs.definition_id 外键引用，
        删旧建新会导致历史运行记录失去关联（列表成功率/最近运行全部丢失）。
        """
        now = datetime.now(timezone.utc)
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id,
            PipelineDefinition.file_path == old_path,
            PipelineDefinition.active == True,  # noqa: E712
        )
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        for r in records:
            r.file_path = new_path
            r.updated_at = now
        await self.session.commit()
        return len(records)

    async def rename_prefix(self, project_id: str, old_prefix: str, new_prefix: str) -> int:
        """文件夹重命名/移动时批量替换 file_path 前缀，保留各 definition_id。

        为什么用 startswith(old_prefix)：文件夹移动影响目录下所有流水线；
        prefix 由调用方保证带结尾分隔符，避免 "debug" 误匹配 "debug2/x.yaml"。
        """
        now = datetime.now(timezone.utc)
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id,
            PipelineDefinition.active == True,  # noqa: E712
            PipelineDefinition.file_path.startswith(old_prefix, autoescape=True),
        )
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        for r in records:
            r.file_path = new_prefix + r.file_path[len(old_prefix):]
            r.updated_at = now
        await self.session.commit()
        return len(records)

    async def deactivate_file(self, project_id: str, file_path: str) -> int:
        """软删除单条流水线定义（active=False）。

        为什么不物理删除：pipeline_definitions.id 被 runs 外键引用，
        物理删除会破坏历史运行记录；软删除后列表接口不再展示该流水线。
        """
        now = datetime.now(timezone.utc)
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id,
            PipelineDefinition.file_path == file_path,
            PipelineDefinition.active == True,  # noqa: E712
        )
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        for r in records:
            r.active = False
            r.updated_at = now
        await self.session.commit()
        return len(records)

    async def deactivate_prefix(self, project_id: str, prefix: str) -> int:
        """软删除文件夹下所有流水线定义（active=False），保留运行历史关联。"""
        now = datetime.now(timezone.utc)
        stmt = select(PipelineDefinition).where(
            PipelineDefinition.project_id == project_id,
            PipelineDefinition.active == True,  # noqa: E712
            PipelineDefinition.file_path.startswith(prefix, autoescape=True),
        )
        result = await self.session.execute(stmt)
        records = result.scalars().all()
        for r in records:
            r.active = False
            r.updated_at = now
        await self.session.commit()
        return len(records)
