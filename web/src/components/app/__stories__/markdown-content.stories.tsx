import type { Meta, StoryObj } from '@storybook/react-vite'
import { MarkdownContent } from '@/components/app/markdown-content'

const markdownSample = `## 运行摘要

本次运行共 **4 个任务**，其中 3 个成功、1 个失败。

- 构建镜像：成功
- 单元测试：失败（3 个用例未通过）
- 代码检查：成功
- 发布预发：已跳过

### 失败原因

\`\`\`text
AssertionError: expected 200 to equal 201
  at packages/api/src/runs.test.ts:42
\`\`\`

> 修复失败用例后，可在运行详情页点击“重新运行”。

| 任务 | 耗时 |
| --- | --- |
| 构建镜像 | 1 分 22 秒 |
| 单元测试 | 52 秒 |

更多说明见 [流水线文档](https://example.com/docs)。`

const htmlSample = `<h3>运行结果</h3><p>本次运行在 <strong>2 分 14 秒</strong>内完成，产物已上传到预发环境。</p><ul><li>镜像：taskpps/api:2026.12.16</li><li>制品：taskpps-web-0.1.0.tar.gz</li></ul>`

/**
 * MarkdownContent 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 展示 Markdown（标题、列表、代码块、引用、表格、链接）与清洗后的 HTML 两种格式；
 * - 示例内容为静态演示文本，不请求任何接口；实际清洗规则在 src/lib/markdown.ts 统一维护。
 */
const meta = {
  title: 'App/MarkdownContent 富文本内容',
  component: MarkdownContent,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Markdown / 可信 HTML 内容展示：Markdown 经 marked 解析后与 HTML 一样走白名单清洗（标签、属性、链接协议），再以 `.prose` 语义 token 渲染，浅深主题自动适配。`content` 为空时返回 `emptyText`（未传则返回 null）。',
      },
    },
  },
  argTypes: {
    content: { control: 'text', description: 'Markdown 或 HTML 文本' },
    format: {
      control: 'select',
      options: ['markdown', 'html'],
      description: '内容格式',
    },
    emptyText: { control: 'text', description: '空内容占位文案' },
  },
  args: {
    content: markdownSample,
    format: 'markdown',
    emptyText: '暂无说明',
  },
} satisfies Meta<typeof MarkdownContent>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'Markdown 内容',
  render: (args) => (
    <div className="max-w-2xl rounded-xl border border-border bg-card p-4">
      <MarkdownContent {...args} />
    </div>
  ),
}

export const HtmlFormat: Story = {
  name: 'HTML 内容（清洗后渲染）',
  args: {
    format: 'html',
    content: htmlSample,
  },
  render: (args) => (
    <div className="max-w-2xl rounded-xl border border-border bg-card p-4">
      <MarkdownContent {...args} />
    </div>
  ),
}

export const Empty: Story = {
  name: '空内容',
  args: {
    content: null,
    emptyText: '暂无运行说明',
  },
  render: (args) => (
    <div className="max-w-2xl rounded-xl border border-border bg-card p-4">
      <MarkdownContent {...args} />
    </div>
  ),
}
