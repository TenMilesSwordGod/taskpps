import asyncio
import contextlib
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from taskpps.api import (
    agents,
    artifacts,
    auth,
    credentials,
    health,
    pipelines,
    plugins,
    projects,
    runs,
    triggers,
    ws_agent,
)
from taskpps.config import get_project_workdir, get_server_home, get_settings, load_settings
from taskpps.db.engine import close_db, init_db
from taskpps.i18n import set_locale
from taskpps.logging_config import setup_logging
from taskpps.middleware.auth import JWTAuthMiddleware
from taskpps.services.plugin_center import PluginCenter, set_plugin_center
from taskpps.services.plugin_manager import PluginManager
from taskpps.version import __version__

logger = logging.getLogger("taskpps")

_plugin_manager: PluginManager | None = None
_plugin_center: PluginCenter | None = None
_external_engine = False


def mark_external_engine():
    global _external_engine
    _external_engine = True


async def _trigger_pipeline_by_file(pipeline_file: str) -> None:
    """cron 触发器回调：按默认项目的 pipeline 文件路径创建一次运行。

    v2 (2026-12): 之前 main 调用 start_triggers() 从未传 callback，回调为 None，
    调度线程到点后什么都不做；这里补齐真实执行，并在触发前同步一次定义以拿到
    definition_id（create_run 已改为按 UUID 运行）。
    """
    from taskpps.api.pipelines import _sync_pipeline_definitions
    from taskpps.config import get_pipelines_dir
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import ProjectRepository
    from taskpps.loaders.pipeline_loader import PipelineLoader
    from taskpps.services.pipeline_service import PipelineService

    workdir = get_project_workdir().resolve()
    async with get_session_factory()() as session:
        projects = await ProjectRepository(session).list_projects()
    project = next(
        (p for p in projects if Path(p.workdir).resolve() == workdir),
        projects[0] if projects else None,
    )
    if project is None:
        logger.error("Cron trigger: no registered project for pipeline %s", pipeline_file)
        return
    pipelines_dir = get_pipelines_dir(project.workdir)
    definitions = await _sync_pipeline_definitions(
        project.id, pipelines_dir, PipelineLoader(base_dir=pipelines_dir)
    )
    definition_id = definitions.get(pipeline_file)
    if not definition_id:
        logger.error("Cron trigger: pipeline file not found: %s", pipeline_file)
        return
    try:
        result = await PipelineService().create_run(
            definition_id=definition_id,
            params={},
            project_id=project.id,
            operator="cron",
        )
        logger.info("Cron trigger started run %s for %s", result.get("id"), pipeline_file)
    except Exception:
        logger.exception("Cron trigger failed to start pipeline %s", pipeline_file)


async def _recover_stale_runs() -> None:
    """启动时将崩溃后卡在 RUNNING/PENDING 状态的 run 恢复为 FAILED。

    服务器崩溃时 PipelineRunner.run() 的 finally 块无法执行，
    数据库中的 run 状态会永远停留在 RUNNING。此函数在启动时扫描
    这些残留记录并重置为终态，防止幽灵运行阻塞任务槽。
    """
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import RunRepository
    from taskpps.models.run import RunStatus, TaskStatus

    now = datetime.now(timezone.utc)
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)

        # 直接按状态查询非终态 run，避免全表扫描
        stale_runs = await run_repo.list_runs_by_statuses([RunStatus.RUNNING, RunStatus.PENDING])

        if not stale_runs:
            return

        logger.warning("发现 %d 个停滞运行（状态为 RUNNING/PENDING），正在恢复为 FAILED", len(stale_runs))

        for run in stale_runs:
            # 将 run 状态重置为 FAILED
            await run_repo.update_run_status(
                run.id,
                RunStatus.FAILED,
                finished_at=now,
                error="服务器重启恢复：运行状态从 RUNNING/PENDING 重置为 FAILED",
            )

            # 批量将该 run 下 RUNNING/PENDING 的 task_runs 重置为 FAILED
            await run_repo.batch_update_stale_tasks(
                run.id,
                TaskStatus.FAILED,
                [TaskStatus.RUNNING, TaskStatus.PENDING],
                finished_at=now,
                error="服务器重启恢复：任务状态重置为 FAILED",
            )

            # 批量将该 run 下 RUNNING/PENDING 的 retry_records 重置为 FAILED
            await run_repo.batch_update_stale_retries(
                run.id,
                TaskStatus.FAILED,
                [TaskStatus.RUNNING, TaskStatus.PENDING],
                finished_at=now,
                error="服务器重启恢复：重试记录状态重置为 FAILED",
            )

        await session.commit()
        logger.info("已恢复 %d 个停滞运行", len(stale_runs))


async def _sweep_stale_runs_once() -> int:
    """执行一次停滞运行扫描，返回被标记为 FAILED 的 run 数量。

    v2 (2026-09): issue #212 — 单独抽出便于测试直接触发一次扫描，
    无需等待后台循环的 300s 间隔。

    v2 (2026-09): 修复 issue #212 根因 — 本进程内存 _active_runs 中仍存在 runner
    的 run 说明它正在正常执行，不能仅凭 created_at 超过阈值判为停滞：
    合法长任务（如超过 2 小时的部署）会被误标 FAILED，而 runner 跑完后又会
    用真实终态覆盖回来，用户看到的就是「先失败后又自动恢复」的假故障。
    只有无活跃 runner 的残留 RUNNING 记录才交给这里兜底恢复。
    """
    from taskpps.config import get_settings
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import RunRepository
    from taskpps.engine.runner import _active_runs
    from taskpps.models.run import RunStatus, TaskStatus

    settings = get_settings()
    stale_threshold = max(3600, settings.executor.default_timeout * 2)
    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        stale_runs = await run_repo.list_runs_by_statuses([RunStatus.RUNNING])
        now = datetime.now(timezone.utc)
        recovered = 0
        for run in stale_runs:
            if run.created_at is None:
                continue
            # v2 (2026-09): 跳过本进程活跃运行的 run（判定与标记必须一致，
            # 否则 sweeper 只改 DB 不取消 runner，必然出现状态打架）
            if run.id in _active_runs:
                continue
            age = (now - run.created_at.replace(tzinfo=timezone.utc)).total_seconds()
            if age < stale_threshold:
                continue
            logger.warning(
                "Sweeper: run %s stuck RUNNING for %.0fs, marking FAILED",
                run.id,
                age,
            )
            await run_repo.update_run_status(
                run.id,
                RunStatus.FAILED,
                finished_at=now,
                error=f"运行超时自动恢复：停滞 {int(age)} 秒后被后台检查标记为失败",
            )
            await run_repo.batch_update_stale_tasks(
                run.id,
                TaskStatus.FAILED,
                [TaskStatus.RUNNING, TaskStatus.PENDING],
                finished_at=now,
                error="后台恢复：任务状态重置为 FAILED",
            )
            await run_repo.batch_update_stale_retries(
                run.id,
                TaskStatus.FAILED,
                [TaskStatus.RUNNING, TaskStatus.PENDING],
                finished_at=now,
                error="后台恢复：重试记录状态重置为 FAILED",
            )
            recovered += 1
        if recovered:
            await session.commit()
    return recovered


async def _sweep_stale_runs_background() -> None:
    """后台循环任务：每隔 5 分钟扫描停滞的 RUNNING 运行并恢复为 FAILED。

    正常情况下 heartbeat 过期检测 + agent 端结果缓存已足够防止僵尸运行，
    但极端情况下（agent 进程崩溃、网络分区等）仍需此机制作为安全兜底。
    注意：本进程 _active_runs 中活跃的 run 不参与超时判定（issue #212）。
    """
    while True:
        await asyncio.sleep(300)
        try:
            recovered = await _sweep_stale_runs_once()
            if recovered:
                logger.info("Sweeper: recovered %d stale runs", recovered)
        except Exception:
            logger.exception("Stale run sweeper failed")


async def _seed_admin_account() -> None:
    """启动时 seed admin 账号（issue #204 评论1要求）。

    - 检测 users 表是否为空，若为空则插入 admin 账号。
    - 密码来自 settings.jwt.seed_admin_password（默认 user@123）。
    - 首次登录后应立即修改密码（spec 要求）。
    - 已有数据时不重复创建，保证幂等。
    """
    from sqlmodel import select

    from taskpps.auth.security import ensure_jwt_secret, generate_avatar_url, hash_password
    from taskpps.db.engine import get_session_factory
    from taskpps.models.user import User, UserRole

    settings = get_settings()
    admin_username = settings.jwt.seed_admin_username
    admin_password = settings.jwt.seed_admin_password

    # 确保 JWT secret 已生成（spec 要求首次启动生成并持久化）
    ensure_jwt_secret()

    async with get_session_factory()() as session:
        # 检查是否已有任意用户（幂等：已有数据则不 seed）
        result = await session.execute(select(User).limit(1))
        if result.scalar_one_or_none() is not None:
            return

        admin = User(
            username=admin_username,
            nickname="管理员",
            password_hash=hash_password(admin_password),
            role=UserRole.ADMIN,
            is_active=True,
            avatar=generate_avatar_url(admin_username),
        )
        session.add(admin)
        await session.commit()
        logger.info("已 seed admin 账号: username=%s（请尽快修改默认密码）", admin_username)


async def _ensure_default_project() -> None:
    """启动时把默认项目目录注册为 project，让网页端开箱即可看到并运行流水线。

    解析优先级：
    1. settings.workdir（显式配置，支持 ~，必须绝对路径）
    2. settings.server_home（显式配置）
    3. 环境变量 TASKPPS_SERVER_HOME（systemd 部署注入部署路径，覆盖存量安装）
    都没有则跳过 —— 避免 dev 裸跑时把 server/ 或仓库根误注册为项目。

    为什么每次启动都确保存在：默认项目的语义是「部署路径始终可见」，
    即使用户在网页注销，重启后也会恢复；实现为幂等的先查后建，不重复创建。
    """
    settings = get_settings()
    configured = settings.workdir or settings.server_home or os.environ.get("TASKPPS_SERVER_HOME")
    if not configured:
        return

    workdir = Path(configured).expanduser()
    if not workdir.is_absolute():
        logger.warning("默认项目路径必须是绝对路径，已跳过自动注册: %s", configured)
        return
    workdir = workdir.resolve()
    if not workdir.is_dir():
        logger.warning("默认项目目录不存在，已跳过自动注册: %s", workdir)
        return

    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import ProjectRepository

    # 保证 pipelines/ 存在：注册后网页端即可新建/列出流水线
    (workdir / "pipelines").mkdir(parents=True, exist_ok=True)

    async with get_session_factory()() as session:
        repo = ProjectRepository(session)
        existing = await repo.get_project_by_workdir(str(workdir))
        if existing is not None:
            if not existing.active:
                await repo.update_project(existing.id, active=True)
                logger.info("默认项目已重新激活: id=%s workdir=%s", existing.id, workdir)
            return
        project = await repo.create_project(workdir=str(workdir), name=workdir.name)
    logger.info("默认项目已注册: id=%s workdir=%s", project.id, workdir)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _plugin_manager

    setup_logging()

    settings = get_settings()
    if settings is None:
        load_settings()
        settings = get_settings()
    set_locale(settings.locale)

    # 在 lifespan 阶段用完整路径解析 server_home（含 settings.server_home）
    from taskpps.config import set_server_home

    if settings.server_home:
        set_server_home(Path(settings.server_home))

    logger.info("Project workdir: %s", get_project_workdir())
    logger.info("Server home: %s", get_server_home())
    if settings.server.api_key is None:
        logger.warning("No API key configured — all API endpoints are accessible without authentication")
    await init_db()
    await _recover_stale_runs()
    await _seed_admin_account()
    # v3 (2026-09): 把部署路径/配置的 workdir 自动注册为默认项目
    await _ensure_default_project()

    # Issue #106: 初始化全局并发信号量
    from taskpps.services.agent_manager import AgentManager

    global_max = settings.executor.global_max_concurrent
    if global_max > 0:
        AgentManager.instance().configure_global_max_concurrent(global_max)
        logger.info("Global max concurrent tasks: %d", global_max)

    # 启动后台停滞运行清理任务（每 5 分钟扫描一次）
    sweeper_task = asyncio.create_task(_sweep_stale_runs_background())

    _plugin_manager = PluginManager()
    _plugin_manager.discover_plugins()
    # v2 (2026-12): 传入真实 callback，否则 CronTrigger 到点后什么也不做
    running_loop = asyncio.get_running_loop()

    def _cron_trigger_callback(pipeline_file: str) -> None:
        import concurrent.futures

        try:
            future = asyncio.run_coroutine_threadsafe(
                _trigger_pipeline_by_file(pipeline_file), running_loop
            )

            def _report(fut: concurrent.futures.Future) -> None:
                exc = fut.exception()
                if exc is not None:
                    logger.error("Cron trigger callback failed for %s: %s", pipeline_file, exc)

            future.add_done_callback(_report)
        except Exception:
            logger.exception("Failed to schedule cron trigger for %s", pipeline_file)

    _plugin_manager.start_triggers(callback=_cron_trigger_callback)

    # v2 (2026-12): 启动 triggers 表中的 cron 触发器（此前只写库不调度）
    from taskpps.services.trigger_service import trigger_scheduler

    trigger_scheduler.bind_loop(running_loop)
    try:
        await trigger_scheduler.load_from_db()
    except Exception:
        logger.exception("Failed to load triggers from DB")

    _plugin_center = PluginCenter(get_project_workdir())
    set_plugin_center(_plugin_center)
    await _plugin_center.discover_and_load()

    yield

    # 停止后台停滞运行清理任务
    sweeper_task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await sweeper_task

    # Gracefully shutdown active pipeline runners
    from taskpps.engine.runner import _active_runs

    if _active_runs:
        logger.info(f"Gracefully shutting down {len(_active_runs)} active pipeline runners")
        for runner in _active_runs.values():
            await runner.cancel()
    if _plugin_center:
        await _plugin_center.shutdown()
    if _plugin_manager:
        _plugin_manager.stop_all()
    from taskpps.services.trigger_service import trigger_scheduler

    trigger_scheduler.stop_all()
    from taskpps.services.agent_manager import AgentManager

    await AgentManager.instance().stop()
    if not _external_engine:
        await close_db()


app = FastAPI(title="Taskpps API", version=__version__, lifespan=lifespan)

app.add_middleware(JWTAuthMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.critical("Unhandled exception: %s %s", request.method, request.url.path, exc_info=True)
    logger.debug("Request details: headers=%s query=%s", dict(request.headers), dict(request.query_params))
    return JSONResponse(status_code=500, content={"detail": "Internal Server Error", "path": request.url.path})


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """把 pydantic 校验错误压成一句可读中文。

    设计决策：FastAPI 默认 422 返回 detail 为对象数组，前端 axios 拦截器只处理字符串，
    会退化成 "Request failed with status code 422" 无法定位；统一格式化后表单能直接展示。
    """
    messages = []
    for err in exc.errors():
        field = ".".join(str(part) for part in err.get("loc", ()) if part not in ("body", "query", "path"))
        messages.append(f"{field}: {err.get('msg', '')}" if field else str(err.get("msg", "")))
    return JSONResponse(status_code=422, content={"detail": "参数校验失败: " + "; ".join(messages)})


app.include_router(health.router, prefix="/api")
# Issue #204: 认证路由（/api/v1/auth/*）
app.include_router(auth.router, prefix="/api")
app.include_router(runs.router, prefix="/api")
app.include_router(pipelines.router, prefix="/api")
app.include_router(triggers.router, prefix="/api")
app.include_router(agents.router, prefix="/api")
app.include_router(ws_agent.router, prefix="/api")
app.include_router(projects.router, prefix="/api")
app.include_router(credentials.router, prefix="/api")
app.include_router(artifacts.router, prefix="/api")
app.include_router(plugins.router, prefix="/api")

# 挂载 Web UI 静态文件（生产模式）
# 从 SERVER_HOME/web/dist 或项目根目录的 web/dist 查找构建产物
_web_dist = Path(get_server_home()) / "web" / "dist"
if not _web_dist.is_dir():
    _web_dist = Path(__file__).resolve().parent.parent.parent / "web" / "dist"

if _web_dist.is_dir():
    # 静态资源（JS/CSS/图片等）
    app.mount("/assets", StaticFiles(directory=_web_dist / "assets"), name="web-assets")

    # SPA fallback：未匹配 /api/ 的 GET 请求回退到 index.html
    _index_html = _web_dist / "index.html"

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        """SPA 路由回退：所有非 /api/ 路径返回 index.html"""
        # v2 (2026-12): 未知 /api/* 路径必须返回 JSON 404，不能被 SPA fallback 吞成
        # 200 的 index.html（前端会把它当 JSON 解析失败）。
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "Not Found"})
        # 尝试匹配静态文件
        # v2 (2026-12): 用 resolve+relative_to 防路径穿越（/../ 或编码后的 %2e%2e
        # 可能读出 web/dist 之外的任意文件）。
        dist_root = _web_dist.resolve()
        file_path = (dist_root / full_path).resolve()
        try:
            file_path.relative_to(dist_root)
        except ValueError:
            return JSONResponse(status_code=404, content={"detail": "Not Found"})
        if full_path and file_path.is_file():
            return FileResponse(file_path)
        # 回退到 index.html（SPA 路由）
        return FileResponse(_index_html)

    logger.info("Web UI mounted from %s", _web_dist)


def cli():
    setup_logging()
    load_settings()
    settings = get_settings()
    uvicorn.run(
        "taskpps.main:app",
        host=settings.server.host,
        port=settings.server.port,
        reload=False,
    )
