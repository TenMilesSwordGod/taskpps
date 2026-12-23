import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 流水线多级路由与文件夹管理 e2e（真实后端 + 种子数据）
 * v13 (2026-12，用户要求「换成多级路由，可以点进去」):
 * /pipelines 只列项目；点项目进入 /projects/:projectId；点文件夹进入
 * /projects/:projectId/folders/<路径>；流水线详情进入 /projects/:projectId/pipelines/:definitionId。
 * 覆盖：逐级进入、触发行内弹窗、浏览器后退、新建文件夹→重命名→删除（自清理）、
 * 各级搜索无结果与清除。
 */
test.describe('流水线多级路由', () => {
  test('从项目逐级进入文件夹、打开触发运行弹窗，并可用浏览器后退返回上级', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)
    await expect(page.getByRole('heading', { level: 1, name: '流水线' })).toBeVisible()
    // 侧边栏仍保留且当前导航高亮
    await expect(page.getByRole('link', { name: '流水线', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )

    const projectTable = page.getByRole('table', { name: '项目列表' })
    await expect(projectTable).toBeVisible()
    const projectLink = projectTable.getByRole('link', { name: 'taskpps-demo', exact: true })
    await expect(projectLink).toHaveAttribute('href', /^\/projects\/[^/]+$/)
    // 侧栏折叠按钮也叫“收起/展开”，这里限定在表格内，确认树形展开入口已移除
    await expect(projectTable.getByRole('button', { name: /展开|收起/ })).toHaveCount(0)

    await projectLink.click()
    await page.waitForURL(/\/projects\/[^/]+$/)
    await expect(page.getByRole('heading', { level: 1, name: 'taskpps-demo' })).toBeVisible()
    const breadcrumb = page.getByRole('navigation', { name: '目录路径' })
    await expect(breadcrumb.getByRole('link', { name: '流水线' })).toHaveAttribute(
      'href',
      '/pipelines',
    )

    const directory = page.getByRole('table', { name: '流水线目录' })
    await expect(directory).toBeVisible()
    const ciLink = directory.getByRole('link', { name: 'ci/' })
    await expect(ciLink).toHaveAttribute('href', /\/projects\/[^/]+\/folders\/ci$/)
    await ciLink.click()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/ci$/)
    await expect(page.getByRole('heading', { level: 1, name: 'ci' })).toBeVisible()
    await expect(breadcrumb.getByRole('link', { name: 'taskpps-demo' })).toBeVisible()

    // 点击面包屑应跳转：项目面包屑进入项目目录
    await breadcrumb.getByRole('link', { name: 'taskpps-demo' }).click()
    await page.waitForURL(/\/projects\/[^/]+$/)
    await expect(page.getByRole('heading', { level: 1, name: 'taskpps-demo' })).toBeVisible()
    await page.goBack()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/ci$/)
    await expect(page.getByRole('heading', { level: 1, name: 'ci' })).toBeVisible()

    // 悬浮项目面包屑才展开全部项目下拉（可搜索），Esc 可关闭
    // 先从面包屑位置移开鼠标，确保重新 hover 会触发 mouseenter（返回后指针刚好落在原位置）
    await page.mouse.move(1200, 500)
    await breadcrumb.getByRole('link', { name: 'taskpps-demo' }).hover()
    await expect(page.getByTestId('popover-option-1ddba9eb4740')).toContainText('支付服务')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('popover-content')).toHaveCount(0)

    // 悬浮文件夹面包屑才展开同级文件夹下拉，选择后快速切换
    await breadcrumb.getByRole('link', { name: 'ci' }).hover()
    const releaseOption = page.getByTestId('popover-option-release')
    await expect(releaseOption).toBeVisible()
    await releaseOption.click()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/release$/)
    await expect(page.getByRole('heading', { level: 1, name: 'release' })).toBeVisible()
    await page.goBack()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/ci$/)
    await expect(page.getByRole('heading', { level: 1, name: 'ci' })).toBeVisible()

    const pipelineLink = page.getByRole('link', { name: 'Web 前端构建与测试' })
    await expect(pipelineLink).toBeVisible()
    await expect(pipelineLink).toHaveAttribute(
      'href',
      /^\/projects\/[^/]+\/pipelines\/[^/]+$/,
    )

    // 触发行内弹窗（不产生真实运行）
    const pipelineRow = page.getByRole('row').filter({ hasText: 'Web 前端构建与测试' })
    await expect(pipelineRow.getByRole('button', { name: '触发运行' })).toBeVisible()
    await pipelineRow.getByRole('button', { name: '触发运行' }).click()
    const dialog = page.getByRole('dialog', { name: '触发运行' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: '触发运行' })).toBeVisible()
    await expect(dialog.getByText('Pipeline 参数')).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toBeHidden()

    // 浏览器后退应回到项目目录，再回到项目列表（证明层级由路由承担）
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: 'taskpps-demo' })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: '流水线' })).toBeVisible()
  })

  test('新建文件夹 → 进入空文件夹 → 重命名 → 删除（真实写操作自清理）', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    await page
      .getByRole('table', { name: '项目列表' })
      .getByRole('link', { name: 'taskpps-demo', exact: true })
      .click()
    await page.waitForURL(/\/projects\/[^/]+$/)
    const table = page.getByRole('table', { name: '流水线目录' })
    await expect(table).toBeVisible()

    const suffix = Date.now().toString(36)
    const folderName = `e2e-folder-${suffix}`
    const renamedName = `e2e-renamed-${suffix}`

    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: '新建文件夹' }).click()
    const dialog = page.getByRole('dialog', { name: '新建文件夹' })
    await expect(dialog.getByRole('heading', { name: '新建文件夹' })).toBeVisible()
    // v13：项目/文件夹页默认预选当前项目，无需再次选择
    await expect(dialog.getByRole('combobox', { name: '所属项目' })).toContainText('taskpps-demo')
    await dialog.getByPlaceholder('例如：deploy/prod').fill(folderName)
    await dialog.getByRole('button', { name: '创建', exact: true }).click()
    await expect(page.getByText('文件夹已创建')).toBeVisible()
    await expect(dialog).toBeHidden()

    const newRow = table.getByRole('row').filter({ hasText: `${folderName}/` })
    await expect(newRow).toBeVisible()

    // 点进新文件夹：URL 进入 folder 路由并显示空文件夹引导
    await newRow.getByRole('link', { name: `${folderName}/` }).click()
    await page.waitForURL(new RegExp(`/projects/[^/]+/folders/${folderName}$`))
    await expect(page.getByRole('heading', { level: 1, name: folderName })).toBeVisible()
    await expect(page.getByText('文件夹是空的')).toBeVisible()
    await page.goBack()
    await page.waitForURL(/\/projects\/[^/]+$/)

    // 重命名
    const rowAgain = table.getByRole('row').filter({ hasText: `${folderName}/` })
    await expect(rowAgain).toBeVisible()
    await rowAgain.getByRole('button', { name: '更多操作' }).click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    const renameDialog = page.getByRole('dialog', { name: '重命名/移动文件夹' })
    await expect(
      renameDialog.getByRole('heading', { name: '重命名/移动文件夹' }),
    ).toBeVisible()
    await renameDialog.getByLabel(/文件夹路径/).fill(renamedName)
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
    await expect(confirm.getByText(new RegExp(renamedName))).toBeVisible()
    await confirm.getByRole('button', { name: '删除', exact: true }).click()
    await expect(page.getByText('文件夹已删除')).toBeVisible()
    await expect(confirm).toBeHidden()
    await expect(table.getByRole('row').filter({ hasText: `${renamedName}/` })).toHaveCount(0)
  })

  test('项目页与文件夹页搜索当前层，无结果时给出作用域提示并可清除', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    const projectSearch = page.getByPlaceholder('搜索项目名称')
    await projectSearch.fill('zzz_no_such_project_e2e')
    await expect(page.getByText('无匹配的项目')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(projectSearch).toHaveValue('')
    await expect(page.getByRole('table', { name: '项目列表' })).toBeVisible()

    await page
      .getByRole('table', { name: '项目列表' })
      .getByRole('link', { name: 'taskpps-demo', exact: true })
      .click()
    await page.waitForURL(/\/projects\/[^/]+$/)

    const search = page.getByPlaceholder('搜索文件夹或流水线')
    await search.fill('zzz_no_such_pipeline_e2e')
    await expect(page.getByText('无匹配的文件夹或流水线')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toHaveValue('')
    await expect(page.getByRole('table', { name: '流水线目录' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'ci/' })).toBeVisible()
  })

  test('旧 /pipelines/:projectId/... 链接重定向到显式资源路由', async ({ page }) => {
    await login(page)
    await page.goto('/pipelines')

    await page
      .getByRole('table', { name: '项目列表' })
      .getByRole('link', { name: 'taskpps-demo', exact: true })
      .click()
    await page.waitForURL(/\/projects\/[^/]+$/)
    const projectId = new URL(page.url()).pathname.split('/').pop()!

    await page
      .getByRole('table', { name: '流水线目录' })
      .getByRole('link', { name: 'ci/' })
      .click()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/ci$/)
    const pipelineHref = await page
      .getByRole('link', { name: 'Web 前端构建与测试' })
      .getAttribute('href')
    const definitionId = pipelineHref?.split('/').pop()
    expect(definitionId).toBeTruthy()

    // 用户示例中的旧详情地址最终应落到 /projects/:projectId/pipelines/:definitionId
    await page.goto(`/pipelines/${projectId}/${definitionId}`)
    await page.waitForURL(new RegExp(`/projects/${projectId}/pipelines/${definitionId}$`))
    await expect(
      page.getByRole('heading', { level: 1, name: 'Web 前端构建与测试' }),
    ).toBeVisible()

    // 旧文件夹地址也应重定向
    await page.goto(`/pipelines/${projectId}/folder/ci`)
    await page.waitForURL(new RegExp(`/projects/${projectId}/folders/ci$`))
    await expect(page.getByRole('heading', { level: 1, name: 'ci' })).toBeVisible()
  })
})
