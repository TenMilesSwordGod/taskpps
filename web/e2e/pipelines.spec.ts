import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 流水线列表与文件夹管理 e2e（真实后端 + 种子数据）
 * 覆盖：项目/文件夹展开、种子流水线可见、触发运行弹窗打开/取消、
 * 新建文件夹 → 重命名 → 删除（自清理，不污染审阅数据）、搜索无结果与清除。
 */
test.describe('流水线列表', () => {
  test('展示种子流水线、可展开项目/文件夹并打开触发运行弹窗', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)
    await expect(page.getByRole('heading', { level: 1, name: '流水线' })).toBeVisible()

    const table = page.getByRole('table', { name: '流水线列表' })
    await expect(table).toBeVisible()
    await expect(table.getByText('taskpps-demo').first()).toBeVisible()

    // taskpps-demo 项目默认展开（≤10 条时）或需手动展开；ci 文件夹默认收起
    const projectExpand = page.getByRole('button', { name: '展开 taskpps-demo' })
    if ((await projectExpand.count()) > 0) await projectExpand.first().click()
    await expect(page.getByRole('button', { name: '收起 taskpps-demo' }).first()).toBeVisible()

    const ciExpand = page.getByRole('button', { name: '展开 ci' })
    if ((await ciExpand.count()) > 0) await ciExpand.first().click()
    const pipelineLink = page.getByRole('link', { name: 'Web 前端构建与测试' })
    await expect(pipelineLink).toBeVisible()
    await expect(pipelineLink).toHaveAttribute('href', /^\/pipelines\/[^/]+\/[^/]+$/)

    // 行内触发运行按钮可访问名称 + 弹窗打开/取消（不产生真实运行）
    const pipelineRow = table.getByRole('row').filter({ hasText: 'Web 前端构建与测试' })
    await expect(pipelineRow.getByRole('button', { name: '触发运行' })).toBeVisible()
    await pipelineRow.getByRole('button', { name: '触发运行' }).click()
    const dialog = page.getByRole('dialog', { name: '触发运行' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: '触发运行' })).toBeVisible()
    await expect(dialog.getByText('Pipeline 参数')).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toBeHidden()
  })

  test('新建文件夹 → 重命名 → 删除（真实写操作自清理）', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    const suffix = Date.now().toString(36)
    const folderName = `e2e-folder-${suffix}`
    const renamedName = `e2e-renamed-${suffix}`

    const table = page.getByRole('table', { name: '流水线列表' })
    await expect(table).toBeVisible()
    await expect(table.getByText('taskpps-demo').first()).toBeVisible()

    // 先展开 taskpps-demo，确保新建后的文件夹行可见
    const projectExpand = page.getByRole('button', { name: '展开 taskpps-demo' })
    if ((await projectExpand.count()) > 0) await projectExpand.first().click()

    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: '新建文件夹' }).click()
    const dialog = page.getByRole('dialog', { name: '新建文件夹' })
    await expect(dialog.getByRole('heading', { name: '新建文件夹' })).toBeVisible()

    // 选择种子项目 taskpps-demo
    await dialog.getByRole('combobox', { name: '所属项目' }).click()
    // 选项列表通过 Radix Popover portal 挂在 body 下，不在 dialog 的 DOM 子树中
    await page.getByRole('option', { name: 'taskpps-demo', exact: true }).click()
    await dialog.getByPlaceholder('例如：deploy/prod').fill(folderName)
    await dialog.getByRole('button', { name: '创建', exact: true }).click()
    await expect(page.getByText('文件夹已创建')).toBeVisible()
    await expect(dialog).toBeHidden()

    const newRow = table.getByRole('row').filter({ hasText: `${folderName}/` })
    await expect(newRow).toBeVisible()

    // 重命名
    await newRow.getByRole('button', { name: '更多操作' }).click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    const renameDialog = page.getByRole('dialog', { name: '重命名/移动文件夹' })
    await expect(renameDialog.getByRole('heading', { name: '重命名/移动文件夹' })).toBeVisible()
    const pathInput = renameDialog.getByLabel(/文件夹路径/)
    await pathInput.fill(renamedName)
    await renameDialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByText('文件夹已重命名')).toBeVisible()
    await expect(renameDialog).toBeHidden()

    const renamedRow = table.getByRole('row').filter({ hasText: `${renamedName}/` })
    await expect(renamedRow).toBeVisible()

    // 删除（ConfirmDialog 确认后关闭）
    await renamedRow.getByRole('button', { name: '更多操作' }).click()
    await page.getByRole('menuitem', { name: '删除' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByText('删除文件夹')).toBeVisible()
    await expect(confirm.getByText(/e2e-renamed-/)).toBeVisible()
    await confirm.getByRole('button', { name: '删除', exact: true }).click()
    await expect(page.getByText('文件夹已删除')).toBeVisible()
    await expect(confirm).toBeHidden()
    await expect(table.getByRole('row').filter({ hasText: `${renamedName}/` })).toHaveCount(0)
  })

  test('搜索过滤、无结果引导与清除搜索', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    const search = page.getByPlaceholder('搜索流水线名称或文件')
    await search.fill('zzz_no_such_pipeline_e2e')
    await expect(page.getByText('无匹配的流水线')).toBeVisible()

    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toHaveValue('')
    await expect(page.getByRole('table', { name: '流水线列表' })).toBeVisible()
  })
})
