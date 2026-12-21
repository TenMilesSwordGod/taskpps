import type { Meta, StoryObj } from '@storybook/react-vite'
import { PlayIcon, SettingsIcon } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'

/**
 * PageHeader 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 统一页面标题区：面包屑、h1 标题、描述与右侧操作区；窄屏下自动换行不挤压按钮；
 * - 示例覆盖列表页（带主操作按钮）与详情页（带面包屑）两种典型用法。
 */
const meta = {
  title: 'App/PageHeader 页面标题区',
  component: PageHeader,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '页面顶部标题区。输出语义化 `h1`，支持 `description`、`actions` 与 `breadcrumb`；操作区使用 `flex-wrap`，窄屏下换行而不是挤压标题。',
      },
    },
  },
  argTypes: {
    title: { control: 'text', description: '页面标题' },
    description: { control: 'text', description: '页面描述' },
    actions: { control: false, description: '右侧操作区' },
    breadcrumb: { control: false, description: '标题上方的面包屑' },
  },
  args: {
    title: '流水线',
    description: '查看和管理流水线的运行状态、触发方式与执行历史。',
  },
} satisfies Meta<typeof PageHeader>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: (args) => (
    <div className="max-w-3xl">
      <PageHeader {...args} />
    </div>
  ),
}

export const WithActions: Story = {
  name: '带操作按钮',
  render: (args) => (
    <div className="max-w-3xl">
      <PageHeader
        {...args}
        actions={
          <>
            <Button variant="outline">
              <SettingsIcon data-icon="inline-start" />
              触发设置
            </Button>
            <Button>
              <PlayIcon data-icon="inline-start" />
              新建流水线
            </Button>
          </>
        }
      />
    </div>
  ),
}

export const WithBreadcrumb: Story = {
  name: '带面包屑（详情页）',
  args: {
    title: 'nightly-build',
    description: '每日凌晨 2 点构建并发布到预发环境。',
  },
  render: (args) => (
    <div className="max-w-3xl">
      <PageHeader
        {...args}
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="#breadcrumb">工作台</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink href="#breadcrumb">流水线</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>nightly-build</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        actions={
          <Button>
            <PlayIcon data-icon="inline-start" />
            立即运行
          </Button>
        }
      />
    </div>
  ),
}
