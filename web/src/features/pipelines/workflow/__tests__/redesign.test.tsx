import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { renderWithProviders } from '@/test/render';
import type { PipelineDetail } from '@/types';
import { renderWithProvider } from './test-utils';
import EditorTaskNode from '../nodes/EditorTaskNode';
import EditorPostChildNode from '../nodes/EditorPostChildNode';
import EditorStartEndNode from '../nodes/EditorStartEndNode';
import WorkflowEditor, { getCanvasFitOptions, miniMapColor } from '../WorkflowEditor';
import { pickReadOnlyNodeChanges } from '../workflowNodeChanges';

/**
 * 第二轮视觉重设计契约测试（v9 2026-12）
 *
 * 为什么新增：
 * - 独立 critique W1–W6 对画布提出可验证的硬门槛：节点标题/命令渲染可读（更大字号 + 紧凑布局 +
 *   fitView 可读下限）、MiniMap 主题化且不再是白块/空框、Controls 与 MiniMap 分居右下/左下、
 *   画布工具条为浮层而非通栏、静态结构色收敛为「中性 + 单一墨蓝强调」；
 * - 这些约束此前没有测试覆盖，容易在后续样式调整中回退。本文件只断言「可验证的结构/数据契约」，
 *   不绑定具体像素值或某一版 Tailwind 工具类组合。
 */

function simplePipeline(): PipelineDetail {
  return {
    name: 'redesign-test',
    pipelines: [
      {
        name: 'build',
        depends_on: [],
        tasks: [{ name: 'compile', command: 'echo build', env: {}, retry: 0, depends_on: [] }],
      },
    ],
  };
}

function nodeOf(partial: Partial<Node> & { type: string; data?: Record<string, unknown> }): Node {
  return {
    id: partial.id ?? 'n',
    position: { x: 0, y: 0 },
    ...partial,
  } as Node;
}

describe('节点卡片 — 可读性与墨线语言', () => {
  it('Task 卡片显示类型图标 + 13px 标题 + 12px 命令摘要，完整命令在 title 中可读', () => {
    const longCommand = 'mkdir -p dist && echo "long command for tooltip"';
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: { name: 'install-dependencies', command: longCommand, env: {}, retry: 0, depends_on: [] },
          taskType: 'command',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(root).toHaveAttribute('data-node-kind', 'task');
    // v13 (2026-12-21，n8n 式瓦片): 标题位于瓦片下方，14px/600（text-[14px]）；摘要 12px（text-xs）
    // v23 (2026-12-22，用户反馈丑): 画布为整宽后名称/摘要提升到 16px/13px，屏幕约 13.5px/11px（接近 n8n）
    const title = screen.getByText('install-dependencies');
    expect(title).toHaveClass('text-[16px]');
    // 命令：保留完整文本（不再 slice(0,20)），CSS ellipsis 截断 + title 提供全文
    const command = screen.getByText(longCommand);
    expect(command).toHaveAttribute('title', longCommand);
    // v13 (2026-12-21): n8n 参考的节点副标题使用正文字体（Geist/Inter），命令摘要不再用 mono 字体；
    // 完整命令仍通过 title 提供
    expect(command).toHaveClass('text-[13px]');
    // v10: 节点卡片去掉类型文字徽章，只保留 14px 墨线图标（title 带「CMD · Shell 命令」中文说明）
    expect(root.querySelector('svg')).not.toBeNull();
    expect(root.querySelector('[title="CMD · Shell 命令"]')).not.toBeNull();
    // 静态结构不再用彩虹描边（旧：border-success / border-dashed）
    expect(root.className).not.toContain('border-success');
    expect(root.className).not.toContain('border-dashed');
    expect(root.className).not.toContain('border-destructive');
  });

  it('含 when 条件的 Task 独立成行，不再挤在固定高度里溢出', () => {
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'unit-test',
            command: 'echo test',
            when: '${env.APP_ENV} != "production"',
            env: {},
            retry: 0,
            depends_on: [],
          },
          taskType: 'command',
        }}
      />,
    );
    expect(screen.getByText('${env.APP_ENV} != "production"')).toBeInTheDocument();
    // v10 (2026-12): 条件标签降为小写中性文本（与 YAML 字段一致，不做彩色/大写徽章）
    expect(screen.getByText('when')).toBeInTheDocument();
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    // when 行使用中性墨色（不再用 warning 琥珀色作为静态条件装饰）
    expect(root.className).not.toContain('border-warning');
    expect(root.innerHTML).not.toContain('text-warning');
  });

  it('Post 子容器用中性卡片 + 中文触发时机标签表达变体，不再整卡红/绿', () => {
    const { container } = renderWithProvider(
      <EditorPostChildNode
        data={{
          task: { name: 'alert', command: 'echo fail', env: {}, retry: 0, depends_on: [] },
          taskType: 'command',
          postVariant: 'on_fail',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(root).toHaveAttribute('data-node-kind', 'post-child');
    expect(root).toHaveAttribute('data-variant', 'on_fail');
    expect(root.className).not.toContain('border-l');
    // v13: 白色瓦片是 bg-card 的视觉主体（root 本身透明，承载标签与端口）
    expect(root.querySelector('.bg-card')).not.toBeNull();
    expect(screen.getByText('失败时')).toBeInTheDocument();
    expect(screen.getByText('alert')).toBeInTheDocument();
  });

  it('Start/End 使用 n8n 卡片：START 为 trigger 左大圆角，END 中性方卡，不再用 success 绿', () => {
    const start = renderWithProvider(<EditorStartEndNode data={{ variant: 'start' }} />);
    const startRoot = start.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(startRoot).toHaveAttribute('data-node-kind', 'start-end');
    expect(startRoot.className).not.toContain('border-edge');
    // v21 (2026-12-22，用户反馈组件丑要求抄 n8n): 去掉自创 6px 蓝点与 20px 大圆角，
    // 改为 n8n trigger 节点形状（左 36px 大圆角 + 右 8px）
    expect(startRoot.querySelector('[data-node-card="true"] span[aria-hidden="true"]')).toBeNull();
    const startCard = startRoot.querySelector('[data-node-card="true"]') as HTMLElement;
    expect(startCard).toHaveClass('rounded-l-[36px]');
    expect(startCard).toHaveClass('rounded-r-[8px]');
    expect(startRoot.textContent).toContain('START');
    start.unmount();

    const end = renderWithProvider(<EditorStartEndNode data={{ variant: 'end' }} />);
    const endRoot = end.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    const endCard = endRoot.querySelector('[data-node-card="true"]') as HTMLElement;
    expect(endCard).toHaveClass('rounded-[8px]');
    expect(endRoot.textContent).toContain('END');
    end.unmount();
  });
});

describe('fitView 可读下限与只读维度回写', () => {
  it('典型 2–3 组流程 fit 后不低于可读下限；大图才放宽下限', () => {
    const typical = getCanvasFitOptions(13);
    // v10: 典型流程 minZoom 0.9（紧凑布局下 1440×900 fit 可达 1.0 倍）
    // v13 (2026-12-21): LTR + 图标瓦片后的可读缩放下限（见 getCanvasFitOptions 注释）
    // v19 (2026-12-22): 节点加宽到 104 后 1440 fit≈0.66、1280 fit≈0.58，下限 0.7→0.58 避免裁切
    // v21 (2026-12-22): 节点按 n8n 96×96 + START/END 96 后 1440 fit≈0.61、1280 fit≈0.54，下限 0.58→0.52
    expect(typical).toMatchObject({ padding: 0.05, maxZoom: 1.15, minZoom: 0.52, includeHiddenNodes: false });
    expect(getCanvasFitOptions(20).minZoom).toBe(0.5);
    const huge = getCanvasFitOptions(60);
    expect(huge.minZoom).toBe(0.12);
    expect(huge.padding).toBe(0.04);
  });

  it('只读模式只放行 dimensions/select 被动变化，拒绝 position/remove 等内容变更', () => {
    const changes = [
      { type: 'dimensions', id: 'a', dimensions: { width: 100, height: 40 } },
      { type: 'position', id: 'a', position: { x: 1, y: 2 } },
      { type: 'select', id: 'a', selected: true },
      { type: 'remove', id: 'a' },
    ] as Array<{ type: string }>;
    expect(pickReadOnlyNodeChanges(changes).map((c) => c.type)).toEqual(['dimensions', 'select']);
    // 不修改输入数组
    expect(changes).toHaveLength(4);
  });
});

describe('MiniMap 主题化与布局位置', () => {
  it('节点着色只使用墨色层级与唯一强调色，不再输出 success/destructive 色', () => {
    expect(miniMapColor(nodeOf({ id: 't', type: 'editorTask', selected: true }))).toBe('var(--wf-minimap-accent)');
    expect(miniMapColor(nodeOf({ id: 't', type: 'editorTask' }))).toBe('var(--wf-minimap-task)');
    expect(miniMapColor(nodeOf({ id: 'p', type: 'editorPipeline' }))).toBe('var(--wf-minimap-pipeline)');
    expect(miniMapColor(nodeOf({ id: 's', type: 'editorSubPipeline' }))).toBe('var(--wf-minimap-container)');
    expect(miniMapColor(nodeOf({ id: 's2', type: 'editorStartEnd', data: { variant: 'start' } }))).toBe(
      'var(--wf-minimap-accent)',
    );
    const postChild = miniMapColor(nodeOf({ id: 'pc', type: 'editorPostChild', data: { postVariant: 'on_fail' } }));
    expect(postChild).toBe('var(--wf-minimap-task)');
    for (const type of ['editorTask', 'editorPipeline', 'editorSubPipeline', 'editorPostChild', 'editorStartEnd']) {
      const color = miniMapColor(nodeOf({ id: type, type, data: { variant: 'end' } }));
      expect(color).not.toContain('success');
      expect(color).not.toContain('destructive');
    }
  });

  it('查看模式渲染主题化 MiniMap（背景/mask 走 CSS 变量），Controls 与缩放读数就位', async () => {
    const { container } = renderWithProviders(
      <WorkflowEditor
        pipeline={simplePipeline()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // 根因修复 1：不再依赖 React Flow 默认 #fff 背景，显式传入主题变量
    const minimap = container.querySelector('.react-flow__minimap');
    expect(minimap).not.toBeNull();
    const minimapStyle = minimap!.getAttribute('style') || '';
    expect(minimapStyle).toContain('--xy-minimap-background-color-props: var(--wf-minimap-bg)');
    expect(minimapStyle).toContain('--xy-minimap-mask-background-color-props: var(--wf-minimap-mask)');
    expect(minimapStyle).toContain('--xy-minimap-mask-stroke-color-props: var(--wf-minimap-mask-stroke)');

    // 画布根挂载主题作用域，React Flow 覆盖只影响 workflow 内部
    expect(container.querySelector('[data-testid="workflow-editor-root"]')).toHaveClass('workflow-canvas');

    // 放大/缩小/适应控件存在（右下），缩放百分比读数存在
    expect(container.querySelector('.react-flow__controls')).not.toBeNull();
    const zoomReadout = container.querySelector('[aria-label^="当前缩放"]');
    expect(zoomReadout).not.toBeNull();
    expect(zoomReadout!.textContent).toMatch(/^\d+%$/);

    // 画布工具条是浮层（absolute），不再占用通栏高度
    const toolbar = container.querySelector('[data-testid="workflow-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar!.className).toContain('absolute');
    expect(screen.getByRole('button', { name: '适应窗口' })).toBeInTheDocument();
  });

  it('空图时不渲染空的 MiniMap 框', async () => {
    const { container } = renderWithProviders(
      <WorkflowEditor
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });
    expect(container.querySelector('.react-flow__minimap')).toBeNull();
  });
});
