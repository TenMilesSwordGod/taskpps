import type { Meta, StoryObj } from '@storybook/react-vite'
import { Plus, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/app/status-badge'
import { SegmentedControl } from '@/components/app/segmented-control'
import { SearchField } from '@/components/app/search-field'
import { useState } from 'react'

/**
 * v10 设计系统组件走查（2026-12-18）
 *
 * 为什么增加：
 * - 用户要求“样式好好研究下组件”；把本轮的核心配方集中到一页 Storybook，
 *   设计师/工程师可以直接比较胶囊按钮、Apple 分段控件、填充输入、搜索胶囊、点+文字状态、安静卡片；
 * - 只展示真实 token 与共享组件，不复制业务样式；深浅主题可用 Storybook 工具栏切换。
 */
const meta = {
  title: 'Design System/v10 Apple × Vercel/Linear',
  parameters: {
    docs: {
      description: {
        component:
          'v10 公共组件速查：Inverted 黑白胶囊按钮、Apple 分段控件、搜索胶囊、填充式输入、点+文字状态、安静卡片。强调色只用于 link/focus/selected（Apple system blue）。',
      },
    },
  },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

function Showcase() {
  const [view, setView] = useState('recent')
  const [query, setQuery] = useState('')
  return (
    <div className="flex max-w-3xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button><Plus data-icon="inline-start" />新建</Button>
        <Button variant="outline"><RotateCw data-icon="inline-start" />刷新</Button>
        <Button variant="secondary">次要操作</Button>
        <Button variant="ghost">幽灵</Button>
        <Button variant="destructive">删除</Button>
        <Button variant="link">查看全部</Button>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <SegmentedControl
          aria-label="示例视图"
          value={view}
          onValueChange={setView}
          options={[
            { value: 'daily', label: '近日' },
            { value: 'recent', label: '近十五次' },
          ]}
        />
        <SearchField value={query} onValueChange={setQuery} placeholder="搜索名称或文件" />
      </div>
      <div className="flex max-w-sm flex-col gap-3">
        <label htmlFor="v10-input" className="text-[13px] font-medium">流水线名称</label>
        <Input id="v10-input" placeholder="例如 deploy/prod" />
      </div>
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <StatusBadge status="success" />
        <StatusBadge status="failed" />
        <StatusBadge status="running" />
        <StatusBadge status="partial" />
        <StatusBadge status="cancelled" />
        <StatusBadge status="success" pill />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>安静卡片</CardTitle>
          <CardDescription>22px 圆角、hairline 边框、几乎无阴影；底部无灰底。</CardDescription>
        </CardHeader>
        <CardContent className="text-[14px] text-muted-foreground">
          结构靠留白、对齐与字重层级，而不是线框和彩色底。
        </CardContent>
        <CardFooter className="gap-2">
          <Button variant="outline" size="sm">取消</Button>
          <Button size="sm">确认</Button>
        </CardFooter>
      </Card>
    </div>
  )
}

export const Overview: Story = {
  name: '组件速查',
  render: () => <Showcase />,
}
