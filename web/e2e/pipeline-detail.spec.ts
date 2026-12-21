import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 流水线详情（YAML/画布/帮助/编辑模式）e2e（真实种子流水线 ci/build-and-test.yaml）
 * 覆盖：从列表进入详情、真实 DAG 画布渲染、帮助面板示例/变量参考、只读 YAML 编辑器、
 * 切换编辑模式显示节点面板与属性面板入口，再返回查看模式（不保存修改）。
 */
test.describe('流水线详情与工作流', () => {
  test('打开种子流水线：画布、帮助、YAML 编辑器与编辑模式切换', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    // 先等列表数据加载并渲染出项目行，再做展开动作（否则会早于数据到达，展开点击被跳过）
    const table = page.getByRole('table', { name: '流水线列表' })
    await expect(table).toBeVisible()
    await expect(table.getByText('taskpps-demo').first()).toBeVisible()

    const projectExpand = page.getByRole('button', { name: '展开 taskpps-demo' })
    if ((await projectExpand.count()) > 0) await projectExpand.first().click()
    const ciExpand = page.getByRole('button', { name: '展开 ci' })
    if ((await ciExpand.count()) > 0) await ciExpand.first().click()

    const pipelineLink = page.getByRole('link', { name: 'Web 前端构建与测试' })
    await expect(pipelineLink).toBeVisible()
    await pipelineLink.click()
    await page.waitForURL(/\/pipelines\/[^/]+\/[^/]+$/)
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()
    // 按钮可见文案是「编辑模式」；Tooltip 才是「进入编辑模式」
    await expect(page.getByRole('button', { name: '编辑模式', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '触发运行' })).toBeVisible()

    // v14（用户反馈连线/箭头）：画布真实连线、箭头与 Handle 位置检查
    await expect.poll(async () => page.locator('.react-flow__edge').count()).toBeGreaterThan(0)
    const edgeChecks = await page.evaluate(() => {
      const paths = [...document.querySelectorAll('.react-flow__edge-path')]
      return paths.map((p) => {
        const el = p as SVGPathElement
        const cs = getComputedStyle(el)
        return {
          len: el.getTotalLength(),
          strokeWidth: cs.strokeWidth,
          marker: el.getAttribute('marker-end') || '',
        }
      })
    })
    expect(edgeChecks.length).toBeGreaterThan(0)
    for (const e of edgeChecks) {
      // 旧版 14px 短线 + 8px 小箭头会让箭头几乎占满整段；新连线最短约 32px、线宽 2px、箭头 12.5
      expect(e.len).toBeGreaterThan(20)
      expect(e.strokeWidth).toBe('2px')
      expect(e.marker).toContain('width=12.5')
      expect(e.marker).toContain('strokeWidth=2')
    }
    const edgeIds = await page.evaluate(() =>
      [...document.querySelectorAll('.react-flow__edge')].map((g) => g.getAttribute('data-id') || ''),
    )
    // v17（用户反馈）：START 接入口 SubPipeline 容器的 in 端口，END 由出口容器 out 接入，
    // 不再直接连到容器内部首/尾任务，也不再连不可见根容器。
    expect(edgeIds.some((id) => id.includes('display_start_to___pipeline__prepare'))).toBe(true)
    expect(edgeIds.some((id) => id.includes('display___pipeline__verify_to_end'))).toBe(true)
    expect(edgeIds.some((id) => id.includes('display_start_to___task__'))).toBe(false)

    const handleAlignment = await page.evaluate(() => {
      const node = document.querySelector('.react-flow__node[data-id="__task__prepare.install-deps"]')
      const tile = node?.querySelector('[data-node-kind="task"] > div:not(.react-flow__handle)')
      const out = node?.querySelector('.react-flow__handle[data-handleid="out"]')
      if (!node || !tile || !out) return null
      const tileRect = tile.getBoundingClientRect()
      const handleRect = out.getBoundingClientRect()
      return {
        tileCenterY: tileRect.top + tileRect.height / 2,
        handleCenterY: handleRect.top + handleRect.height / 2,
        tileRight: tileRect.right,
        handleCenterX: handleRect.left + handleRect.width / 2,
      }
    })
    expect(handleAlignment).not.toBeNull()
    expect(Math.abs(handleAlignment!.tileCenterY - handleAlignment!.handleCenterY)).toBeLessThan(2)
    expect(Math.abs(handleAlignment!.tileRight - handleAlignment!.handleCenterX)).toBeLessThan(2)

    // 帮助面板：默认可能收起，展开后切换示例 Pipeline / 变量参考
    const expandHelp = page.getByRole('button', { name: '展开 Help 面板' })
    if ((await expandHelp.count()) > 0) await expandHelp.first().click()
    await expect(page.getByRole('tab', { name: /示例 Pipeline/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /变量参考/ })).toBeVisible()
    await page.getByRole('tab', { name: /变量参考/ }).click()
    await expect(page.locator('[data-slot="tabs-content"]').filter({ hasText: /变量/ })).toBeVisible()

    // 只读 YAML 编辑器（CodeMirror）：展示真实磁盘 YAML，可关闭且不修改数据
    await page.getByRole('button', { name: 'YAML 编辑器' }).click()
    await expect(page.locator('.cm-editor')).toBeVisible()
    await expect(page.locator('.cm-content')).toContainText('Web 前端构建与测试')
    await page.getByRole('button', { name: '关闭编辑器' }).click()
    await expect(page.locator('.cm-editor')).toBeHidden()

    // v14（用户反馈点击节点无反应）：查看模式单击任务 → 只读属性框；单击 START → 只读节点说明
    await page.locator('.react-flow__node[data-id="__task__prepare.install-deps"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('heading', { name: /属性编辑 — install-deps/ })).toBeVisible()
    await expect(page.getByText('查看节点属性与上下游依赖。')).toBeVisible()
    await expect(page.getByRole('button', { name: '确认' })).toHaveCount(0)
    await expect(page.getByLabel(/名称/)).toBeDisabled()
    await page.getByRole('button', { name: '关闭属性面板' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    await page.locator('.react-flow__node[data-id="__start__"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('heading', { name: /属性编辑 — 开始节点/ })).toBeVisible()
    await expect(page.getByText(/固定哨兵/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()

    // 进入编辑模式：显示节点面板与编辑模式指标；未修改时可直接退出
    await page.getByRole('button', { name: '编辑模式', exact: true }).click()
    await expect(page.getByRole('button', { name: '查看模式', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
    await expect(page.getByLabel('节点面板')).toBeVisible()
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()

    // v14: 编辑模式单击节点直接打开可编辑属性框（不再需要双击）
    await page.locator('.react-flow__node[data-id="__task__prepare.install-deps"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('heading', { name: /属性编辑 — install-deps/ })).toBeVisible()
    await expect(page.getByLabel('名称')).toBeEnabled()
    await expect(page.getByRole('button', { name: '确认' })).toBeVisible()
    await page.getByRole('button', { name: '关闭属性面板' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    await page.getByRole('button', { name: '查看模式', exact: true }).click()
    await expect(page.getByRole('button', { name: '编辑模式', exact: true })).toBeVisible()
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()
  })
})
