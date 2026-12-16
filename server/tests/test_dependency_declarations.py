"""依赖声明回归测试：确保部署时 pip 会安装 SQLAlchemy 异步模式所需的 greenlet。"""

import re
from pathlib import Path


def test_sqlalchemy_asyncio_extra_declared():
    """SQLAlchemy 2.1 起 greenlet 不再默认安装，必须显式声明 sqlalchemy[asyncio]。

    部署脚本通过 ``pip install -e '.[dev]'`` 安装项目依赖，不会读取 uv.lock，
    因此缺少该声明时新环境会导入 taskpps.db.engine 失败。
    """
    pyproject = (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text(encoding="utf-8")
    match = re.search(r"^dependencies\s*=\s*\[(.*?)^\]", pyproject, re.MULTILINE | re.DOTALL)
    assert match is not None, "pyproject.toml 中未找到 [project].dependencies"
    deps = {dep.replace(" ", "").lower() for dep in re.findall(r'"([^"]+)"', match.group(1))}
    assert any(dep.startswith("sqlalchemy[asyncio]") for dep in deps), "缺少 sqlalchemy[asyncio] 依赖声明"
