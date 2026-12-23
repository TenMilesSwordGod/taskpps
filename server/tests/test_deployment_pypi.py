"""部署依赖源回归测试：脚本默认走官方 PyPI，且支持 --index-url 覆盖。"""

import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "scripts"


def _run_help(script_name: str) -> subprocess.CompletedProcess[str]:
    """运行部署脚本的 --help，验证帮助输出无需 root 权限即可查看。"""
    return subprocess.run(
        ["bash", str(SCRIPTS_DIR / script_name), "--help"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
    )


def test_deploy_scripts_default_to_official_pypi():
    """部署脚本不得残留清华源，默认官方 PyPI 且提供 --index-url 参数。"""
    for script_name in ("deploy.sh", "hotupdate.sh"):
        content = (SCRIPTS_DIR / script_name).read_text(encoding="utf-8")
        assert "tsinghua" not in content.lower()
        assert "https://pypi.org/simple" in content
        assert "--index-url" in content


def test_deploy_scripts_help_lists_index_url():
    """--help 需展示 --index-url 及其默认值，便于部署时自行切换镜像。"""
    for script_name in ("deploy.sh", "hotupdate.sh"):
        result = _run_help(script_name)
        assert result.returncode == 0, result.stderr
        assert "--index-url" in result.stdout
        assert "https://pypi.org/simple" in result.stdout


def test_deploy_parse_args_preserves_globals():
    """deploy.sh 不能用命令替换调用 parse_args，否则 --index-url 等全局赋值会丢在子 shell。"""
    deploy_script = (SCRIPTS_DIR / "deploy.sh").read_text(encoding="utf-8")
    code = "\n".join(line for line in deploy_script.splitlines() if not line.lstrip().startswith("#"))
    assert "$(parse_args" not in code
    assert 'parse_args "$@"' in code


def test_uv_lock_uses_official_pypi():
    """uv.lock 的 registry 必须全部为官方 PyPI，不能混入第三方镜像地址。"""
    lock_content = (REPO_ROOT / "server" / "uv.lock").read_text(encoding="utf-8")
    assert "tsinghua" not in lock_content.lower()
    registries = set(re.findall(r'registry = "([^"]+)"', lock_content))
    assert registries == {"https://pypi.org/simple"}


def test_systemd_unit_allows_registered_project_directories():
    """systemd 沙箱必须允许任意已注册项目目录写入。

    回归背景：网页端支持把项目注册到任意路径（含 /home 下），但旧模板用
    ProtectSystem=strict + ProtectHome=read-only，导致项目目录只读，
    保存 agents/credentials/pipelines 全部 500。
    """
    lib = (SCRIPTS_DIR / "_lib_build.sh").read_text(encoding="utf-8")
    # 只检查模板实际生效的行，排除解释性注释（注释里会提到旧值）
    effective = "\n".join(
        line for line in lib.splitlines() if not line.lstrip().startswith("#")
    )
    assert "ProtectSystem=full" in effective
    assert "ProtectHome=false" in effective
    assert "ProtectSystem=strict" not in effective
    assert "ProtectHome=read-only" not in effective
