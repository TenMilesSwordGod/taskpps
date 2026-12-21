import { test, expect } from '@playwright/test'
import { login, navigateTo } from './helpers'

/**
 * 壳层与主题 e2e（真实后端）
 * 覆盖：light/dark/system 三态、localStorage 持久化、刷新不丢、系统偏好响应、侧栏折叠与主导航。
 */
test.describe('应用壳层与主题', () => {
  test('主题三态切换：浅色/深色持久化、跟随系统响应 prefers-color-scheme', async ({ page }) => {
    await login(page)
    const html = page.locator('html')

    // 默认跟随系统（容器/浏览器默认浅色）
    await expect(html).not.toHaveClass(/dark/)

    // 深色并刷新持久化
    await page.getByRole('button', { name: '切换主题' }).click()
    await page.getByRole('menuitemradio', { name: '深色' }).click()
    await expect(html).toHaveClass(/dark/)
    expect(await page.evaluate(() => localStorage.getItem('taskpps-theme'))).toBe('dark')
    await page.reload()
    await expect(html).toHaveClass(/dark/)

    // 浅色
    await page.getByRole('button', { name: '切换主题' }).click()
    await page.getByRole('menuitemradio', { name: '浅色' }).click()
    await expect(html).not.toHaveClass(/dark/)
    expect(await page.evaluate(() => localStorage.getItem('taskpps-theme'))).toBe('light')

    // 跟随系统：切换系统深/浅色应自动跟随
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.getByRole('button', { name: '切换主题' }).click()
    await page.getByRole('menuitemradio', { name: '跟随系统' }).click()
    await expect(html).toHaveClass(/dark/)
    expect(await page.evaluate(() => localStorage.getItem('taskpps-theme'))).toBe('system')

    await page.emulateMedia({ colorScheme: 'light' })
    await expect(html).not.toHaveClass(/dark/)
  })

  test('侧栏可折叠/展开，主导航可访问且页面标题正确', async ({ page }) => {
    await login(page)

    await page.getByRole('button', { name: '收起侧栏' }).click()
    await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    await page.getByRole('button', { name: '展开侧栏' }).click()
    await expect(page.getByRole('button', { name: '收起侧栏' })).toBeVisible()

    await navigateTo(page, '插件', /\/plugins$/)
    await expect(page.getByRole('heading', { name: '插件管理' })).toBeVisible()

    await navigateTo(page, '流水线', /\/pipelines$/)
    await expect(page.getByRole('heading', { level: 1, name: '流水线' })).toBeVisible()
    await expect(page.getByRole('link', { name: '流水线', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('暗色模式下关键页面可读（html.dark + 无横向溢出）', async ({ page }) => {
    await login(page)
    await page.getByRole('button', { name: '切换主题' }).click()
    await page.getByRole('menuitemradio', { name: '深色' }).click()
    await expect(page.locator('html')).toHaveClass(/dark/)

    // 验证页面没有出现整页级横向滚动（表格自身可横向滚动）
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(1)
    await expect(page.getByText('运行走势')).toBeVisible()
  })
})
