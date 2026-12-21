import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 运行历史与运行详情 e2e（真实后端 + 种子运行历史）
 * 覆盖：运行列表状态筛选、搜索、进入运行详情；任务树/日志终端/产物抽屉（只读）；
 * 通过管道筛选与清空搜索验证真实后端分页筛选链路。
 */
test.describe('运行历史与详情', () => {
  test('运行列表状态筛选/搜索，进入详情查看任务树、日志与构建产物抽屉', async ({ page }) => {
    await login(page)
    await navigateTo(page, '运行历史', /\/runs$/)
    await expectHealthyPage(page)
    await expect(page.getByRole('heading', { level: 1, name: '运行历史' })).toBeVisible()

    const table = page.getByRole('table', { name: '运行历史列表' })
    await expect(table).toBeVisible()
    await expect(table.getByRole('row').first()).toBeVisible()
    await expect(table.getByRole('row').nth(1)).toBeVisible()

    // 状态筛选：失败
    const statusFilter = page.locator('[aria-label="按运行状态筛选"]')
    await statusFilter.getByText('失败', { exact: true }).click()
    await expect(table.getByText('失败').first()).toBeVisible()
    // 回到全部状态
    await statusFilter.getByText('全部', { exact: true }).click()

    // 搜索种子运行「生产发布」并进入任意一条详情（运行展示名是随机词，不含流水线名）
    const search = page.getByPlaceholder('搜索运行名称 / UUID / 项目 / 流水线')
    await search.fill('生产发布')
    const matchedRow = table.getByRole('row').filter({ hasText: '生产发布' }).first()
    await expect(matchedRow).toContainText('生产发布')
    const runLink = matchedRow.getByRole('link').first()
    await expect(runLink).toBeVisible()
    await runLink.click()
    await page.waitForURL(/\/runs\/[0-9a-f-]+$/i)

    // 运行详情：任务树、深色日志终端、刷新/复制等操作
    await expect(page.getByRole('tree', { name: '任务树' })).toBeVisible()
    await expect(page.locator('.log-viewer')).toBeVisible()
    await expect(page.getByRole('button', { name: '刷新' })).toBeVisible()
    await expect(page.getByRole('button', { name: '复制' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Debug', exact: true })).toBeVisible()

    // 构建产物抽屉可打开/关闭（真实产物接口返回，空或有效均可）
    await page.getByRole('button', { name: 'Artifacts' }).click()
    const sheet = page.getByRole('dialog', { name: '构建产物' })
    await expect(sheet.getByRole('heading', { name: '构建产物' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })

  test('运行历史搜索无结果时提供清除搜索/筛选出路', async ({ page }) => {
    await login(page)
    await navigateTo(page, '运行历史', /\/runs$/)
    await expectHealthyPage(page)

    const table = page.getByRole('table', { name: '运行历史列表' })
    const search = page.getByPlaceholder('搜索运行名称 / UUID / 项目 / 流水线')
    await search.fill('zzz_no_such_run_e2e')
    await expect(page.getByText('无匹配运行')).toBeVisible()
    await expect(page.getByRole('button', { name: '清除筛选' })).toBeVisible()

    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(search).toHaveValue('')
    await expect(table.getByRole('row').nth(1)).toBeVisible()
  })
})
