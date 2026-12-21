# =============================================================================
# Taskpps 审阅环境镜像（多阶段构建）
#   1) web-builder   : Node 22 构建 web/ 新版前端 → /build/web/dist
#   2) agent-builder : Go 构建 execution_agent → /out/taskpps-agent
#   3) runtime       : Python 3.12-slim 安装 server 依赖并运行 gunicorn
#                      同时提供 web/dist 静态资源，内置真实执行 Agent 以便
#                      「服务器」页面可审阅在线 Agent / REPL / 主机信息。
#
# 构建期网络参数均可用 --build-arg 覆盖：
#   NPM_REGISTRY  默认 npmmirror（宿主机所在网络访问官方 npm 源不通）
#   PIP_INDEX_URL 默认清华 PyPI 镜像（同上，官方 PyPI 在该网络不可达）
#   GOPROXY       默认 goproxy.cn（官方 proxy.golang.org 不可达）
# 说明：默认值只影响「构建期下载」，不影响运行期行为；镜像内不保存镜像源配置。
# =============================================================================

# ---------- Stage 1: 构建 Web 前端 ----------
FROM node:22-alpine AS web-builder

ARG NPM_REGISTRY=https://registry.npmmirror.com

WORKDIR /build/web

# 先只拷贝依赖清单，依赖未变化时可复用该层缓存
COPY web/package.json web/package-lock.json ./

# 为什么显式 --registry：lock 中部分 resolved 指向 registry.npmjs.org，
# npm 默认 replace-registry-host=npmjs 会把它们重写到当前 registry。
RUN npm ci --registry="${NPM_REGISTRY}" --no-audit --no-fund

COPY web/ ./

# 为什么在镜像构建里执行 tsc + vite：审阅镜像必须由源码可复现地重建页面，
# 而不是把宿主机上随时可能过期的 dist 拷进镜像。
RUN npm run build

# ---------- Stage 2: 构建真实执行 Agent ----------
FROM golang:1.27-alpine AS agent-builder

ARG GOPROXY=https://goproxy.cn,direct

ENV GOPROXY=${GOPROXY} CGO_ENABLED=0

WORKDIR /build/agent

COPY execution_agent/go.mod execution_agent/go.sum ./
RUN go mod download

COPY execution_agent/ ./

# 静态编译：运行阶段为 python:3.12-slim（glibc），CGO_ENABLED=0 避免依赖 libc 版本。
RUN go build -trimpath -ldflags="-s -w" -o /out/taskpps-agent .

# ---------- Stage 3: Python 运行时 ----------
FROM python:3.12-slim AS runtime

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple

# 说明：
# - TASKPPS_SERVER_HOME 固定为 /opt/taskpps：数据库/日志落在 .taskpps，静态资源从 web/dist 读取
# - TASKPPS_CONFIG 指向镜像内置审阅配置，项目默认 workdir 为 /opt/taskpps/projects/taskpps-demo
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TASKPPS_SERVER_HOME=/opt/taskpps \
    TASKPPS_CONFIG=/opt/taskpps/taskpps.yaml

# 非 root 运行；固定 UID/GID 便于命名卷首次初始化后属主一致
RUN groupadd --system --gid 1000 taskpps \
    && useradd --system --uid 1000 --gid taskpps --home-dir /opt/taskpps --shell /bin/bash taskpps

WORKDIR /opt/taskpps

# 只拷贝安装 server 包所需文件，先装依赖以复用缓存（server 源码变化不影响依赖层）
COPY server/pyproject.toml /tmp/taskpps-build/server/
COPY server/taskpps /tmp/taskpps-build/server/taskpps
# 让 PEP 517 构建隔离环境也走同一镜像源；该 ENV 只在本次 RUN 生效
RUN PIP_INDEX_URL="${PIP_INDEX_URL}" pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" /tmp/taskpps-build/server \
    && rm -rf /tmp/taskpps-build

# 前端构建产物（最终页面以此为准）
COPY --from=web-builder /build/web/dist /opt/taskpps/web/dist

# 真实执行 Agent 二进制（entrypoint 在容器内启动并连接本机后端）
COPY --from=agent-builder /out/taskpps-agent /usr/local/bin/taskpps-agent

# 官方插件目录：entrypoint 会把默认项目下的 official_plugins 软链到此处
COPY official_plugins /opt/taskpps/official_plugins

# 审阅配置 / 入口脚本 / 种子脚本（显式 --chmod 避免宿主 umask/权限位导致脚本不可读不可执行）
COPY docker/taskpps.yaml /opt/taskpps/taskpps.yaml
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/taskpps-entrypoint.sh
COPY --chmod=755 scripts/seed-review-data.py /opt/taskpps/scripts/seed-review-data.py

# 预创建数据目录与默认项目骨架：命名卷首次挂载时 Docker 会用镜像内容初始化卷，
# 这样卷内目录属主天然是 taskpps，无需 root 权限的初始化容器。
RUN mkdir -p /opt/taskpps/.taskpps/logs /opt/taskpps/.taskpps/workspaces \
        /opt/taskpps/projects/taskpps-demo/pipelines \
        /opt/taskpps/projects/taskpps-demo/agents \
        /opt/taskpps/projects/taskpps-demo/credentials \
        /opt/taskpps/projects/taskpps-demo/tasks \
        /opt/taskpps/projects/taskpps-demo/plugins \
        /opt/taskpps/projects/taskpps-demo/workspace \
    && chown -R taskpps:taskpps /opt/taskpps

USER taskpps

EXPOSE 8000

# 健康检查：容器内无 curl，用标准库请求 /api/health，避免额外安装包
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
    CMD python -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).status == 200 else 1)"

ENTRYPOINT ["/usr/local/bin/taskpps-entrypoint.sh"]
