# 审阅容器入口脚本（PID1 / 由 compose init 转发信号）
# 职责：
#   1. 初始化命名卷内的项目骨架（只补缺失项，不覆盖已有数据 → 幂等）
#   2. 把镜像内 official_plugins 软链到默认项目，供 PluginCenter 启动时扫描
#   3. 后台拉起真实 execution_agent（local-agent），供「服务器」页审阅在线 Agent / REPL / 主机信息
#   4. exec gunicorn（UvicornWorker）作为主进程

set -eu

SERVER_HOME="${TASKPPS_SERVER_HOME:-/opt/taskpps}"
PROJECT_WORKDIR="${TASKPPS_PROJECT_WORKDIR:-/opt/taskpps/projects/taskpps-demo}"
DATA_DIR="${SERVER_HOME}/.taskpps"

# 为什么用 mkdir -p 而非覆盖：命名卷可能已有上次种子数据，重建镜像重启容器时
# 只能补目录不能删数据，否则会丢失审阅账号/运行历史。
mkdir -p \
    "${DATA_DIR}/logs" \
    "${DATA_DIR}/workspaces" \
    "${PROJECT_WORKDIR}/pipelines" \
    "${PROJECT_WORKDIR}/agents" \
    "${PROJECT_WORKDIR}/credentials" \
    "${PROJECT_WORKDIR}/tasks" \
    "${PROJECT_WORKDIR}/plugins" \
    "${PROJECT_WORKDIR}/workspace"

# 官方插件随镜像交付；项目目录在卷里，用软链保持镜像升级后插件同步。
# 注意：只补缺失软链，已有自定义 official_plugins 目录不替换。
if [ -d "${SERVER_HOME}/official_plugins" ] && [ ! -e "${PROJECT_WORKDIR}/official_plugins" ]; then
    ln -s "${SERVER_HOME}/official_plugins" "${PROJECT_WORKDIR}/official_plugins"
fi

# 真实 Agent：只做「审阅在线节点」用途，不影响任务执行（流水线默认走本地执行器）。
# 为什么放后台循环：首次启动 gunicorn 就绪需要几秒，Agent 的 Start() 只有 5 次退避重试；
# 外层循环兜底保证 server 就绪后终会连上；容器停止时由 init/运行时统一回收。
if [ "${TASKPPS_AGENT_ENABLED:-1}" = "1" ] && command -v taskpps-agent >/dev/null 2>&1; then
    (
        while true; do
            taskpps-agent run \
                --server "${TASKPPS_AGENT_WS_URL:-ws://127.0.0.1:8000/api/ws/agent}" \
                --agent-id "${TASKPPS_AGENT_ID:-local-agent}" \
                --shell /bin/bash \
                --work-dir "${PROJECT_WORKDIR}/workspace" \
                --pid-file /tmp/taskpps-agent.pid \
                >> "${DATA_DIR}/logs/agent.log" 2>&1 || true
            sleep 3
        done
    ) &
fi

# 说明：--workers 1 与宿主部署保持一致（SQLite + 进程内 runner 状态）；
# 日志写 stdout/stderr，由 docker logs 收集。
exec gunicorn taskpps.main:app \
    --worker-class uvicorn.workers.UvicornWorker \
    --bind "0.0.0.0:${TASKPPS_PORT:-8000}" \
    --workers "${GUNICORN_WORKERS:-1}" \
    --threads "${GUNICORN_THREADS:-4}" \
    --worker-tmp-dir /dev/shm \
    --timeout 120 \
    --graceful-timeout 30 \
    --access-logfile - \
    --error-logfile - \
    --log-level info \
    --capture-output
