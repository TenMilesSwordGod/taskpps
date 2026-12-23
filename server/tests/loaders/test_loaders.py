import logging

import pytest

from taskpps.loaders.agent_loader import AgentLoader
from taskpps.loaders.credential_loader import CredentialLoader
from taskpps.loaders.pipeline_loader import PipelineLoader, resolve_task_env_vars, substitute_env_vars


def _tasks(spec):
    """取 PipelineYAML 的顶层任务列表。

    v1 (2026-12): 顶层 tasks 在加载后已归一化进 pipelines[0].tasks，
    spec.tasks 恒为 None；测试仍按原有「顶层任务」语义断言，
    避免每处都重复展开 pipelines[0]。
    """
    if spec.tasks is not None:
        return spec.tasks
    assert spec.pipelines, "PipelineYAML 应至少归一化出一个子流水线"
    return spec.pipelines[0].tasks


class TestPipelineLoader:
    @pytest.mark.zentao("TC-S0811", domain="server/loaders", priority="P2")
    def test_load(self, setup_project, tmp_project):
        loader = PipelineLoader(tmp_project / "pipelines")
        spec = loader.load("deploy.yaml")
        assert spec.name == "deploy"
        tasks = _tasks(spec)
        assert len(tasks) == 2
        assert tasks[0].name == "step1"
        assert tasks[1].depends_on == ["step1"]

    @pytest.mark.zentao("TC-S0812", domain="server/loaders", priority="P2")
    def test_load_with_pipelines_prefix(self, setup_project, tmp_project):
        loader = PipelineLoader(tmp_project / "pipelines")
        spec = loader.load("pipelines/deploy.yaml")
        assert spec.name == "deploy"
        assert len(_tasks(spec)) == 2

        spec2 = loader.load("pipelines/simple.yaml")
        assert spec2.name == "simple"

    @pytest.mark.zentao("TC-S0813", domain="server/loaders", priority="P2")
    def test_load_prefix_with_subdir(self, setup_project, tmp_project):
        subdir = tmp_project / "pipelines" / "nested"
        subdir.mkdir()
        nested_yaml = subdir / "inner.yaml"
        nested_yaml.write_text("name: inner\noptions: {}\ntasks:\n  - name: t1\n    command: echo nested\n")
        try:
            loader = PipelineLoader(tmp_project / "pipelines")
            spec = loader.load("pipelines/nested/inner.yaml")
            assert spec.name == "inner"
            assert _tasks(spec)[0].name == "t1"
        finally:
            nested_yaml.unlink()
            subdir.rmdir()

    @pytest.mark.zentao("TC-S0814", domain="server/loaders", priority="P2")
    def test_load_all(self, setup_project, tmp_project):
        loader = PipelineLoader(tmp_project / "pipelines")
        all_pipelines = loader.load_all()
        assert "deploy" in all_pipelines
        assert "simple" in all_pipelines

    @pytest.mark.zentao("TC-S0815", domain="server/loaders", priority="P1")
    def test_not_found(self, setup_project, tmp_project):
        loader = PipelineLoader(tmp_project / "pipelines")
        with pytest.raises(FileNotFoundError):
            loader.load("nonexistent.yaml")

    @pytest.mark.zentao("TC-S0816", domain="server/loaders", priority="P2")
    def test_empty_file(self, tmp_path):
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        empty_file = pipelines_dir / "empty.yaml"
        empty_file.write_text("")
        loader = PipelineLoader(pipelines_dir)
        with pytest.raises(ValueError, match="empty"):
            loader.load("empty.yaml")

    @pytest.mark.zentao("TC-S0817", domain="server/loaders", priority="P2")
    def test_load_all_no_dir(self, tmp_path):
        loader = PipelineLoader(tmp_path / "nonexistent")
        result = loader.load_all()
        assert result == {}

    @pytest.mark.zentao("TC-S0818", domain="server/loaders", priority="P1")
    def test_load_with_env_subst(self, tmp_path):
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        p = pipelines_dir / "env_test.yaml"
        p.write_text(
            "name: env_test\noptions:\n  env:\n    KEY: ${MY_VAR}\ntasks:\n  - name: step1\n    command: echo ${MY_VAR}\n"
        )
        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("env_test.yaml", env={"MY_VAR": "resolved_value"})
        assert spec.options.env["KEY"] == "resolved_value"
        assert _tasks(spec)[0].command == "echo resolved_value"

    @pytest.mark.zentao("TC-S0819", domain="server/loaders", priority="P2")
    def test_load_absolute_path(self, tmp_path):
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir(parents=True, exist_ok=True)
        yaml_file = pipelines_dir / "absolute.yaml"
        yaml_file.write_text("name: absolute\noptions: {}\ntasks:\n  - name: t1\n    command: echo abs\n")
        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("absolute.yaml")
        assert spec.name == "absolute"

    @pytest.mark.zentao("TC-S0820", domain="server/loaders", priority="P2")
    def test_load_all_includes_yml(self, tmp_path):
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        yml_file = pipelines_dir / "test.yml"
        yml_file.write_text("name: yml_test\noptions: {}\ntasks:\n  - name: t1\n    command: echo yml\n")
        loader = PipelineLoader(pipelines_dir)
        result = loader.load_all()
        assert "yml_test" in result


class TestAgentLoader:
    @pytest.mark.zentao("TC-S0811", domain="server/loaders", priority="P2")
    def test_load(self, setup_project, tmp_project):
        loader = AgentLoader(tmp_project / "agents")
        data = loader.load("staging-server")
        assert data["host"] == "127.0.0.1"
        assert data["port"] == 22
        assert data["username"] == "test"

    @pytest.mark.zentao("TC-S0815", domain="server/loaders", priority="P1")
    def test_not_found(self, setup_project, tmp_project):
        loader = AgentLoader(tmp_project / "agents")
        with pytest.raises(FileNotFoundError):
            loader.load("nonexistent")

    @pytest.mark.zentao("TC-S0814", domain="server/loaders", priority="P2")
    def test_load_all(self, setup_project, tmp_project):
        loader = AgentLoader(tmp_project / "agents")
        all_agents = loader.load_all()
        assert "staging-server" in all_agents

    @pytest.mark.zentao("TC-S0817", domain="server/loaders", priority="P2")
    def test_load_all_no_dir(self, tmp_path):
        loader = AgentLoader(tmp_path / "nonexistent")
        result = loader.load_all()
        assert result == {}

    @pytest.mark.zentao("TC-S0820", domain="server/loaders", priority="P2")
    def test_load_all_includes_yml(self, tmp_path):
        agents_dir = tmp_path / "agents"
        agents_dir.mkdir()
        yml_file = agents_dir / "test-agent.yml"
        yml_file.write_text("host: 1.2.3.4\nport: 22\nusername: test\n")
        loader = AgentLoader(agents_dir)
        result = loader.load_all()
        assert "test-agent" in result

    @pytest.mark.zentao("TC-S0821", domain="server/loaders", priority="P2")
    def test_empty_yaml(self, tmp_path):
        agents_dir = tmp_path / "agents"
        agents_dir.mkdir()
        empty_file = agents_dir / "empty.yaml"
        empty_file.write_text("")
        loader = AgentLoader(agents_dir)
        with pytest.raises(ValueError, match="empty"):
            loader.load("empty")

    @pytest.mark.zentao("TC-S0822", domain="server/loaders", priority="P1")
    def test_load_all_with_exception(self, tmp_path):
        agents_dir = tmp_path / "agents"
        agents_dir.mkdir()
        bad_file = agents_dir / "bad.yaml"
        bad_file.write_text("{invalid: yaml: : }")
        loader = AgentLoader(agents_dir)
        result = loader.load_all()
        assert result == {}

    @pytest.mark.zentao("TC-S0823", domain="server/loaders", priority="P2")
    def test_load_yml_extension(self, tmp_path):
        agents_dir = tmp_path / "agents"
        agents_dir.mkdir()
        yml_file = agents_dir / "test-agent.yml"
        yml_file.write_text("host: 5.6.7.8\nport: 2222\nusername: test\n")
        loader = AgentLoader(agents_dir)
        data = loader.load("test-agent")
        assert data["host"] == "5.6.7.8"


class TestCredentialLoader:
    @pytest.mark.zentao("TC-S0811", domain="server/loaders", priority="P2")
    def test_load(self, setup_project, tmp_project):
        loader = CredentialLoader(tmp_project / "credentials")
        data = loader.load("default-cred")
        assert data["password"] == "testpass"

    @pytest.mark.zentao("TC-S0815", domain="server/loaders", priority="P1")
    def test_not_found(self, setup_project, tmp_project):
        loader = CredentialLoader(tmp_project / "credentials")
        with pytest.raises(FileNotFoundError):
            loader.load("nonexistent")

    @pytest.mark.zentao("TC-S0817", domain="server/loaders", priority="P2")
    def test_load_all_no_dir(self, tmp_path):
        loader = CredentialLoader(tmp_path / "nonexistent")
        result = loader.load_all()
        assert result == {}

    @pytest.mark.zentao("TC-S0820", domain="server/loaders", priority="P2")
    def test_load_all_includes_yml(self, tmp_path):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        yml_file = creds_dir / "test-cred.yml"
        yml_file.write_text("password: testpass\n")
        loader = CredentialLoader(creds_dir)
        result = loader.load_all()
        assert "test-cred" in result

    @pytest.mark.zentao("TC-S0821", domain="server/loaders", priority="P2")
    def test_empty_yaml(self, tmp_path):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        empty_file = creds_dir / "empty.yaml"
        empty_file.write_text("")
        loader = CredentialLoader(creds_dir)
        with pytest.raises(ValueError, match="empty"):
            loader.load("empty")

    @pytest.mark.zentao("TC-S0822", domain="server/loaders", priority="P1")
    def test_load_all_with_exception(self, tmp_path):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        bad_file = creds_dir / "bad.yaml"
        bad_file.write_text("{invalid: yaml: : }")
        loader = CredentialLoader(creds_dir)
        result = loader.load_all()
        assert result == {}

    @pytest.mark.zentao("TC-S0823", domain="server/loaders", priority="P2")
    def test_load_yml_extension(self, tmp_path):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        yml_file = creds_dir / "test-cred.yml"
        yml_file.write_text("password: secret\n")
        loader = CredentialLoader(creds_dir)
        data = loader.load("test-cred")
        assert data["password"] == "secret"

    @pytest.mark.zentao("TC-S0824", domain="server/loaders", priority="P2")
    def test_password_warning(self, tmp_path, caplog):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        yml_file = creds_dir / "test-cred.yaml"
        yml_file.write_text("password: changeme\n")
        loader = CredentialLoader(creds_dir)
        with caplog.at_level(logging.WARNING):
            data = loader.load("test-cred")
        assert data["password"] == "changeme"
        assert "plaintext password" in caplog.text

    @pytest.mark.zentao("TC-S0825", domain="server/loaders", priority="P2")
    def test_key_path_no_warning(self, tmp_path, caplog):
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        yml_file = creds_dir / "key-cred.yaml"
        yml_file.write_text("key_path: ~/.ssh/deploy_key\n")
        loader = CredentialLoader(creds_dir)
        with caplog.at_level(logging.WARNING):
            data = loader.load("key-cred")
        assert data["key_path"] == "~/.ssh/deploy_key"
        assert "plaintext password" not in caplog.text

    def test_load_decrypts_encrypted_password(self, tmp_path, monkeypatch, caplog):
        """密文密码经 loader 读取后应为明文，且不再触发明文告警。"""
        from cryptography.fernet import Fernet

        from taskpps.auth.secret_box import encrypt_secret

        monkeypatch.setenv("TASKPPS_CREDENTIAL_KEY", Fernet.generate_key().decode())
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        cipher = encrypt_secret("real-pass")
        (creds_dir / "enc-cred.yaml").write_text(f"username: deploy\npassword: '{cipher}'\n")
        loader = CredentialLoader(creds_dir)
        with caplog.at_level(logging.WARNING):
            data = loader.load("enc-cred")
        assert data["password"] == "real-pass"
        assert "plaintext password" not in caplog.text

    def test_load_all_decrypts_list_form(self, tmp_path, monkeypatch):
        """列表形态 credentials: [...] 中每个条目的敏感字段都应解密。"""
        from cryptography.fernet import Fernet

        from taskpps.auth.secret_box import encrypt_secret

        monkeypatch.setenv("TASKPPS_CREDENTIAL_KEY", Fernet.generate_key().decode())
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        cipher = encrypt_secret("list-pass")
        (creds_dir / "group.yaml").write_text(
            "credentials:\n"
            "  - id: cred-a\n"
            "    username: user-a\n"
            f"    password: '{cipher}'\n"
        )
        loader = CredentialLoader(creds_dir)
        assert loader.load_all()["cred-a"]["password"] == "list-pass"
        assert loader.get_field("cred-a", "password") == "list-pass"

    def test_load_get_field_encrypted(self, tmp_path, monkeypatch):
        """get_field 也要返回解密后的值（变量替换 ${credential:x.password} 依赖此路径）。"""
        from cryptography.fernet import Fernet

        from taskpps.auth.secret_box import encrypt_secret

        monkeypatch.setenv("TASKPPS_CREDENTIAL_KEY", Fernet.generate_key().decode())
        creds_dir = tmp_path / "credentials"
        creds_dir.mkdir()
        cipher = encrypt_secret("field-pass")
        (creds_dir / "field-cred.yaml").write_text(f"password: '{cipher}'\n")
        loader = CredentialLoader(creds_dir)
        assert loader.get_field("field-cred", "password") == "field-pass"


class TestSubstituteEnvVars:
    @pytest.mark.zentao("TC-S0826", domain="server/loaders", priority="P2")
    def test_simple(self):
        env = {"APP_ENV": "production", "TAG": "v1.0"}
        result = substitute_env_vars("echo ${APP_ENV} ${TAG}", env)
        assert result == "echo production v1.0"

    @pytest.mark.zentao("TC-S0827", domain="server/loaders", priority="P2")
    def test_missing(self):
        env = {}
        result = substitute_env_vars("echo ${MISSING}", env)
        assert result == "echo ${MISSING}"

    @pytest.mark.zentao("TC-S0828", domain="server/loaders", priority="P2")
    def test_dict(self):
        env = {"KEY": "val"}
        data = {"command": "echo ${KEY}", "nested": {"val": "${KEY}"}}
        result = substitute_env_vars(data, env)
        assert result["command"] == "echo val"
        assert result["nested"]["val"] == "val"

    @pytest.mark.zentao("TC-S0829", domain="server/loaders", priority="P2")
    def test_list(self):
        env = {"X": "1"}
        data = ["${X}", "static"]
        result = substitute_env_vars(data, env)
        assert result == ["1", "static"]

    @pytest.mark.zentao("TC-S0830", domain="server/loaders", priority="P2")
    def test_no_match(self):
        result = substitute_env_vars("no vars here", {})
        assert result == "no vars here"

    @pytest.mark.zentao("TC-S0831", domain="server/loaders", priority="P2")
    def test_int(self):
        result = substitute_env_vars(42, {})
        assert result == 42

    @pytest.mark.zentao("TC-S0832", domain="server/loaders", priority="P1")
    def test_env_prefix(self):
        env = {"DUT_IP": "192.168.1.100"}
        result = substitute_env_vars("echo ${env.DUT_IP}", env)
        assert result == "echo 192.168.1.100"

    @pytest.mark.zentao("TC-S0833", domain="server/loaders", priority="P1")
    def test_env_prefix_missing(self):
        result = substitute_env_vars("echo ${env.MISSING}", {})
        assert result == "echo ${env.MISSING}"

    @pytest.mark.zentao("TC-S0834", domain="server/loaders", priority="P2")
    def test_nested_variable_substitution(self):
        env = {"DUT_IP": "10.239.1.2", "EXEC_CMD": "uv run run.py -v ip:${DUT_IP}"}
        result = substitute_env_vars("${EXEC_CMD} -v extra:1", env)
        assert result == "uv run run.py -v ip:10.239.1.2 -v extra:1"

    @pytest.mark.zentao("TC-S0835", domain="server/loaders", priority="P1")
    def test_load_with_env_prefix_and_no_env_param(self, tmp_path, monkeypatch):
        # 测试没有显式传入 env 参数时,仍然可以通过 settings.env 和 os.environ 替换
        monkeypatch.setenv("SYS_ENV", "sys_value")

        # 模拟 settings.env
        import taskpps.config
        from taskpps.config import Settings

        original_settings = taskpps.config._settings
        try:
            taskpps.config._settings = Settings(env={"SETTINGS_ENV": "settings_value"})

            pipelines_dir = tmp_path / "pipelines"
            pipelines_dir.mkdir()
            p = pipelines_dir / "env_prefix_test.yaml"
            p.write_text("""name: env_prefix_test
tasks:
  - name: step1
    command: echo ${env.SYS_ENV} ${env.SETTINGS_ENV} ${env.MISSING}
""")
            loader = PipelineLoader(pipelines_dir)
            # 没有传入 env 参数!
            spec = loader.load("env_prefix_test.yaml")
            assert _tasks(spec)[0].command == "echo sys_value settings_value ${env.MISSING}"
        finally:
            taskpps.config._settings = original_settings

    @pytest.mark.zentao("TC-S0836", domain="server/loaders", priority="P1")
    def test_load_with_env_prefix_and_params(self, tmp_path, monkeypatch):
        # 测试传入 env 参数时的优先级
        monkeypatch.setenv("SYS_ENV", "sys_value")

        # 模拟 settings.env
        import taskpps.config
        from taskpps.config import Settings

        original_settings = taskpps.config._settings
        try:
            taskpps.config._settings = Settings(env={"SETTINGS_ENV": "settings_value", "OVERLAPPED": "settings_val"})

            pipelines_dir = tmp_path / "pipelines"
            pipelines_dir.mkdir()
            p = pipelines_dir / "env_priority_test.yaml"
            p.write_text("""name: env_priority_test
tasks:
  - name: step1
    command: echo ${env.PARAM_ENV} ${env.SETTINGS_ENV} ${env.SYS_ENV} ${env.OVERLAPPED}
""")
            loader = PipelineLoader(pipelines_dir)
            # 传入 env 参数,包含与 settings.env 重叠的变量
            spec = loader.load("env_priority_test.yaml", env={"PARAM_ENV": "param_value", "OVERLAPPED": "param_val"})
            # 优先级:传入的 env > settings.env > os.environ
            assert _tasks(spec)[0].command == "echo param_value settings_value sys_value param_val"
        finally:
            taskpps.config._settings = original_settings

    @pytest.mark.zentao("TC-S0837", domain="server/loaders", priority="P2")
    def test_load_always_substitute_vars(self, tmp_path, monkeypatch):
        # 测试即使没有 env 参数,也会执行变量替换
        monkeypatch.setenv("TEST_VAR", "os_value")

        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        p = pipelines_dir / "always_substitute.yaml"
        p.write_text("""name: always_substitute
tasks:
  - name: step1
    command: echo ${TEST_VAR}
""")
        loader = PipelineLoader(pipelines_dir)
        # 没有传入 env 参数
        spec = loader.load("always_substitute.yaml")
        assert _tasks(spec)[0].command == "echo os_value"

    @pytest.mark.zentao("TC-S0838", domain="server/loaders", priority="P1")
    def test_no_env_prefix_also_uses_settings_and_os(self, tmp_path, monkeypatch):
        # 测试没有 env. 前缀的变量也会按同样的优先级查找
        monkeypatch.setenv("SYS_NO_PREFIX", "sys_no_prefix")

        # 模拟 settings.env
        import taskpps.config
        from taskpps.config import Settings

        original_settings = taskpps.config._settings
        try:
            taskpps.config._settings = Settings(
                env={"SETTINGS_NO_PREFIX": "settings_no_prefix", "OVERLAP_NO_PREFIX": "settings_np"}
            )

            pipelines_dir = tmp_path / "pipelines"
            pipelines_dir.mkdir()
            p = pipelines_dir / "no_prefix_test.yaml"
            p.write_text("""name: no_prefix_test
tasks:
  - name: step1
    command: echo ${PARAM_NO_PREFIX} ${SETTINGS_NO_PREFIX} ${SYS_NO_PREFIX} ${OVERLAP_NO_PREFIX}
""")
            loader = PipelineLoader(pipelines_dir)
            spec = loader.load(
                "no_prefix_test.yaml", env={"PARAM_NO_PREFIX": "param_no_prefix", "OVERLAP_NO_PREFIX": "param_np"}
            )
            assert _tasks(spec)[0].command == "echo param_no_prefix settings_no_prefix sys_no_prefix param_np"
        finally:
            taskpps.config._settings = original_settings

    @pytest.mark.zentao("TC-S0839", domain="server/loaders", priority="P1")
    def test_config_env_available_in_command_substitution(self, tmp_path):
        """测试 pipeline config.env 中定义的变量能在命令的 ${env.X} 中被正确替换"""
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        p = pipelines_dir / "config_env_test.yaml"
        p.write_text(
            "name: config_env_test\n"
            "config:\n"
            "  env:\n"
            "    DUT_IP: 192.168.1.100\n"
            "    APP_ENV: staging\n"
            "tasks:\n"
            "  - name: step1\n"
            "    command: echo ${env.DUT_IP}\n"
            "  - name: step2\n"
            "    command: echo ${env.APP_ENV} ${env.DUT_IP}\n"
        )
        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("config_env_test.yaml")
        tasks = _tasks(spec)
        assert tasks[0].command == "echo 192.168.1.100"
        assert tasks[1].command == "echo staging 192.168.1.100"

    @pytest.mark.zentao("TC-S0840", domain="server/loaders", priority="P1")
    def test_config_env_not_overriding_params_env(self, tmp_path):
        """测试传入的 params.env 优先级高于 config.env"""
        pipelines_dir = tmp_path / "pipelines"
        pipelines_dir.mkdir()
        p = pipelines_dir / "priority_test.yaml"
        p.write_text(
            "name: priority_test\n"
            "config:\n"
            "  env:\n"
            "    KEY: config_val\n"
            "tasks:\n"
            "  - name: step1\n"
            "    command: echo ${env.KEY}\n"
        )
        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("priority_test.yaml", env={"KEY": "param_val"})
        # params.env 应优先于 config.env
        assert _tasks(spec)[0].command == "echo param_val"

    @pytest.mark.zentao("TC-S0841", domain="server/loaders", priority="P2")
    def test_agent_variable_substitution_with_project_dir(self, tmp_path):
        """Issue #87: ${agent:X.host} 应使用项目目录下的 agents 配置"""
        # 创建项目目录结构
        project_dir = tmp_path / "project"
        project_dir.mkdir()
        pipelines_dir = project_dir / "pipelines"
        pipelines_dir.mkdir()
        agents_dir = project_dir / "agents"
        agents_dir.mkdir()

        # 创建 agent 配置
        agent_yaml = agents_dir / "test-agent01.yaml"
        agent_yaml.write_text("host: 192.168.1.100\nport: 2222\nusername: admin\n")

        # 创建使用 agent 变量的 pipeline
        p = pipelines_dir / "agent_var_test.yaml"
        p.write_text(
            "name: agent_var_test\n"
            "tasks:\n"
            "  - name: show-agent\n"
            "    command: echo host=${agent:test-agent01.host} port=${agent:test-agent01.port}\n"
        )

        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("agent_var_test.yaml")
        assert _tasks(spec)[0].command == "echo host=192.168.1.100 port=2222"

    @pytest.mark.zentao("TC-S0842", domain="server/loaders", priority="P2")
    def test_agent_variable_substitution_with_explicit_project_workdir(self, tmp_path):
        """Issue #87: PipelineLoader.load() 接受 project_workdir 参数"""
        # 创建项目目录结构
        project_dir = tmp_path / "project"
        project_dir.mkdir()
        pipelines_dir = project_dir / "pipelines"
        pipelines_dir.mkdir()
        agents_dir = project_dir / "agents"
        agents_dir.mkdir()

        # 创建 agent 配置
        agent_yaml = agents_dir / "my-agent.yaml"
        agent_yaml.write_text("host: 10.0.0.1\nport: 3306\n")

        # 创建使用 agent 变量的 pipeline
        p = pipelines_dir / "agent_test.yaml"
        p.write_text(
            "name: agent_test\n"
            "tasks:\n"
            "  - name: step1\n"
            "    command: connect ${agent:my-agent.host}:${agent:my-agent.port}\n"
        )

        # 使用 PipelineLoader(base_dir=pipelines_dir), 显式传入 project_workdir
        loader = PipelineLoader(pipelines_dir)
        spec = loader.load("agent_test.yaml", project_workdir=project_dir)
        assert _tasks(spec)[0].command == "connect 10.0.0.1:3306"

    @pytest.mark.zentao("TC-S0843", domain="server/loaders", priority="P2")
    def test_agent_variable_substitution_fallback_to_websocket_connection(self, tmp_path):
        """Issue #87: ${agent:X.host} 在配置文件找不到时，应从 AgentManager WebSocket 连接解析。

        场景：execution-agent 通过 WebSocket 连接，但没有 agents/ 配置文件。
        create_executor 已支持此 fallback（executors/__init__.py:72-80），
        变量替换也应一致地支持。
        """
        from unittest.mock import MagicMock, patch

        from taskpps.services.agent_manager import AgentConnection

        # 创建项目目录结构（不创建任何 agent 配置文件）
        project_dir = tmp_path / "project"
        project_dir.mkdir()
        pipelines_dir = project_dir / "pipelines"
        pipelines_dir.mkdir()
        agents_dir = project_dir / "agents"
        agents_dir.mkdir()

        # 创建使用 agent 变量的 pipeline（引用未在配置文件中定义的 agent）
        p = pipelines_dir / "ws_agent_test.yaml"
        p.write_text(
            "name: ws_agent_test\ntasks:\n  - name: show-host\n    command: echo host=${agent:ws-agent-01.host}\n"
        )

        # 构造 mock AgentConnection（模拟 WebSocket 连接上报的 hostname）
        mock_conn = MagicMock(spec=AgentConnection)
        mock_conn.agent_id = "ws-agent-01"
        mock_conn.hostname = "ws-host-10.98.72.23"
        mock_conn.ip = "10.98.72.23"
        mock_conn.platform = "linux"
        mock_conn.system = ""
        mock_conn.arch = ""
        mock_conn.agent_version = "1.0.0"
        mock_conn.agent_pid = 12345

        mock_manager = MagicMock()
        mock_manager.get_connection.return_value = mock_conn
        mock_manager.is_connected.return_value = True

        with patch("taskpps.services.agent_manager.AgentManager.instance", return_value=mock_manager):
            loader = PipelineLoader(pipelines_dir)
            spec = loader.load("ws_agent_test.yaml", project_workdir=project_dir)
            assert _tasks(spec)[0].command == "echo host=ws-host-10.98.72.23"

    @pytest.mark.zentao("TC-S0844", domain="server/loaders", priority="P1")
    def test_agent_variable_substitution_no_config_no_connection_returns_original(self, tmp_path):
        """Issue #87: agent 既不在配置文件中，也未通过 WebSocket 连接时，保留原文本。"""
        from unittest.mock import MagicMock, patch

        # 创建项目目录结构（不创建任何 agent 配置文件）
        project_dir = tmp_path / "project"
        project_dir.mkdir()
        pipelines_dir = project_dir / "pipelines"
        pipelines_dir.mkdir()
        agents_dir = project_dir / "agents"
        agents_dir.mkdir()

        p = pipelines_dir / "missing_agent_test.yaml"
        p.write_text(
            "name: missing_agent_test\n"
            "tasks:\n"
            "  - name: show-host\n"
            "    command: echo host=${agent:missing-agent.host}\n"
        )

        # AgentManager 无连接
        with patch("taskpps.services.agent_manager.AgentManager.instance") as mock_instance:
            mock_manager = MagicMock()
            mock_manager.get_connection.return_value = None
            mock_instance.return_value = mock_manager

            loader = PipelineLoader(pipelines_dir)
            spec = loader.load("missing_agent_test.yaml", project_workdir=project_dir)
            # 未找到 agent，保留原文本
            assert _tasks(spec)[0].command == "echo host=${agent:missing-agent.host}"


class TestResolveTaskEnvVars:
    """resolve_task_env_vars：把任务级 env 也纳入替换，使前端展示与实际执行一致。"""

    def test_resolves_task_level_env_in_commands(self):
        data = {
            "name": "p",
            "config": {"env": {"A": "1"}},
            "pipelines": [
                {
                    "name": "sub",
                    "config": {"env": {"B": "2"}},
                    "tasks": [
                        {
                            "name": "t1",
                            "command": "echo ${env.A}-${env.B}-${env.C}",
                            "cwd": "/work/${env.C}",
                            "env": {"C": "3"},
                        },
                        {"name": "t2", "steps": [{"run": "echo ${env.B}"}]},
                    ],
                }
            ],
        }

        result = resolve_task_env_vars(data, {})

        assert result["pipelines"][0]["tasks"][0]["command"] == "echo 1-2-3"
        assert result["pipelines"][0]["tasks"][0]["cwd"] == "/work/3"
        assert result["pipelines"][0]["tasks"][1]["steps"][0]["run"] == "echo 2"

    def test_params_env_overrides_task_env(self):
        data = {"name": "p", "tasks": [{"name": "t1", "command": "echo ${env.X}", "env": {"X": "task"}}]}

        result = resolve_task_env_vars(data, {"X": "params"})

        assert result["tasks"][0]["command"] == "echo params"

    def test_commands_list_is_resolved(self):
        data = {"name": "p", "tasks": [{"name": "t1", "commands": ["echo ${env.X}", "ls"], "env": {"X": "v"}}]}

        result = resolve_task_env_vars(data, {})

        assert result["tasks"][0]["commands"] == ["echo v", "ls"]

    def test_non_dict_passthrough(self):
        assert resolve_task_env_vars("not-a-dict", {}) == "not-a-dict"
