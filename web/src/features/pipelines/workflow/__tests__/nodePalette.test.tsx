import { describe, it, expect } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders, userEvent } from '@/test/render';
import NodePalette from '../NodePalette';

/**
 * NodePalette 迁移后交互测试（v8 2026-12）
 *
 * 为什么新增：
 * - 迁移把旧 Collapse/Input 替换为 shadcn Accordion + InputGroup，
 *   需要验证默认全部展开、折叠/展开、搜索/清空与拖拽协议未被破坏；
 * - 同时验证分类标题与卡片文案可被语义角色定位，避免样式迁移影响可访问性。
 */
describe('NodePalette — 折叠分类与搜索', () => {
  it('默认展开四个分类并渲染全部节点卡片', () => {
    renderWithProviders(<NodePalette />);

    expect(screen.getByText('节点面板')).toBeInTheDocument();
    for (const category of ['流程控制', '容器', '基础任务', 'Post 处理']) {
      expect(screen.getByText(category)).toBeInTheDocument();
    }
    for (const card of ['Start', 'End', 'SubPipeline', 'Task', 'Post 父容器', 'CMD', 'STEP', 'PLUGIN', 'INVOKE', '失败后', '成功后', '始终']) {
      expect(screen.getByText(card)).toBeInTheDocument();
    }
  });

  it('点击分类标题可折叠/展开该分类卡片', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NodePalette />);

    expect(screen.getByText('SubPipeline')).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: /容器/ });
    await user.click(trigger);

    await waitFor(() => {
      expect(screen.queryByText('SubPipeline')).not.toBeInTheDocument();
    });
    // 其他分类不受影响
    expect(screen.getByText('CMD')).toBeInTheDocument();

    await user.click(trigger);
    await waitFor(() => {
      expect(screen.getByText('SubPipeline')).toBeInTheDocument();
    });
  });

  it('搜索过滤卡片，清空按钮恢复全部卡片', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NodePalette />);

    const searchInput = screen.getByPlaceholderText('搜索节点...');
    await user.type(searchInput, 'CMD');
    expect(screen.queryByText('SubPipeline')).not.toBeInTheDocument();
    expect(screen.getByText('CMD')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(searchInput).toHaveValue('');
    expect(screen.getByText('SubPipeline')).toBeInTheDocument();
  });

  it('搜索无匹配时列表为空且不崩溃', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NodePalette />);

    await user.type(screen.getByPlaceholderText('搜索节点...'), '不存在的节点');
    expect(screen.queryByText('SubPipeline')).not.toBeInTheDocument();
    expect(screen.queryByText('CMD')).not.toBeInTheDocument();
    // 分类标题仍在，方便用户调整搜索词
    expect(screen.getByText('容器')).toBeInTheDocument();
  });

  it('v9: 搜索无匹配时给出空态提示与可尝试的关键字，并保留拖拽提示', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NodePalette />);

    expect(screen.getByText('拖拽到画布或容器内添加')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('搜索节点...'), '不存在的节点');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('没有匹配「不存在的节点」的节点');
    expect(status).toHaveTextContent('CMD、SubPipeline 或 失败后');
  });
});

describe('NodePalette — 搜索框宽度（v15 组件实测回归）', () => {
  it('节点面板搜索框不再带默认 sm:w-72 溢出容器，清空按钮保持在面板内', () => {
    renderWithProviders(<NodePalette />);
    const group = document.querySelector('aside[aria-label="节点面板"] [data-slot="input-group"]') as HTMLElement;
    expect(group).not.toBeNull();
    expect(group).toHaveClass('w-full');
    expect(group.className).not.toContain('sm:w-72');
  });
});

describe('NodePalette — 拖拽数据协议', () => {
  it('Start 卡片拖拽写入 startEnd 类型', () => {
    renderWithProviders(<NodePalette />);
    const draggable = screen.getByText('Start').closest('[draggable="true"]');
    expect(draggable).not.toBeNull();
    const dt = new DataTransfer();
    fireEvent.dragStart(draggable!, { dataTransfer: dt });
    expect(dt.getData('application/reactflow-type')).toBe('startEnd');
    expect(dt.getData('application/reactflow-node-type')).toBe('startend');
    expect(dt.getData('application/reactflow-label')).toBe('Start');
  });

  it('Post 子容器卡片拖拽写入 post_child_on_fail 类型', () => {
    renderWithProviders(<NodePalette />);
    const draggable = screen.getByText('失败后').closest('[draggable="true"]');
    expect(draggable).not.toBeNull();
    const dt = new DataTransfer();
    fireEvent.dragStart(draggable!, { dataTransfer: dt });
    expect(dt.getData('application/reactflow-type')).toBe('post_child');
    expect(dt.getData('application/reactflow-node-type')).toBe('post_child_on_fail');
    expect(dt.getData('application/reactflow-label')).toBe('失败后');
  });
});
