"""Agent 配置写接口测试（新增/编辑/删除 + 引用检查 + RBAC）。

设计决策（为什么断言文件内容而非仅接口返回）：
- 网页写接口的契约是「YAML 文件即数据源」，因此必须验证未知字段保留、
  列表文件原地更新、删除真正落盘，避免只测 HTTP 层产生假安全感。
"""

from __future__ import annotations

from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from taskpps.api.agents import invalidate_agents_cache
from taskpps.db.engine import get_session_factory
from taskpps.db.repository import ProjectRepository
from taskpps.main import _seed_admin_account
from taskpps.main import app as _app
from tests.auth._helpers import auth_headers, register_user

pytestmark = pytest.mark.asyncio


@pytest.fixture
def app():
    return _app


@pytest.fixture(autouse=True)
def _clear_agents_cache():
    invalidate_agents_cache()
    yield
    invalidate_agents_cache()


@pytest.fixture
async def project_dir(tmp_path, db_engine) -> Path:
    workdir = tmp_path / "proj"
    (workdir / "agents").mkdir(parents=True)
    (workdir / "credentials").mkdir(parents=True)
    (workdir / "pipelines").mkdir(parents=True)
    async with get_session_factory()() as session:
        repo = ProjectRepository(session)
        await repo.create_project(workdir=str(workdir), name="测试项目")
    return workdir


async def _admin_headers(client: AsyncClient) -> dict[str, str]:
    await _seed_admin_account()
    resp = await client.post("/api/v1/auth/login", json={"username": "admin", "password": "user@123"})
    assert resp.status_code == 200, resp.text
    return auth_headers(resp.json()["access_token"])


async def _project_id(workdir: Path) -> str:
    async with get_session_factory()() as session:
        repo = ProjectRepository(session)
        project = await repo.get_project_by_workdir(str(workdir))
        assert project is not None
        return project.id


class TestAgentConfigCrud:
    async def test_create_then_appears_in_all(self, app, project_dir):
        """新增后立刻能在 /agents/all 看到，且编辑字段（credential_id/username）回填。"""
        (project_dir / "credentials" / "c1.yaml").write_text("username: deploy\npassword: p\n")
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "web-1",
                    "name": "Web 1",
                    "type": "ssh-username-password",
                    "host": "10.0.0.1",
                    "port": 2222,
                    "username": "deploy",
                    "credential_id": "c1",
                    "max_parallel": 2,
                },
            )
            assert resp.status_code == 201, resp.text

            listing = await client.get("/api/agents/all")
            assert listing.status_code == 200
            item = next((a for a in listing.json() if a["agent_id"] == "web-1"), None)
            assert item is not None
            assert item["credential_id"] == "c1"
            assert item["username"] == "deploy"
            assert item["port"] == 2222
            assert item["project_id"] == pid

        data = (project_dir / "agents" / "web-1.yaml").read_text()
        assert "host: 10.0.0.1" in data
        assert "credential_id: c1" in data

    async def test_create_and_update_server_ws_host(self, app, project_dir):
        """server_ws_host 必须可由网页端配置并回填。

        设计决策（为什么需要网页配置）：服务端自动探测的 IP（如内网 172.x）
        远端 agent 主机往往无法反向连接；server_ws_host 是唯一能指定
        远端可达回连地址的入口，只能在 YAML 手工配置会导致部署一直握手超时。
        """
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "ws-1",
                    "type": "ssh-username-password",
                    "host": "10.0.0.1",
                    "server_ws_host": "vpn.example.com",
                },
            )
            assert resp.status_code == 201, resp.text

            listing = await client.get("/api/agents/all")
            item = next((a for a in listing.json() if a["agent_id"] == "ws-1"), None)
            assert item is not None
            assert item["server_ws_host"] == "vpn.example.com"

            updated = await client.put(
                f"/api/agents/{pid}/ws-1",
                headers=headers,
                json={"server_ws_host": "203.0.113.9"},
            )
            assert updated.status_code == 200, updated.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "ws-1.yaml").read_text())
        assert doc["server_ws_host"] == "203.0.113.9"

    async def test_create_duplicate_returns_409(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            payload = {"project_id": pid, "id": "dup", "host": "1.1.1.1"}
            assert (await client.post("/api/agents/", headers=headers, json=payload)).status_code == 201
            assert (await client.post("/api/agents/", headers=headers, json=payload)).status_code == 409

    async def test_create_invalid_id_returns_4xx(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            for bad_id in ("../evil", "a/b", ".hidden"):
                resp = await client.post(
                    "/api/agents/",
                    headers=headers,
                    json={"project_id": pid, "id": bad_id, "host": "1.1.1.1"},
                )
                assert resp.status_code in (400, 422), f"id={bad_id} 应被拒绝"

    async def test_create_unknown_project_returns_404(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": "ghost", "id": "a1", "host": "1.1.1.1"},
            )
            assert resp.status_code == 404

    async def test_create_with_missing_credential_returns_400(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": pid, "id": "a1", "host": "1.1.1.1", "credential_id": "nope"},
            )
            assert resp.status_code == 400

    async def test_update_preserves_unknown_fields(self, app, project_dir):
        """编辑只覆盖表单字段，agent_binary_path 等运维高级字段必须保留。"""
        (project_dir / "agents" / "keep.yaml").write_text(
            "host: 10.0.0.9\nport: 22\nname: Old\n"
            "agent_binary_path: /opt/custom/agent\n"
            "agent_auto_bootstrap: false\n"
        )
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.put(
                f"/api/agents/{pid}/keep",
                headers=headers,
                json={"name": "New", "port": 2200},
            )
            assert resp.status_code == 200, resp.text

        data = (project_dir / "agents" / "keep.yaml").read_text()
        assert "name: New" in data
        assert "port: 2200" in data
        assert "agent_binary_path: /opt/custom/agent" in data

    async def test_update_not_found_returns_404(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.put(
                f"/api/agents/{pid}/ghost",
                headers=headers,
                json={"name": "x"},
            )
            assert resp.status_code == 404

    async def test_delete_agent(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": pid, "id": "del-me", "host": "1.1.1.1"},
            )
            resp = await client.delete(f"/api/agents/{pid}/del-me", headers=headers)
            assert resp.status_code == 200
            assert not (project_dir / "agents" / "del-me.yaml").exists()
            assert (await client.delete(f"/api/agents/{pid}/del-me", headers=headers)).status_code == 404

    async def test_delete_referenced_agent_returns_409(self, app, project_dir):
        """被流水线 host 引用的服务器禁止删除，并返回引用文件名。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": pid, "id": "in-use", "host": "1.1.1.1"},
            )
            (project_dir / "pipelines" / "deploy.yaml").write_text(
                "name: deploy\ntasks:\n  - name: t1\n    command: echo hi\n    host: in-use\n"
            )
            resp = await client.delete(f"/api/agents/{pid}/in-use", headers=headers)
            assert resp.status_code == 409
            assert "deploy.yaml" in resp.text

    async def test_update_agent_in_list_file(self, app, project_dir):
        """列表文件 agents: [...] 内条目原地更新且不影响同文件其他 agent。"""
        (project_dir / "agents" / "ssh.yaml").write_text(
            "agents:\n"
            "  - id: a1\n"
            "    host: 1.1.1.1\n"
            "    name: A1\n"
            "  - id: a2\n"
            "    host: 2.2.2.2\n"
            "    name: A2\n"
        )
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.put(
                f"/api/agents/{pid}/a1",
                headers=headers,
                json={"host": "9.9.9.9"},
            )
            assert resp.status_code == 200, resp.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "ssh.yaml").read_text())
        by_id = {a["id"]: a for a in doc["agents"]}
        assert by_id["a1"]["host"] == "9.9.9.9"
        assert by_id["a2"]["host"] == "2.2.2.2"

    async def test_try_connect_uses_project_credential(self, app, project_dir):
        """回归：非默认项目的「测试连接」必须能解析同项目凭据。

        修复前 try-connect 在 event loop 内回退默认 workdir，报 "Credential not found"。
        这里通过项目级 agent+credential 触发 SSH 认证（端口 1 必然拒绝），
        断言错误来自网络层而非"凭据不存在"。
        """
        (project_dir / "credentials" / "c1.yaml").write_text("username: deploy\npassword: p\n")
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            created = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "probe-1",
                    "type": "ssh-username-password",
                    "host": "127.0.0.1",
                    "port": 1,
                    "credential_id": "c1",
                },
            )
            assert created.status_code == 201, created.text

            resp = await client.post(
                "/api/agents/try-connect",
                headers=headers,
                json={"agent_id": "probe-1", "timeout": 1},
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["agent_id"] == "probe-1"
            assert body["status"] != "connected"
            assert "Credential not found" not in (body.get("error") or "")


class TestAgentExecEnvConfig:
    """执行环境（shell / env）的网页端配置。

    设计决策（为什么断言 YAML 内容 + /agents/all 回填）：
    - shell/env 会被执行链路读取，落盘格式与读取回填必须一致，
      否则页面上看到的和实际执行用的会不一致。
    """

    async def test_create_and_view_exec_env(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "env-1",
                    "type": "ssh-username-password",
                    "host": "10.0.0.1",
                    "shell": "/bin/zsh",
                    "env": {"JAVA_HOME": "/opt/jdk", "LANG": "en_US.UTF-8"},
                },
            )
            assert resp.status_code == 201, resp.text

            # 管理员才能读到 env 明文（非管理员/未登录只返回掩码，见专项测试）
            listing = await client.get("/api/agents/all", headers=headers)
            item = next((a for a in listing.json() if a["agent_id"] == "env-1"), None)
            assert item is not None
            assert item["shell"] == "/bin/zsh"
            assert item["env"] == {"JAVA_HOME": "/opt/jdk", "LANG": "en_US.UTF-8"}

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "env-1.yaml").read_text())
        assert doc["shell"] == "/bin/zsh"
        assert doc["env"]["JAVA_HOME"] == "/opt/jdk"

    async def test_update_exec_env_and_clear(self, app, project_dir):
        """更新可改 shell/env；置空表示清除（YAML 中移除字段，不留空壳）。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "env-2",
                    "type": "ssh-username-password",
                    "host": "10.0.0.2",
                    "shell": "/bin/bash",
                    "env": {"A": "1"},
                },
            )
            updated = await client.put(
                f"/api/agents/{pid}/env-2",
                headers=headers,
                json={"shell": "/usr/bin/dash", "env": {"B": "2"}},
            )
            assert updated.status_code == 200, updated.text

            listing = await client.get("/api/agents/all", headers=headers)
            item = next((a for a in listing.json() if a["agent_id"] == "env-2"), None)
            assert item is not None
            assert item["shell"] == "/usr/bin/dash"
            assert item["env"] == {"B": "2"}

            cleared = await client.put(
                f"/api/agents/{pid}/env-2",
                headers=headers,
                json={"shell": "", "env": {}},
            )
            assert cleared.status_code == 200, cleared.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "env-2.yaml").read_text())
        assert "shell" not in doc
        assert "env" not in doc

    async def test_env_values_masked_for_non_admin(self, app, project_dir):
        """env 常存放 token/密钥，未登录或非管理员读取 /agents/all 只能拿到掩码。

        安全背景：/agents/all 是 GET 放行（guest 可读）的公开读接口，
        若原样返回 env 明文，任何可达服务端的调用方都能直接拿到密钥。
        管理员仍可读到明文，否则编辑弹窗无法回填。
        """
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            created = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "secret-1",
                    "host": "10.0.0.10",
                    "env": {"API_TOKEN": "super-secret-value"},
                },
            )
            assert created.status_code == 201, created.text

            guest = await client.get("/api/agents/all")
            assert guest.status_code == 200
            guest_item = next(a for a in guest.json() if a["agent_id"] == "secret-1")
            assert guest_item["env"] == {"API_TOKEN": "******"}
            assert "super-secret-value" not in guest.text

            admin = await client.get("/api/agents/all", headers=headers)
            admin_item = next(a for a in admin.json() if a["agent_id"] == "secret-1")
            assert admin_item["env"] == {"API_TOKEN": "super-secret-value"}

    async def test_manual_bool_env_preserved_and_lowercased_on_explicit_save(self, app, project_dir):
        """手工 YAML 的布尔 env：无关编辑不改写文件；显式保存 env 时按 shell 语义小写。

        设计决策：不在无关编辑时重写既有 env 值（避免把用户的 YAML 表示悄悄改掉），
        但运行时和显式保存都必须得到小写 true/false，否则 `[ "$DEBUG" = "true" ]` 静默为假。
        """
        (project_dir / "agents" / "bool-env.yaml").write_text(
            "host: 10.0.0.11\n"
            "env:\n"
            "  DEBUG: true\n"
            "  VERBOSE: false\n"
        )
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.put(
                f"/api/agents/{pid}/bool-env",
                headers=headers,
                json={"name": "Bool Env"},
            )
            assert resp.status_code == 200, resp.text

        import yaml

        from taskpps.services.agent_config_service import update_agent
        from taskpps.services.agent_exec_env import normalize_env

        doc = yaml.safe_load((project_dir / "agents" / "bool-env.yaml").read_text())
        # 无关编辑：保留原 YAML 表示（bool 仍是 bool），不产生“保存即改写”的意外 diff
        assert doc["env"]["DEBUG"] is True
        # 运行时解释：布尔必须变成小写字符串
        assert normalize_env(doc["env"]) == {"DEBUG": "true", "VERBOSE": "false"}

        # 显式保存 env（服务层可直接收到 bool，网页端则总是字符串）：落盘为小写
        update_agent(project_dir, pid, "bool-env", {"env": {"DEBUG": False}})
        doc2 = yaml.safe_load((project_dir / "agents" / "bool-env.yaml").read_text())
        assert doc2["env"]["DEBUG"] == "false"

    async def test_manual_invalid_shell_does_not_block_other_edits(self, app, project_dir):
        """手工 YAML 的非法 shell 不应阻断改名等无关编辑。

        回归背景：_validate_exec_env 曾对合并后的整条配置全量校验，
        导致一个手工写入的历史值让所有网页编辑都 400。
        """
        (project_dir / "agents" / "legacy.yaml").write_text(
            "host: 10.0.0.12\nname: Old\nshell: /bin/bash -l\n"
        )
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)

            renamed = await client.put(
                f"/api/agents/{pid}/legacy",
                headers=headers,
                json={"name": "New"},
            )
            assert renamed.status_code == 200, renamed.text

            # 但用户主动通过网页保存非法 shell 时仍必须被拒绝
            bad = await client.put(
                f"/api/agents/{pid}/legacy",
                headers=headers,
                json={"shell": "/bin/bash -l"},
            )
            assert bad.status_code == 400, bad.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "legacy.yaml").read_text())
        assert doc["name"] == "New"
        assert doc["shell"] == "/bin/bash -l"

    async def test_reject_invalid_env_key_and_shell(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            bad_key = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "bad-env",
                    "host": "10.0.0.3",
                    "env": {"1BAD-KEY": "x"},
                },
            )
            assert bad_key.status_code == 400, bad_key.text

            bad_shell = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "bad-shell",
                    "host": "10.0.0.3",
                    "shell": "/bin/bash -x",
                },
            )
            assert bad_shell.status_code == 400, bad_shell.text

    async def test_create_update_and_clear_client_exec_settings(self, app, project_dir):
        """客户端执行设置（超时/工作目录）可保存、回填，并可清空恢复全局默认。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            created = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "client-1",
                    "type": "ssh-username-password",
                    "host": "10.0.0.1",
                    "shell": "/bin/zsh",
                    "env": {"A": "1"},
                    "queue_timeout": 0,
                    "offline_timeout": 15,
                    "default_timeout": 120,
                    "agent_work_dir": " /srv/app ",
                },
            )
            assert created.status_code == 201, created.text

            listing = await client.get("/api/agents/all", headers=headers)
            item = next((a for a in listing.json() if a["agent_id"] == "client-1"), None)
            assert item is not None
            assert item["queue_timeout"] == 0
            assert item["offline_timeout"] == 15
            assert item["default_timeout"] == 120
            assert item["agent_work_dir"] == "/srv/app"
            assert item["queue_timeout_overridden"] is True
            assert item["offline_timeout_overridden"] is True
            assert item["default_timeout_overridden"] is True

            updated = await client.put(
                f"/api/agents/{pid}/client-1",
                headers=headers,
                json={
                    "shell": "/bin/bash",
                    "env": {"B": "2"},
                    "queue_timeout": 30,
                    "offline_timeout": 0,
                    "default_timeout": 60,
                    "agent_work_dir": "/opt/client",
                },
            )
            assert updated.status_code == 200, updated.text

            cleared = await client.put(
                f"/api/agents/{pid}/client-1",
                headers=headers,
                json={
                    "queue_timeout": None,
                    "offline_timeout": None,
                    "default_timeout": None,
                    "agent_work_dir": "",
                },
            )
            assert cleared.status_code == 200, cleared.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "client-1.yaml").read_text())
        assert doc["shell"] == "/bin/bash"
        assert doc["env"] == {"B": "2"}
        for field in ("queue_timeout", "offline_timeout", "default_timeout", "agent_work_dir"):
            assert field not in doc

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            listing = await client.get("/api/agents/all", headers=headers)
            item = next((a for a in listing.json() if a["agent_id"] == "client-1"), None)
            assert item is not None
            from taskpps.config import get_settings

            defaults = get_settings().executor
            assert item["queue_timeout"] == defaults.agent_queue_timeout
            assert item["offline_timeout"] == defaults.agent_offline_timeout
            assert item["default_timeout"] == defaults.default_timeout
            assert item["queue_timeout_overridden"] is False
            assert item["offline_timeout_overridden"] is False
            assert item["default_timeout_overridden"] is False
            assert item["agent_work_dir"] == ""

    async def test_agent_all_returns_effective_default_timeouts_when_not_overridden(self, app, project_dir):
        """未单独配置时必须返回全局默认生效值，而不是 None/null。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            created = await client.post(
                "/api/agents/",
                headers=headers,
                json={
                    "project_id": pid,
                    "id": "default-1",
                    "type": "ssh-username-password",
                    "host": "10.0.0.1",
                },
            )
            assert created.status_code == 201, created.text

            listing = await client.get("/api/agents/all", headers=headers)
            item = next((a for a in listing.json() if a["agent_id"] == "default-1"), None)
            assert item is not None
            from taskpps.config import get_settings

            defaults = get_settings().executor
            assert item["queue_timeout"] == defaults.agent_queue_timeout
            assert item["offline_timeout"] == defaults.agent_offline_timeout
            assert item["default_timeout"] == defaults.default_timeout
            assert item["queue_timeout_overridden"] is False
            assert item["offline_timeout_overridden"] is False
            assert item["default_timeout_overridden"] is False

    async def test_reject_invalid_timeouts(self, app, project_dir):
        """超时值非法时返回 400，避免把负数/0 默认超时写进 YAML 后产生歧义。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            for field, value in (
                ("queue_timeout", -1),
                ("offline_timeout", -1),
                ("default_timeout", 0),
            ):
                resp = await client.post(
                    "/api/agents/",
                    headers=headers,
                    json={
                        "project_id": pid,
                        "id": f"bad-{field}",
                        "host": "10.0.0.3",
                        field: value,
                    },
                )
                assert resp.status_code == 400, f"{field}={value}: {resp.text}"


class TestAgentConfigRbac:
    async def test_guest_get_all_still_readable(self, app, project_dir):
        """服务器列表是 GET，guest 也可读（保持现状，不因 RBAC 收紧）。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/api/agents/all")
            assert resp.status_code == 200

    async def test_normal_user_cannot_write(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            await register_user(client, username="normal", nickname="Normal", password="pass123")
            login = await client.post("/api/v1/auth/login", json={"username": "normal", "password": "pass123"})
            headers = auth_headers(login.json()["access_token"])
            pid = await _project_id(project_dir)
            create = await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": pid, "id": "nope", "host": "1.1.1.1"},
            )
            assert create.status_code == 403

            (project_dir / "agents" / "victim.yaml").write_text("host: 1.1.1.1\n")
            update = await client.put(
                f"/api/agents/{pid}/victim",
                headers=headers,
                json={"name": "hacked"},
            )
            delete = await client.delete(f"/api/agents/{pid}/victim", headers=headers)
            assert update.status_code == 403
            assert delete.status_code == 403

    async def test_normal_user_can_edit_client_settings_and_read_env(self, app, project_dir):
        """登录用户可改客户端执行设置；env 明文对登录用户可见，但普通字段仍仅 admin 可改。"""
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            admin_headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            created = await client.post(
                "/api/agents/",
                headers=admin_headers,
                json={
                    "project_id": pid,
                    "id": "shared-1",
                    "name": "Shared",
                    "host": "10.0.0.20",
                    "env": {"API_TOKEN": "super-secret-value"},
                },
            )
            assert created.status_code == 201, created.text

            await register_user(client, username="normal2", nickname="Normal", password="pass123")
            login = await client.post(
                "/api/v1/auth/login", json={"username": "normal2", "password": "pass123"}
            )
            user_headers = auth_headers(login.json()["access_token"])

            guest = await client.get("/api/agents/all")
            guest_item = next(a for a in guest.json() if a["agent_id"] == "shared-1")
            assert guest_item["env"] == {"API_TOKEN": "******"}
            assert "super-secret-value" not in guest.text

            normal_listing = await client.get("/api/agents/all", headers=user_headers)
            normal_item = next(a for a in normal_listing.json() if a["agent_id"] == "shared-1")
            assert normal_item["env"] == {"API_TOKEN": "super-secret-value"}

            updated = await client.put(
                f"/api/agents/{pid}/shared-1",
                headers=user_headers,
                json={
                    "shell": "/bin/zsh",
                    "env": {"API_TOKEN": "new-secret"},
                    "queue_timeout": 10,
                    "offline_timeout": 20,
                    "default_timeout": 30,
                    "agent_work_dir": "/srv/shared",
                },
            )
            assert updated.status_code == 200, updated.text

            denied = await client.put(
                f"/api/agents/{pid}/shared-1",
                headers=user_headers,
                json={"name": "Hacked"},
            )
            assert denied.status_code == 403, denied.text

        import yaml

        doc = yaml.safe_load((project_dir / "agents" / "shared-1.yaml").read_text())
        assert doc["name"] == "Shared"
        assert doc["shell"] == "/bin/zsh"
        assert doc["env"] == {"API_TOKEN": "new-secret"}
        assert doc["queue_timeout"] == 10
        assert doc["offline_timeout"] == 20
        assert doc["default_timeout"] == 30
        assert doc["agent_work_dir"] == "/srv/shared"

    async def test_guest_post_returns_401(self, app, project_dir):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                json={"project_id": pid, "id": "nope", "host": "1.1.1.1"},
            )
            assert resp.status_code == 401


class TestAgentConfigWriteErrors:
    """项目配置目录不可写时的错误映射。

    回归背景：线上项目目录位于 /home 下，而 systemd 单元把 /home 只读挂载，
    创建/更新/删除服务器配置全部抛 OSError 并被兜底成 "Internal Server Error"，
    网页端只显示"操作未完成"，无法定位是权限/只读文件系统问题。
    """

    async def test_update_unwritable_project_returns_actionable_500(self, app, project_dir, monkeypatch):
        """保存服务器设置遇到 OSError 时应返回可定位的"不可写"提示而非通用 500。"""
        (project_dir / "agents" / "ro.yaml").write_text("host: 1.1.1.1\n")
        from taskpps.services import agent_config_service as svc

        def _deny(*_args, **_kwargs):
            raise PermissionError(13, "Permission denied", str(project_dir / "agents" / "ro.yaml"))

        monkeypatch.setattr(svc, "replace_entry", _deny)
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.put(
                f"/api/agents/{pid}/ro",
                headers=headers,
                json={"shell": "/bin/bash"},
            )
        assert resp.status_code == 500
        detail = resp.json()["detail"]
        assert "不可写" in detail
        assert "agents" in detail
        # 源文件内容不能被半截写入破坏
        assert (project_dir / "agents" / "ro.yaml").read_text() == "host: 1.1.1.1\n"

    async def test_create_unwritable_project_returns_actionable_500(self, app, project_dir, monkeypatch):
        """创建配置写入失败时同样给出可定位提示。"""
        from taskpps.services import agent_config_service as svc

        def _deny(*_args, **_kwargs):
            raise OSError(30, "Read-only file system")

        monkeypatch.setattr(svc, "create_single_entry", _deny)
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.post(
                "/api/agents/",
                headers=headers,
                json={"project_id": pid, "id": "ro-new", "host": "1.1.1.1"},
            )
        assert resp.status_code == 500
        detail = resp.json()["detail"]
        assert "不可写" in detail
        assert "agents" in detail

    async def test_delete_unwritable_project_returns_actionable_500(self, app, project_dir, monkeypatch):
        """删除配置写入失败时同样给出可定位提示。"""
        (project_dir / "agents" / "ro-del.yaml").write_text("host: 1.1.1.1\n")
        from taskpps.services import agent_config_service as svc

        def _deny(*_args, **_kwargs):
            raise PermissionError(13, "Permission denied")

        monkeypatch.setattr(svc, "delete_entry", _deny)
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _admin_headers(client)
            pid = await _project_id(project_dir)
            resp = await client.delete(f"/api/agents/{pid}/ro-del", headers=headers)
        assert resp.status_code == 500
        detail = resp.json()["detail"]
        assert "不可写" in detail
        assert (project_dir / "agents" / "ro-del.yaml").exists()
