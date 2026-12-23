import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage } from './helpers'

/**
 * 流水线详情（直接编辑 / 画布 / YAML / 帮助）e2e（真实种子流水线 ci/build-and-test.yaml）
 * 覆盖：从列表进入详情、真实 DAG 画布渲染、帮助面板示例/变量参考、
 * v15/v16（用户反馈）画布 + YAML 实时联动。
 * v17（用户反馈「N8N 不需要专门的编辑模式，可以直接编辑然后手动保存」）：
 * 打开详情页即为可编辑工作台，无编辑/查看模式切换；改动累积为未保存草稿，手动保存才落盘。
 * v23（用户反馈丑/要求看审美 skill）：画布拿到整页宽度后，YAML 收到画布下方的可拖拽面板，
 * 仍同时可见；画布 fitView 从 61% 提到约 84%。
 */
test.describe('流水线详情与工作流', () => {
  test('打开种子流水线：直接编辑、画布在上/YAML 在下、帮助与手动保存入口', async ({ page }) => {
    await login(page)
    await navigateTo(page, '流水线', /\/pipelines$/)
    await expectHealthyPage(page)

    // v13 (2026-12，多级路由): 项目 → 文件夹 → 流水线逐级点击进入，不再需要展开树
    const projectTable = page.getByRole('table', { name: '项目列表' })
    await expect(projectTable).toBeVisible()
    await projectTable.getByRole('link', { name: 'taskpps-demo', exact: true }).click()
    await page.waitForURL(/\/projects\/[^/]+$/)

    const directory = page.getByRole('table', { name: '流水线目录' })
    await expect(directory).toBeVisible()
    await directory.getByRole('link', { name: 'ci/' }).click()
    await page.waitForURL(/\/projects\/[^/]+\/folders\/ci$/)

    const pipelineLink = page.getByRole('link', { name: 'Web 前端构建与测试' })
    await expect(pipelineLink).toBeVisible()
    await pipelineLink.click()
    await page.waitForURL(/\/projects\/[^/]+\/pipelines\/[^/]+$/)
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()
    await expect(page.getByRole('button', { name: '触发运行' })).toBeVisible()

    // v17: 不再有编辑/查看模式切换；打开即可直接编辑，画布与 YAML 面板默认并排
    await expect(page.getByRole('button', { name: '编辑模式', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看模式', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /隐藏 YAML/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
    await expect(page.locator('.cm-editor')).toBeVisible()
    await expect(page.locator('.cm-content')).toContainText('Web 前端构建与测试')
    await expect(page.locator('.cm-content')).toContainText('审阅演示')
    await expect(page.getByLabel('节点面板')).toHaveCount(0)

    // v23 (用户反馈丑/要求看审美 skill): 画布优先的上下分栏——画布占满整页宽度，
    // YAML 面板在其下方、宽度与画布一致；不再是右侧分栏把 7 个任务压到 61%。
    const v23Layout = await page.evaluate(() => {
      const canvas = document.querySelector('[aria-label="流水线画布"]')?.getBoundingClientRect()
      const yaml = document.querySelector('[aria-label="YAML 编辑器面板"]')?.getBoundingClientRect()
      return canvas && yaml
        ? { canvas: { w: canvas.width, h: canvas.height, top: canvas.top, bottom: canvas.bottom }, yaml: { w: yaml.width, h: yaml.height, top: yaml.top } }
        : null
    })
    expect(v23Layout).not.toBeNull()
    expect(v23Layout!.yaml.top).toBeGreaterThanOrEqual(v23Layout!.canvas.bottom - 2)
    expect(v23Layout!.canvas.w).toBeGreaterThanOrEqual(v23Layout!.yaml.w - 2)
    expect(v23Layout!.canvas.h).toBeGreaterThan(v23Layout!.yaml.h)

    // v14（用户反馈连线/箭头）：画布真实连线、箭头与 Handle 位置检查
    await expect.poll(async () => page.locator('.react-flow__edge').count()).toBeGreaterThan(0)
    const edgeChecks = await page.evaluate(() => {
      const paths = [...document.querySelectorAll('.react-flow__edge-path')]
      const viewport = document.querySelector('.react-flow__viewport')
      const matrix = viewport ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform) : null
      const zoom = matrix ? matrix.a : 1
      const root = document.querySelector('.workflow-canvas')
      const compFactor = root
        ? parseFloat(getComputedStyle(root).getPropertyValue('--workflow-zoom-compensation') || '1')
        : 1
      return paths.map((p) => {
        const el = p as SVGPathElement
        const cs = getComputedStyle(el)
        return {
          len: el.getTotalLength(),
          strokeWidth: cs.strokeWidth,
          strokeLinecap: cs.strokeLinecap,
          strokeDasharray: cs.strokeDasharray,
          marker: el.getAttribute('marker-end') || '',
          zoom,
          compFactor,
        }
      })
    })
    expect(edgeChecks.length).toBeGreaterThan(0)
    for (const e of edgeChecks) {
      // 旧版 14px 短线 + 8px 小箭头会让箭头几乎占满整段；新连线最短约 32px、线宽 2px、箭头 12.5
      expect(e.len).toBeGreaterThan(20)
      // v22 (用户反馈连线也不好看): n8n 主连接统一实线、square 端帽、2px 屏幕线宽；
      // CSS 用 calc(2 * --workflow-zoom-compensation) 做缩放补偿，computed 为 calc(Xpx)
      expect(e.strokeDasharray).toBe('none')
      expect(e.strokeLinecap).toBe('square')
      const widthMatch = e.strokeWidth.match(/([\d.]+)px/)
      expect(widthMatch, `无法解析 stroke-width: ${e.strokeWidth}`).not.toBeNull()
      expect(parseFloat(widthMatch![1]) * e.zoom).toBeGreaterThan(1.85)
      expect(parseFloat(widthMatch![1]) * e.zoom).toBeLessThan(2.15)
      expect(Math.abs(e.compFactor * e.zoom - 1)).toBeLessThan(0.05)
      expect(e.marker).toContain('width=12.5')
      expect(e.marker).toContain('strokeWidth=2')
    }

    // v22: n8n 式 hover 加深（path 的 stroke 是内联样式，必须 CSS !important 才能覆盖）
    const hoverEdgeId = '__edge__prepare.install-deps_to_prepare.lint'
    const baseEdgeStroke = await page
      .locator(`.react-flow__edge[data-id="${hoverEdgeId}"] .react-flow__edge-path`)
      .evaluate((el) => getComputedStyle(el).stroke)
    const edgeCenter = await page.evaluate((id) => {
      const rect = document
        .querySelector(`.react-flow__edge[data-id="${id}"] .react-flow__edge-interaction`)
        ?.getBoundingClientRect()
      return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null
    }, hoverEdgeId)
    expect(edgeCenter).not.toBeNull()
    await page.mouse.move(edgeCenter!.x, edgeCenter!.y)
    await expect
      .poll(async () =>
        page
          .locator(`.react-flow__edge[data-id="${hoverEdgeId}"] .react-flow__edge-path`)
          .evaluate((el) => getComputedStyle(el).stroke),
      )
      .not.toBe(baseEdgeStroke)
    await page.mouse.move(10, 10)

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
      // v17: 直接编辑态存在 NodeResizer 控件，需精确取任务瓦片（不含 resize 线/端口）；v18 瓦片加宽为 104×80
      const tile = node?.querySelector('[data-node-kind="task"] [data-node-card="true"]')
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

    // v20/v23 (用户反馈 n8n 不是用同款圆点代表输入输出，随后要求按审美重做):
    // 当前 n8n 2.31 输入/输出都是白底灰边圆点；外层 Handle 仍是透明命中区，视觉形状在 .workflow-handle-shape 上
    const handleShapes = await page.evaluate(() => {
      const node = document.querySelector('.react-flow__node[data-id="__task__prepare.install-deps"]')
      const shape = (selector: string) => {
        const el = node?.querySelector(selector) as HTMLElement | null
        if (!el) return null
        return {
          shape: el.getAttribute('data-handle-shape'),
          width: el.style.width,
          height: el.style.height,
          radius: el.style.borderRadius,
        }
      }
      return {
        input: shape('[data-handleid="in"] .workflow-handle-shape'),
        output: shape('[data-handleid="out"] .workflow-handle-shape'),
      }
    })
    // v23 (用户反馈丑/要求按审美重做): 当前 n8n 2.31 的输入/输出都是白底灰边圆点（CanvasHandleDot），
    // 屏幕恒定 12px（由 --workflow-zoom-compensation 反向缩放）；e2e 断言当前版本的形状契约。
    expect(handleShapes?.input).toMatchObject({ shape: 'input', width: '12px', height: '12px', radius: '50%' })
    expect(handleShapes?.output).toMatchObject({ shape: 'output', width: '12px', height: '12px', radius: '50%' })

    // v21 (用户反馈组件丑、要求直接对齐 n8n): 默认节点卡片 96×96、8px 小圆角、1.5px 细边、
    // 40px 图标、卡片下方 14px/medium 名称可折 2 行，不再使用 v18 的 104×80 大圆角胶囊
    const nodeCard = await page.evaluate(() => {
      const node = document.querySelector('.react-flow__node[data-id="__task__prepare.install-deps"]')
      const card = node?.querySelector('[data-node-card="true"]') as HTMLElement | null
      const name = node?.querySelector('[data-node-label="true"]') as HTMLElement | null
      if (!card || !name) return null
      return {
        width: card.style.width,
        height: card.style.height,
        radius: getComputedStyle(card).borderRadius,
        borderClass: card.className.includes('border-[1.5px]'),
        lineClamp: getComputedStyle(name).webkitLineClamp,
        fontWeight: getComputedStyle(name).fontWeight,
        iconWidth: node?.querySelector('[data-node-card="true"] svg')?.getBoundingClientRect().width ?? null,
      }
    })
    expect(nodeCard).toMatchObject({
      width: '96px',
      height: '96px',
      radius: '8px',
      borderClass: true,
      lineClamp: '2',
      fontWeight: '500',
    })
    expect(nodeCard!.iconWidth).toBeGreaterThan(20)

    // v24 (用户反馈命令全是省略号): 节点下方只保留「名称 + 类型」，命令不再直接显示；
    // 鼠标悬浮节点时出现自定义信息卡，完整展示类型/执行命令（长命令可换行/滚动）。
    const taskNode = page.locator('.react-flow__node[data-id="__task__prepare.install-deps"]')
    const taskNodeText = await taskNode.innerText()
    expect(taskNodeText).toContain('install-deps')
    expect(taskNodeText).toContain('Shell 命令')
    expect(taskNodeText).not.toContain('echo "[build]')
    await taskNode.hover()
    const nodeHoverCard = page.getByTestId('node-hover-card')
    await expect(nodeHoverCard).toBeVisible()
    await expect(nodeHoverCard).toContainText('install-deps')
    await expect(nodeHoverCard).toContainText('CMD · Shell 命令')
    await expect(nodeHoverCard).toContainText('执行命令')
    await expect(nodeHoverCard).toContainText('echo "[build] 开始安装依赖..." && sleep 1')
    await page.mouse.move(10, 10)
    await expect(nodeHoverCard).toBeHidden()

    // v17 (用户反馈圆点太多太密): Task 只有 in/out 两个端口（无 post）；未配置 post 的分组 post 端口隐藏；
    // 根 Pipeline 容器端口保留锚点但始终不可见
    await expect(
      page.locator('.react-flow__node[data-id="__task__prepare.install-deps"] .react-flow__handle'),
    ).toHaveCount(2)
    await expect(
      page.locator('.react-flow__node[data-id="__task__prepare.install-deps"] [data-handleid="post"]'),
    ).toHaveCount(0)
    const groupPost = page.locator(
      '.react-flow__node[data-id="__pipeline__prepare"] [data-handleid="post"]',
    )
    await expect(groupPost).toHaveClass(/workflow-handle-secondary/)
    await expect(groupPost).toHaveCSS('opacity', '0')
    await expect(
      page.locator('.react-flow__node[data-id="__pipeline__"] [data-handleid="in"]'),
    ).toHaveCSS('opacity', '0')

    // v14（用户反馈点击节点无反应）：直接编辑下单击任务 → 可编辑三栏属性框（非只读）
    await page.locator('.react-flow__node[data-id="__task__prepare.install-deps"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('heading', { name: /属性编辑 — install-deps/ })).toBeVisible()
    await expect(page.getByRole('button', { name: '确认' })).toBeVisible()
    await expect(page.getByLabel(/名称/)).toBeEnabled()
    await expect(page.getByText('查看节点属性与上下游依赖。')).toHaveCount(0)
    await page.getByRole('button', { name: '关闭属性面板' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    // START 节点只读说明（固定哨兵没有可编辑表单）
    await page.locator('.react-flow__node[data-id="__start__"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('heading', { name: /属性编辑 — 开始节点/ })).toBeVisible()
    await expect(page.getByText(/固定哨兵/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()

    // 折叠 YAML 面板：画布继续可编辑；v23 折叠后画布仍为整宽，节点面板不自动弹出（避免重新挤窄），
    // 由页头「节点面板」按钮显式开关。
    await page.getByRole('button', { name: /隐藏 YAML/ }).click()
    await expect(page.locator('.cm-editor')).toHaveCount(0)
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()
    await expect(page.getByLabel('节点面板')).toHaveCount(0)
    const paletteToggle = page.getByRole('button', { name: /节点面板/ })
    await expect(paletteToggle).toHaveAttribute('aria-pressed', 'false')
    await paletteToggle.click()
    await expect(page.getByLabel('节点面板')).toBeVisible()
    await expect(page.getByTestId('workflow-editor-root')).toBeVisible()
    await paletteToggle.click()
    await expect(page.getByLabel('节点面板')).toHaveCount(0)

    // 帮助面板：默认可能收起，展开后切换示例 Pipeline / 变量参考
    const expandHelp = page.getByRole('button', { name: '展开 Help 面板' })
    if ((await expandHelp.count()) > 0) await expandHelp.first().click()
    await expect(page.getByRole('tab', { name: /示例 Pipeline/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /变量参考/ })).toBeVisible()
    await page.getByRole('tab', { name: /变量参考/ }).click()
    await expect(page.locator('[data-slot="tabs-content"]').filter({ hasText: /变量/ })).toBeVisible()

    // 重新展开 YAML：草稿保留、无模式切换；编辑任务名后实时写回 YAML 草稿
    await page.getByRole('button', { name: 'YAML 编辑器', exact: true }).click()
    await expect(page.locator('.cm-editor')).toBeVisible()
    await expect(page.getByLabel('节点面板')).toHaveCount(0)
    await page.locator('.react-flow__node[data-id="__task__prepare.install-deps"]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel('名称').fill('install-deps-live')
    await page.getByRole('button', { name: '确认' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.locator('.cm-content')).toContainText('install-deps-live')
    await expect(page.getByText('未保存', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()

    // 折叠再展开 YAML 面板：未保存草稿不丢、不弹“退出编辑模式”确认（页面始终直接编辑）
    await page.getByRole('button', { name: /隐藏 YAML/ }).click()
    await expect(page.locator('.cm-editor')).toHaveCount(0)
    await expect(page.locator('[role="alertdialog"]')).toHaveCount(0)
    await expect(page.getByText('未保存', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'YAML 编辑器', exact: true }).click()
    await expect(page.locator('.cm-content')).toContainText('install-deps-live')
    await expect(page.getByText('未保存', { exact: true })).toBeVisible()

    // v16 实时渲染：在 YAML 中替换为合法新流水线 → 画布立即渲染新节点，标题跟随更新
    await page.locator('.cm-content').click()
    await page.keyboard.press('Control+A')
    await page.keyboard.insertText(
      'name: e2e-live-render\npipelines:\n  - name: demo\n    tasks:\n      - name: live-task\n        command: echo live\n',
    )
    await expect(page.locator('h1')).toContainText('e2e-live-render')
    const liveNode = page.locator('.react-flow__node[data-id="__task__demo.live-task"]')
    await expect(liveNode).toBeVisible()
    await expect(liveNode).toContainText('live-task')
    await expect(page.getByText('YAML 校验通过')).toBeVisible()
    await expect(page.getByText('未保存', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()

    // 非法 YAML：画布保留上一次有效版本 + 错误横幅，标题校验状态失败
    await page.keyboard.press('Control+A')
    await page.keyboard.insertText('name: broken\n  bad: [')
    await expect(page.getByText('YAML 校验失败')).toBeVisible()
    await expect(page.getByText('当前 YAML 非法，画布展示的是上一次有效版本')).toBeVisible()
    await expect(liveNode).toBeVisible()
    await expect(page.locator('.react-flow__node[data-id="__task__demo.live-task"]')).toBeVisible()

    // 全程没有编辑/查看模式按钮：改动只在草稿中，测试结束不写回真实种子流水线
    await expect(page.getByRole('button', { name: '编辑模式', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看模式', exact: true })).toHaveCount(0)
  })
})
