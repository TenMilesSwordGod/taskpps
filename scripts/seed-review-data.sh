#!/usr/bin/env bash
# Taskpps 审阅数据种子入口（宿主侧包装）
#
# 为什么在容器内执行：
# - 默认项目目录/任务模块/凭据密钥都在容器命名卷路径（/opt/taskpps/projects/...）下，
#   只有容器内执行才能真实创建这些文件并访问 http://127.0.0.1:8000 的后端；
# - 种子脚本本身通过真实 REST API 创建账号/项目/凭据/Agent/流水线，并真实触发运行。
#
# 用法：
#   ./scripts/seed-review-data.sh                # 完整种子（幂等，可重复执行）
#   ./scripts/seed-review-data.sh --skip-runs    # 只准备配置类数据，不触发运行
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_ROOT"

COMPOSE_SERVICE="${TASKPPS_REVIEW_SERVICE:-taskpps}"

# 先确认容器在运行：未启动时给出明确操作指引，而不是让 python 抛连接拒绝堆栈。
if ! docker compose ps --status running --services 2>/dev/null | grep -qx "$COMPOSE_SERVICE"; then
    echo "[seed] 容器 taskpps 未运行，请先执行: docker compose up -d --build" >&2
    exit 1
fi

# 透传参数（如 --skip-runs / --wait-timeout 300）到容器内种子脚本。
docker compose exec -T "$COMPOSE_SERVICE" python /opt/taskpps/scripts/seed-review-data.py "$@"
