from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import re
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from taskpps.config import (
    build_log_path,
    build_pipeline_log_path,
    get_logs_dir,
    get_settings,
)
from taskpps.db.engine import get_session_factory
from taskpps.db.repository import RunRepository, TaskRunRepository
from taskpps.domain.context import ExecutionContext
from taskpps.domain.dag import DAG, DAGCycleError
from taskpps.domain.pipeline import ResolvedPipeline, ResolvedSubPipeline, ResolvedTask
from taskpps.engine.step_executor import run_commands, run_steps
from taskpps.events.bus import (
    SIGNAL_PIPELINE_STARTED,
    SIGNAL_RUN_CANCELLED,
    SIGNAL_RUN_COMPLETED,
    SIGNAL_TASK_FINISHED,
    SIGNAL_TASK_STARTED,
    get_event_bus,
)
from taskpps.executors import create_executor
from taskpps.executors.agent_executor import AgentExecutor
from taskpps.executors.base import BaseExecutor, ExecutorResult
from taskpps.executors.invoke import InvokeExecutor
from taskpps.executors.local import LocalExecutor
from taskpps.executors.plugin import PluginExecutor
from taskpps.i18n import t
from taskpps.models.run import RunStatus, TaskStatus
from taskpps.services.artifact_service import (
    collect_default_artifacts,
    collect_task_artifacts,
    substitute_artifact_refs,
)
from taskpps.services.result_page import generate_result_page

logger = logging.getLogger(__name__)
_active_runs: dict[str, PipelineRunner] = {}

_WHEN_PATTERN = re.compile(r'\$\{(?:env\.)?([^}]+)\}\s*(==|!=)\s*"?([^"]*)"?')
_COLLECTOR_PLUGIN_NAME = "test_result_collector"
_OUTPUT_MARKER_RE = re.compile(r"---TRC_OUTPUT_START---\n(.*?)\n---TRC_OUTPUT_END---", re.DOTALL)


def _extract_collector_output(log_content: str) -> str | None:
    match = _OUTPUT_MARKER_RE.search(log_content)
    if match:
        return match.group(1).strip()
    return None


def _get_collector_output(pipeline_id: str, pipeline_version: str, run_id: str, task_name: str) -> str | None:
    log_path = build_log_path(pipeline_id, pipeline_version, run_id, task_name)
    if not log_path.exists():
        return None
    content = log_path.read_text(encoding="utf-8", errors="replace")
    return _extract_collector_output(content)


def _evaluate_when(when_expr: str | None, env: dict[str, str]) -> bool:
    if when_expr is None:
        return True
    match = _WHEN_PATTERN.match(when_expr.strip())
    if not match:
        logger.warning(t("Invalid when expression: {expr}", expr=when_expr))
        return True
    var_name = match.group(1)
    operator = match.group(2)
    expected = match.group(3)
    actual = env.get(var_name, os.environ.get(var_name, ""))
    if operator == "==":
        return actual == expected
    elif operator == "!=":
        return actual != expected
    return True


class PipelineRunner:
    def __init__(self, run_id: str, pipeline: ResolvedPipeline, context: ExecutionContext):
        self.run_id = run_id
        self.pipeline = pipeline
        self.context = context
        self.dag: DAG | None = None
        self._cancelled = False
        self._unexpected_error = False
        self._running_executors: dict[str, Any] = {}
        self._task_run_ids: dict[str, str] = {}
        self._pipeline_id: str = ""
        self._pipeline_version: str = ""
        self._pipeline_log_path: Path | None = None
        self._cancel_signal_path: Path | None = None
        self._start_time: datetime | None = None
        self._error_messages: list[str] = []
        # Issue #106: per-pipeline 并发任务数信号量
        self._task_semaphore: asyncio.Semaphore | None = None

    def _init_cancel_signal_path(self) -> None:
        if self._pipeline_id:
            logs_dir = get_logs_dir()
            v = self._pipeline_version or "unknown"
            self._cancel_signal_path = (
                logs_dir / self._pipeline_id / f"v_{v}" / "builds" / self.run_id / ".cancel-requested"
            )

    def _check_cancel_signal(self) -> bool:
        if self._cancelled:
            return True
        if self._cancel_signal_path and self._cancel_signal_path.exists():
            self._cancelled = True
            self._write_pipeline_log("WARN", "Cross-worker cancel signal detected")
            return True
        return False

    def _cleanup_cancel_signal(self) -> None:
        if self._cancel_signal_path and self._cancel_signal_path.exists():
            with contextlib.suppress(OSError):
                self._cancel_signal_path.unlink()

    def _init_pipeline_log(self) -> None:
        """Initialize pipeline-level console.log for runtime logging."""
        if self._pipeline_id:
            self._pipeline_log_path = build_pipeline_log_path(
                self._pipeline_id, self._pipeline_version or "", self.run_id
            )

            with open(self._pipeline_log_path, "w") as f:
                f.write(f"{'=' * 80}\n")
                f.write("Pipeline Execution Log\n")
                f.write(f"{'=' * 80}\n\n")
                f.write("[PIPELINE:SETUP]\n")
                f.write(f"[SYSTEM] Run ID: {self.run_id}\n")
                f.write(f"[SYSTEM] Pipeline ID: {self._pipeline_id}\n")
                f.write(f"[SYSTEM] Pipeline Version: {self._pipeline_version}\n")
                f.write(f"[SYSTEM] Pipeline Name: {self.pipeline.name}\n")
                f.write(f"[SYSTEM] Start Time: {datetime.now(timezone.utc).isoformat()}\n")
                f.write(f"[SYSTEM] Working Directory: {os.getcwd()}\n")
                f.write(f"[SYSTEM] Python Version: {os.sys.version}\n\n")

                settings = get_settings()
                f.write(f"[CONFIG] Default Timeout: {settings.executor.default_timeout}s\n")
                f.write(f"[CONFIG] Max Workers: {settings.executor.max_workers}\n")
                f.write(f"[CONFIG] Shell: {settings.executor.shell}\n\n")

                if self.pipeline.subpipelines:
                    f.write(f"[PIPELINE] SubPipelines: {len(self.pipeline.subpipelines)}\n")
                    for sub in self.pipeline.subpipelines:
                        f.write(
                            f"[PIPELINE]   - {sub.name}: {len(sub.tasks)} tasks (strategy: {sub.config.execution_strategy})\n"
                        )
                    f.write("\n")
                # Flush Python buffers and push the header to the OS page
                # cache so that a concurrent reader sees it immediately
                # and not just on file-close. See issue #15.
                f.flush()
                with contextlib.suppress(OSError):
                    os.fsync(f.fileno())

    def _write_separator(self, char: str, label: str = "") -> None:
        """Write a full-width separator line with an optional label."""
        if self._pipeline_log_path:
            W = 80
            try:
                with open(self._pipeline_log_path, "a") as f:
                    f.write(char * W + "\n")
                    if label:
                        padding = (W - len(label)) // 2
                        f.write(
                            char + " " * max(padding - 1, 0) + label + " " * max(W - padding - len(label) - 1, 0) + "\n"
                        )
                        f.write(char * W + "\n")
                    f.flush()
            except Exception as e:
                logger.error(f"Failed to write separator to pipeline log: {e}")

    def _write_pipeline_log(self, level: str, message: str) -> None:
        """Write a message to the pipeline-level console.log."""
        if self._pipeline_log_path:
            try:
                timestamp = datetime.now(timezone.utc).isoformat()
                with open(self._pipeline_log_path, "a") as f:
                    f.write(f"[{level}] [{timestamp}] {message}\n")
                    # Flush after every entry so a reader tailing the log
                    # (or the user inspecting console.log right after a
                    # single task completes) sees every line, not just
                    # the last one. Without this, the first few lines
                    # can be lost when the server is still running and
                    # the OS has not yet drained its write buffer.
                    # See issue #15.
                    f.flush()
            except Exception as e:
                logger.error(f"Failed to write to pipeline log: {e}")

    async def run(self) -> None:
        if not self.pipeline.subpipelines:
            logger.info("PipelineRunner: no subpipelines, marking run as SUCCESS (nothing to execute)")
            _active_runs[self.run_id] = self
            self._start_time = datetime.now(timezone.utc)
            try:
                async with get_session_factory()() as session:
                    run_repo = RunRepository(session)
                    end_time = datetime.now(timezone.utc)
                    await run_repo.update_run_status(
                        self.run_id,
                        RunStatus.SUCCESS,
                        started_at=self._start_time,
                        finished_at=end_time,
                    )
                await self._execute_post_phase(RunStatus.SUCCESS)
                try:
                    collector_md = self._find_collector_output()
                    generate_result_page(
                        run_id=self.run_id,
                        pipeline_name=self.pipeline.name,
                        pipeline_id=self._pipeline_id,
                        pipeline_version=self._pipeline_version,
                        status=RunStatus.SUCCESS.value,
                        started_at=self._start_time.isoformat() if self._start_time else None,
                        finished_at=end_time.isoformat() if end_time else None,
                        tasks=[],
                        collector_md=collector_md,
                        collector_mode="replace" if collector_md else None,
                    )
                except Exception as rp_err:
                    logger.warning("Failed to generate result page: %s", rp_err)
            finally:
                _active_runs.pop(self.run_id, None)
            return

        _active_runs[self.run_id] = self
        self._start_time = datetime.now(timezone.utc)
        self._init_pipeline_log()
        self._init_cancel_signal_path()

        # Issue #106: 初始化 per-pipeline 并发任务数信号量
        max_concurrent_tasks = self.pipeline.top_config.max_concurrent_tasks
        if not isinstance(max_concurrent_tasks, int) or max_concurrent_tasks <= 0:
            max_concurrent_tasks = 5
        self._task_semaphore = asyncio.Semaphore(max_concurrent_tasks)

        logger.info("PipelineRunner: starting pipeline '%s' run_id=%s", self.pipeline.name, self.run_id)

        _final_status_updated = False
        try:
            event_bus = get_event_bus()
            event_bus.emit(SIGNAL_PIPELINE_STARTED, sender=self, run_id=self.run_id, pipeline=self.pipeline.name)

            self._write_pipeline_log("INFO", f"Pipeline '{self.pipeline.name}' started")
            self._write_pipeline_log("INFO", f"Total subpipelines: {len(self.pipeline.subpipelines)}")

            async with get_session_factory()() as session:
                run_repo = RunRepository(session)
                await run_repo.update_run_status(self.run_id, RunStatus.RUNNING, started_at=self._start_time)

            try:
                sub_levels = self._build_subpipeline_levels()
                logger.info("PipelineRunner: built %d execution levels", len(sub_levels))
            except Exception as e:
                error_msg = f"Failed to build subpipeline execution levels: {e}"
                logger.exception(error_msg)
                self._write_pipeline_log("ERROR", error_msg)
                self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
                self._unexpected_error = True
                self._error_messages.append(error_msg)
                sub_levels = []

            if sub_levels:
                self._write_pipeline_log("INFO", f"Execution levels: {len(sub_levels)}")

            failed_subpipelines: set[str] = set()
            completed_subpipelines: set[str] = set()

            try:
                for level_idx, level in enumerate(sub_levels):
                    if self._check_cancel_signal():
                        self._write_pipeline_log("WARN", "Pipeline execution cancelled")
                        break

                    self._write_pipeline_log("INFO", f"Executing level {level_idx + 1}/{len(sub_levels)}: {level}")

                    subs_to_run = []
                    for sub_name in level:
                        if sub_name in failed_subpipelines:
                            self._write_pipeline_log("SKIP", f"SubPipeline '{sub_name}' skipped (dependency failed)")
                            continue
                        subs_to_run.append(sub_name)

                    if not subs_to_run:
                        continue

                    # Within a level, subpipelines have no remaining
                    # inter-dependencies. We still run them one at a time
                    # in YAML order rather than with asyncio.gather so that
                    # console.log is written in a single coherent stream
                    # per subpipeline, instead of being interleaved across
                    # them. See issue #13.
                    for sub_name in subs_to_run:
                        if self._check_cancel_signal():
                            break
                        try:
                            result = await self._execute_subpipeline(sub_name)
                        except BaseException as exc:
                            result = exc

                        sub = self.pipeline.get_subpipeline_by_name(sub_name)
                        if sub is None:
                            failed_subpipelines.add(sub_name)
                            self._write_pipeline_log("ERROR", f"SubPipeline '{sub_name}' not found")
                            continue

                        if isinstance(result, BaseException):
                            error_msg = f"SubPipeline '{sub_name}' raised unexpected exception: {result}"
                            logger.exception(error_msg)
                            self._write_pipeline_log("ERROR", error_msg)
                            self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
                            self._unexpected_error = True
                            self._error_messages.append(error_msg)
                            failed_subpipelines.add(sub_name)
                            for dep_sub in self._get_subpipeline_dependents(sub_name):
                                failed_subpipelines.add(dep_sub)
                        elif isinstance(result, dict) and not result.get("success"):
                            failed_tasks = result.get("failed_tasks", [])
                            error_detail = result.get("error", "")
                            error_msg = f"SubPipeline '{sub_name}' failed: {', '.join(failed_tasks)}"
                            if error_detail:
                                error_msg += f" ({error_detail})"
                            self._write_pipeline_log(
                                "FAILED", f"SubPipeline '{sub_name}' failed. Failed tasks: {failed_tasks}"
                            )
                            self._error_messages.append(error_msg)
                            failed_subpipelines.add(sub_name)
                            on_failure = sub.config.on_failure
                            if on_failure != "continue":
                                for dep_sub in self._get_subpipeline_dependents(sub_name):
                                    failed_subpipelines.add(dep_sub)
                                    self._write_pipeline_log(
                                        "SKIP", f"Marking dependent subpipeline '{dep_sub}' as failed"
                                    )
                        else:
                            # v2 (2026-09): 成功汇总已由 _execute_subpipeline 输出（含完成数），
                            # 这里不再重复写 "completed successfully" 造成重复日志
                            completed_subpipelines.add(sub_name)

            except Exception as e:
                error_msg = f"Pipeline runner {self.run_id} encountered an unexpected error: {e}"
                logger.exception(error_msg)
                self._write_pipeline_log("ERROR", error_msg)
                self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
                self._unexpected_error = True
                self._error_messages.append(str(e))

            end_time = datetime.now(timezone.utc)
            duration = end_time - self._start_time

            async with get_session_factory()() as session:
                run_repo = RunRepository(session)

                if self._cancelled:
                    final_status = RunStatus.CANCELLED
                    self._write_pipeline_log("CANCELLED", f"Pipeline cancelled after {duration}")
                elif self._unexpected_error:
                    final_status = RunStatus.FAILED
                    self._write_pipeline_log("FAILED", f"Pipeline failed after {duration} (unexpected error)")
                elif failed_subpipelines:
                    final_status = RunStatus.PARTIAL if completed_subpipelines else RunStatus.FAILED
                    self._write_pipeline_log(
                        "PARTIAL" if final_status == RunStatus.PARTIAL else "FAILED",
                        f"Pipeline finished with status: {final_status.value}. "
                        f"Failed: {len(failed_subpipelines)}, Completed: {len(completed_subpipelines)}. Duration: {duration}",
                    )
                else:
                    final_status = RunStatus.SUCCESS
                    self._write_pipeline_log("SUCCESS", f"Pipeline completed successfully after {duration}")
                logger.info(
                    "PipelineRunner: finished run_id=%s status=%s duration=%s",
                    self.run_id,
                    final_status.value,
                    duration,
                )

                run_error = "; ".join(self._error_messages) if self._error_messages else None
                await run_repo.update_run_status(self.run_id, final_status, finished_at=end_time, error=run_error)
                _final_status_updated = True

                task_repo = TaskRunRepository(session)
                task_runs = await task_repo.list_task_runs(self.run_id)
                tasks_data = [
                    {
                        "task_name": t.task_name,
                        "status": t.status.value if hasattr(t.status, "value") else str(t.status),
                    }
                    for t in task_runs
                ]

            task_names = [f"{sub.name}.{t.name}" for sub in self.pipeline.subpipelines for t in sub.tasks]
            try:
                await collect_default_artifacts(
                    run_id=self.run_id,
                    pipeline_name=self.pipeline.name,
                    pipeline_id=self._pipeline_id,
                    pipeline_version=self._pipeline_version,
                    status=final_status.value,
                    started_at=self._start_time,
                    finished_at=end_time,
                    task_names=task_names,
                )
                self._write_pipeline_log("INFO", "Default artifacts collected (log.txt + meta.json)")
            except Exception as art_err:
                self._write_pipeline_log("WARN", f"Failed to collect default artifacts: {art_err}")

            if self.pipeline.artifacts:
                workspace = self.context.get_workspace()
                try:
                    from taskpps.services.artifact_service import collect_task_artifacts as collect_pipeline_artifacts

                    await collect_pipeline_artifacts(
                        self.run_id, "pipeline", self.pipeline.artifacts, Path(workspace) if workspace else Path.cwd()
                    )
                    self._write_pipeline_log(
                        "INFO", f"Collected {len(self.pipeline.artifacts)} pipeline-level artifact(s)"
                    )
                except Exception as art_err:
                    self._write_pipeline_log("WARN", f"Failed to collect pipeline artifacts: {art_err}")

            await self._execute_post_phase(final_status)

            try:
                collector_md = self._find_collector_output()
                generate_result_page(
                    run_id=self.run_id,
                    pipeline_name=self.pipeline.name,
                    pipeline_id=self._pipeline_id,
                    pipeline_version=self._pipeline_version,
                    status=final_status.value,
                    started_at=self._start_time.isoformat() if self._start_time else None,
                    finished_at=end_time.isoformat() if end_time else None,
                    tasks=tasks_data,
                    collector_md=collector_md,
                    collector_mode="replace" if collector_md else None,
                )
                self._write_pipeline_log("INFO", "Result page generated")
            except Exception as rp_err:
                self._write_pipeline_log("WARN", f"Failed to generate result page: {rp_err}")

            self._write_pipeline_log("PIPELINE:TEARDOWN", "")
            self._write_pipeline_log("SYSTEM", f"End Time: {end_time.isoformat()}")
            self._write_pipeline_log("SYSTEM", f"Duration: {duration}")
            self._write_pipeline_log("SYSTEM", "=" * 80)

            event_bus.emit(SIGNAL_RUN_COMPLETED, sender=self, run_id=self.run_id, status=final_status)
        except asyncio.CancelledError:
            # Issue #66: CancelledError (BaseException) 跳过正常终态更新,
            # 由 finally 兜底设置终态。不重新抛出,避免 run() 抛异常给调用方。
            self._cancelled = True
            logger.warning("PipelineRunner: run_id=%s cancelled unexpectedly", self.run_id)
        finally:
            # Issue #66: 兜底确保 run 总是到达终态。
            # asyncio.CancelledError (BaseException) 不会被 except Exception 捕获,
            # 会跳过上方的最终状态更新,导致 run 永远停在 RUNNING。
            if not _final_status_updated:
                fallback_status = RunStatus.CANCELLED if self._cancelled else RunStatus.FAILED
                logger.warning(
                    "PipelineRunner: run_id=%s ended without final status update, setting to %s",
                    self.run_id,
                    fallback_status.value,
                )
                try:
                    async with get_session_factory()() as session:
                        run_repo = RunRepository(session)
                        await run_repo.update_run_status(
                            self.run_id,
                            fallback_status,
                            finished_at=datetime.now(timezone.utc),
                            error="; ".join(self._error_messages) if self._error_messages else None,
                        )
                except Exception:
                    logger.exception("PipelineRunner: failed to set fallback terminal status for run %s", self.run_id)

            # Issue #68: 兜底确保卡在 RUNNING/PENDING 的 task 也到达终态。
            # 当 run 被 CancelledError 或其他异常中断时,部分 task 可能
            # 已设为 RUNNING 但尚未收到终态更新,导致 UI 上永远显示"运行中"。
            try:
                async with get_session_factory()() as session:
                    task_repo = TaskRunRepository(session)
                    task_fallback = TaskStatus.CANCELLED if self._cancelled else TaskStatus.FAILED
                    await task_repo.update_stuck_tasks(
                        self.run_id,
                        task_fallback,
                        finished_at=datetime.now(timezone.utc),
                    )
            except Exception:
                logger.exception(
                    "PipelineRunner: failed to set fallback terminal status for tasks in run %s", self.run_id
                )

            self._cleanup_cancel_signal()
            _active_runs.pop(self.run_id, None)

    def _build_subpipeline_levels(self) -> list[list[str]]:
        in_degree: dict[str, int] = {}
        adjacency: dict[str, list[str]] = {}
        # Track the original YAML position of each subpipeline so the
        # level ordering is deterministic and matches what the user wrote
        # in the YAML file (set iteration order is not guaranteed and
        # would otherwise produce a confusing console.log). See issue #13.
        yaml_index: dict[str, int] = {}

        for idx, sub in enumerate(self.pipeline.subpipelines):
            if sub.name not in in_degree:
                in_degree[sub.name] = 0
                adjacency[sub.name] = []
                yaml_index[sub.name] = idx

        for sub in self.pipeline.subpipelines:
            for dep in sub.depends_on:
                if dep not in in_degree:
                    raise ValueError(
                        t("SubPipeline '{name}' depends on unknown subpipeline '{dep}'", name=sub.name, dep=dep)
                    )
                adjacency[dep].append(sub.name)
                in_degree[sub.name] += 1

        levels = []
        remaining = set(in_degree.keys())

        while remaining:
            ready = [name for name in remaining if in_degree[name] == 0]
            if not ready:
                raise DAGCycleError(t("Cycle detected among subpipelines: {names}", names=remaining))
            ready.sort(key=lambda n: yaml_index[n])
            levels.append(ready)
            for name in ready:
                remaining.remove(name)
                for neighbor in adjacency[name]:
                    in_degree[neighbor] -= 1

        return levels

    def _get_subpipeline_dependents(self, sub_name: str) -> set[str]:
        result = set()
        for sub in self.pipeline.subpipelines:
            if sub_name in sub.depends_on:
                result.add(sub.name)
                result.update(self._get_subpipeline_dependents(sub.name))
        return result

    async def _execute_subpipeline(self, sub_name: str) -> dict:
        sub = self.pipeline.get_subpipeline_by_name(sub_name)
        if sub is None:
            logger.error("PipelineRunner: subpipeline '%s' not found", sub_name)
            return {"success": False, "error": f"SubPipeline '{sub_name}' not found"}

        logger.info(
            "PipelineRunner: executing subpipeline '%s' strategy=%s tasks=%d",
            sub_name,
            sub.config.execution_strategy,
            len(sub.tasks),
        )
        self.context.get_subpipeline_env(sub)
        # v2 (2026-09): SETUP 标签必须先于分隔线写入，前端才能把分隔线归到本子流水线
        self._write_pipeline_log(f"SUB:{sub_name}:SETUP", "")
        self._write_separator("=", f"[subpipeline] {sub_name} start")
        self._write_pipeline_log("INFO", f"Starting SubPipeline '{sub_name}' with {len(sub.tasks)} tasks")

        try:
            # parallel 策略下不添加隐式顺序依赖,使无 depends_on 的 task 落入同一
            # level 由 asyncio.gather 并发执行;sequential 保持隐式链式依赖。
            # See issue #83.
            dag = DAG(sub.tasks, implicit_sequential=(sub.config.execution_strategy != "parallel"))
            levels = dag.get_execution_levels()
        except (DAGCycleError, ValueError) as e:
            error_msg = f"SubPipeline '{sub_name}' DAG error: {e}"
            logger.error(t(error_msg))
            self._write_pipeline_log("ERROR", error_msg)
            self._write_separator("=", f"[subpipeline] {sub_name} end")
            return {"success": False, "error": str(e)}

        self._write_pipeline_log("INFO", f"SubPipeline '{sub_name}' has {len(levels)} execution levels")

        failed_tasks: set[str] = set()
        # v2 (2026-07): 追踪基础设施故障（如 connection lost）的 task，
        # 这些 task 即使 on_failure=continue 也必须 block 后续 task（Issue #202）
        infra_failed_tasks: set[str] = set()
        completed_tasks: set[str] = set()
        task_error_details: list[str] = []  # 收集每个失败任务的根因
        strategy = sub.config.execution_strategy
        self._write_pipeline_log("INFO", f"Execution strategy: {strategy}")

        for level_idx, level in enumerate(levels):
            if self._check_cancel_signal():
                self._write_pipeline_log("WARN", f"SubPipeline '{sub_name}' cancelled at level {level_idx + 1}")
                break

            if level_idx > 0:
                # v2 (2026-09): 上一级任务 TEARDOWN 后重新声明子流水线作用域，
                # 使层级/执行策略日志归属子流水线而不是最后一个任务（前端按最近标签归属）
                self._write_pipeline_log(f"SUB:{sub_name}:SETUP", "")
            self._write_pipeline_log("DEBUG", f"SubPipeline '{sub_name}' level {level_idx + 1}: {level}")

            tasks_to_run = []
            for task_name in level:
                task = sub.get_task_by_name(task_name)
                if task is None:
                    continue

                qualified_name = f"{sub.name}.{task_name}"

                should_skip = False
                for dep in task.depends_on:
                    qualified_dep = f"{sub.name}.{dep}"
                    if qualified_dep in failed_tasks:
                        dep_task = sub.get_task_by_name(dep)
                        if dep_task is None:
                            should_skip = True
                            break
                        # v2 (2026-07): 基础设施故障（如 connection lost）始终 block，
                        # 因为后续 task 同样会因为基础设施问题而无法执行（Issue #202）
                        if qualified_dep in infra_failed_tasks:
                            should_skip = True
                            break
                        # 当前 task 或失败依赖 task 任一设置 on_failure=continue 即不跳过
                        task_on_failure = task.on_failure or sub.config.on_failure
                        dep_on_failure = dep_task.on_failure or sub.config.on_failure
                        if task_on_failure != "continue" and dep_on_failure != "continue":
                            should_skip = True
                            break

                if should_skip:
                    async with get_session_factory()() as session:
                        task_repo = TaskRunRepository(session)
                        task_run_id = self._task_run_ids.get(qualified_name)
                        if task_run_id:
                            await task_repo.update_task_status(task_run_id, TaskStatus.SKIPPED)
                    failed_tasks.add(qualified_name)
                    # v2 (2026-07): 基础设施故障沿依赖链传播，
                    # 被基础设施故障 block 的 task 也视为基础设施故障（Issue #202）
                    for dep in task.depends_on:
                        if f"{sub.name}.{dep}" in infra_failed_tasks:
                            infra_failed_tasks.add(qualified_name)
                            break
                    self._write_pipeline_log("SKIP", f"Task '{qualified_name}' skipped (dependency failed)")
                    continue

                tasks_to_run.append(task)

            if tasks_to_run:
                if strategy == "parallel":
                    self._write_pipeline_log("DEBUG", f"Executing {len(tasks_to_run)} tasks in parallel")
                    # Issue #115: parallel 策略下,将 pipeline 的 max_concurrent_tasks
                    # 作为 agent 默认 max_parallel,避免同一 agent 的任务被串行化。
                    effective_max_parallel = sub.config.max_concurrent_tasks
                    if not isinstance(effective_max_parallel, int) or effective_max_parallel <= 0:
                        effective_max_parallel = 5
                    # Issue #124: parallel 分支需要支持 cancel 信号,使用受控并发
                    # 避免 asyncio.gather 一次性启动所有 task 后无法中断排队的任务。
                    parallel_semaphore = asyncio.Semaphore(effective_max_parallel)
                    task_list = list(tasks_to_run)
                    results: list[ExecutorResult | BaseException | None] = [None] * len(task_list)
                    pending: set[asyncio.Task] = set()
                    task_index_map: dict[asyncio.Task, int] = {}
                    next_task_idx = 0

                    async def _run_with_limit(task: ResolvedTask) -> ExecutorResult:
                        async with parallel_semaphore:  # noqa: B023
                            if self._check_cancel_signal():
                                return ExecutorResult(exit_code=-1, stdout="Task cancelled")
                            return await self._execute_task(
                                task,
                                sub_name,
                                max_parallel=effective_max_parallel,  # noqa: B023
                            )

                    def _schedule_task(idx: int) -> None:
                        nonlocal next_task_idx
                        coro = _run_with_limit(task_list[idx])  # noqa: B023
                        aio_task = asyncio.create_task(coro)
                        pending.add(aio_task)  # noqa: B023
                        task_index_map[aio_task] = idx  # noqa: B023
                        next_task_idx += 1

                    initial_batch = min(effective_max_parallel, len(task_list))
                    for i in range(initial_batch):
                        _schedule_task(i)

                    while pending:
                        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
                        for aio_task in done:
                            idx = task_index_map.pop(aio_task)
                            try:
                                results[idx] = aio_task.result()
                            except asyncio.CancelledError:
                                results[idx] = ExecutorResult(exit_code=-1, stdout="Task cancelled")
                            except BaseException as e:
                                results[idx] = e

                        if self._check_cancel_signal():
                            self._write_pipeline_log(
                                "WARN",
                                f"SubPipeline '{sub_name}' cancelled; stopping queued parallel tasks",
                            )
                            for aio_task in pending:
                                aio_task.cancel()
                            if pending:
                                await asyncio.gather(*pending, return_exceptions=True)
                            for aio_task in pending:
                                idx = task_index_map.pop(aio_task)
                                results[idx] = ExecutorResult(exit_code=-1, stdout="Task cancelled")
                            break

                        while next_task_idx < len(task_list) and len(pending) < effective_max_parallel:
                            _schedule_task(next_task_idx)

                    # 将 cancel 导致的 None 补齐为取消结果
                    for idx, result in enumerate(results):
                        if result is None:
                            results[idx] = ExecutorResult(exit_code=-1, stdout="Task cancelled")
                else:
                    self._write_pipeline_log("DEBUG", f"Executing {len(tasks_to_run)} tasks sequentially")
                    results = []
                    for task in tasks_to_run:
                        if self._check_cancel_signal():
                            break
                        result = await self._execute_task(task, sub_name)
                        results.append(result)

                for task, result in zip(tasks_to_run, results, strict=False):
                    qualified_name = f"{sub.name}.{task.name}"
                    if isinstance(result, Exception) or (isinstance(result, ExecutorResult) and not result.success):
                        failed_tasks.add(qualified_name)
                        if isinstance(result, ExecutorResult):
                            exit_code = result.exit_code
                            # v2 (2026-07): 基础设施故障标记传播到 infra_failed_tasks，
                            # 使后续 task 即使 on_failure=continue 也被 block（Issue #202）
                            if result.is_infrastructure_failure:
                                infra_failed_tasks.add(qualified_name)
                            # 收集任务错误根因(取 stderr 前 200 字符,避免 run.error 过长)
                            err_detail = (result.stderr or "").strip()[:200]
                            if err_detail:
                                task_error_details.append(f"{qualified_name}: {err_detail}")
                            if exit_code < 0:
                                self._write_pipeline_log(
                                    "FAILED",
                                    f"Task '{qualified_name}' failed with exit code: {exit_code} (process was killed by signal or did not start properly)",
                                )
                            else:
                                self._write_pipeline_log(
                                    "FAILED", f"Task '{qualified_name}' failed with exit code: {exit_code}"
                                )
                        else:
                            exit_code = -1
                            err_detail = str(result).strip()[:200]
                            task_error_details.append(f"{qualified_name}: {err_detail}")
                            self._write_pipeline_log(
                                "FAILED", f"Task '{qualified_name}' failed with unexpected exception: {result}"
                            )
                    else:
                        completed_tasks.add(qualified_name)
                        exit_code = result.exit_code if isinstance(result, ExecutorResult) else 0
                        self._write_pipeline_log(
                            "SUCCESS", f"Task '{qualified_name}' completed with exit code: {exit_code}"
                        )

        # v2 (2026-09): 汇总日志前重新声明子流水线作用域，
        # 否则前端（按最近标签归属）会把汇总挂到最后一个任务名下
        self._write_pipeline_log(f"SUB:{sub_name}:SETUP", "")
        if failed_tasks:
            self._write_pipeline_log(
                "FAILED", f"SubPipeline '{sub_name}' finished with {len(failed_tasks)} failed tasks"
            )
            await self._execute_subpipeline_post(sub, sub_name, has_failures=True)
            self._write_pipeline_log(f"SUB:{sub_name}:TEARDOWN", "")
            self._write_pipeline_log("INFO", f"SubPipeline '{sub_name}' finished")
            self._write_separator("=", f"[subpipeline] {sub_name} end")
            return {
                "success": False,
                "failed_tasks": list(failed_tasks),
                "error": "; ".join(task_error_details) if task_error_details else "",
            }

        self._write_pipeline_log(
            "SUCCESS",
            f"SubPipeline '{sub_name}' completed successfully ({len(completed_tasks)}/{len(sub.tasks)} tasks)",
        )

        if sub.artifacts:
            workspace = self.context.get_workspace()
            try:
                await collect_task_artifacts(
                    self.run_id, sub_name, sub.artifacts, Path(workspace) if workspace else Path.cwd()
                )
                self._write_pipeline_log(
                    "INFO", f"Collected {len(sub.artifacts)} subpipeline-level artifact(s) for '{sub_name}'"
                )
            except Exception as art_err:
                self._write_pipeline_log("WARN", f"Failed to collect subpipeline artifacts for '{sub_name}': {art_err}")

        await self._execute_subpipeline_post(sub, sub_name, has_failures=False)

        self._write_pipeline_log(f"SUB:{sub_name}:TEARDOWN", "")
        self._write_pipeline_log("INFO", f"SubPipeline '{sub_name}' finished")
        self._write_separator("=", f"[subpipeline] {sub_name} end")
        return {"success": True}

    async def _execute_task(
        self, task: ResolvedTask, sub_name: str = "", max_parallel: int | None = None
    ) -> ExecutorResult:
        # Issue #106: 获取 per-pipeline 并发槽位
        if self._task_semaphore:
            await self._task_semaphore.acquire()
        try:
            return await self._execute_task_inner(task, sub_name, max_parallel=max_parallel)
        finally:
            if self._task_semaphore:
                self._task_semaphore.release()

    async def _execute_task_inner(
        self, task: ResolvedTask, sub_name: str = "", max_parallel: int | None = None
    ) -> ExecutorResult:
        event_bus = get_event_bus()

        qualified_name = f"{sub_name}.{task.name}" if sub_name else task.name
        task_run_id = self._task_run_ids.get(qualified_name, "")

        if self._pipeline_id:
            log_path = build_log_path(self._pipeline_id, self._pipeline_version or "", self.run_id, qualified_name)
        else:
            log_path = Path(self._task_run_ids.get(qualified_name, "task.log"))

        env = self.context.get_task_env(task)
        env["TASKPPS_RUN_ID"] = self.run_id
        env["TASKPPS_TASK_ID"] = task_run_id or qualified_name
        env["TASKPPS_PIPELINE_ID"] = self._pipeline_id or ""
        env["TASKPPS_PIPELINE_VERSION"] = self._pipeline_version or ""
        env["TASKPPS_LOGS_DIR"] = str(get_logs_dir())

        for key, val in env.items():
            if isinstance(val, str) and "${artifact:" in val:
                env[key] = substitute_artifact_refs(val, self.run_id, sub_name)

        logger.debug(
            f"[DEBUG-EXEC] _execute_task '{qualified_name}': task_type={task.task_type}, command={task.command!r:.200}, commands={task.commands}, steps={task.steps}, cwd={task.cwd}"
        )
        logger.debug(
            f"[DEBUG-EXEC] _execute_task '{qualified_name}': timeout={task.timeout}, retry={task.retry}, log_path={log_path}"
        )

        # v2 (2026-12): 使用执行时完整 env（含 settings.env / 运行参数）求值 when；
        # 旧实现遗漏 settings.env，且加载阶段已把 when 模板替换掉（见 pipeline_loader）。
        if not _evaluate_when(task.when, env):
            logger.info("PipelineRunner: task '%s' skipped due to when condition", qualified_name)
            async with get_session_factory()() as session:
                task_repo = TaskRunRepository(session)
                if task_run_id:
                    await task_repo.update_task_status(task_run_id, TaskStatus.SKIPPED)
            self._write_pipeline_log("SKIP", f"Task '{qualified_name}' skipped (when condition not met)")
            return ExecutorResult(exit_code=0, stdout="Task skipped (when condition not met)")

        if self._check_cancel_signal():
            logger.info("PipelineRunner: task '%s' cancelled before execution", qualified_name)
            async with get_session_factory()() as session:
                task_repo = TaskRunRepository(session)
                if task_run_id:
                    await task_repo.update_task_status(task_run_id, TaskStatus.CANCELLED)
            self._write_pipeline_log("CANCELLED", f"Task '{qualified_name}' cancelled before execution")
            return ExecutorResult(exit_code=-1, stdout="Task cancelled")

        # v2 (2026-09): SETUP 标签先于分隔线写入，保证前端把 [task] start 分隔线归到本任务
        self._write_pipeline_log(f"TASK:{qualified_name}:SETUP", "")
        self._write_separator("-", f"[task] {qualified_name} start")
        self._write_pipeline_log(
            "INFO", f"Executing task '{qualified_name}' (type: {task.task_type}, timeout: {task.timeout or 'default'})"
        )
        if task.cwd:
            self._write_pipeline_log("INFO", f"  cwd: {task.cwd}")

        if task.task_type == "invoke":
            self._write_pipeline_log("CMD", f"  invoke: {task.invoke_task}")
        elif task.task_type == "plugin" and task.plugin:
            self._write_pipeline_log("CMD", f"  plugin: {task.plugin} (params={len(task.plugin_params)} keys)")
        elif task.task_type == "steps" and task.steps:
            self._write_pipeline_log("CMD", f"  steps: {len(task.steps)} step(s)")
        elif task.commands:
            self._write_pipeline_log("CMD", f"  commands: {len(task.commands)} command(s)")
        else:
            cmd = task.command or ""
            self._write_pipeline_log("CMD", f"  command: {cmd}")

        async with get_session_factory()() as session:
            task_repo = TaskRunRepository(session)
            await task_repo.update_task_status(task_run_id, TaskStatus.RUNNING, started_at=datetime.now(timezone.utc))

        event_bus.emit(SIGNAL_TASK_STARTED, sender=self, run_id=self.run_id, task=qualified_name)

        # v2 (2026-12): Agent 任务未显式配置 timeout 时传 None，让 AgentExecutor 使用
        # 客户端级 default_timeout / 全局默认值；其他执行器仍在此解析全局默认值。
        task_timeout = task.timeout if task.timeout and task.timeout > 0 else None
        timeout = task_timeout or get_settings().executor.default_timeout
        # v2 (2026-12): 负 retry 会让 range(max_retries + 1) 为空，任务被静默跳过并误报成功，
        # 边界值按 0 处理（至少执行一次）。
        max_retries = max(0, task.retry)

        last_result = ExecutorResult(exit_code=0)
        # v2 (2026-09): 空命令属于确定性配置错误，重试无法恢复，用标志跳出重试循环
        fatal_config_error = False
        for attempt in range(max_retries + 1):
            if attempt > 0:
                logger.info(t("Task '{task}' retry {n}/{max}", task=task.name, n=attempt, max=max_retries))
                self._write_pipeline_log("RETRY", f"Task '{qualified_name}' retry {attempt}/{max_retries} (waiting 5s)")
                await asyncio.sleep(5)
                with open(log_path, "a") as f:
                    f.write(t("\n[RETRY {n}/{max}] waiting 5s...\n", n=attempt, max=max_retries))

            effective_cwd = task.cwd or self.context.get_workspace()

            try:
                executor = create_executor(task, self.context.project_workdir, max_parallel=max_parallel)
                self._running_executors[task.name] = executor

                # 为 AgentExecutor 设置运行上下文,用于服务器面板显示运行中命令
                if isinstance(executor, AgentExecutor):
                    executor.run_id = self.run_id
                    executor.task_name = qualified_name
                exec_timeout = task_timeout if isinstance(executor, AgentExecutor) else timeout

                logger.debug(
                    f"[DEBUG-EXEC] _execute_task '{qualified_name}': attempt={attempt}, executor={type(executor).__name__}, effective_cwd={effective_cwd}"
                )

                if effective_cwd and isinstance(executor, LocalExecutor) and not os.path.isdir(effective_cwd):
                    self._write_pipeline_log(
                        "WARN", f"Task '{qualified_name}' cwd does not exist: {effective_cwd}, using current dir"
                    )
                    effective_cwd = os.getcwd()

                if isinstance(executor, InvokeExecutor):
                    logger.debug(f"[DEBUG-EXEC] '{qualified_name}': InvokeExecutor path")
                    logger.info("PipelineRunner: task '%s' dispatching to InvokeExecutor", qualified_name)
                    result = await executor.execute(
                        command="",
                        env=env,
                        log_path=log_path,
                        timeout=exec_timeout,
                        invoke_task=task.invoke_task,
                        invoke_args=task.invoke_args,
                        invoke_kwargs=task.invoke_kwargs,
                    )
                elif isinstance(executor, PluginExecutor):
                    logger.debug(f"[DEBUG-EXEC] '{qualified_name}': PluginExecutor path")
                    logger.info("PipelineRunner: task '%s' dispatching to PluginExecutor", qualified_name)
                    result = await executor.execute(
                        command="",
                        env=env,
                        log_path=log_path,
                        timeout=exec_timeout,
                    )
                elif task.task_type == "steps" and task.steps:
                    logger.debug(f"[DEBUG-EXEC] '{qualified_name}': steps path, {len(task.steps)} steps")
                    logger.info(
                        "PipelineRunner: task '%s' dispatching to steps executor (%d steps)",
                        qualified_name,
                        len(task.steps),
                    )
                    result = await self._execute_steps(executor, task, env, log_path, exec_timeout, effective_cwd)
                elif task.commands:
                    logger.debug(f"[DEBUG-EXEC] '{qualified_name}': commands path, {len(task.commands)} commands")
                    logger.info(
                        "PipelineRunner: task '%s' dispatching to commands executor (%d commands)",
                        qualified_name,
                        len(task.commands),
                    )
                    result = await self._execute_commands(executor, task, env, log_path, exec_timeout, effective_cwd)
                else:
                    cmd = task.command or ""
                    if not cmd.strip():
                        # v2 (2026-09): 空命令由 no-op 成功改为配置错误失败 —
                        # 不调用 executor（避免 `bash -c ""` 的假成功），确定性错误不重试。
                        result = ExecutorResult(
                            exit_code=1,
                            stderr=f"Task '{qualified_name}' has an empty command",
                        )
                        fatal_config_error = True
                    else:
                        logger.debug(f"[DEBUG-EXEC] '{qualified_name}': single command path, cmd={cmd!r:.200}")
                        logger.info("PipelineRunner: task '%s' dispatching to single command executor", qualified_name)
                        result = await executor.execute(
                            command=cmd,
                            env=env,
                            log_path=log_path,
                            timeout=exec_timeout,
                            cwd=effective_cwd,
                        )
            except Exception as e:
                error_msg = f"Unexpected error executing task '{qualified_name}': {e}"
                logger.exception(error_msg)
                self._write_pipeline_log("ERROR", error_msg)
                self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
                # 将错误信息写入 task.log,确保 UI 上可查看
                try:
                    log_path.parent.mkdir(parents=True, exist_ok=True)
                    with open(log_path, "a") as f:
                        f.write(f"\n[ERROR] {error_msg}\n")
                        f.write(f"[ERROR] Traceback:\n{traceback.format_exc()}")
                except Exception:
                    pass
                result = ExecutorResult(exit_code=1, stderr=str(e))
            finally:
                # CancelledError 是 BaseException,不会被 except Exception 捕获,
                # 必须在 finally 中清理 _running_executors,避免 executor 引用泄漏
                executor = self._running_executors.pop(task.name, None)
                # 清理 executor 内部注册的 output callback,防止内存泄漏
                if isinstance(executor, AgentExecutor):
                    executor.cleanup()
            last_result = result

            logger.debug(
                f"[DEBUG-EXEC] '{qualified_name}': result exit_code={result.exit_code}, success={result.success}, stderr={result.stderr!r:.200}"
            )
            self._write_pipeline_log(
                "DEBUG", f"Task '{qualified_name}' result: exit_code={result.exit_code}, success={result.success}"
            )

            if result.success:
                break
            if fatal_config_error:
                # 确定性配置错误不进入下一次重试（否则每次重试都等待 5s 且必然失败）
                break

        if self._cancelled:
            task_status = TaskStatus.CANCELLED
        else:
            task_status = TaskStatus.SUCCESS if last_result.success else TaskStatus.FAILED

        async with get_session_factory()() as session:
            task_repo = TaskRunRepository(session)
            task_error: str | None = None
            if task_status == TaskStatus.FAILED:
                task_error = last_result.stderr[:500] if last_result.stderr else f"exit_code={last_result.exit_code}"
            await task_repo.update_task_status(
                task_run_id,
                task_status,
                exit_code=last_result.exit_code,
                error=task_error,
                finished_at=datetime.now(timezone.utc),
            )

        event_bus.emit(SIGNAL_TASK_FINISHED, sender=self, run_id=self.run_id, task=qualified_name, status=task_status)

        if task.artifacts:
            workdir = Path(effective_cwd) if effective_cwd else Path.cwd()
            try:
                await collect_task_artifacts(self.run_id, qualified_name, task.artifacts, workdir)
                self._write_pipeline_log(
                    "INFO", f"Collected {len(task.artifacts)} artifact(s) for task '{qualified_name}'"
                )
            except Exception as art_err:
                self._write_pipeline_log("WARN", f"Failed to collect artifacts for task '{qualified_name}': {art_err}")

        if not last_result.success:
            self._write_pipeline_log("ERROR", f"Task '{qualified_name}' failed with exit code {last_result.exit_code}")
            if last_result.stderr:
                self._write_pipeline_log("ERROR", f"Error output: {last_result.stderr[:500]}")

        await self._execute_task_post(task, qualified_name, task_succeeded=last_result.success)

        self._write_pipeline_log(f"TASK:{qualified_name}:TEARDOWN", "")
        self._write_pipeline_log("INFO", f"Task '{qualified_name}' finished with exit_code={last_result.exit_code}")
        self._write_separator("-", f"[task] {qualified_name} end")
        return last_result

    async def _execute_commands(
        self,
        executor: Any,
        task: ResolvedTask,
        env: dict[str, str],
        log_path: Path,
        timeout: int | None,
        effective_cwd: str | None = None,
    ) -> ExecutorResult:
        """委托给共享 helper run_commands，减少与 RetryRunner 的重复代码。"""
        return await run_commands(
            executor, task.commands, env, log_path, timeout, effective_cwd,
            on_log=self._write_pipeline_log,
        )

    async def _execute_steps(
        self,
        executor: BaseExecutor,
        task: ResolvedTask,
        env: dict[str, str],
        log_path: Path,
        timeout: int | None,
        effective_cwd: str | None = None,
    ) -> ExecutorResult:
        """委托给共享 helper run_steps，减少与 RetryRunner 的重复代码。"""
        return await run_steps(
            executor, task.steps, env, log_path, timeout, effective_cwd,
            on_log=self._write_pipeline_log,
        )

    def _find_collector_output(self) -> str | None:
        for sub in self.pipeline.subpipelines:
            for task in sub.tasks:
                if task.plugin == _COLLECTOR_PLUGIN_NAME:
                    qualified = f"{sub.name}.{task.name}"
                    output = _get_collector_output(
                        self._pipeline_id, self._pipeline_version or "", self.run_id, qualified
                    )
                    if output:
                        logger.warning("[collector] found output in subpipeline task: %s", qualified)
                        return output

            if sub.post and sub.post.has_any:
                for condition in ("on_fail", "on_success", "always"):
                    for ptask in getattr(sub.post, condition):
                        if ptask.plugin == _COLLECTOR_PLUGIN_NAME:
                            qualified = f"POST.{condition}.{ptask.name}"
                            output = _get_collector_output(
                                self._pipeline_id, self._pipeline_version or "", self.run_id, qualified
                            )
                            if output:
                                logger.warning("[collector] found output in sub post: %s", qualified)
                                return output

            for task in sub.tasks:
                if task.post and task.post.has_any:
                    for condition in ("on_fail", "on_success", "always"):
                        for ptask in getattr(task.post, condition):
                            if ptask.plugin == _COLLECTOR_PLUGIN_NAME:
                                qualified = f"POST.{condition}.{ptask.name}"
                                output = _get_collector_output(
                                    self._pipeline_id, self._pipeline_version or "", self.run_id, qualified
                                )
                                if output:
                                    logger.warning("[collector] found output in task post: %s", qualified)
                                    return output

        if self.pipeline.post and self.pipeline.post.has_any:
            for condition in ("on_fail", "on_success", "always"):
                for task in getattr(self.pipeline.post, condition):
                    if task.plugin == _COLLECTOR_PLUGIN_NAME:
                        qualified = f"POST.{condition}.{task.name}"
                        log_path = build_log_path(
                            self._pipeline_id, self._pipeline_version or "", self.run_id, qualified
                        )
                        output = _get_collector_output(
                            self._pipeline_id, self._pipeline_version or "", self.run_id, qualified
                        )
                        if output:
                            logger.warning("[collector] found output in pipeline post: %s", qualified)
                            return output
                        else:
                            logger.warning(
                                "[collector] pipeline post task '%s' has no TRC output. log_path=%s exists=%s",
                                qualified,
                                log_path,
                                log_path.exists(),
                            )

        logger.warning("[collector] no output found for run_id=%s", self.run_id)
        return None

    async def _execute_post_phase(self, final_status: RunStatus) -> None:
        post = self.pipeline.post
        logger.warning("[post_phase] self.pipeline.post is None: %s", post is None)
        if post is None:
            return
        logger.warning("[post_phase] has_any=%s on_fail=%s on_success=%s always=%s",
                       post.has_any, len(post.on_fail), len(post.on_success), len(post.always))
        if not post.has_any:
            return

        failed_like = (final_status == RunStatus.FAILED
                       or final_status == RunStatus.PARTIAL
                       or final_status == RunStatus.CANCELLED)

        if failed_like and post.on_fail:
            await self._execute_post_block("on_fail", post.on_fail, final_status)

        if final_status == RunStatus.SUCCESS and post.on_success:
            await self._execute_post_block("on_success", post.on_success, final_status)

        if post.always:
            await self._execute_post_block("always", post.always, final_status)

    async def _execute_task_post(
        self, task: ResolvedTask, qualified_task_name: str, task_succeeded: bool
    ) -> None:
        post = task.post
        if post is None or not post.has_any:
            return

        if not task_succeeded and post.on_fail:
            await self._execute_post_block_for_level(
                "TASK", qualified_task_name, "on_fail", post.on_fail
            )

        if task_succeeded and post.on_success:
            await self._execute_post_block_for_level(
                "TASK", qualified_task_name, "on_success", post.on_success
            )

        if post.always:
            await self._execute_post_block_for_level(
                "TASK", qualified_task_name, "always", post.always
            )

    async def _execute_subpipeline_post(
        self, sub: ResolvedSubPipeline, sub_name: str, has_failures: bool
    ) -> None:
        post = sub.post
        if post is None or not post.has_any:
            return

        if has_failures and post.on_fail:
            await self._execute_post_block_for_level(
                "SUB", sub_name, "on_fail", post.on_fail
            )

        if not has_failures and post.on_success:
            await self._execute_post_block_for_level(
                "SUB", sub_name, "on_success", post.on_success
            )

        if post.always:
            await self._execute_post_block_for_level(
                "SUB", sub_name, "always", post.always
            )

    async def _execute_post_block_for_level(
        self, level: str, level_name: str, condition: str, tasks: list[ResolvedTask]
    ) -> None:
        self._write_pipeline_log(
            "INFO",
            f"Running post phase: {level.lower()}={level_name} condition={condition} ({len(tasks)} tasks)",
        )
        self._write_pipeline_log(f"POST:{level}:{level_name}:{condition}:SETUP", "")

        for task in tasks:
            await self._execute_post_task_for_level(level, level_name, condition, task)

        self._write_pipeline_log(f"POST:{level}:{level_name}:{condition}:TEARDOWN", "")

    async def _execute_post_task_for_level(
        self, level: str, level_name: str, condition: str, task: ResolvedTask
    ) -> ExecutorResult:
        qualified_name = f"POST.{condition}.{task.name}"

        if self._pipeline_id:
            log_path = build_log_path(
                self._pipeline_id, self._pipeline_version or "", self.run_id, qualified_name
            )
        else:
            log_path = Path(self._task_run_ids.get(qualified_name, "post_task.log"))

        # 创建 TaskRun 记录使 Web UI 可发现 post task 日志
        async with get_session_factory()() as session:
            task_repo = TaskRunRepository(session)
            tr = await task_repo.create_task_run(
                run_id=self.run_id,
                task_name=qualified_name,
                task_type=task.task_type,
                subpipeline_name=level_name,
                log_path=str(log_path),
            )
            post_task_run_id = tr.id

        env = self.context.get_task_env(task)
        env["TASKPPS_RUN_ID"] = self.run_id
        env["TASKPPS_TASK_ID"] = post_task_run_id or qualified_name
        env["TASKPPS_PIPELINE_ID"] = self._pipeline_id or ""
        env["TASKPPS_PIPELINE_VERSION"] = self._pipeline_version or ""
        env["TASKPPS_LOGS_DIR"] = str(get_logs_dir())
        env["TASKPPS_LEVEL"] = level
        env["TASKPPS_LEVEL_NAME"] = level_name
        env["TASKPPS_POST_CONDITION"] = condition

        for key, val in env.items():
            if isinstance(val, str) and "${artifact:" in val:
                env[key] = substitute_artifact_refs(val, self.run_id, level_name if level == "TASK" else "")

        if not _evaluate_when(task.when, env):
            logger.info("PipelineRunner: post task '%s' skipped due to when condition", qualified_name)
            self._write_pipeline_log("SKIP", f"Post task '{qualified_name}' skipped (when condition not met)")
            return ExecutorResult(exit_code=0, stdout="Post task skipped (when condition not met)")

        # v2 (2026-09): SETUP 标签先于分隔线写入，保证前端把 [post task] start 归到本任务
        self._write_pipeline_log(f"TASK:{qualified_name}:SETUP", "")
        self._write_separator("-", f"[post task] {qualified_name} start")
        self._write_pipeline_log(
            "INFO",
            f"Executing post task '{qualified_name}' (type: {task.task_type}, timeout: {task.timeout or 'default'})",
        )
        if task.cwd:
            self._write_pipeline_log("INFO", f"  cwd: {task.cwd}")

        if task.task_type == "plugin" and task.plugin:
            self._write_pipeline_log("CMD", f"  plugin: {task.plugin} (params={len(task.plugin_params)} keys)")
        elif task.commands:
            self._write_pipeline_log("CMD", f"  commands: {len(task.commands)} command(s)")
        else:
            cmd = task.command or ""
            self._write_pipeline_log("CMD", f"  command: {cmd}")

        task_timeout = task.timeout if task.timeout and task.timeout > 0 else None
        timeout = task_timeout or get_settings().executor.default_timeout

        # 更新 post task 状态为 RUNNING
        async with get_session_factory()() as session:
            task_repo = TaskRunRepository(session)
            await task_repo.update_task_status(
                post_task_run_id, TaskStatus.RUNNING, started_at=datetime.now(timezone.utc)
            )

        try:
            task.host = None
            executor = create_executor(task, self.context.project_workdir)
            exec_timeout = task_timeout if isinstance(executor, AgentExecutor) else timeout
            effective_cwd = task.cwd or self.context.get_workspace()

            if effective_cwd and isinstance(executor, LocalExecutor) and not os.path.isdir(effective_cwd):
                self._write_pipeline_log(
                    "WARN", f"Post task '{qualified_name}' cwd does not exist: {effective_cwd}, using current dir"
                )
                effective_cwd = os.getcwd()

            if isinstance(executor, InvokeExecutor):
                result = await executor.execute(
                    command="",
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                    invoke_task=task.invoke_task,
                    invoke_args=task.invoke_args,
                    invoke_kwargs=task.invoke_kwargs,
                )
            elif isinstance(executor, PluginExecutor):
                result = await executor.execute(
                    command="",
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                )
            elif task.task_type == "steps" and task.steps:
                result = await self._execute_steps(executor, task, env, log_path, exec_timeout, effective_cwd)
            elif task.commands:
                result = await self._execute_commands(executor, task, env, log_path, exec_timeout, effective_cwd)
            else:
                cmd = task.command or ""
                result = await executor.execute(
                    command=cmd,
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                    cwd=effective_cwd,
                )
        except Exception as e:
            error_msg = f"Unexpected error executing post task '{qualified_name}': {e}"
            logger.exception(error_msg)
            self._write_pipeline_log("ERROR", error_msg)
            self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
            try:
                log_path.parent.mkdir(parents=True, exist_ok=True)
                with open(log_path, "a") as f:
                    f.write(f"\n[ERROR] {error_msg}\n")
                    f.write(f"[ERROR] Traceback:\n{traceback.format_exc()}")
            except Exception:
                pass
            result = ExecutorResult(exit_code=1, stderr=str(e))

        exit_code = result.exit_code
        if result.success:
            self._write_pipeline_log(
                "INFO", f"Post task '{qualified_name}' completed with exit_code: {exit_code}"
            )
        else:
            self._write_pipeline_log(
                "WARN", f"Post task '{qualified_name}' failed with exit_code: {exit_code}"
            )

        # 将 task 输出写入 pipeline console.log 便于排查
        if result.stdout:
            for line in result.stdout.strip().splitlines():
                self._write_pipeline_log("OUTPUT", f"  {line}")
        if result.stderr and not result.success:
            for line in result.stderr.strip().splitlines():
                self._write_pipeline_log("OUTPUT", f"  {line}")

        # 更新 post task 最终状态
        task_status = TaskStatus.SUCCESS if result.success else TaskStatus.FAILED
        async with get_session_factory()() as session:
            task_repo = TaskRunRepository(session)
            await task_repo.update_task_status(
                post_task_run_id, task_status, exit_code=exit_code,
                error=result.stderr[:500] if not result.success and result.stderr else None,
                finished_at=datetime.now(timezone.utc),
            )

        self._write_pipeline_log(f"TASK:{qualified_name}:TEARDOWN", "")
        self._write_pipeline_log("INFO", f"Post task '{qualified_name}' finished with exit_code={exit_code}")
        self._write_separator("-", f"[post task] {qualified_name} end")
        return result

    async def _execute_post_block(
        self, condition: str, tasks: list[ResolvedTask], pipeline_status: RunStatus
    ) -> None:
        self._write_pipeline_log("INFO", f"Running post phase: {condition} ({len(tasks)} tasks)")
        self._write_pipeline_log(f"POST:{condition}:SETUP", "")

        for task in tasks:
            await self._execute_post_task(condition, task, pipeline_status)

        self._write_pipeline_log(f"POST:{condition}:TEARDOWN", "")

    async def _execute_post_task(
        self,
        condition: str,
        task: ResolvedTask,
        # v2 (2026-12): 内部直接调用（测试/旧调用方）不传状态时保持原先 success 语义；
        # 正常执行路径始终传真实 final_status。
        pipeline_status: RunStatus = RunStatus.SUCCESS,
    ) -> ExecutorResult:
        qualified_name = f"POST.{condition}.{task.name}"

        if self._pipeline_id:
            log_path = build_log_path(
                self._pipeline_id, self._pipeline_version or "", self.run_id, qualified_name
            )
        else:
            log_path = Path(self._task_run_ids.get(qualified_name, "post_task.log"))

        env = self.context.get_task_env(task)
        env["TASKPPS_RUN_ID"] = self.run_id
        env["TASKPPS_TASK_ID"] = qualified_name
        env["TASKPPS_PIPELINE_ID"] = self._pipeline_id or ""
        env["TASKPPS_PIPELINE_VERSION"] = self._pipeline_version or ""
        env["TASKPPS_LOGS_DIR"] = str(get_logs_dir())
        # v2 (2026-12): 旧实现只区分 cancelled/success，failed/partial 都会被错误报告为 success，
        # 通知器/脚本据此判断结果会失真；这里直接传递真实终态。
        env["TASKPPS_PIPELINE_STATUS"] = (
            pipeline_status.value if isinstance(pipeline_status, RunStatus) else str(pipeline_status)
        )

        for key, val in env.items():
            if isinstance(val, str) and "${artifact:" in val:
                env[key] = substitute_artifact_refs(val, self.run_id, "")

        if not _evaluate_when(task.when, env):
            logger.info("PipelineRunner: post task '%s' skipped due to when condition", qualified_name)
            self._write_pipeline_log("SKIP", f"Post task '{qualified_name}' skipped (when condition not met)")
            return ExecutorResult(exit_code=0, stdout="Post task skipped (when condition not met)")

        # v2 (2026-09): SETUP 标签先于分隔线写入，保证前端把 [post task] start 归到本任务
        self._write_pipeline_log(f"TASK:{qualified_name}:SETUP", "")
        self._write_separator("-", f"[post task] {qualified_name} start")
        self._write_pipeline_log(
            "INFO",
            f"Executing post task '{qualified_name}' (type: {task.task_type}, timeout: {task.timeout or 'default'})",
        )
        if task.cwd:
            self._write_pipeline_log("INFO", f"  cwd: {task.cwd}")

        if task.task_type == "plugin" and task.plugin:
            self._write_pipeline_log("CMD", f"  plugin: {task.plugin} (params={len(task.plugin_params)} keys)")
        elif task.commands:
            self._write_pipeline_log("CMD", f"  commands: {len(task.commands)} command(s)")
        else:
            cmd = task.command or ""
            self._write_pipeline_log("CMD", f"  command: {cmd}")

        task_timeout = task.timeout if task.timeout and task.timeout > 0 else None
        timeout = task_timeout or get_settings().executor.default_timeout

        try:
            task.host = None
            executor = create_executor(task, self.context.project_workdir)
            exec_timeout = task_timeout if isinstance(executor, AgentExecutor) else timeout
            effective_cwd = task.cwd or self.context.get_workspace()

            if effective_cwd and isinstance(executor, LocalExecutor) and not os.path.isdir(effective_cwd):
                self._write_pipeline_log(
                    "WARN", f"Post task '{qualified_name}' cwd does not exist: {effective_cwd}, using current dir"
                )
                effective_cwd = os.getcwd()

            if isinstance(executor, InvokeExecutor):
                result = await executor.execute(
                    command="",
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                    invoke_task=task.invoke_task,
                    invoke_args=task.invoke_args,
                    invoke_kwargs=task.invoke_kwargs,
                )
            elif isinstance(executor, PluginExecutor):
                result = await executor.execute(
                    command="",
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                )
            elif task.task_type == "steps" and task.steps:
                result = await self._execute_steps(executor, task, env, log_path, exec_timeout, effective_cwd)
            elif task.commands:
                result = await self._execute_commands(executor, task, env, log_path, exec_timeout, effective_cwd)
            else:
                cmd = task.command or ""
                result = await executor.execute(
                    command=cmd,
                    env=env,
                    log_path=log_path,
                    timeout=exec_timeout,
                    cwd=effective_cwd,
                )
        except Exception as e:
            error_msg = f"Unexpected error executing post task '{qualified_name}': {e}"
            logger.exception(error_msg)
            self._write_pipeline_log("ERROR", error_msg)
            self._write_pipeline_log("ERROR", f"Traceback:\n{traceback.format_exc()}")
            try:
                log_path.parent.mkdir(parents=True, exist_ok=True)
                with open(log_path, "a") as f:
                    f.write(f"\n[ERROR] {error_msg}\n")
                    f.write(f"[ERROR] Traceback:\n{traceback.format_exc()}")
            except Exception:
                pass
            result = ExecutorResult(exit_code=1, stderr=str(e))

        exit_code = result.exit_code
        if result.success:
            self._write_pipeline_log(
                "INFO", f"Post task '{qualified_name}' completed with exit_code: {exit_code}"
            )
        else:
            self._write_pipeline_log(
                "WARN", f"Post task '{qualified_name}' failed with exit_code: {exit_code}"
            )

        self._write_pipeline_log(f"TASK:{qualified_name}:TEARDOWN", "")
        self._write_pipeline_log("INFO", f"Post task '{qualified_name}' finished with exit_code={exit_code}")
        self._write_separator("-", f"[post task] {qualified_name} end")
        return result

    async def cancel(self) -> None:
        self._cancelled = True
        logger.info("PipelineRunner.cancel: run_id=%s", self.run_id)
        self._write_pipeline_log("WARN", "Pipeline cancellation requested")
        event_bus = get_event_bus()
        event_bus.emit(SIGNAL_RUN_CANCELLED, sender=self, run_id=self.run_id)

        # Snapshot running executors before any await point so that executors
        # completing during the subsequent async DB operations are still
        # cancelled below.
        running_executors = list(self._running_executors.items())

        async with get_session_factory()() as session:
            run_repo = RunRepository(session)
            task_repo = TaskRunRepository(session)
            # Persist the cancelled status up front so the run does not appear
            # as "running" while waiting for the in-flight task to drain.
            # finished_at is left unset and will be filled in by run()'s final
            # status update with the real end time.
            await run_repo.update_run_status(self.run_id, RunStatus.CANCELLED)
            await task_repo.cancel_pending_tasks(self.run_id)

        for _name, executor in running_executors:
            self._write_pipeline_log("INFO", f"Cancelling running executor for task: {_name}")
            await executor.cancel()

        self._write_pipeline_log("WARN", "Pipeline cancellation completed")


def get_active_runner(run_id: str) -> PipelineRunner | None:
    return _active_runs.get(run_id)
