"""Agent 配置的网页端写操作：创建/编辑/删除 YAML 与引用检查。

设计决策（为什么这么写）：
- 只写网页表单暴露的字段，编辑时基于原 YAML 合并，保留 agent_binary_path 等
  高级字段（CLI/运维手工配置的信息不能因网页编辑而丢失）。
- 删除前扫描项目 pipelines 中的 `host: <id>` 与 `${agent:<id>.` 引用：
  删掉一个仍被流水线引用的 server 会让流水线运行期才报错，必须在删除时拦住。
- 写操作完成后由 API 层 invalidate_agents_cache()，保证 /agents/all 立即反映。
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from taskpps.config import get_agents_dir, get_credentials_dir, get_pipelines_dir
from taskpps.services.agent_exec_env import env_value_to_str
from taskpps.services.config_yaml_store import (
    create_single_entry,
    delete_entry,
    find_entry,
    iter_entries,
    replace_entry,
)

logger = logging.getLogger("taskpps.agents")

# 网页表单关心的字段：创建时只写这些，未填写的空值不写入 YAML
_FORM_FIELDS = (
    "name",
    "description",
    "type",
    "host",
    "port",
    "username",
    "credential_id",
    "max_parallel",
    "execution_agent",
    "agent_auto_bootstrap",
    # v2 (2026-09): agent 回连地址纳入表单字段，否则远端主机不可达时只能手改 YAML
    "server_ws_host",
    # v2 (2026-09): 执行环境（shell/env）纳入表单字段，支持网页查看/编辑并落盘
    "shell",
    "env",
    # v2 (2026-12): 客户端执行设置（超时/工作目录）同样支持网页编辑。
    # queue_timeout/offline_timeout 的 0 有语义（不等待），留空用 None 表示跟随全局默认。
    "queue_timeout",
    "offline_timeout",
    "default_timeout",
    "agent_work_dir",
)

# 登录用户可修改的客户端执行字段。写接口按字段做权限隔离：
# 普通用户只能改这些字段，服务器连接配置（host/port/name 等）仍仅 admin 可改。
CLIENT_SETTINGS_FIELDS = frozenset(
    {"shell", "env", "queue_timeout", "offline_timeout", "default_timeout", "agent_work_dir"}
)

# 这些字段在更新请求中显式传 null 表示"清除覆盖、跟随全局默认"；
# 与既有字段的 None=未提交语义区分开（exclude_unset 才能区分未提交与显式 null）。
_CLEARABLE_FIELDS = frozenset({"queue_timeout", "offline_timeout", "default_timeout", "agent_work_dir"})

# 环境变量名遵循 POSIX shell 的 name 规则；shell 只允许路径/命令名安全字符，
# 防止把参数（如 "/bin/bash -x"）写进配置后在执行链路产生歧义。
_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_SHELL_RE = re.compile(r"^[A-Za-z0-9_./+-]+$")


def create_agent(project_workdir: Path, payload: dict[str, Any]) -> dict[str, Any]:
    """创建 `{id}.yaml`。

    raises FileExistsError: 同项目 id 已存在
    raises ValueError: 字段非法（缺 host / credential 不存在）
    """
    agent_id = str(payload["id"])
    base = get_agents_dir(project_workdir)
    if find_entry(base, "agents", agent_id) is not None:
        raise FileExistsError(agent_id)

    item = _build_item(payload, project_workdir)
    create_single_entry(base, "agents", agent_id, item)
    logger.info("agent 配置已创建: project_workdir=%s id=%s", project_workdir, agent_id)
    return _to_view(agent_id, item, str(payload.get("project_id", "")))


def update_agent(project_workdir: Path, project_id: str, agent_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    """合并更新 agent；None=保留，""=清除，其他=替换。"""
    base = get_agents_dir(project_workdir)
    location = find_entry(base, "agents", agent_id)
    if location is None:
        return None

    item = dict(location.item)
    for field, value in updates.items():
        if value is None:
            # v2 (2026-12): 客户端超时/工作目录显式 null = 清除覆盖；
            # 其余字段继续沿用"None=未提交（保留）"的历史契约。
            if field in _CLEARABLE_FIELDS:
                item.pop(field, None)
            continue
        # 空字符串/空 dict 都表示"清除该字段"，避免 YAML 里留下空壳配置
        if (isinstance(value, str) and value == "") or (isinstance(value, dict) and not value):
            item.pop(field, None)
        else:
            item[field] = value

    # v2 (2026-09): 只校验本次提交的字段。手工 YAML 里既有的 shell/env 如果非法
    # （如 shell: "/bin/bash -l"），不应连带阻断改名等无关编辑。
    _validate_item(item, project_workdir, exec_env_fields=set(updates))
    replace_entry(base, "agents", agent_id, location, item)
    logger.info("agent 配置已更新: project_workdir=%s id=%s", project_workdir, agent_id)
    return _to_view(agent_id, item, project_id)


def delete_agent(project_workdir: Path, agent_id: str) -> bool:
    base = get_agents_dir(project_workdir)
    location = find_entry(base, "agents", agent_id)
    if location is None:
        return False
    delete_entry(base, "agents", agent_id, location)
    logger.info("agent 配置已删除: project_workdir=%s id=%s", project_workdir, agent_id)
    return True


def find_agent_pipeline_references(project_workdir: Path, agent_id: str) -> list[str]:
    """扫描项目 pipelines 目录，返回引用该 agent 的流水线文件（相对路径）。"""
    pipelines_dir = get_pipelines_dir(project_workdir)
    if not pipelines_dir.exists():
        return []

    host_re = re.compile(rf"(?m)^\s*host\s*:\s*[\"']?{re.escape(agent_id)}[\"']?\s*(?:#.*)?$")
    var_token = "${agent:" + agent_id + "."
    references: list[str] = []
    for pattern in ("**/*.yaml", "**/*.yml"):
        for path in pipelines_dir.glob(pattern):
            try:
                text = path.read_text(encoding="utf-8")
            except OSError:
                continue
            if host_re.search(text) or var_token in text:
                references.append(str(path.relative_to(pipelines_dir)))
    return sorted(set(references))


def credential_exists(project_workdir: Path, credential_id: str) -> bool:
    return find_entry(get_credentials_dir(project_workdir), "credentials", credential_id) is not None


def list_agent_ids(project_workdir: Path) -> list[str]:
    return [agent_id for agent_id, _item, _loc in iter_entries(get_agents_dir(project_workdir), "agents")]


def _build_item(payload: dict[str, Any], project_workdir: Path) -> dict[str, Any]:
    """把请求 payload 收敛为要落盘的 YAML 条目。"""
    item: dict[str, Any] = {}
    for field in _FORM_FIELDS:
        if field not in payload:
            continue
        value = payload[field]
        if value is None:
            continue
        # 空字符串/空 dict 不写盘，保持 YAML 干净；但布尔 False 必须保留
        if isinstance(value, str) and value == "":
            continue
        if isinstance(value, dict) and not value:
            continue
        item[field] = value
    _validate_item(item, project_workdir)
    return item


def _validate_item(
    item: dict[str, Any],
    project_workdir: Path,
    exec_env_fields: set[str] | None = None,
) -> None:
    agent_type = str(item.get("type", "") or "")
    credential_id = item.get("credential_id")
    if credential_id and not credential_exists(project_workdir, str(credential_id)):
        raise ValueError(f"凭据不存在: {credential_id}")
    # SSH 类型必须有 host；local/execution-agent 允许空 host（走 WS 回连）
    if agent_type.startswith("ssh") and not item.get("host"):
        raise ValueError("SSH 类型服务器必须填写 host")
    _validate_exec_env(item, exec_env_fields)
    _validate_client_settings(item, exec_env_fields)


def _validate_exec_env(item: dict[str, Any], fields: set[str] | None = None) -> None:
    """校验并归一化 shell/env。

    设计决策（为什么在这里归一化而不是只校验）：
    网页提交的 env 值可能是 YAML 数字/布尔，执行链路要求 dict[str, str]，
    在写盘前统一 str()，保证落盘内容与运行时类型一致。

    fields=None 表示全量校验（创建）；编辑时由调用方传入本次提交的字段集合，
    只处理提交过的字段，避免手工 YAML 的既有非法值阻断无关编辑。
    """
    if fields is None or "shell" in fields:
        raw_shell = item.get("shell")
        if raw_shell is not None:
            shell = str(raw_shell).strip()
            if shell == "":
                item.pop("shell", None)
            elif not _SHELL_RE.fullmatch(shell):
                raise ValueError(f"shell 非法: {raw_shell!r}（只允许路径/命令名字符，不能含空格）")
            else:
                item["shell"] = shell

    if fields is not None and "env" not in fields:
        return
    raw_env = item.get("env")
    if raw_env is None:
        return
    if not isinstance(raw_env, dict):
        raise ValueError("env 必须是 KEY: VALUE 键值映射")
    env: dict[str, str] = {}
    for key, value in raw_env.items():
        if not _ENV_KEY_RE.fullmatch(str(key)):
            raise ValueError(f"环境变量名非法: {key}（只允许字母/数字/下划线，且不以数字开头）")
        if value is None or isinstance(value, (dict, list)):
            raise ValueError(f"环境变量 {key} 的值必须是字符串/数字/布尔")
        # 复用运行时同一转换：布尔统一小写 true/false，避免落盘值与执行值不一致
        env[str(key)] = env_value_to_str(value)
    item["env"] = env


def _validate_timeout_field(item: dict[str, Any], field: str, min_value: int) -> None:
    """校验单个超时字段；只校验本次提交的字段，避免手工 YAML 坏值阻断无关编辑。"""
    raw = item.get(field)
    if raw is None:
        return
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError(f"{field} 必须是整数（秒）")
    if raw < min_value:
        message = "不能小于 0" if min_value == 0 else f"必须大于等于 {min_value}"
        raise ValueError(f"{field} {message}")


def _validate_client_settings(item: dict[str, Any], fields: set[str] | None = None) -> None:
    """校验客户端超时与默认工作目录；fields=None 表示创建时全量校验。"""
    if fields is None or "queue_timeout" in fields:
        _validate_timeout_field(item, "queue_timeout", 0)
    if fields is None or "offline_timeout" in fields:
        _validate_timeout_field(item, "offline_timeout", 0)
    if fields is None or "default_timeout" in fields:
        _validate_timeout_field(item, "default_timeout", 1)
    if fields is None or "agent_work_dir" in fields:
        raw = item.get("agent_work_dir")
        if raw is None:
            return
        if not isinstance(raw, str):
            raise ValueError("agent_work_dir 必须是路径字符串")
        work_dir = raw.strip()
        if not work_dir:
            item.pop("agent_work_dir", None)
        elif "\x00" in work_dir or "\n" in work_dir or "\r" in work_dir:
            raise ValueError("agent_work_dir 不能包含换行或空字符")
        else:
            item["agent_work_dir"] = work_dir


def _to_view(agent_id: str, item: dict[str, Any], project_id: str) -> dict[str, Any]:
    return {
        "agent_id": agent_id,
        "project_id": project_id,
        "name": str(item.get("name", "") or ""),
        "type": str(item.get("type", "") or ""),
        "host": str(item.get("host", "") or ""),
        "port": int(item.get("port", 22) or 22),
    }
