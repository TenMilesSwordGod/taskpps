from __future__ import annotations

from tests.conftest import resolve_def_id
import pytest
from httpx import ASGITransport, AsyncClient

from taskpps.main import app as _app
from tests.auth._helpers import register_and_auth_headers


@pytest.fixture
def app():
    return _app


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0981", domain="server/api", priority="P2")
async def test_health(app):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0982", domain="server/api", priority="P1")
async def test_list_runs(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/runs/")
        assert response.status_code == 200
        data = response.json()
        assert "total" in data
        assert "items" in data


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0983", domain="server/api", priority="P2")
async def test_create_run(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        definition_id = await resolve_def_id(client, "deploy.yaml")
        response = await client.post(
            "/api/runs/",
            json={"definition_id": definition_id, "params": {}},
            headers=headers,
        )
        assert response.status_code in (200, 201)
        data = response.json()
        assert "id" in data
        # 2026-12：触发成功后前端要跳转到被触发流水线详情页；运行历史页的触发弹窗
        # 没有项目上下文，需要创建接口把 project_id / definition_id 一并带回。
        assert data["definition_id"] == definition_id
        assert data["project_id"] is not None


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0984", domain="server/api", priority="P1")
async def test_get_run(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        response = await client.get(f"/api/runs/{run_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == run_id


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0985", domain="server/api", priority="P1")
async def test_get_run_not_found(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/runs/nonexistent")
        assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0990", domain="server/api", priority="P1")
async def test_run_records_operator_and_nickname(app, setup_project, tmp_project, db_engine):
    """触发运行应记录 operator(username)，且读接口解析出 nickname。"""
    import taskpps.config as cfg
    from taskpps.auth.security import create_access_token, ensure_jwt_secret
    from taskpps.db.engine import get_session_factory
    from taskpps.models.user import User, UserRole

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))
    ensure_jwt_secret()

    # 预置一个用户，供 operator nickname 解析
    async with get_session_factory()() as session:
        session.add(
            User(username="alice", nickname="Alice", role=UserRole.USER, password_hash="x")
        )
        await session.commit()

    token = create_access_token("alice", "user")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert create_resp.status_code in (200, 201)
        run_id = create_resp.json()["id"]

        get_resp = await client.get(f"/api/runs/{run_id}")
        assert get_resp.status_code == 200
        data = get_resp.json()
        assert data["operator"] == "alice"
        assert data["operator_nickname"] == "Alice"


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0986", domain="server/api", priority="P2")
async def test_create_run_invalid(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        response = await client.post(
            "/api/runs/",
            json={"definition_id": "deadbeef1234", "params": {}},
            headers=headers,
        )
        assert response.status_code in (400, 404, 422)


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0987", domain="server/api", priority="P1")
async def test_cancel_run(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        response = await client.post(f"/api/runs/{run_id}/cancel", headers=headers)
        assert response.status_code in (200, 400)


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0988", domain="server/api", priority="P1")
async def test_list_runs_filter(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "simple.yaml"), "params": {}},
            headers=headers,
        )

        response = await client.get("/api/runs/?pipeline=deploy")
        assert response.status_code == 200
        data = response.json()
        items = data["items"]
        for item in items:
            assert item["pipeline_name"] == "deploy"


@pytest.mark.asyncio
async def test_list_runs_filter_definition_id_and_active(app, setup_project, tmp_project, db_engine):
    """运行列表支持按 definition_id 与活跃态过滤：详情页据此显示最新执行并判定只读锁。"""
    import taskpps.config as cfg
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import RunRepository
    from taskpps.models.run import RunStatus

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        deploy_def = await resolve_def_id(client, "deploy.yaml")
        simple_def = await resolve_def_id(client, "simple.yaml")
        deploy_resp = await client.post(
            "/api/runs/",
            json={"definition_id": deploy_def, "params": {}},
            headers=headers,
        )
        simple_resp = await client.post(
            "/api/runs/",
            json={"definition_id": simple_def, "params": {}},
            headers=headers,
        )
        deploy_run_id = deploy_resp.json()["id"]
        simple_run_id = simple_resp.json()["id"]

        async with get_session_factory()() as session:
            repo = RunRepository(session)
            await repo.update_run_status(deploy_run_id, RunStatus.RUNNING)
            await repo.update_run_status(simple_run_id, RunStatus.SUCCESS)
            await session.commit()

        filtered = await client.get("/api/runs/", params={"definition_id": deploy_def, "active": "true"})
        assert filtered.status_code == 200
        body = filtered.json()
        assert body["total"] == 1
        assert [item["id"] for item in body["items"]] == [deploy_run_id]

        finished = await client.get("/api/runs/", params={"definition_id": simple_def, "active": "true"})
        assert finished.status_code == 200
        assert finished.json()["total"] == 0

        by_def = await client.get("/api/runs/", params={"definition_id": simple_def, "limit": 1})
        assert by_def.status_code == 200
        assert [item["id"] for item in by_def.json()["items"]] == [simple_run_id]


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0989", domain="server/api", priority="P1")
async def test_list_runs_limit(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/runs/?limit=5")
        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) <= 5


@pytest.mark.asyncio
async def test_list_runs_offset_pagination(app, setup_project, db_engine):
    """offset 分页应返回不重叠的页，并保持 total 为筛选后的全量条数。"""
    from datetime import datetime, timedelta

    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import RunRepository

    async with get_session_factory()() as session:
        repo = RunRepository(session)
        base = datetime(2026, 1, 1, 0, 0, 0)
        for i in range(5):
            run = await repo.create_run(f"pipe-{i}")
            run.created_at = base + timedelta(minutes=i)
            await session.commit()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        first = await client.get("/api/runs/?limit=2&offset=0")
        second = await client.get("/api/runs/?limit=2&offset=2")
        last = await client.get("/api/runs/?limit=2&offset=4")

        assert first.status_code == 200
        assert second.status_code == 200
        assert last.status_code == 200

        first_data = first.json()
        assert first_data["total"] == 5
        assert [item["pipeline_name"] for item in first_data["items"]] == ["pipe-4", "pipe-3"]
        assert [item["pipeline_name"] for item in second.json()["items"]] == ["pipe-2", "pipe-1"]
        assert [item["pipeline_name"] for item in last.json()["items"]] == ["pipe-0"]


@pytest.mark.asyncio
async def test_list_runs_search_and_date_filters(app, setup_project, db_engine):
    """关键字与创建时间筛选应透传到服务端，并与分页共同生效。"""
    from datetime import datetime, timedelta, timezone

    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import ProjectRepository, RunRepository

    async with get_session_factory()() as session:
        proj_repo = ProjectRepository(session)
        repo = RunRepository(session)
        project = await proj_repo.create_project("/opt/qa-project", name="QA Project")
        base = datetime(2026, 1, 1, 8, 0, 0)
        runs = [
            await repo.create_run("deploy", display_name="nightly deploy"),
            await repo.create_run("build", display_name="unit tests", project_id=project.id),
            await repo.create_run("build", display_name="release", project_id=project.id),
        ]
        for i, run in enumerate(runs):
            run.created_at = base + timedelta(days=i)
        await session.commit()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        search_resp = await client.get("/api/runs/?search=nightly")
        assert search_resp.status_code == 200
        assert search_resp.json()["total"] == 1
        assert search_resp.json()["items"][0]["pipeline_name"] == "deploy"

        project_resp = await client.get("/api/runs/?search=qa%20project&limit=1")
        assert project_resp.status_code == 200
        assert project_resp.json()["total"] == 2
        assert len(project_resp.json()["items"]) == 1

        date_resp = await client.get(
            "/api/runs/",
            params={
                "created_after": datetime(2026, 1, 2, 0, 0, tzinfo=timezone.utc).isoformat(),
                "created_before": datetime(2026, 1, 2, 23, 59, tzinfo=timezone.utc).isoformat(),
            },
        )
        assert date_resp.status_code == 200
        assert date_resp.json()["total"] == 1
        assert date_resp.json()["items"][0]["pipeline_name"] == "build"


@pytest.mark.asyncio
async def test_run_filter_options_endpoint(app, setup_project, db_engine):
    """筛选选项接口应返回历史运行中的项目、项目名和流水线列表。"""
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import ProjectRepository, RunRepository

    async with get_session_factory()() as session:
        proj_repo = ProjectRepository(session)
        repo = RunRepository(session)
        project = await proj_repo.create_project("/opt/qa-project", name="QA Project")
        await repo.create_run("deploy", project_id=project.id)
        await repo.create_run("build", project_id=project.id)
        await repo.create_run("legacy")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/runs/filter-options")

    assert response.status_code == 200
    projects = response.json()["projects"]
    by_id = {item["project_id"]: item for item in projects}
    assert by_id[project.id]["project_name"] == "QA Project"
    assert by_id[project.id]["pipelines"] == ["build", "deploy"]
    assert by_id[None]["pipelines"] == ["legacy"]


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0990", domain="server/api", priority="P1")
async def test_get_run_logs(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        from taskpps.config import get_logs_dir

        log_dir = get_logs_dir() / "deploy" / run_id / "step1"
        log_dir.mkdir(parents=True, exist_ok=True)
        (log_dir / "task.log").write_text("test log content")

        response = await client.get(f"/api/runs/{run_id}/logs")
        assert response.status_code == 200


@pytest.mark.asyncio
async def test_follow_logs_done_when_terminal_task_has_no_log_file(setup_project, tmp_project, db_engine, clean_db):
    """v2 (2026-09): 终态任务可能没有日志文件（空命令失败、when/依赖跳过都不调用 executor）。

    此时 follow SSE 必须仍然发送 done，否则前端"已连接"常驻、连接永不释放。
    """
    import asyncio
    from datetime import datetime, timezone

    import taskpps.config as cfg
    from taskpps.db.engine import get_session_factory
    from taskpps.db.repository import RunRepository, TaskRunRepository
    from taskpps.models.run import RunStatus, TaskStatus

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    async with get_session_factory()() as session:
        run_repo = RunRepository(session)
        run = await run_repo.create_run(pipeline_name="empty-cmd", pipeline_id="empty-cmd", pipeline_version="1")
        task_repo = TaskRunRepository(session)
        task_run = await task_repo.create_task_run(
            run_id=run.id,
            task_name="sub.t1",
            task_type="command",
            subpipeline_name="sub",
            log_path=str(tmp_project / "logs" / "missing-task.log"),
        )
        now = datetime.now(timezone.utc)
        await task_repo.update_task_status(task_run.id, TaskStatus.FAILED, exit_code=1, finished_at=now)
        await run_repo.update_run_status(run.id, RunStatus.FAILED, finished_at=now)

    # ASGITransport 会缓冲整个响应，无法验证 SSE 流；直接驱动端点返回的 body_iterator。
    # 注意：直接调用时 FastAPI 的 Query(...) 默认值是 truthy 对象，必须显式传 None。
    from taskpps.api.runs import get_run_logs

    response = await get_run_logs(run.id, task=None, tail=None, follow=True)

    async def consume_until_done() -> bool:
        # body_iterator 在 sse-starlette 中直接产出事件 dict（ASGI 阶段才格式化），
        # 兼容未来改为 bytes/str 的情况
        async for chunk in response.body_iterator:
            if isinstance(chunk, dict):
                if chunk.get("event") == "done":
                    return True
                continue
            text = chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk)
            if "event: done" in text:
                return True
        return False

    assert await asyncio.wait_for(consume_until_done(), timeout=5)


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0991", domain="server/api", priority="P1")
async def test_clean_runs(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        response = await client.delete("/api/runs/", headers=headers)
        assert response.status_code == 200
        data = response.json()
        assert "deleted_runs" in data


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0992", domain="server/api", priority="P1")
async def test_clean_runs_older_than(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        response = await client.delete("/api/runs/?older_than=7", headers=headers)
        assert response.status_code == 200
        data = response.json()
        assert "deleted_runs" in data


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0993", domain="server/api", priority="P2")
@pytest.mark.zcustom("TC-S0993", domain="server/api", priority="P1")
# v2 (2026-07): Phase 2 CreateRunRequest 改用 definition_id，部分测试直接调列表API
# resolve_def_id 内自动注册项目，确保列表API有注册项目可同步 pipeline_definitions
# v2 (2026-07): Phase 2 快照只从 DB 读取，不存在则 404
async def test_pipeline_snapshot(app, setup_project, tmp_project, db_engine):
    """获取运行的流水线快照"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        # resolve_def_id 内自动注册项目，此后列表API可正常同步 definitions
        def_id = await resolve_def_id(client, "deploy.yaml")

        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": def_id, "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        response = await client.get(f"/api/runs/{run_id}/pipeline-snapshot")
        assert response.status_code == 200
        data = response.json()
        assert "name" in data


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0994", domain="server/api", priority="P1")
async def test_pipeline_snapshot_not_found(app, setup_project, tmp_project, db_engine):
    """Issue #58: 不存在的运行返回 404"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/runs/nonexistent/pipeline-snapshot")
        assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0995", domain="server/api", priority="P2")
async def test_delete_single_run(app, setup_project, tmp_project, db_engine):
    """Issue #55: 删除单条运行记录"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        response = await client.delete(f"/api/runs/{run_id}", headers=headers)
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "deleted"

        get_resp = await client.get(f"/api/runs/{run_id}")
        assert get_resp.status_code == 404


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0996", domain="server/api", priority="P1")
async def test_delete_run_not_found(app, setup_project, tmp_project, db_engine):
    """Issue #55: 删除不存在的运行返回 404"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        response = await client.delete("/api/runs/nonexistent", headers=headers)
        assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0997", domain="server/api", priority="P2")
async def test_no_auth_header(app, setup_project, tmp_project, db_engine):
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/health")
        assert response.status_code == 200


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0998", domain="server/api", priority="P2")
async def test_run_stats(app, setup_project, tmp_project, db_engine):
    """Issue #89: 运行历史状态统计接口"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        # 创建几条运行记录
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "simple.yaml"), "params": {}},
            headers=headers,
        )

        response = await client.get("/api/runs/stats")
        assert response.status_code == 200
        data = response.json()
        assert "total" in data
        assert "pending" in data
        assert "running" in data
        assert "success" in data
        assert "failed" in data
        assert "cancelled" in data
        assert "partial" in data
        assert data["total"] >= 2
        # 各状态计数之和应等于总数（不依赖具体状态，因为后台 runner 可能已让运行状态变化）
        assert (
            data["pending"] + data["running"] + data["success"] + data["failed"] + data["cancelled"] + data["partial"]
            == data["total"]
        )


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S0999", domain="server/api", priority="P1")
async def test_run_stats_with_pipeline_filter(app, setup_project, tmp_project, db_engine):
    """Issue #89: 运行历史状态统计支持 pipeline 过滤"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "simple.yaml"), "params": {}},
            headers=headers,
        )

        response = await client.get("/api/runs/stats?pipeline=deploy")
        assert response.status_code == 200
        data = response.json()
        assert data["total"] >= 1


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S1000", domain="server/api", priority="P1")
async def test_cancel_retry_run_api(app, setup_project, tmp_project, db_engine):
    """Issue #102: 取消重试 API 在存在活跃 RetryRunner 时返回 200。"""
    from unittest.mock import AsyncMock, patch

    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        mock_runner = AsyncMock()
        with patch("taskpps.services.pipeline_service.get_active_retry_runner", return_value=mock_runner):
            response = await client.post(f"/api/runs/{run_id}/retry/cancel", headers=headers)
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "cancelled"
            assert data["run_id"] == run_id
            mock_runner.cancel.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.zentao("TC-S1001", domain="server/api", priority="P1")
async def test_cancel_retry_run_api_no_active_retry(app, setup_project, tmp_project, db_engine):
    """Issue #102: 无活跃重试时取消重试 API 返回 404。"""
    import taskpps.config as cfg

    cfg.set_project_root(tmp_project)
    cfg._settings = None
    cfg.load_settings(str(tmp_project / "taskpps.yaml"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = await register_and_auth_headers(client)
        create_resp = await client.post(
            "/api/runs/",
            json={"definition_id": await resolve_def_id(client, "deploy.yaml"), "params": {}},
            headers=headers,
        )
        run_id = create_resp.json()["id"]

        response = await client.post(f"/api/runs/{run_id}/retry/cancel", headers=headers)
        assert response.status_code == 404


def test_resolve_snapshot_vars_resolves_params_and_task_env():
    """重试弹窗展示的命令应为实际执行命令：运行参数 env 与 task.env 都要替换。

    为什么单独测这个 helper：/pipeline-snapshot 是重试弹窗命令的唯一来源，
    曾经把原始 params 当 env 传入导致 ${env.X} 无法解析（显示占位符）。
    """
    from types import SimpleNamespace

    from taskpps.api.runs import _resolve_snapshot_vars

    run = SimpleNamespace(
        params='{"config.env": {"A": "1"}, "tasks[\\"t1\\"].env": {"B": "2"}}',
        project_workdir=None,
    )
    data = {
        "name": "p",
        "tasks": [
            {"name": "t1", "command": "echo ${env.A}-${env.B}", "env": {"B": "task"}},
        ],
    }

    result = _resolve_snapshot_vars(data, run)

    # 运行参数（tasks["t1"].env）优先于 YAML 里的 task.env
    assert result["tasks"][0]["command"] == "echo 1-2"
