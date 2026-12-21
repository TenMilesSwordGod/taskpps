import { useMemo } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import exampleYamlText from './examplePipeline.yaml?raw'

interface VariableTooltip {
  pattern: string
  description: string
  example: string
}

const VARIABLE_TOOLTIPS: VariableTooltip[] = [
  {
    pattern: 'env.',
    description: '环境变量引用',
    example: '${env.CI_BRANCH} → main',
  },
  {
    pattern: 'credential:',
    description: '凭证引用',
    example: '${credential:docker-registry}',
  },
  {
    pattern: 'params.',
    description: '参数引用（触发运行时用户传入）',
    example: '${params.VERSION_TAG} → v2.0.0',
  },
  {
    pattern: 'task.',
    description: '上游任务输出',
    example: '${task.compile.output}',
  },
  {
    pattern: 'artifact:',
    description: '制品路径引用',
    example: '${artifact:dist/myapp.tar.gz}',
  },
  {
    pattern: 'agent:',
    description: 'Agent 属性引用',
    example: '${agent:builder.host} → 10.98.1.100',
  },
  {
    pattern: 'PIPELINE_ID',
    description: '当前 Pipeline 运行 ID',
    example: '12345',
  },
  {
    pattern: 'JOB_ID',
    description: '当前 Job 运行 ID',
    example: '67890',
  },
  {
    pattern: 'STEP_ID',
    description: '当前 Step 运行 ID',
    example: '11111',
  },
  {
    pattern: 'WORKSPACE',
    description: '工作目录路径',
    example: '/workspace/myapp',
  },
]

function findTooltip(varExp: string): VariableTooltip | undefined {
  return VARIABLE_TOOLTIPS.find((vt) => varExp.includes(vt.pattern))
}

/**
 * v8 (2026-12): YAML 关键词着色映射改用语义 token。
 * 为什么不再用 terminal 深色代码块：v4 的黑色终端锚点在浅色 Card 里过重，且与 shadcn 官方
 * 文档的代码块语言不一致；改为 muted/50 代码表面后，浅/深主题都只依赖 foreground/primary/success/info，
 * 结构字段保留 primary 强调，其余字段回到前景色，避免四色彩虹语法。
 */
const YAML_KEYWORD_CLASSES: Record<string, string> = {
  'version:': 'text-primary font-medium',
  'name:': 'text-primary font-medium',
  'pipelines:': 'text-primary font-medium',
  'stages:': 'text-primary font-medium',
  'params:': 'text-primary font-medium',
  'env:': 'text-primary font-medium',
  'tasks:': 'text-primary font-medium',
  'config:': 'text-foreground font-medium',
  'depends_on:': 'text-foreground',
  ' - name:': 'text-primary',
  'command:': 'text-foreground',
  'commands:': 'text-foreground',
  'invoke:': 'text-foreground',
  'steps:': 'text-foreground',
  'git:': 'text-foreground',
  'nexus:': 'text-foreground',
  'ssh:': 'text-foreground',
  'step:': 'text-foreground',
  'when:': 'text-foreground',
  'timeout:': 'text-foreground',
  'retry:': 'text-foreground',
  'on_failure:': 'text-foreground',
  'host:': 'text-primary',
  'credential:': 'text-primary',
  'agent:': 'text-primary',
  'cwd:': 'text-foreground',
  'type:': 'text-foreground',
  'label:': 'text-foreground',
  'default:': 'text-foreground',
  'options:': 'text-foreground',
  'execution_strategy:': 'text-foreground',
  'max_parallel:': 'text-foreground',
}

/** 字符串值着色（语义 success） */
const STRING_VALUE_RE = /^\s*".*"\s*$/

/** 数字值着色（语义 info，浅深主题都能与 muted 底区分） */
const NUMBER_VALUE_RE = /^\s*\d+\s*$/

/** 检测是否是注释行 */
function isCommentLine(line: string): boolean {
  return /^\s*#/.test(line)
}

/** 检测行是否包含 ${...} 变量 */
function hasVariableRef(line: string): boolean {
  return /\$\{[^}]+\}/.test(line)
}

/** 获取行的 CSS 类名 */
function getLineClass(line: string): string {
  if (isCommentLine(line)) return 'text-muted-foreground italic'

  const trimmed = line.trimStart()

  for (const [keyword, cls] of Object.entries(YAML_KEYWORD_CLASSES)) {
    if (trimmed.startsWith(keyword)) return cls
  }

  // 处理值颜色
  if (STRING_VALUE_RE.test(trimmed)) return 'text-success'
  if (NUMBER_VALUE_RE.test(trimmed)) return 'text-info'

  return 'text-foreground'
}

/** 将一行中包含 ${...} 的变量用 Tooltip 包裹 */
function renderLine(line: string, lineIndex: number): React.ReactNode {
  if (!hasVariableRef(line)) {
    const cls = getLineClass(line)
    return <span key={lineIndex} className={cls}>{line}{'\n'}</span>
  }

  const parts: React.ReactNode[] = []
  const re = /\$\{[^}]+\}/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let varIdx = 0

  while ((match = re.exec(line)) !== null) {
    const before = line.substring(lastIndex, match.index)
    if (before) {
      parts.push(
        <span key={`${lineIndex}-t-${varIdx}`}>{before}</span>,
      )
    }

    const varExp = match[0]
    const tooltip = findTooltip(varExp)
    const title = tooltip ? (
      <div className="flex flex-col gap-0.5 text-xs leading-relaxed">
        <strong>{varExp}</strong>
        <div>类型：{tooltip.description}</div>
        <div>示例：<code className="font-mono text-[11px]">{tooltip.example}</code></div>
      </div>
    ) : varExp

    parts.push(
      <Tooltip key={`${lineIndex}-v-${varIdx}`}>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="var-ref cursor-help rounded-sm bg-link/10 px-0.5 text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
          {varExp}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs">
          {title}
        </TooltipContent>
      </Tooltip>,
    )

    lastIndex = re.lastIndex
    varIdx++
  }

  const after = line.substring(lastIndex)
  if (after) {
    parts.push(
      <span key={`${lineIndex}-t-${varIdx}`}>{after}</span>,
    )
  }

  parts.push('\n')

  return <span key={lineIndex}>{parts}</span>
}

export default function ExamplePipelineView() {
  const lines = useMemo(() => exampleYamlText.split('\n'), [])

  return (
    <div data-testid="example-pipeline-content" className="min-w-0">
      {/* v8 (2026-12): 代码块改为官方 muted/50 表面 + 标准边框（不再使用深色 terminal 锚点），
          320px 侧栏内允许折行并保留缩进，避免示例 YAML 必须横向滚动 */}
      <pre className="m-0 select-text rounded-xl border border-border/60 bg-secondary/40 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
        {lines.map((line, i) => renderLine(line, i))}
      </pre>
    </div>
  )
}
