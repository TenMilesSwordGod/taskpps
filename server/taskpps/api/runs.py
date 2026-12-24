from __future__ import annotations

import asyncio
import json
from datetime import datetime
from pathlib import Path

import yaml
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sse_starlette.sse import EventSourceResponse

from taskpps.config import build_pipeline_log_path, get_logs_dir
from taskpps.db.engine import get_session_factory
from taskpps.db.repository import ProjectRepository, RetryRecordRepository, RunRepository, TaskRunRepository
from taskpps.events.bus import (
    SIGNAL_TASK_FINISHED,
    SIGNAL_TASK_STARTED,
    get_event_bus,
)
from taskpps.i18n import t
from taskpps.loaders.pipeline_loader import extract_top_env, resolve_task_env_vars, substitute_env_vars
from taskpps.schemas.pipeline import PipelineYAML
from taskpps.schemas.run import (
    BatchSelectReportRequest,
    CleanResponse,
    CreateRunRequest,
    DependencyTreeResponse,
    ResultPageResponse,
    RetryCommandResponse,
    RetryRequest,
    RetryVersionsResponse,
    RunFilterOptionsResponse,
    RunListResponse,
    RunResponse,
    RunStatsResponse,
    SelectReportRequest,
    UpdateRetryCommandRequest,
)
from taskpps.services.pipeline_service import PipelineService, _extract_env_overrides
from taskpps.services.result_page import load_result_page

router = APIRouter(prefix="/runs", tags=["runs"])

_pipeline_service = PipelineService()


def _resolve_snapshot_vars(data: dict, run, project_workdir: str | None = None) -> dict:
    """解析快照中的变量，使返回的“执行时版本”与真实执行命令一致。

    为什么这么写：此前直接把原始 params 当作 env 传给 substitute_env_vars，导致
    params['config.env'] / tasks["x"].env 这类运行参数 env 无法解析；任务级 env 也
    没有参与替换。重试弹窗展示/编辑命令时需要看到实际执行的命令（而非 ${env.X}
    占位符），因此这里按与执行路径相同的优先级做两遍替换：
    1) 全局：顶层 config.env + 运行参数 env；
    2) 按任务：再叠加 subpipeline config.env 与 task.env。
    """
    params = json.loads(run.params) if isinstance(run.params, str) else (run.params or {})
    env_overrides = _extract_env_overrides(params)
    if project_workdir is None:
        project_workdir = getattr(run, "project_workdir", None)
    workdir = Path(project_workdir) if project_workdir else None
    config_env = extract_top_env(data)
    data = substitute_env_vars(data, {**config_env, **env_overrides}, workdir)
    return resolve_task_env_vars(data, env_overrides, workdir)


def _yield_complete_lines(new_content: str):
    """将文本按换行分割，只返回完整行（以 \\n 结尾），剥离 \\r。

    返回 (lines, advance)：
    - lines: 完整行列表（不含换行符，\\r 已剥离）
    - advance: 应从文件读取位置前进的字节数
    """
    lines: list[str] = []
    advance = 0
    if not new_content:
        return lines, advance
    last_nl = new_content.rfind("\n")
    if last_nl < 0:
        return lines, advance
    advance = last_nl + 1
    complete = new_content[:advance]
    for line in complete.split("\n")[:-1]:
        lines.append(line.rstrip("\r"))
    return lines, advance


def _decode_log_bytes(raw: bytes) -> str:
    """解码日志字节，先尝试 UTF-8 再回退 GBK。

    日志文件可能由不同工具写入（如 Windows 下的 Robot Framework），
    编码可能是 UTF-8 或 GBK。先尝试 UTF-8 严格解码，失败则使用 GBK。
    """
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("gbk", errors="replace")


def _read_log_lines(log_path: Path, position: int = 0, include_partial: bool = False) -> tuple[list[str], int]:
    """从日志文件的字节位置读取行。

    处理 UTF-8 和 GBK 编码。include_partial=False 时只返回完整行（以 \\n 结尾），
    避免截断多字节字符；include_partial=True 时返回所有剩余内容（用于任务结束后的最终刷新）。

    返回 (lines, new_byte_position)。
    """
    with open(log_path, "rb") as f:
        f.seek(position)
        raw = f.read()
    if not raw:
        return [], position

    if include_partial:
        cut = len(raw)
    else:
        last_nl = raw.rfind(b"\n")
        if last_nl < 0:
            return [], position
        cut = last_nl + 1

    chunk = raw[:cut]
    text = _decode_log_bytes(chunk)

    if chunk.endswith(b"\n"):
        lines = text.split("\n")[:-1]
    else:
        lines = text.split("\n")
    lines = [line.rstrip("\r") for line in lines]

    return lines, position + cut


def _tail_lines_from_file(log_path: Path, tail: int) -> str:
    """按行返回文件末尾 tail 行。

    v2 (2026-12): 旧实现按 tail*256 字节截断再 lines[1:] 丢首行；遇到超长单行
    （如 5000 字符的 JSON 日志）时唯一一行被整体丢掉，返回空串。这里从文件末尾
    分块反向读取，直到拿到 tail+1 个换行或文件开头，再按行切取最后 tail 行。
    """
    with open(log_path, "rb") as f:
        f.seek(0, 2)
        size = f.tell()
        if size <= 0:
            return ""
        data = b""
        pos = size
        # 最多读 8MB，避免无换行的超大文件把内存打满
        max_bytes = 8 * 1024 * 1024
        while pos > 0 and data.count(b"\n") <= tail and len(data) < max_bytes:
            chunk = min(64 * 1024, pos, max_bytes - len(data))
            pos -= chunk
            f.seek(pos)
            data = f.read(chunk) + data
    text = _decode_log_bytes(data)
    lines = text.split("\n")
    if text.endswith("\n"):
        lines = lines[:-1]
    # 文件只读了尾部（pos>0）时首行可能被截断，丢弃
    if pos > 0 and lines:
        lines = lines[1:]
    return "\n".join(lines[-tail:])


@router.post("/", status_code=201)
# Phase 2 (2026-07): definition_id 替代 pipeline 文件路径
async def create_run(body: CreateRunRequest, request: Request):
    # 触发人取自 JWT（中间件写入 request.state.user）；guest 不会走到 POST（中间件已拦截）
    operator = getattr(request.state, "user", {}).get("sub")
    try:
        result = await _pipeline_service.create_run(
            definition_id=body.definition_id,
            params=body.params,
            project_id=body.project_id,
            operator=operator,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/stats", response_model=RunStatsResponse)
async def get_run_stats(
    pipeline: str | None = Query(None),
    project_id: str | None = Query(None),
):
    return await _pipeline_service.get_run_stats(pipeline=pipeline, project_id=project_id)


@router.get("/filter-options", response_model=RunFilterOptionsResponse)
async def get_run_filter_options():
    """返回运行历史筛选下拉需要的项目/流水线选项。"""
    # 必须声明在 /{run_id} 之前，否则会被动态路由当作 run_id 捕获
    return await _pipeline_service.get_run_filter_options()


@router.get("/", response_model=RunListResponse)
async def list_runs(
    pipeline: str | None = Query(None),
    status: str | None = Query(None),
    project_id: str | None = Query(None),
    definition_id: str | None = Query(None),
    active: bool | None = Query(None),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    search: str | None = Query(None),
    created_after: datetime | None = Query(None),
    created_before: datetime | None = Query(None),
):
    runs_data = await _pipeline_service.list_runs(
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
    return runs_data


@router.get("/{run_id}", response_model=RunResponse)
async def get_run(run_id: str):
    run = await _pipeline_service.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=t("Run not found"))
    return run


@router.get("/{run_id}/logs")
async def get_run_logs(
    run_id: str,
    task: str | None = Query(None),
    tail: int | None = Query(None, ge=1),
    follow: bool = Query(False),
):
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))
        task_repo = TaskRunRepository(session)
        task_runs = await task_repo.list_task_runs(run_id)

    if task:
        task_runs = [t for t in task_runs if t.task_name == task]

    if not task_runs:
        if follow:
            async def _empty_stream():
                yield {"event": "done", "data": ""}

            return EventSourceResponse(_empty_stream())
        return {"logs": {}}

    if not follow:
        result = {}
        for tr in task_runs:
            # v2 (2026-12): log_path 为空时 Path("") 指向当前目录，exists() 为真后
            # open(".") 抛 IsADirectoryError 导致 500；统一按“无日志”处理。
            log_path = Path(tr.log_path) if tr.log_path else None
            if log_path is not None and log_path.is_file():
                if tail:
                    result[tr.task_name] = _tail_lines_from_file(log_path, tail)
                else:
                    lines, _ = _read_log_lines(log_path, 0, include_partial=True)
                    result[tr.task_name] = "\n".join(lines)
            else:
                result[tr.task_name] = ""
        return {"logs": result}

    async def _log_stream():
        log_paths = {}
        for tr in task_runs:
            log_paths[tr.task_name] = Path(tr.log_path) if tr.log_path else None

        positions = {name: 0 for name in log_paths}
        task_ids = {tr.task_name: tr.id for tr in task_runs}
        prev_statuses: dict[str, str | None] = {name: None for name in log_paths}
        flushed: set[str] = set()
        active = True

        from taskpps.models.run import TaskStatus as TS

        # Issue #65: 订阅事件总线以即时推送状态变更，而非仅靠 300ms 轮询。
        # 快速任务在 300ms 内完成 PENDING→RUNNING→SUCCESS，轮询会跳过 RUNNING。
        # 事件总线在 DB commit 后同步 emit，通过 asyncio.Queue 桥接到异步生成器。
        status_queue: asyncio.Queue[dict] = asyncio.Queue()

        def _on_task_started(sender, **kwargs):
            if kwargs.get("run_id") == run_id:
                task_name = kwargs.get("task")
                if task_name and task_name in task_ids:
                    status_queue.put_nowait({"task_name": task_name, "status": "running"})

        def _on_task_finished(sender, **kwargs):
            if kwargs.get("run_id") == run_id:
                task_name = kwargs.get("task")
                status = kwargs.get("status")
                if task_name and status and task_name in task_ids:
                    status_str = status.value if hasattr(status, "value") else str(status)
                    status_queue.put_nowait({"task_name": task_name, "status": status_str})

        event_bus = get_event_bus()
        event_bus.on(SIGNAL_TASK_STARTED, _on_task_started)
        event_bus.on(SIGNAL_TASK_FINISHED, _on_task_finished)

        try:
            while active:
                active = False

                # Issue #65: 先排空事件总线积压的状态变更，确保即时通知。
                # 事件总线在 DB commit 后同步 emit，比 DB 轮询更快。
                while not status_queue.empty():
                    event = status_queue.get_nowait()
                    task_name = event["task_name"]
                    status_str = event["status"]
                    if status_str != prev_statuses.get(task_name):
                        yield {"event": "status", "data": json.dumps(event, ensure_ascii=False)}
                        prev_statuses[task_name] = status_str

                async with get_session_factory()() as session:
                    task_repo = TaskRunRepository(session)
                    # 批量查询所有 task 状态（一条 SQL 替代 N 条）
                    id_to_status = await task_repo.get_task_statuses_by_ids(list(task_ids.values()))
                    statuses: dict[str, TS | None] = {}
                    for task_name, tid in task_ids.items():
                        statuses[task_name] = id_to_status.get(tid)

                # 推送任务状态变更事件（DB 轮询兜底，防止事件总线遗漏）
                for task_name, status in statuses.items():
                    status_str = status.value if status else None
                    if status_str and status_str != prev_statuses.get(task_name):
                        payload = {"task_name": task_name, "status": status_str}
                        yield {"event": "status", "data": json.dumps(payload, ensure_ascii=False)}
                        prev_statuses[task_name] = status_str

                for task_name, log_path in log_paths.items():
                    if log_path is None or not log_path.is_file():
                        # v2 (2026-09): 终态任务可能永远不会生成日志文件（空命令失败、
                        # when 跳过、依赖失败跳过都不调用 executor）。只有非终态任务才
                        # 需要继续等待文件出现，否则 SSE 永不发送 done，"已连接"常驻。
                        task_status = statuses.get(task_name)
                        if task_status and task_status not in (
                            TS.SUCCESS,
                            TS.FAILED,
                            TS.CANCELLED,
                            TS.SKIPPED,
                        ):
                            active = True
                        continue

                    had_output = False
                    lines, new_pos = _read_log_lines(log_path, positions[task_name])
                    if lines:
                        had_output = True
                        positions[task_name] = new_pos
                        # 批量推送：一个 SSE event 包含多行，减少 yield 次数
                        # （5万行日志从5万次 yield 降到几百次）
                        yield {"event": "log", "data": f"{task_name}: " + "\n".join(lines)}

                    task_status = statuses.get(task_name)
                    is_active = task_status and task_status not in (
                        TS.SUCCESS,
                        TS.FAILED,
                        TS.CANCELLED,
                        TS.SKIPPED,
                    )

                    if is_active:  # pragma: no cover
                        active = True  # pragma: no cover
                        if had_output:  # pragma: no cover
                            await asyncio.sleep(0.05)  # pragma: no cover
                            lines, new_pos = _read_log_lines(log_path, positions[task_name])  # pragma: no cover
                            if lines:  # pragma: no cover
                                positions[task_name] = new_pos  # pragma: no cover
                                yield {"event": "log", "data": f"{task_name}: " + "\n".join(lines)}  # pragma: no cover
                    elif (
                        task_name not in flushed
                        and task_status
                        and task_status in (TS.SUCCESS, TS.FAILED, TS.CANCELLED, TS.SKIPPED)
                    ):
                        # Issue #68: 任务结束后刷新剩余日志（含不完整行），避免丢失尾部输出
                        flushed.add(task_name)
                        lines, new_pos = _read_log_lines(log_path, positions[task_name], include_partial=True)
                        if lines:
                            positions[task_name] = new_pos
                            yield {"event": "log", "data": f"{task_name}: " + "\n".join(lines)}

                if active:  # pragma: no cover
                    # 等待事件总线推送（即时）或超时后轮询（兜底）
                    try:  # pragma: no cover
                        event = await asyncio.wait_for(status_queue.get(), timeout=0.3)
                        task_name = event["task_name"]
                        status_str = event["status"]
                        if status_str != prev_statuses.get(task_name):
                            yield {"event": "status", "data": json.dumps(event, ensure_ascii=False)}
                            prev_statuses[task_name] = status_str
                    except asyncio.TimeoutError:  # pragma: no cover
                        pass  # pragma: no cover

            yield {"event": "done", "data": ""}
        finally:
            event_bus.off(SIGNAL_TASK_STARTED, _on_task_started)
            event_bus.off(SIGNAL_TASK_FINISHED, _on_task_finished)

    return EventSourceResponse(_log_stream())


@router.post("/{run_id}/cancel")
async def cancel_run(run_id: str):
    success = await _pipeline_service.cancel_run(run_id)
    if not success:
        raise HTTPException(status_code=404, detail=t("Run not found or cannot be cancelled"))
    return {"status": "cancelled", "run_id": run_id}


@router.get("/{run_id}/console")
async def get_run_console(
    run_id: str,
    tail: int | None = Query(None, ge=1, description="仅返回末尾 N 行"),
):
    """获取 pipeline console.log（engine 写入的结构化日志）
    - 包含 [INFO]/[WARN]/[ERROR]/[CMD]/[SUCCESS]/[FAILED] 等级别
    - 失败时是 root cause 的最佳入口
    """
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))
        pipeline_id = run.pipeline_id
        pipeline_version = run.pipeline_version

    log_path = build_pipeline_log_path(pipeline_id, pipeline_version, run_id)
    headers = {"Cache-Control": "private, max-age=30"}

    if not log_path.is_file():
        return JSONResponse(
            content={"log_path": str(log_path), "content": "", "lines": 0, "exists": False},
            headers=headers,
        )

    if tail:
        content_tail = _tail_lines_from_file(log_path, tail)
        return JSONResponse(
            content={
                "log_path": str(log_path),
                "content": content_tail,
                "lines": len(content_tail.split("\n")) if content_tail else 0,
                "exists": True,
            },
            headers=headers,
        )

    lines, _ = _read_log_lines(log_path, 0, include_partial=True)
    content = "\n".join(lines)
    return JSONResponse(
        content={
            "log_path": str(log_path),
            "content": content,
            "lines": content.count("\n") + (1 if content and not content.endswith("\n") else 0),
            "exists": True,
        },
        headers=headers,
    )


@router.delete("/{run_id}")
async def delete_run(run_id: str):
    try:
        result = await _pipeline_service.delete_run(run_id)
        if not result:
            raise HTTPException(status_code=404, detail="Run not found")
        return {"status": "deleted", "run_id": run_id}
    except HTTPException:
        raise
    except Exception as e:
        import traceback

        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}") from e


@router.delete("/", response_model=CleanResponse)
async def clean_runs(
    older_than: int | None = Query(None, description="Delete runs older than N days", ge=1),
    keep: int | None = Query(None, description="Keep only N most recent runs", ge=0),
    force: bool = Query(False, description="Delete all runs"),
):
    try:
        result = await _pipeline_service.clean_runs(older_than=older_than, keep=keep, force=force)
        return result
    except Exception as e:
        import traceback

        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}") from e


@router.post("/{run_id}/retry")
async def retry_run(run_id: str, body: RetryRequest):
    try:
        result = await _pipeline_service.retry_run(
            run_id=run_id,
            tasks=body.tasks,
            subpipeline=body.subpipeline,
            include_upstream=body.include_upstream,
            command_overrides=body.command_overrides,
            cwd_overrides=body.cwd_overrides,
            retry_execution_strategy=body.retry_execution_strategy,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


# 静态路径必须定义在 /{retry_id} 之前，避免被动态参数捕获
@router.get("/{run_id}/retry/versions", response_model=RetryVersionsResponse)
async def get_retry_versions(run_id: str):
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))
    result = await _pipeline_service.get_retry_versions(run_id)
    return result


@router.post("/{run_id}/retry/select-report")
async def batch_select_retry_report(run_id: str, body: BatchSelectReportRequest):
    try:
        result = await _pipeline_service.batch_select_retry_report(
            run_id=run_id,
            selections=body.selections,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/{run_id}/retry/dependency-tree", response_model=DependencyTreeResponse)
async def get_dependency_tree(run_id: str, task: str = Query(..., description="Task name")):
    try:
        result = await _pipeline_service.get_dependency_tree(run_id, task)
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/{run_id}/retry/cancel")
async def cancel_retry_run(run_id: str):
    """取消正在进行的重试运行。"""
    success = await _pipeline_service.cancel_retry_run(run_id)
    if not success:
        raise HTTPException(status_code=404, detail=t("Run not found or no retry in progress"))
    return {"status": "cancelled", "run_id": run_id}


# 以下是有动态 retry_id 的路由
@router.get("/{run_id}/retry/{retry_id}")
async def get_retry_record(run_id: str, retry_id: str):
    result = await _pipeline_service.get_retry_record(retry_id, run_id=run_id)
    if result is None:
        raise HTTPException(status_code=404, detail=t("Retry record not found"))
    return result


@router.get("/{run_id}/retry/{retry_id}/logs")
async def get_retry_logs(
    run_id: str,
    retry_id: str,
    tail: int | None = Query(None, ge=1),
    follow: bool = Query(False),
):
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))
        retry_repo = RetryRecordRepository(session)
        record = await retry_repo.get_retry_record(retry_id)
        if record is None:
            raise HTTPException(status_code=404, detail=t("Retry record not found"))
        if record.run_id != run_id:
            raise HTTPException(status_code=404, detail=t("Retry record not found"))

    if not follow:
        log_path = Path(record.log_path) if record.log_path else None
        if log_path is None or not log_path.is_file():
            return {"log_path": record.log_path or "", "content": "", "exists": False}
        if tail:
            content = _tail_lines_from_file(log_path, tail)
        else:
            lines, _ = _read_log_lines(log_path, 0, include_partial=True)
            content = "\n".join(lines)
        return {"log_path": str(log_path), "content": content, "exists": True}

    from taskpps.models.run import TaskStatus

    log_path = Path(record.log_path) if record.log_path else None

    async def _retry_log_stream():
        position = 0
        active = True
        flushed = False
        while active:
            if log_path is not None and log_path.is_file():
                lines, new_pos = _read_log_lines(log_path, position)
                if lines:
                    position = new_pos
                    for line in lines:
                        yield {"event": "retry_log", "data": line}
            async with get_session_factory()() as session:
                retry_repo = RetryRecordRepository(session)
                record = await retry_repo.get_retry_record(retry_id)
                is_active = record and record.status in (
                    TaskStatus.PENDING,
                    TaskStatus.RUNNING,
                )
                if not is_active:
                    active = False
                    # Issue #68: 任务结束后刷新剩余日志（含不完整行）
                    if not flushed and log_path is not None and log_path.is_file():
                        flushed = True
                        lines, new_pos = _read_log_lines(log_path, position, include_partial=True)
                        if lines:
                            position = new_pos
                            for line in lines:
                                yield {"event": "retry_log", "data": line}
            if active:
                await asyncio.sleep(0.3)
        yield {"event": "done", "data": ""}

    return EventSourceResponse(_retry_log_stream())


@router.get("/{run_id}/retry/{retry_id}/command", response_model=RetryCommandResponse)
async def get_retry_command(run_id: str, retry_id: str):
    result = await _pipeline_service.get_retry_command(retry_id, run_id=run_id)
    if result is None:
        raise HTTPException(status_code=404, detail=t("Retry record not found"))
    return result


@router.put("/{run_id}/retry/{retry_id}/command")
async def update_retry_command(run_id: str, retry_id: str, body: UpdateRetryCommandRequest):
    try:
        result = await _pipeline_service.update_retry_command(retry_id, body.command, run_id=run_id)
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/{run_id}/retry/{retry_id}/select-report")
async def select_retry_report(run_id: str, retry_id: str, body: SelectReportRequest):
    try:
        result = await _pipeline_service.select_retry_report(
            run_id=run_id,
            task_name=body.task_name,
            selected_retry_id=body.selected_retry_id,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/{run_id}/result", response_model=ResultPageResponse, response_model_exclude_unset=True)
async def get_result_page(run_id: str):
    # v2 (2026-09): exclude_unset 让老 result.json 缺失的 collector_html/collector_md
    # 字段不出现在响应里（而非被 Pydantic 默认值填成 null），前端据此区分
    # 「老数据走整段 HTML 回退」与「新数据原生渲染」
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))
        if not run.pipeline_id:
            raise HTTPException(status_code=404, detail=t("Result page not available"))

        pipeline_id = run.pipeline_id
        pipeline_version = run.pipeline_version or ""

    result = load_result_page(pipeline_id, pipeline_version, run_id)
    if result is None:
        raise HTTPException(status_code=404, detail=t("Result page not found"))
    return result


@router.get("/{run_id}/pipeline-snapshot")
async def get_pipeline_snapshot(run_id: str):
    """获取历史运行时的流水线快照（执行时的版本）

    Phase 2 (2026-07): 快照主存储从磁盘文件迁移到 DB (runs.snapshot_content)。
    优先读 DB，DB 为空时回退读旧磁盘文件，兼容 Phase 1 及之前生产环境的历史 runs。
    """
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=t("Run not found"))

        # v2 (2026-12): 按 run 所属项目解析 credentials/agents，避免多项目读错目录
        project_workdir = None
        if getattr(run, "project_id", None):
            project = await ProjectRepository(session).get_project(run.project_id)
            if project is not None:
                project_workdir = project.workdir

        # Phase 2: 优先从 DB 读取快照
        if getattr(run, "snapshot_content", None):
            data = yaml.safe_load(run.snapshot_content)
            if data is None:
                raise HTTPException(status_code=404, detail=t("Pipeline snapshot is empty"))
            data = _resolve_snapshot_vars(data, run, project_workdir)
            spec = PipelineYAML(**data)
            return spec.model_dump()

        # 回退读旧磁盘快照（Phase 1 及之前创建的 runs，snapshot_content 为空）
        # 注意(2026-07): 生产环境有大量历史 run 依赖磁盘快照，暂时保留此回退
        if not run.pipeline_id:
            raise HTTPException(status_code=404, detail=t("Pipeline snapshot not available"))

        v = run.pipeline_version if run.pipeline_version else ""
        logs_dir = get_logs_dir()
        snapshot_path = logs_dir / run.pipeline_id / f"v_{v}" / "builds" / run_id / "pipeline-snapshot.yaml"

        if not snapshot_path.exists():
            raise HTTPException(status_code=404, detail=t("Pipeline snapshot not found"))

        with open(snapshot_path) as f:
            data = yaml.safe_load(f)

        if data is None:
            raise HTTPException(status_code=404, detail=t("Pipeline snapshot is empty"))

        data = _resolve_snapshot_vars(data, run, project_workdir)

        spec = PipelineYAML(**data)
        return spec.model_dump()
