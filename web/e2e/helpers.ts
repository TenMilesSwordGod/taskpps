import { expect, type Page } from '@playwright/test'

/**
 * e2e 公共辅助（2026-12 新套件）
 *
 * 审阅账号与 Docker 种子脚本 scripts/seed-review-data.py 保持一致，可用环境变量覆盖，
 * 避免在多个 spec 中重复硬编码凭据。
 */
export const REVIEW_USERNAME = process.env.E2E_REVIEW_USERNAME || 'reviewer'
export const REVIEW_PASSWORD = process.env.E2E_REVIEW_PASSWORD || 'Review@2026'
export const REVIEW_NICKNAME = process.env.E2E_REVIEW_NICKNAME || '审阅员'
/** 管理员账号（服务端首次启动自动 seed；用于服务器管理/凭据/新增等管理员入口） */
export const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME || 'admin'
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'Taskpps@2026'

/** 打开登录页并等待表单就绪（独立访问，不带 redirect） */
export async function gotoLogin(page: Page, url = '/login') {
  await page.goto(url)
  await expect(page.getByRole('tab', { name: '登录' })).toBeVisible()
}

/** 在已打开的登录页填写并提交登录（不负责断言跳转） */
export async function submitLogin(
  page: Page,
  username = REVIEW_USERNAME,
  password = REVIEW_PASSWORD,
) {
  await page.getByLabel(/用户名/).fill(username)
  await page.getByLabel(/密码/).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
}

/** 完整登录：打开登录页 → 提交审阅账号 → 等待进入 /dashboard */
export async function login(
  page: Page,
  username = REVIEW_USERNAME,
  password = REVIEW_PASSWORD,
) {
  await gotoLogin(page)
  await submitLogin(page, username, password)
  await page.waitForURL(/\/dashboard(?:\?.*)?$/)
}

/** 通过侧栏用户菜单退出登录并等待回到 /login */
export async function logout(page: Page) {
  await page.getByRole('button', { name: /^用户菜单：/ }).click()
  await page.getByRole('menuitem', { name: /退出登录/ }).click()
  await page.waitForURL(/\/login(?:\?.*)?$/)
}

/** 通过侧栏导航到指定模块（等待 URL 与主导航高亮） */
export async function navigateTo(page: Page, name: '仪表盘' | '流水线' | '运行历史' | '服务器' | '插件', path: RegExp) {
  await page.getByRole('link', { name, exact: true }).click()
  await page.waitForURL(path)
}

/** 等待页面上的主内容加载完成（没有错误提示与骨架） */
export async function expectHealthyPage(page: Page) {
  await expect(page.locator('body')).not.toContainText('页面出错了')
  await expect(page.getByRole('alert').filter({ hasText: /加载失败/ })).toHaveCount(0)
}
