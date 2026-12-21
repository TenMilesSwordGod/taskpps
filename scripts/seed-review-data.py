#!/usr/bin/env python3
"""Taskpps 审阅数据种子脚本（真实后端 API + 真实执行）。

设计决策（为什么这么写）：
- 所有业务数据都通过真实后端 REST API 创建：账号（register/login）、项目（projects）、
  凭据（credentials）、Agent（agents）、流水线（pipelines by-file）、插件开关（plugins toggle）、
  运行（runs）。运行记录必须由 PipelineRunner 真正执行流水线产生，日志/产物/结果页都由后端落盘；
  脚本绝不写数据库、不伪造运行结果。
- 唯一直接写盘的是「没有 API 的项目附属文件」：默认项目的 tasks/review_tasks.py（invoke 任务模块，
  InvokeExecutor 通过 sys.path 从 tasks/ 目录导入）以及 keys/ 下的真实 Ed25519 私钥文件
  （凭据 API 要求 key_path 指向服务器上真实存在的密钥文件）。
- 幂等：账号已存在复用；项目按 workdir 查重；流水线用 PUT 覆盖；凭据/Agent 用 PUT 更新；
  插件开关按当前状态收敛；运行以 params.seed_marker 去重（已存在同 marker 的运行则跳过），
  因此重复执行不会产生重复运行历史。若上次中途失败，重跑会补齐缺失的运行。
- 为什么默认在容器内执行：默认项目 workdir 固定在容器卷路径 /opt/taskpps/projects/...，
  只有容器内才能创建真实项目目录/任务模块并命中正在运行的后端；宿主通过
  scripts/seed-review-data.sh（docker compose exec）调用。

用法（容器内）：
    python /opt/taskpps/scripts/seed-review-data.py [--skip-runs] [--wait-timeout 180]

审阅账号（与 docker/taskpps.yaml、docs/docker-review.md 保持一致）：
    admin     / Taskpps@2026   （管理员，服务端首次启动自动 seed）
    reviewer  / Review@2026    （普通用户，审阅用）
    developer / Dev@2026       （普通用户，用于多操作人数据）
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# 常量：账号、路径与期望状态
# ---------------------------------------------------------------------------

DEFAULT_BASE_URL = "http://127.0.0.1:8000"
DEFAULT_PROJECTS_ROOT = "/opt/taskpps/projects"
DEFAULT_WAIT_TIMEOUT = 180

# 与 docker/taskpps.yaml jwt.seed_admin_password 一致；可用环境变量/参数覆盖。
ADMIN_USERNAME = "admin"
DEFAULT_ADMIN_PASSWORD = os.environ.get("TASKPPS_ADMIN_PASSWORD", "Taskpps@2026")

# 普通审阅账号：仅通过公开注册 API 创建，不直接写库。
REVIEW_USERS = [
    {"username": "reviewer", "nickname": "审阅员", "password": "Review@2026"},
    {"username": "developer", "nickname": "开发工程师", "password": "Dev@2026"},
]

# 运行终态：PipelineRunner 只会落在这几个状态。
TERMINAL_RUN_STATUSES = {"success", "failed", "cancelled", "partial"}
TERMINAL_TASK_STATUSES = {"success", "failed", "cancelled", "skipped"}


class SeedError(RuntimeError):
    """种子过程中的可预期失败：带上下文信息，便于直接定位到 API/步骤。"""


# ---------------------------------------------------------------------------
# HTTP 客户端（仅标准库，避免额外依赖）
# ---------------------------------------------------------------------------


class Api:
    """极简 JSON HTTP 客户端：统一附带 JWT、解析错误详情，失败时抛出带上下文的 SeedError。"""

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    def request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        body: Any = None,
        query: dict[str, Any] | None = None,
        timeout: float = 60.0,
        ok: tuple[int, ...] = (200, 201),
    ) -> Any:
        url = self.base_url + path
        if query:
            # 过滤 None，避免把 "None" 传给查询参数
            clean = {k: v for k, v in query.items() if v is not None}
            if clean:
                url += "?" + urllib.parse.urlencode(clean)

        data = None
        headers = {"Accept": "application/json"}
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = f"Bearer {token}"

        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                status = resp.status
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            status = exc.code
            detail = raw.decode("utf-8", errors="replace")
            try:
                parsed = json.loads(detail)
                detail = parsed.get("detail", detail) if isinstance(parsed, dict) else detail
            except (ValueError, TypeError):
                pass
            if status in ok:
                return self._decode(raw)
            raise SeedError(f"{method} {path} 返回 {status}: {detail}") from None
        except urllib.error.URLError as exc:
            raise SeedError(f"无法连接后端 {self.base_url}（{method} {path}）: {exc.reason}") from None

        if status not in ok:
            raise SeedError(f"{method} {path} 返回 {status}: {raw.decode('utf-8', errors='replace')[:300]}")
        return self._decode(raw)

    @staticmethod
    def _decode(raw: bytes) -> Any:
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return raw.decode("utf-8", errors="replace")

    def get(self, path: str, *, token: str | None = None, query: dict[str, Any] | None = None, ok: tuple[int, ...] = (200,)) -> Any:
        return self.request("GET", path, token=token, query=query, ok=ok)

    def post(self, path: str, *, token: str | None = None, body: Any = None, ok: tuple[int, ...] = (200, 201), timeout: float = 60.0) -> Any:
        return self.request("POST", path, token=token, body=body, ok=ok, timeout=timeout)

    def put(self, path: str, *, token: str | None = None, body: Any = None, ok: tuple[int, ...] = (200,)) -> Any:
        return self.request("PUT", path, token=token, body=body, ok=ok)

    def patch(self, path: str, *, token: str | None = None, body: Any = None, ok: tuple[int, ...] = (200,)) -> Any:
        return self.request("PATCH", path, token=token, body=body, ok=ok)


# ---------------------------------------------------------------------------
# 流水线 YAML 定义（__WORKSPACE__ 在写入前替换成项目真实 workspace 路径）
# ---------------------------------------------------------------------------

PIPELINES: dict[str, dict[str, str]] = {
    # 项目 1：默认项目 taskpps-demo —— 覆盖多子流水线 DAG / 条件 / 产物 / 插件 / invoke / steps / 失败 / 取消 / 非法草稿
    "ci/build-and-test.yaml": """# 审阅演示：多子流水线 DAG + 条件任务 + 任务级产物（成功）
name: Web 前端构建与测试
config:
  cwd: __WORKSPACE__
  env:
    APP_ENV: staging
    BUILD_ID: "2026.12"
  timeout: 120
  execution_strategy: sequential
pipelines:
  - name: prepare
    tasks:
      - name: install-deps
        command: echo "[build] 开始安装依赖..." && sleep 1 && echo "[build] 依赖安装完成"
      - name: lint
        command: echo "[build] ESLint 检查通过 (0 errors, 3 warnings)"
        depends_on: [install-deps]
  - name: build
    depends_on: [prepare]
    tasks:
      - name: compile
        command: mkdir -p dist && echo "APP_ENV=${env.APP_ENV} BUILD_ID=${env.BUILD_ID}" > dist/build-info.txt && echo "[build] TypeScript 编译完成，输出 dist/build-info.txt"
        env:
          NODE_ENV: production
        artifacts:
          - path: dist/build-info.txt
      - name: bundle
        command: mkdir -p dist && echo "bundle for build ${env.BUILD_ID}" > dist/bundle.txt && echo "[build] Vite 打包完成：dist/bundle.txt"
        depends_on: [compile]
        artifacts:
          - path: dist/bundle.txt
      - name: unit-test
        command: echo "[test] 运行 vitest：24 passed, 0 failed, 2 warnings in 1.23s"
        depends_on: [compile]
        when: ${env.APP_ENV} != "production"
  - name: verify
    depends_on: [build]
    tasks:
      - name: smoke-test
        command: echo "[verify] 冒烟测试通过：12 checks passed"
      - name: prod-gate
        command: echo "[verify] 生产发布门禁检查通过"
        depends_on: [smoke-test]
        when: ${env.APP_ENV} == "production"
""",
    "ci/nightly-regression.yaml": """# 审阅演示：并行子流水线 + 任务级重试 + post.always 测试结果收集插件（成功）
name: Nightly 回归测试
config:
  cwd: __WORKSPACE__
  env:
    APP_ENV: staging
    SUITE: nightly
  timeout: 180
  execution_strategy: parallel
pipelines:
  - name: prepare
    tasks:
      - name: checkout
        command: mkdir -p reports && echo "[nightly] 准备代码与依赖" && sleep 1
      - name: restore-cache
        commands:
          - echo "[nightly] 恢复依赖缓存"
          - sleep 1
          - echo "[nightly] 缓存恢复完成"
        depends_on: [checkout]
  - name: api-tests
    depends_on: [prepare]
    tasks:
      - name: api-suite
        command: echo "[nightly] 运行 API 测试：18 passed, 0 failed, 1 warnings in 2.4s" && echo "18 passed, 0 failed, 1 warnings in 2.4s" > reports/api-summary.txt
        artifacts:
          - path: reports/api-summary.txt
      - name: flaky-retry
        command: if [ ! -f .nightly-retry-marker ]; then touch .nightly-retry-marker && echo "[nightly] 首次执行偶发失败（模拟 flaky）"; exit 1; fi; echo "[nightly] 重试成功：6 passed, 0 failed"
        retry: 1
        timeout: 30
  - name: ui-tests
    depends_on: [prepare]
    tasks:
      - name: ui-suite
        command: echo "[nightly] 运行 Playwright 测试：7 passed, 0 failed in 3.1s" && echo "7 passed, 0 failed in 3.1s" > reports/ui-summary.txt
        env:
          PLAYWRIGHT_BROWSERS_PATH: /tmp/ms-playwright
        artifacts:
          - path: reports/ui-summary.txt
  - name: report
    depends_on: [api-tests, ui-tests]
    tasks:
      - name: merge-report
        command: mkdir -p reports && echo "API：18 passed, 0 failed" > reports/nightly-report.txt && echo "UI：7 passed, 0 failed" >> reports/nightly-report.txt && cat reports/nightly-report.txt
        artifacts:
          - path: reports/nightly-report.txt
post:
  always:
    - name: collect-report
      plugin: test_result_collector
      params:
        output_format: markdown
        rules:
          - regex: "([0-9]+) passed"
            target: passed
            match: last
          - regex: "([0-9]+) failed"
            target: failed
            match: last
          - regex: "([0-9]+) warnings?"
            target: warnings
            match: last
          - regex: "([0-9]+) passed"
            target: total
            match: last
        clean:
          - target: [passed, failed, warnings, total]
            type: int
        summary:
          rows:
            - label: "合计"
              passed: sum
              failed: sum
              warnings: sum
            - label: "用例总数"
              total: sum
""",
    "release/deploy.yaml": """# 审阅演示：发布流程（默认缺少审批 → 失败 + post.on_fail 自动回滚；params 覆盖 APPROVED=true 可成功）
name: 生产发布
config:
  cwd: __WORKSPACE__
  env:
    APP_ENV: production
    APPROVED: "false"
    TARGET: stable
  timeout: 120
  on_failure: fail
pipelines:
  - name: deploy
    tasks:
      - name: check-config
        command: echo "[deploy] 检查发布配置：TARGET=${env.TARGET} APP_ENV=${env.APP_ENV}" && sleep 1
      - name: db-backup
        command: mkdir -p backups && echo "db backup for TARGET=${env.TARGET}" > backups/db-backup.txt && echo "[deploy] 数据库备份完成：backups/db-backup.txt"
        depends_on: [check-config]
        artifacts:
          - path: backups/db-backup.txt
      - name: rolling-update
        commands:
          - echo "[deploy] 滚动更新第 1/3 批实例"
          - sleep 1
          - echo "[deploy] 滚动更新第 2/3 批实例"
          - sleep 1
          - echo "[deploy] 滚动更新第 3/3 批实例"
        depends_on: [db-backup]
        timeout: 60
      - name: health-gate
        command: if [ "${env.APPROVED}" = "true" ]; then echo "[deploy] 发布审批已通过，健康检查成功"; else echo "[deploy] 健康检查失败：缺少发布审批 (APPROVED=${env.APPROVED})"; exit 1; fi
        depends_on: [rolling-update]
        timeout: 60
post:
  on_fail:
    - name: rollback-on-fail
      command: echo "[deploy] 发布失败，执行自动回滚..." && sleep 1 && echo "[deploy] 回滚完成"
""",
    "release/rollback.yaml": """# 审阅演示：v1 旧格式（options + 顶层 tasks）——单子流水线 + 顺序执行（成功）
name: 生产回滚
options:
  cwd: __WORKSPACE__
  timeout: 60
  env:
    TARGET: stable
tasks:
  - name: confirm-window
    command: echo "[rollback] 确认回滚窗口：TARGET=stable"
  - name: restore-previous
    command: echo "[rollback] 恢复上一版本镜像" && sleep 1 && echo "[rollback] 上一版本镜像已恢复"
    depends_on: [confirm-window]
  - name: notify
    command: echo "[rollback] 已通知值班群：回滚完成"
    depends_on: [restore-previous]
""",
    "quality/partial-gate.yaml": """# 审阅演示：部分成功（partial）——静态检查通过、E2E 回归失败
name: 质量门禁
config:
  cwd: __WORKSPACE__
  timeout: 120
pipelines:
  - name: static-checks
    tasks:
      - name: lint
        command: echo "[quality] ESLint：0 errors, 3 warnings"
      - name: typecheck
        command: echo "[quality] TypeScript 类型检查通过"
        depends_on: [lint]
  - name: e2e-checks
    tasks:
      - name: e2e-smoke
        command: echo "[quality] E2E 冒烟用例：10 passed, 0 failed"
      - name: e2e-regression
        command: echo "[quality] E2E 回归用例：8 passed, 2 failed"; exit 1
        depends_on: [e2e-smoke]
""",
    "quality/long-running.yaml": """# 审阅演示：长时构建（用于真实触发后取消，生成 cancelled 运行）
name: 长时全量构建
config:
  cwd: __WORKSPACE__
  timeout: 600
pipelines:
  - name: build
    tasks:
      - name: compile-all
        command: echo "[long] 开始全量构建（预计 120 秒）" && sleep 120 && echo "[long] 全量构建完成"
        timeout: 300
      - name: publish
        command: echo "[long] 发布构建产物"
        depends_on: [compile-all]
""",
    "demos/plugin-and-invoke.yaml": """# 审阅演示：官方插件（echo/hello）+ invoke 任务 + steps 任务
name: 插件与 Invoke 任务演示
config:
  cwd: __WORKSPACE__
  env:
    DEMO_GREETING: "hello from taskpps review"
  timeout: 120
pipelines:
  - name: plugins
    tasks:
      - name: echo-plugin
        plugin: echo
        params:
          message: "Echo 插件输出：Taskpps 审阅环境"
      - name: hello-plugin
        plugin: hello
        params:
          message: "Hello 插件输出（延迟 1 秒）"
          delay: 1
  - name: scripts
    tasks:
      - name: invoke-report
        invoke:
          task: review_tasks.generate_report
          kwargs:
            count: 3
      - name: steps-publish
        steps:
          - run: echo "[steps] 步骤 1/3：准备发布说明"
          - run: echo "[steps] 步骤 2/3：生成 changelog"
          - run: echo "[steps] 步骤 3/3：归档发布说明"
        depends_on: [invoke-report]
""",
    "ci/smoke.yaml": """# 审阅演示：v1 旧格式（options + tasks）快速冒烟
name: 快速冒烟检查
options:
  cwd: __WORKSPACE__
  timeout: 60
  execution_strategy: sequential
tasks:
  - name: ping
    command: echo "[smoke] ping ok"
  - name: pong
    command: echo "[smoke] pong ok"
    depends_on: [ping]
""",
    "ops/agent-health.yaml": """# 审阅演示：通过真实 execution-agent（local-agent）节点执行命令
name: Agent 节点巡检
config:
  host: local-agent
  cwd: __WORKSPACE__
  timeout: 60
tasks:
  - name: node-check
    command: echo "[agent] 通过真实 Agent 节点执行巡检" && uname -s && pwd
""",
    "demos/wip-draft.yaml": """# 审阅演示：故意保留的非法草稿（重复任务名），用于验证前端「YAML 校验失败」状态展示
name: 灰度发布草稿（校验失败示例）
config:
  env:
    APP_ENV: staging
tasks:
  - name: smoke
    command: echo "第一段冒烟"
  - name: smoke
    command: echo "重复任务名，触发后端校验错误"
""",
    # 项目 2：payments-api
    "build/payment-service.yaml": """# 审阅演示（支付服务项目）：服务构建 + 任务产物
name: 支付服务构建
config:
  cwd: __WORKSPACE__
  env:
    SERVICE: payment-service
    VERSION: "2.6.0"
  timeout: 120
pipelines:
  - name: build
    tasks:
      - name: compile
        command: mkdir -p target && echo "artifact=${env.SERVICE}:${env.VERSION}" > target/payment-service.txt && echo "[payment] 编译 ${env.SERVICE} ${env.VERSION}"
        artifacts:
          - path: target/payment-service.txt
      - name: package
        command: echo "[payment] 打包支付服务镜像 payment-service:${env.VERSION}" && sleep 1
        depends_on: [compile]
""",
    "test/payment-audit.yaml": """# 审阅演示（支付服务项目）：对账审计流水线
name: 支付对账审计
config:
  cwd: __WORKSPACE__
  env:
    BATCH: "2026-12-16"
  timeout: 120
pipelines:
  - name: audit
    tasks:
      - name: reconcile
        command: echo "[payment] 对账批次 ${env.BATCH}：12,480 笔交易核对完成"
      - name: risk-scan
        command: echo "[payment] 风控扫描：0 个高风险告警"
        depends_on: [reconcile]
""",
    "release/payment-release.yaml": """# 审阅演示（支付服务项目）：灰度门禁（默认 CANARY=false → 失败；params 覆盖 CANARY=true 可成功）
name: 支付服务发布
config:
  cwd: __WORKSPACE__
  env:
    VERSION: "2.6.0"
    CANARY: "false"
  timeout: 120
pipelines:
  - name: release
    tasks:
      - name: pre-check
        command: echo "[payment] 发布前检查：payment-service:${env.VERSION}"
      - name: canary-gate
        command: if [ "${env.CANARY}" = "true" ]; then echo "[payment] 灰度发布校验通过"; else echo "[payment] 灰度校验失败：CANARY=${env.CANARY}"; exit 1; fi
        depends_on: [pre-check]
""",
}

# demo 项目补充的 invoke 任务模块：tasks/review_tasks.py 没有创建 API，按 InvokeExecutor 约定落盘到 tasks/ 目录。
DEMO_TASK_MODULE = '''"""Taskpps 审阅演示的 invoke 任务模块（真实执行，非模拟数据）。

由流水线 demos/plugin-and-invoke.yaml 的 invoke: task: review_tasks.generate_report 调用。
为什么写成普通函数：InvokeExecutor 同时支持 @task 装饰器与普通函数，普通函数返回值会被
直接写入 task.log，审阅时日志里能看到完整的报告内容。
"""


def generate_report(count=3):
    """生成审阅演示报告，返回多行文本供日志展示。"""
    count = int(count)
    lines = [f"[invoke] 开始生成审阅报告，样本数={count}"]
    total = 0
    for i in range(1, count + 1):
        score = i * 10
        total += score
        lines.append(f"[invoke] 样本 #{i}: score={score}")
    lines.append(f"[invoke] 汇总: samples={count} total={total}")
    return "\\n".join(lines)
'''

# ---------------------------------------------------------------------------
# 数据定义：凭据 / Agent / 插件开关 / 运行清单
# ---------------------------------------------------------------------------


def _demo(projects_root: Path) -> Path:
    return projects_root / "taskpps-demo"


def _payments(projects_root: Path) -> Path:
    return projects_root / "payments-api"


def _credential_specs(projects_root: Path) -> list[dict[str, Any]]:
    """凭据定义：密码/私钥内容经真实 credentials API 加密落盘，GET 只返回 has_password 元数据。"""
    staging_key = _demo(projects_root) / ".taskpps" / "keys" / "staging_deploy_ed25519"
    return [
        {
            "project_key": "demo",
            "id": "ssh-local-demo",
            "name": "本地演示 SSH 凭据",
            "description": "local-agent 关联凭据；真实 Agent 通过 WebSocket 连接本机后端",
            "type": "ssh-username-password",
            "username": "taskpps",
            "password": "Taskpps@2026",
        },
        {
            "project_key": "demo",
            "id": "ssh-staging-key",
            "name": "预发环境 SSH 私钥",
            "description": "预发服务器密钥认证（种子脚本真实生成的 Ed25519 密钥）",
            "type": "ssh-key",
            "username": "deploy",
            "key_path": str(staging_key),
        },
        {
            "project_key": "demo",
            "id": "ssh-builder-password",
            "name": "构建机 SSH 密码",
            "description": "构建节点 build-runner-02 的 SSH 凭据",
            "type": "ssh-username-password",
            "username": "builder",
            "password": "Builder@2026",
        },
        {
            "project_key": "payments",
            "id": "payment-ssh-prod",
            "name": "支付生产 SSH 凭据",
            "description": "支付服务生产环境部署凭据（审阅演示）",
            "type": "ssh-username-password",
            "username": "paydeploy",
            "password": "Pay@2026",
        },
    ]


def _agent_specs(projects_root: Path) -> list[dict[str, Any]]:
    """Agent 配置定义：local-agent 由容器内真实 execution-agent 连接为在线，其余为离线配置。"""
    demo_ws = str(_demo(projects_root) / "workspace")
    return [
        {
            "project_key": "demo",
            "id": "local-agent",
            "name": "本地审阅节点",
            "description": "容器内真实 execution-agent（WebSocket 连接）",
            "type": "ssh-username-password",
            "host": "127.0.0.1",
            "port": 22,
            "username": "taskpps",
            "credential_id": "ssh-local-demo",
            "max_parallel": 3,
            "execution_agent": True,
            "agent_auto_bootstrap": True,
            "shell": "/bin/bash",
            "env": {"REVIEW_ENV": "docker-review", "AGENT_NODE": "local-agent"},
            "queue_timeout": 120,
            "offline_timeout": 30,
            "default_timeout": 600,
            "agent_work_dir": demo_ws,
        },
        {
            "project_key": "demo",
            "id": "staging-server",
            "name": "预发环境服务器",
            "description": "预发环境 SSH 私钥节点（离线示例）",
            "type": "ssh-key",
            "host": "192.168.1.100",
            "port": 22,
            "username": "deploy",
            "credential_id": "ssh-staging-key",
            "max_parallel": 5,
            "execution_agent": True,
            "agent_auto_bootstrap": True,
            "shell": "/bin/bash",
            "env": {"DEPLOY_ENV": "staging"},
            "queue_timeout": 300,
            "offline_timeout": 30,
            "default_timeout": 900,
            "agent_work_dir": "/srv/apps/taskpps",
        },
        {
            "project_key": "demo",
            "id": "build-runner-02",
            "name": "构建机 02",
            "description": "CI 构建节点（离线示例）",
            "type": "ssh-username-password",
            "host": "10.98.72.23",
            "port": 22,
            "username": "builder",
            "credential_id": "ssh-builder-password",
            "max_parallel": 2,
            "execution_agent": True,
            "agent_auto_bootstrap": True,
            "shell": "/bin/bash",
            "env": {"NODE_ROLE": "builder"},
            "queue_timeout": 60,
            "offline_timeout": 15,
            "default_timeout": 600,
            "agent_work_dir": "/home/builder/build",
        },
        {
            "project_key": "payments",
            "id": "payment-prod-01",
            "name": "支付生产节点 01",
            "description": "支付服务生产环境节点（离线示例）",
            "type": "ssh-username-password",
            "host": "10.98.72.31",
            "port": 22,
            "username": "paydeploy",
            "credential_id": "payment-ssh-prod",
            "max_parallel": 4,
            "execution_agent": True,
            "agent_auto_bootstrap": True,
            "shell": "/bin/bash",
            "env": {"PAYMENT_ENV": "prod"},
            "queue_timeout": 180,
            "offline_timeout": 30,
            "default_timeout": 900,
            "agent_work_dir": "/srv/payment-service",
        },
    ]


# 官方插件启用状态：覆盖启用/停用两种展示，且包含真实执行用到的 echo/hello/test_result_collector。
PLUGIN_STATES = {
    "echo": True,
    "hello": True,
    "test_result_collector": True,
    "git": False,
    "webhook": False,
}


# ---------------------------------------------------------------------------
# 运行清单
# ---------------------------------------------------------------------------


def _run_specs() -> list[dict[str, Any]]:
    """审阅运行清单。

    marker 写入 run.params.seed_marker 用于幂等去重；expected 为真实执行应落到的终态。
    params 中 config.env 为整块覆盖（后端 apply_overrides 只允许覆盖整字段），
    所以覆盖时必须把该流水线 config.env 里其余变量一并带上。
    """
    demo = "demo"
    pay = "payments"
    return [
        # ---- demo：构建流水线（成功 × 3 + 参数覆盖 production 条件 × 1）----
        {"marker": "build-success-1", "project": demo, "pipeline": "ci/build-and-test.yaml", "operator": "admin"},
        {"marker": "build-success-2", "project": demo, "pipeline": "ci/build-and-test.yaml", "operator": "reviewer"},
        {"marker": "build-success-3", "project": demo, "pipeline": "ci/build-and-test.yaml", "operator": "developer"},
        {
            "marker": "build-production-gate",
            "project": demo,
            "pipeline": "ci/build-and-test.yaml",
            "operator": "reviewer",
            "params": {"config.env": {"APP_ENV": "production", "BUILD_ID": "2026.12"}},
        },
        # ---- demo：Nightly 回归（含任务级重试 + 结果收集插件）----
        {"marker": "nightly-success-1", "project": demo, "pipeline": "ci/nightly-regression.yaml", "operator": "admin"},
        {"marker": "nightly-success-2", "project": demo, "pipeline": "ci/nightly-regression.yaml", "operator": "reviewer"},
        # ---- demo：v1 旧格式冒烟 ----
        {"marker": "smoke-success-1", "project": demo, "pipeline": "ci/smoke.yaml", "operator": "developer"},
        # ---- demo：发布（审批通过成功 × 2）----
        {
            "marker": "deploy-success-1",
            "project": demo,
            "pipeline": "release/deploy.yaml",
            "operator": "admin",
            "params": {"config.env": {"APP_ENV": "production", "APPROVED": "true", "TARGET": "stable"}},
        },
        {
            "marker": "deploy-success-2",
            "project": demo,
            "pipeline": "release/deploy.yaml",
            "operator": "reviewer",
            "params": {"config.env": {"APP_ENV": "production", "APPROVED": "true", "TARGET": "stable"}},
        },
        # ---- demo：发布失败（缺少审批，触发 post.on_fail 自动回滚）----
        {"marker": "deploy-failed-1", "project": demo, "pipeline": "release/deploy.yaml", "operator": "admin"},
        {"marker": "deploy-failed-2", "project": demo, "pipeline": "release/deploy.yaml", "operator": "developer"},
        # ---- demo：回滚流水线 ----
        {"marker": "rollback-success-1", "project": demo, "pipeline": "release/rollback.yaml", "operator": "admin"},
        # ---- demo：质量门禁部分成功 partial × 2 ----
        {"marker": "partial-gate-1", "project": demo, "pipeline": "quality/partial-gate.yaml", "operator": "admin"},
        {"marker": "partial-gate-2", "project": demo, "pipeline": "quality/partial-gate.yaml", "operator": "reviewer"},
        # ---- demo：插件 + invoke + steps ----
        {"marker": "plugin-invoke-1", "project": demo, "pipeline": "demos/plugin-and-invoke.yaml", "operator": "admin"},
        {"marker": "plugin-invoke-2", "project": demo, "pipeline": "demos/plugin-and-invoke.yaml", "operator": "developer"},
        # ---- demo：真实 Agent 节点执行 ----
        {"marker": "agent-health-1", "project": demo, "pipeline": "ops/agent-health.yaml", "operator": "admin"},
        # ---- payments：构建 × 2 + 对账 + 发布失败/成功 ----
        {"marker": "payment-build-1", "project": pay, "pipeline": "build/payment-service.yaml", "operator": "admin"},
        {"marker": "payment-build-2", "project": pay, "pipeline": "build/payment-service.yaml", "operator": "developer"},
        {"marker": "payment-audit-1", "project": pay, "pipeline": "test/payment-audit.yaml", "operator": "reviewer"},
        {"marker": "payment-release-failed", "project": pay, "pipeline": "release/payment-release.yaml", "operator": "reviewer"},
        {
            "marker": "payment-release-success",
            "project": pay,
            "pipeline": "release/payment-release.yaml",
            "operator": "admin",
            "params": {"config.env": {"VERSION": "2.6.0", "CANARY": "true"}},
        },
    ]


# 每个 marker 预期终态（缺省 success）
EXPECTED_FAILED_MARKERS = {"deploy-failed-1", "deploy-failed-2", "payment-release-failed"}
EXPECTED_PARTIAL_MARKERS = {"partial-gate-1", "partial-gate-2"}

# 特殊场景 marker
RETRY_DEMO_MARKER = "deploy-retry-demo"
CANCEL_DEMO_MARKER = "cancel-long-1"


# ---------------------------------------------------------------------------
# 步骤实现
# ---------------------------------------------------------------------------


def log(message: str) -> None:
    print(f"[seed] {message}", flush=True)


def wait_for_health(api: Api, timeout: float = 90.0) -> None:
    """等待后端 /api/health 就绪：容器刚启动时 gunicorn 可能还在加载依赖。"""
    deadline = time.time() + timeout
    last_error = ""
    while time.time() < deadline:
        try:
            data = api.get("/api/health", ok=(200,))
            if isinstance(data, dict) and data.get("status") == "ok":
                log(f"后端健康检查通过: {data}")
                return
        except SeedError as exc:
            last_error = str(exc)
        time.sleep(1.0)
    raise SeedError(f"等待后端健康检查超时（{timeout:.0f}s）: {last_error}")


def login(api: Api, username: str, password: str) -> str:
    data = api.post("/api/v1/auth/login", body={"username": username, "password": password, "remember_me": False})
    token = data.get("access_token") if isinstance(data, dict) else None
    if not token:
        raise SeedError(f"账号 {username} 登录未返回 access_token")
    return token


def ensure_user(api: Api, username: str, nickname: str, password: str) -> str:
    """幂等确保普通审阅账号存在并返回其 token。

    先按文档密码登录：成功说明账号与密码都符合文档；失败则调用公开注册接口；
    若注册返回 409（账号已存在但密码被改过），给出可操作的错误提示而不是静默跳过。
    """
    try:
        token = login(api, username, password)
        log(f"账号已存在可登录: {username}（昵称 {nickname}）")
        return token
    except SeedError as exc:
        if "401" not in str(exc):
            raise

    data = api.post(
        "/api/v1/auth/register",
        body={"username": username, "nickname": nickname, "password": password},
        ok=(201, 409),
    )
    if data is None or not isinstance(data, dict):
        raise SeedError(f"注册账号 {username} 返回异常: {data!r}")
    if "id" in data:
        log(f"已注册审阅账号: {username}（昵称 {nickname}）")
    else:
        raise SeedError(
            f"账号 {username} 已存在但无法用文档密码登录（可能被手动改密）。"
            "请执行 `docker compose down -v` 重新初始化数据卷后重跑种子脚本。"
        )
    return login(api, username, password)


def ensure_ssh_key(path: Path) -> None:
    """为 ssh-key 凭据生成真实 Ed25519 私钥文件（已存在则复用，保证幂等）。"""
    if path.exists() and path.stat().st_size > 0:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    except Exception as exc:  # pragma: no cover - 服务端依赖缺失时才触发
        raise SeedError(f"无法导入 cryptography 生成演示 SSH 私钥: {exc}") from None

    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.OpenSSH,
        encryption_algorithm=serialization.NoEncryption(),
    )
    path.write_bytes(pem)
    path.chmod(0o600)
    log(f"已生成演示 SSH 私钥: {path}")


def ensure_projects(api: Api, admin_token: str, projects_root: Path) -> dict[str, dict[str, Any]]:
    """确保两个项目目录存在并注册，返回 project_key → {id, name, workdir}。"""
    desired = [
        ("demo", _demo(projects_root), "Taskpps 演示项目"),
        ("payments", _payments(projects_root), "支付服务"),
    ]
    existing = api.get("/api/projects/", token=admin_token) or []
    by_workdir = {str(Path(p["workdir"]).resolve()): p for p in existing}

    projects: dict[str, dict[str, Any]] = {}
    for key, workdir, name in desired:
        workdir_resolved = workdir.resolve()
        # 目录与骨架由种子脚本在容器卷内创建：这是真实项目目录，不是数据库记录。
        for sub in ("pipelines", "agents", "credentials", "tasks", "plugins", "workspace"):
            (workdir / sub).mkdir(parents=True, exist_ok=True)
        found = by_workdir.get(str(workdir_resolved))
        if found is None:
            created = api.post("/api/projects/", token=admin_token, body={"workdir": str(workdir_resolved), "name": name})
            found = created
            log(f"已通过 API 注册项目: {name} (id={created['id']}, workdir={workdir_resolved})")
        else:
            log(f"项目已注册: {found.get('name')} (id={found['id']}, workdir={workdir_resolved})")
        projects[key] = {"id": found["id"], "name": found.get("name", name), "workdir": str(workdir_resolved)}
    return projects


def ensure_credentials(
    api: Api, admin_token: str, projects: dict[str, dict[str, Any]], projects_root: Path
) -> None:
    """幂等创建/更新 SSH 凭据（真实凭据 API，敏感字段由后端加密写盘）。"""
    ensure_ssh_key(_demo(projects_root) / ".taskpps" / "keys" / "staging_deploy_ed25519")

    existing_by_project: dict[str, set[str]] = {}
    for key, project in projects.items():
        rows = api.get("/api/credentials/", token=admin_token, query={"project_id": project["id"]}) or []
        existing_by_project[key] = {r["id"] for r in rows}

    for spec in _credential_specs(projects_root):
        project = projects[spec["project_key"]]
        cred_id = spec["id"]
        fields = {k: v for k, v in spec.items() if k not in ("project_key", "id")}
        if cred_id in existing_by_project[spec["project_key"]]:
            # PUT 只更新提交字段；重复提交同值密码会重新加密落盘（幂等语义不变）
            api.put(f"/api/credentials/{project['id']}/{cred_id}", token=admin_token, body=fields)
            log(f"凭据已更新: {cred_id}（项目 {project['name']}）")
        else:
            api.post(
                "/api/credentials/",
                token=admin_token,
                body={"project_id": project["id"], "id": cred_id, **fields},
            )
            log(f"凭据已创建: {cred_id}（项目 {project['name']}）")


def ensure_agents(api: Api, admin_token: str, projects: dict[str, dict[str, Any]], projects_root: Path) -> None:
    """幂等创建/更新 Agent 配置（真实 agents API）。"""
    rows = api.get("/api/agents/all", token=admin_token) or []
    existing = {(r.get("project_id", ""), r.get("agent_id", "")): r for r in rows if isinstance(r, dict)}

    for spec in _agent_specs(projects_root):
        project = projects[spec["project_key"]]
        agent_id = spec["id"]
        create_body = {
            "project_id": project["id"],
            "id": agent_id,
            **{k: v for k, v in spec.items() if k not in ("project_key", "id")},
        }
        if (project["id"], agent_id) in existing:
            update_body = {k: v for k, v in create_body.items() if k not in ("project_id", "id")}
            api.put(f"/api/agents/{project['id']}/{agent_id}", token=admin_token, body=update_body)
            log(f"Agent 已更新: {agent_id}（项目 {project['name']}）")
        else:
            api.post("/api/agents/", token=admin_token, body=create_body)
            log(f"Agent 已创建: {agent_id}（项目 {project['name']}）")


def ensure_plugins(api: Api, admin_token: str) -> None:
    """把官方插件启用状态收敛到 PLUGIN_STATES（幂等：仅状态不一致时调用 toggle）。"""
    plugins = api.get("/api/plugins/", token=admin_token) or []
    by_name = {p["name"]: p for p in plugins if isinstance(p, dict)}
    for name, want_enabled in PLUGIN_STATES.items():
        plugin = by_name.get(name)
        if plugin is None:
            log(f"警告：插件 {name} 未被后端发现（检查 official_plugins 软链/目录）")
            continue
        if bool(plugin.get("enabled")) == want_enabled:
            continue
        api.patch(f"/api/plugins/{urllib.parse.quote(name)}/toggle", token=admin_token)
        log(f"插件 {name} 已{'启用' if want_enabled else '停用'}（type={plugin.get('type')}）")


def ensure_task_module(projects_root: Path) -> None:
    """写入默认项目的 invoke 任务模块（无 API 的 tasks/ 目录文件，按内容幂等）。"""
    tasks_dir = _demo(projects_root) / "tasks"
    tasks_dir.mkdir(parents=True, exist_ok=True)
    module_path = tasks_dir / "review_tasks.py"
    if module_path.exists() and module_path.read_text(encoding="utf-8") == DEMO_TASK_MODULE:
        log(f"invoke 任务模块已存在: {module_path}")
        return
    module_path.write_text(DEMO_TASK_MODULE, encoding="utf-8")
    log(f"已写入 invoke 任务模块: {module_path}")


def ensure_pipelines(
    api: Api, admin_token: str, projects: dict[str, dict[str, Any]], projects_root: Path
) -> dict[str, str | None]:
    """幂等上传全部流水线 YAML，返回 file → definition_id（非法草稿的 definition_id 为 None）。

    为什么每次都用 PUT 覆盖已有文件：种子脚本是声明式数据源，重跑时要把 YAML 收敛到本文件
    的版本；新文件用 POST（后端 POST 对已存在文件返回 409，不能用来覆盖）。
    """
    payments_files = {
        "build/payment-service.yaml",
        "test/payment-audit.yaml",
        "release/payment-release.yaml",
    }
    definitions: dict[str, str | None] = {}
    for rel_file, template in sorted(PIPELINES.items()):
        project_key = "payments" if rel_file in payments_files else "demo"
        project = projects[project_key]
        workspace = Path(project["workdir"]) / "workspace"
        content = template.replace("__WORKSPACE__", str(workspace))

        # 文件是否已存在以 by-file GET 的 200/404 为准：非法草稿没有 definition_id，不能靠列表判断。
        probe = api.get(
            f"/api/pipelines/by-file/{project['id']}", token=admin_token, query={"file": rel_file}, ok=(200, 404)
        )
        file_exists = isinstance(probe, dict) and probe.get("file") == rel_file
        if file_exists:
            resp = api.put(
                f"/api/pipelines/by-file/{project['id']}",
                token=admin_token,
                body={"file": rel_file, "content": content},
            )
            action = "更新"
        else:
            resp = api.post(
                f"/api/pipelines/by-file/{project['id']}",
                token=admin_token,
                body={"file": rel_file, "content": content},
                ok=(201,),
            )
            action = "创建"
        definition_id = resp.get("definition_id") if isinstance(resp, dict) else None
        definitions[rel_file] = definition_id
        state = "合法" if definition_id else "校验失败（预期：非法草稿）"
        log(f"流水线已{action}: {project['name']}/{rel_file} [{state}]")
    return definitions


def fetch_runs_by_marker(api: Api, token: str, project_id: str) -> dict[str, dict[str, Any]]:
    """扫描项目全部运行（最多 500 条），按 params.seed_marker 建索引。"""
    data = api.get("/api/runs/", token=token, query={"project_id": project_id, "limit": 500}) or {}
    result: dict[str, dict[str, Any]] = {}
    for run in data.get("items", []) if isinstance(data, dict) else []:
        params = run.get("params") or {}
        marker = params.get("seed_marker") if isinstance(params, dict) else None
        if marker:
            result[marker] = run
    return result


def wait_run(api: Api, token: str, run_id: str, timeout: float, expect: str | None = None) -> dict[str, Any]:
    """轮询运行直到终态；可选校验期望终态，避免把失败当成功继续后续步骤。"""
    deadline = time.time() + timeout
    last: dict[str, Any] = {}
    while time.time() < deadline:
        last = api.get(f"/api/runs/{run_id}", token=token) or {}
        status = last.get("status")
        if status in TERMINAL_RUN_STATUSES:
            if expect and status != expect:
                error = last.get("error") or ""
                raise SeedError(f"运行 {run_id} 终态为 {status}，期望 {expect}（error={error[:300]}）")
            return last
        time.sleep(0.4)
    raise SeedError(f"等待运行 {run_id} 结束超时（当前状态 {last.get('status')}）")


def trigger_run(
    api: Api,
    tokens: dict[str, str],
    definitions: dict[str, str | None],
    spec: dict[str, Any],
    projects: dict[str, dict[str, Any]],
) -> str:
    """通过真实 runs API 触发一次运行并立即返回 run_id（不等待）。"""
    definition_id = definitions.get(spec["pipeline"])
    if not definition_id:
        raise SeedError(f"流水线 {spec['pipeline']} 没有 definition_id（可能校验失败），无法触发运行")
    project = projects[spec["project"]]
    params = dict(spec.get("params") or {})
    params["seed_marker"] = spec["marker"]
    data = api.post(
        "/api/runs/",
        token=tokens[spec["operator"]],
        body={"definition_id": definition_id, "project_id": project["id"], "params": params},
        ok=(200, 201),
    )
    run_id = data.get("id") if isinstance(data, dict) else None
    if not run_id:
        raise SeedError(f"触发运行未返回 id: {data!r}")
    return run_id


def seed_simple_runs(
    api: Api,
    tokens: dict[str, str],
    definitions: dict[str, str | None],
    projects: dict[str, dict[str, Any]],
    markers: dict[str, dict[str, Any]],
    timeout: float,
) -> None:
    """按清单逐个执行运行（已存在同 marker 则跳过），并校验终态。"""
    for spec in _run_specs():
        marker = spec["marker"]
        project = projects[spec["project"]]
        expected = (
            "failed" if marker in EXPECTED_FAILED_MARKERS
            else "partial" if marker in EXPECTED_PARTIAL_MARKERS
            else "success"
        )

        existing = markers.get(marker)
        if existing is not None:
            status = existing.get("status")
            if status in ("pending", "running"):
                log(f"运行 {marker} 已存在但仍在执行，等待结束: {existing['id']}")
                existing = wait_run(api, tokens["admin"], existing["id"], timeout)
                status = existing.get("status")
            if status == expected:
                log(f"跳过已存在的运行 {marker}（run={existing['id']}, status={status}）")
            else:
                log(f"警告：已存在的运行 {marker} 终态为 {status}，清单期望 {expected}（保留现状，如需重建请 down -v）")
            continue

        run_id = trigger_run(api, tokens, definitions, spec, projects)
        log(f"触发运行 {marker}: {project['name']}/{spec['pipeline']} by {spec['operator']} → {run_id}")
        run = wait_run(api, tokens["admin"], run_id, timeout, expect=expected)
        markers[marker] = run
        log(f"运行 {marker} 完成: status={run['status']} duration_ms={run.get('duration_ms')}")
        # 记录后重新按 marker 拉取列表，保持 markers 数据结构一致（含详情字段）
        markers.update(fetch_runs_by_marker(api, tokens["admin"], project["id"]))


def seed_retry_demo(
    api: Api,
    tokens: dict[str, str],
    definitions: dict[str, str | None],
    projects: dict[str, dict[str, Any]],
    timeout: float,
) -> None:
    """失败运行 + 两次真实重试：第 1 次按原命令重试仍失败，第 2 次覆盖命令成功。

    用于审阅「重试记录 / 重试版本抽屉」：展示同任务多版本（failed → success）与自动选中最新成功版本。
    """
    spec = {
        "marker": RETRY_DEMO_MARKER,
        "project": "demo",
        "pipeline": "release/deploy.yaml",
        "operator": "reviewer",
    }
    project = projects["demo"]
    markers = fetch_runs_by_marker(api, tokens["admin"], project["id"])
    base = markers.get(RETRY_DEMO_MARKER)

    if base is None:
        run_id = trigger_run(api, tokens, definitions, spec, projects)
        log(f"触发重试演示基础运行 {RETRY_DEMO_MARKER} → {run_id}")
        base = wait_run(api, tokens["admin"], run_id, timeout, expect="failed")
        log(f"重试演示基础运行完成: status={base['status']}（预期失败）")
    else:
        run_id = base["id"]
        if base.get("status") in ("pending", "running"):
            base = wait_run(api, tokens["admin"], run_id, timeout)
        log(f"重试演示基础运行已存在: {run_id}（status={base.get('status')}）")

    target_task = "deploy.health-gate"

    def retry_records() -> list[dict[str, Any]]:
        versions = api.get(f"/api/runs/{run_id}/retry/versions", token=tokens["admin"]) or {}
        mapping = versions.get("task_retries") or {}
        # 该接口同时返回 v0（原始 TaskRun）与真实重试记录；v0 不算重试，只看 retry_version >= 1，
        # 否则「尚无重试」会被误判成「已有重试」而跳过第 1 次失败重试。
        return [r for r in mapping.get(target_task, []) if int(r.get("retry_version") or 0) >= 1]

    def wait_retry(record_id: str) -> dict[str, Any]:
        deadline = time.time() + timeout
        while time.time() < deadline:
            for rec in retry_records():
                if rec.get("id") == record_id and rec.get("status") in TERMINAL_TASK_STATUSES:
                    return rec
            time.sleep(0.4)
        raise SeedError(f"等待重试记录 {record_id} 结束超时")

    records = retry_records()
    if any(r.get("status") == "success" for r in records):
        log(f"跳过重试演示：已存在成功的重试版本（{len(records)} 条记录）")
        return

    # 第 1 次重试：不覆盖命令 → 仍缺少审批 → 失败
    if not records:
        resp = api.post(
            f"/api/runs/{run_id}/retry",
            token=tokens["admin"],
            body={"tasks": [target_task]},
            ok=(200, 201),
        )
        rec_id = resp["retry_records"][0]["id"]
        log(f"重试 #1（按原命令）已触发: retry_id={rec_id}")
        rec = wait_retry(rec_id)
        log(f"重试 #1 完成: status={rec.get('status')}（预期失败）")
        if rec.get("status") != "failed":
            raise SeedError(f"重试 #1 期望 failed，实际 {rec.get('status')}")
        records = retry_records()

    # 第 2 次重试：覆盖命令为人工修复后的命令 → 成功
    resp = api.post(
        f"/api/runs/{run_id}/retry",
        token=tokens["admin"],
        body={
            "tasks": [target_task],
            "command_overrides": {target_task: "echo '[deploy] 人工修复：补充发布审批后重试健康检查' && echo '[deploy] 健康检查通过，发布完成'"},
        },
        ok=(200, 201),
    )
    rec2_id = resp["retry_records"][0]["id"]
    log(f"重试 #2（覆盖命令）已触发: retry_id={rec2_id}")
    rec2 = wait_retry(rec2_id)
    log(f"重试 #2 完成: status={rec2.get('status')}（预期成功）")
    if rec2.get("status") != "success":
        raise SeedError(f"重试 #2 期望 success，实际 {rec2.get('status')}")


def seed_cancel_demo(
    api: Api,
    tokens: dict[str, str],
    definitions: dict[str, str | None],
    projects: dict[str, dict[str, Any]],
    timeout: float,
) -> None:
    """真实触发长时流水线后调用取消 API，生成 cancelled 运行（含任务取消状态与日志）。"""
    project = projects["demo"]
    markers = fetch_runs_by_marker(api, tokens["admin"], project["id"])
    existing = markers.get(CANCEL_DEMO_MARKER)
    if existing is not None:
        status = existing.get("status")
        if status in ("pending", "running"):
            log(f"取消演示运行仍执行中，调用取消: {existing['id']}")
            api.post(f"/api/runs/{existing['id']}/cancel", token=tokens["admin"], ok=(200, 404))
            existing = wait_run(api, tokens["admin"], existing["id"], timeout)
            status = existing.get("status")
        log(f"跳过已存在的取消演示运行（run={existing['id']}, status={status}）")
        return

    spec = {
        "marker": CANCEL_DEMO_MARKER,
        "project": "demo",
        "pipeline": "quality/long-running.yaml",
        "operator": "admin",
    }
    run_id = trigger_run(api, tokens, definitions, spec, projects)
    log(f"触发长时运行用于取消演示: {run_id}")

    # 等待任务真正开始执行（compile-all 进入 running）再取消，确保留下真实运行日志与取消记录
    deadline = time.time() + timeout
    started = False
    while time.time() < deadline:
        detail = api.get(f"/api/runs/{run_id}", token=tokens["admin"]) or {}
        if detail.get("status") in TERMINAL_RUN_STATUSES:
            break
        if any(t.get("status") == "running" for t in detail.get("tasks", [])):
            started = True
            break
        time.sleep(0.3)
    if not started:
        raise SeedError(f"长时运行 {run_id} 未进入运行中状态，无法演示取消")
    time.sleep(0.8)  # 让 sleep 120 进程产生少量日志后再取消

    api.post(f"/api/runs/{run_id}/cancel", token=tokens["admin"], ok=(200, 404))
    run = wait_run(api, tokens["admin"], run_id, timeout, expect="cancelled")
    log(f"取消演示运行完成: status={run['status']} duration_ms={run.get('duration_ms')}")


def print_summary(api: Api, admin_token: str, base_url: str, projects: dict[str, dict[str, Any]]) -> None:
    """输出可复核的数据统计与审阅账号，作为种子完成的验收证据。"""
    stats = api.get("/api/runs/stats", token=admin_token) or {}
    runs = api.get("/api/runs/", token=admin_token, query={"limit": 1}) or {}
    agents = api.get("/api/agents/all", token=admin_token) or []
    plugins = api.get("/api/plugins/", token=admin_token) or []
    pipelines = api.get("/api/pipelines/", token=admin_token) or {}

    pipeline_items = pipelines.get("items", []) if isinstance(pipelines, dict) else []
    valid_count = sum(1 for p in pipeline_items if p.get("valid"))
    invalid_count = len(pipeline_items) - valid_count
    enabled_plugins = [p["name"] for p in plugins if p.get("enabled")]
    online_agents = [a["agent_id"] for a in agents if a.get("connected")]

    print()
    print("=" * 72)
    print("Taskpps 审阅数据准备完成（全部由真实后端 API + 真实执行生成）")
    print("=" * 72)
    print(f"后端地址（容器内）  : {base_url}")
    print(f"审阅页面地址（宿主）: http://<宿主机IP>:26522  （当前宿主 IP: 10.98.72.21 → http://10.98.72.21:26522）")
    print()
    print("审阅账号：")
    print(f"  - 管理员  admin     / {DEFAULT_ADMIN_PASSWORD}   （全部页面；凭据管理需管理员）")
    print(f"  - 审阅员  reviewer  / {REVIEW_USERS[0]['password']}   （普通用户：流水线/运行/服务器/插件）")
    print(f"  - 开发    developer / {REVIEW_USERS[1]['password']}   （普通用户，用于多操作人数据）")
    print()
    print("数据统计：")
    print(f"  项目      : {len(projects)} 个 → " + "、".join(f"{p['name']} ({p['id']})" for p in projects.values()))
    print(f"  流水线    : {len(pipeline_items)} 条（合法 {valid_count}，校验失败草稿 {invalid_count}）")
    print(f"  运行记录  : {runs.get('total', 0)} 条；状态统计: {json.dumps(stats, ensure_ascii=False)}")
    print(f"  Agent     : {len(agents)} 个；在线: {online_agents or ['（暂无，等待 Agent 连接）']}")
    print(f"  插件      : {len(plugins)} 个；已启用: {enabled_plugins}")
    print("=" * 72)


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Taskpps 审阅环境真实数据种子脚本")
    parser.add_argument("--base-url", default=os.environ.get("TASKPPS_SEED_BASE_URL", DEFAULT_BASE_URL), help="后端 API 地址")
    parser.add_argument("--admin-password", default=DEFAULT_ADMIN_PASSWORD, help="admin 账号密码（与 taskpps.yaml 一致）")
    parser.add_argument("--projects-root", default=os.environ.get("TASKPPS_PROJECTS_ROOT", DEFAULT_PROJECTS_ROOT), help="项目数据根目录")
    parser.add_argument("--wait-timeout", type=float, default=DEFAULT_WAIT_TIMEOUT, help="单个运行等待终态的超时（秒）")
    parser.add_argument("--skip-runs", action="store_true", help="只准备账号/项目/凭据/Agent/插件/流水线，不触发真实运行")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    api = Api(args.base_url)
    projects_root = Path(args.projects_root)

    log(f"连接后端 {args.base_url}，项目根目录 {projects_root}")
    wait_for_health(api)

    admin_token = login(api, ADMIN_USERNAME, args.admin_password)
    log(f"管理员 {ADMIN_USERNAME} 登录成功")
    tokens: dict[str, str] = {"admin": admin_token}

    for user in REVIEW_USERS:
        tokens[user["username"]] = ensure_user(api, user["username"], user["nickname"], user["password"])

    projects = ensure_projects(api, admin_token, projects_root)
    ensure_credentials(api, admin_token, projects, projects_root)
    ensure_agents(api, admin_token, projects, projects_root)
    ensure_plugins(api, admin_token)
    ensure_task_module(projects_root)
    definitions = ensure_pipelines(api, admin_token, projects, projects_root)

    if args.skip_runs:
        log("--skip-runs 已指定：跳过真实运行生成")
    else:
        markers = {}
        for project in projects.values():
            markers.update(fetch_runs_by_marker(api, admin_token, project["id"]))
        seed_simple_runs(api, tokens, definitions, projects, markers, args.wait_timeout)
        seed_retry_demo(api, tokens, definitions, projects, args.wait_timeout)
        seed_cancel_demo(api, tokens, definitions, projects, args.wait_timeout)

    print_summary(api, admin_token, args.base_url, projects)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SeedError as exc:
        print(f"[seed][ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        print("[seed] 已中断", file=sys.stderr)
        sys.exit(130)
