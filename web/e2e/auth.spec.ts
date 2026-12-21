import { test, expect } from '@playwright/test'
import { gotoLogin, login, logout, submitLogin, REVIEW_USERNAME, REVIEW_PASSWORD } from './helpers'

/**
 * 认证与会话 e2e（真实后端 + 种子审阅账号）
 * 覆盖：路由守卫、登录校验、401 文案、注册 409 与新用户注册预填、登录/退出登录。
 */
test.describe('认证与会话', () => {
  test('未登录访问受保护路由 → 跳转登录 → 登录后回到原页面', async ({ page }) => {
    await page.goto('/pipelines')
    await page.waitForURL(/\/login\?redirect=%2Fpipelines/)
    await expect(page.getByRole('tab', { name: '登录' })).toBeVisible()

    await submitLogin(page)
    await page.waitForURL(/\/pipelines$/)
    await expect(page.getByRole('heading', { level: 1, name: '流水线' })).toBeVisible()
    await expect(page.getByPlaceholder('搜索流水线名称或文件')).toBeVisible()
  })

  test('空提交展示 zod 字段错误；错误密码展示 401 中文提示且停留登录页', async ({ page }) => {
    await gotoLogin(page)
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByText('请输入用户名')).toBeVisible()
    await expect(page.getByText('请输入密码')).toBeVisible()

    await page.getByLabel(/用户名/).fill(REVIEW_USERNAME)
    await page.getByLabel(/密码/).fill('definitely-wrong-password')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByText('用户名或密码错误')).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
    expect(await page.evaluate(() => localStorage.getItem('taskpps_token'))).toBeNull()
  })

  test('注册：重复用户名提示 409；新用户注册成功切回登录并预填用户名', async ({ page }) => {
    await gotoLogin(page)
    await page.getByRole('tab', { name: '注册' }).click()

    // 种子账号已存在 → 409 → 明确中文提示
    await page.getByLabel(/用户名/).fill(REVIEW_USERNAME)
    await page.getByLabel(/昵称/).fill('重复用户名')
    await page.getByLabel(/密码/).fill('E2ePass@2026')
    await page.getByRole('button', { name: '注册', exact: true }).click()
    await expect(page.getByText('该用户名已被注册')).toBeVisible()

    // 唯一新用户 → 注册成功切回登录 Tab 并预填用户名
    const username = `e2e_${Date.now().toString(36)}`
    await page.getByLabel(/用户名/).fill(username)
    await page.getByLabel(/昵称/).fill('E2E 审阅')
    await page.getByLabel(/密码/).fill('E2ePass@2026')
    await page.getByRole('button', { name: '注册', exact: true }).click()

    await expect(page.getByText('注册成功，请登录')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('tab', { name: '登录' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel(/用户名/)).toHaveValue(username)
  })

  test('登录成功后进入仪表盘；用户菜单可退出并清除 token', async ({ page }) => {
    await login(page)
    await expect(page.getByText('流水线总数')).toBeVisible()
    await expect(page.getByText('最近运行').first()).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('taskpps_token'))).toBeTruthy()

    await logout(page)
    await expect(page.getByRole('tab', { name: '登录' })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('taskpps_token'))).toBeNull()

    // 退出后再次访问受保护页面应重新要求登录
    await page.goto('/plugins')
    await page.waitForURL(/\/login\?redirect=%2Fplugins/)
  })

  test('登录支持 redirect 站内回跳，拒绝协议相对地址（防开放重定向）', async ({ page }) => {
    await gotoLogin(page, '/login?redirect=%2Fplugins')
    await submitLogin(page)
    await page.waitForURL(/\/plugins$/)
    await expect(page.getByRole('heading', { name: '插件管理' })).toBeVisible()

    // 新 context 不可复用，这里先退出再验证恶意 redirect 被忽略回 dashboard
    await logout(page)
    await gotoLogin(page, '/login?redirect=%2F%2Fevil.example')
    await submitLogin(page, REVIEW_USERNAME, REVIEW_PASSWORD)
    await page.waitForURL(/\/dashboard$/)
  })
})
