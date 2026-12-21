import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright e2e 配置（v2 2026-12，全新套件）
 *
 * 为什么这么写：
 * - 旧 12 个 e2e 与 AntD DOM 强耦合且依赖 /e2e 测试专用页面，已整套删除；
 * - 新套件直接对「真实部署环境」跑端到端旅程：默认指向 Docker 审阅实例（26522），
 *   不再使用 webServer/mock 路由，验证的是真实后端 + 真实种子数据 + 新前端；
 * - 可用 PLAYWRIGHT_BASE_URL 指向其他环境（如临时容器/预发）；凭据可用
 *   E2E_REVIEW_USERNAME / E2E_REVIEW_PASSWORD 覆盖；
 * - 串行（workers=1）避免多个用例同时修改真实数据互相干扰；每个测试用独立 context，
 *   登录态与 localStorage 天然隔离；测试内产生的临时数据（文件夹等）会清理。
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:26522'

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL,
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    actionTimeout: 12_000,
    navigationTimeout: 25_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
})
