import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import TaskPpsLogo from '@/components/TaskPpsLogo'

/**
 * 品牌字标测试（v12 2026-12-23）
 *
 * 为什么锁 path 的 d：字标是纯 SVG 资产，没有行为逻辑；锁定 B1 Step 的几何路径与笔画，
 * 避免后续改动无意退回旧的 T 字标，或重新带入已被用户否定的节点圆点。
 */
describe('TaskPpsLogo', () => {
  it('渲染 B1 Step 路径并保留可访问名称', () => {
    render(<TaskPpsLogo size={24} />)
    const svg = screen.getByRole('img', { name: 'Taskpps' })
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24')
    const path = svg.querySelector('path')
    expect(path).toHaveAttribute('d', 'M5.6 17H12V7H18.4')
    expect(path).toHaveAttribute('stroke-width', '4.8')
    expect(svg.querySelector('circle')).toBeNull()
  })
})
