import { useMemo } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface VariableDef {
  name: string
  type: string
  description: string
  example: string
}

const BUILTIN_VARIABLES: VariableDef[] = [
  {
    name: '${env.XXX}',
    type: '环境变量',
    description: '引用环境变量，XXX 为变量名',
    example: '${env.CI_BRANCH} → main',
  },
  {
    name: '${credential:name}',
    type: '凭证',
    description: '引用凭证，name 为凭证名称',
    example: '${credential:docker-registry}',
  },
  {
    name: '${task.<name>.output}',
    type: '任务输出',
    description: '引用上游任务输出',
    example: '${task.compile.output}',
  },
  {
    name: '${params.XXX}',
    type: '参数',
    description: '引用 pipeline 参数（触发运行时传入）',
    example: '${params.VERSION_TAG}',
  },
  {
    name: '${artifact:path}',
    type: '制品',
    description: '引用制品路径',
    example: '${artifact:dist/myapp.tar.gz}',
  },
  {
    name: '${PIPELINE_ID}',
    type: '内置变量',
    description: '当前 Pipeline 运行 ID',
    example: '12345',
  },
  {
    name: '${JOB_ID}',
    type: '内置变量',
    description: '当前 Job 运行 ID',
    example: '67890',
  },
  {
    name: '${STEP_ID}',
    type: '内置变量',
    description: '当前 Step 运行 ID',
    example: '11111',
  },
  {
    name: '${WORKSPACE}',
    type: '内置变量',
    description: '工作目录路径',
    example: '/workspace/myapp',
  },
  {
    name: '${agent:<name>.host}',
    type: 'Agent 属性',
    description: '引用 Agent 的主机地址',
    example: '${agent:builder.host} → 10.98.1.100',
  },
  {
    name: '${agent:<name>.port}',
    type: 'Agent 属性',
    description: '引用 Agent 的端口号',
    example: '${agent:builder.port} → 22',
  },
]

/**
 * v2 (2026-12): 从 AntD Table + Typography.Text 迁移到 DataTable + shadcn Badge/Tooltip。
 * 为什么用 DataTable：它是项目统一的表格封装（原生 table 语义 + 横向滚动 + 边框）；
 * 名称列保留悬浮提示，补 tabIndex 让键盘用户也能触发 Radix Tooltip。
 *
 * v8 (2026-12，回到 shadcn 官方侧栏语言)：
 * - 为什么从 4 列表格改成列表：帮助侧栏只有 320px，名称/类型/说明/示例四列必然横向滚动或挤压；
 *   shadcn 侧边栏里更合适的是「变量名 + 类型 Badge + 说明 + 示例」的纵向条目（divide-y 分隔），
 *   一次能读到完整说明，同时保留变量名的 Tooltip 与键盘可聚焦；
 * - 数据仍是同一份 BUILTIN_VARIABLES（真实内置变量清单），不增删条目；testid 与变量文本不变。
 */
export default function VariableReference() {
  const dataSource = useMemo(() => BUILTIN_VARIABLES, [])

  return (
    <div data-testid="variable-reference-content" className="flex flex-col gap-3">
      <p className="text-xs leading-relaxed text-muted-foreground">
        以下变量可在 Pipeline YAML 中通过{' '}
        <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
          {'${name}'}
        </code>{' '}
        语法引用：
      </p>
      <ul aria-label="内置变量参考" className="flex flex-col divide-y divide-border/60">
        {dataSource.map((row) => (
          <li key={row.name} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <code
                    tabIndex={0}
                    className="inline-block max-w-full cursor-help truncate rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground"
                  >
                    {row.name}
                  </code>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs break-all">{row.name}</TooltipContent>
              </Tooltip>
              <span className="shrink-0 text-[11px] text-muted-foreground">{row.type}</span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{row.description}</p>
            <code
              className="truncate font-mono text-xs text-muted-foreground"
              title={row.example}
            >
              {row.example}
            </code>
          </li>
        ))}
      </ul>
    </div>
  )
}
