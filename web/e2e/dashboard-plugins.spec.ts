import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 仪表盘与插件中心 e2e（真实种子数据）
 * 覆盖：真实统计、趋势图、最近运行表、查看全部跳转；插件类型筛选、搜索空态、
 * 搜索恢复、详情弹窗（Markdown 帮助信息）与关闭。
 */
test.describe('仪表盘', () => {
  test('展示真实统计卡、运行走势与最近运行，并可跳转运行历史', async ({ page }) => {
    await login(page)
    await expectHealthyPage(page)

    // 统计卡用 data-stat 定位，避免「失败」等标题与最近运行表里的状态徽章文案重名
    for (const label of ['流水线总数', '今日运行', '运行中', '失败']) {
      await expect(
        page.locator(`[data-testid="stat-card"][data-stat="${label}"]`),
      ).toBeVisible()
    }
    await expect(page.getByText('运行走势')).toBeVisible()
    // TrendLineChart 用渐变面积区分趋势图（真实有运行时 SVG 带 linearGradient）
    await expect(
      page.locator('svg').filter({ has: page.locator('linearGradient') }).first(),
    ).toBeVisible()

    const recentTable = page.getByRole('table', { name: '最近运行' })
    await expect(recentTable).toBeVisible()
    // 至少存在表头 + 一条真实运行记录（种子数据保证）
    await expect(recentTable.getByRole('row')).not.toHaveCount(1)

    await page.getByRole('button', { name: '查看全部' }).click()
    await page.waitForURL(/\/runs$/)
    await expect(page.getByRole('heading', { level: 1, name: '运行历史' })).toBeVisible()
  })
})

test.describe('插件中心', () => {
  test('展示真实插件列表，类型筛选、搜索无结果、清空恢复与详情弹窗', async ({ page }) => {
    await login(page)
    await navigateTo(page, '插件', /\/plugins$/)
    await expectHealthyPage(page)
    await expect(page.getByRole('heading', { name: '插件管理' })).toBeVisible()

    // 类型筛选项（中文）
    for (const label of ['全部', '触发器', '通知器', '执行器']) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    }

    const table = page.getByRole('table', { name: '插件列表' })
    await expect(table).toBeVisible()
    await expect(table.getByRole('row')).not.toHaveCount(1)

    const search = page.getByPlaceholder('搜索名称 / 类型 / 版本')
    await search.fill('zzz_no_such_plugin_e2e')
    await expect(page.getByText('无匹配的插件')).toBeVisible()

    await page.getByRole('button', { name: '清空搜索' }).click()
    await expect(table.getByRole('row')).not.toHaveCount(1)

    await table.getByRole('button', { name: '查看详情' }).first().click()
    const dialog = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: '帮助信息' }) })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: '帮助信息' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})
