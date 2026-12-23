import { Controller, useFieldArray, useFormContext } from 'react-hook-form';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import type { TaskType, TaskYAML } from '@/types';
import CodeEditor from '@/components/CodeEditor';
import EnvEditor from '@/components/EnvEditor';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormField } from '@/components/form/form-field';
import { FormSection } from './formSection';
import { TASK_TYPE_META, taskSummary } from './nodeMeta';
import type { PropertyFormValues } from './propertyForm';

/**
 * 按任务类型渲染专属配置字段（2026-12-23，用户反馈「不能所有类型的节点都是一样」）。
 *
 * 为什么按类型拆分：YAML 中 command/commands、steps、plugin/params、invoke 是互斥的
 * 任务形态，旧面板对所有任务统一显示一个「命令」文本框，steps/plugin/invoke 节点既
 * 看不到也无法编辑真正的配置；保存还会写出被运行期忽略的 command 字段。
 * 这里把各类型字段放进同一个 RHF 表单，由 propertyForm 的 schema 做 JSON/必填校验。
 */
interface TaskConfigFieldsProps {
  taskType: TaskType;
  commandMode: 'single' | 'list';
  readOnly: boolean;
  task?: TaskYAML;
}

const SECTION_TITLES: Record<string, string> = {
  command: '命令配置',
  steps: '步骤配置',
  plugin: '插件配置',
  invoke: '调用配置',
  git: 'Git 配置',
  nexus: 'Nexus 配置',
  ssh: 'SSH 配置',
};

/** 列表项的上下移动/删除按钮组，供 steps 与 commands 共用，保持图标按钮的可访问名称 */
function ListItemActions({
  index,
  total,
  readOnly,
  itemLabel,
  onMove,
  onRemove,
  removeDisabled,
}: {
  index: number;
  total: number;
  readOnly: boolean;
  itemLabel: string;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  removeDisabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`上移${itemLabel} ${index + 1}`}
        disabled={readOnly || index === 0}
        onClick={() => onMove(index, index - 1)}
        className="text-muted-foreground"
      >
        <ChevronUpIcon aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`下移${itemLabel} ${index + 1}`}
        disabled={readOnly || index === total - 1}
        onClick={() => onMove(index, index + 1)}
        className="text-muted-foreground"
      >
        <ChevronDownIcon aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`删除${itemLabel} ${index + 1}`}
        disabled={readOnly || removeDisabled}
        onClick={() => onRemove(index)}
        className="text-muted-foreground hover:text-destructive"
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </div>
  );
}

/** commands 列表编辑器（YAML 采用 commands: [...] 时使用，避免把多条命令塞进单个命令文本） */
function CommandsField({ readOnly }: { readOnly: boolean }) {
  const { control } = useFormContext<PropertyFormValues>();
  const { fields, append, remove, move } = useFieldArray<PropertyFormValues, 'commands'>({
    control,
    name: 'commands',
  });

  return (
    <div className="flex flex-col gap-3">
      {fields.map((field, index) => (
        <section
          key={field.id}
          aria-label={`命令 ${index + 1}`}
          className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted-foreground">
              命令 {index + 1}
            </span>
            <ListItemActions
              index={index}
              total={fields.length}
              readOnly={readOnly}
              itemLabel="命令"
              onMove={move}
              onRemove={remove}
              removeDisabled={fields.length <= 1}
            />
          </div>
          <FormField
            name={`commands.${index}.value`}
            label={`命令 ${index + 1} 内容`}
            hideLabel
            render={({ field: inputField, id, invalid, describedBy }) => (
              <CodeEditor
                id={id}
                value={inputField.value ?? ''}
                onChange={inputField.onChange}
                ariaLabel={`命令 ${index + 1} 内容`}
                readOnly={readOnly}
                invalid={invalid}
                describedBy={describedBy}
              />
            )}
          />
        </section>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={readOnly}
        onClick={() => append({ value: '' })}
        className="w-full border-dashed text-muted-foreground hover:text-foreground"
      >
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        添加命令
      </Button>
    </div>
  );
}

/** 只读模式下的步骤环境变量摘要，避免 EnvEditor 在禁用场景仍可输入 */
function EnvReadOnly({ env }: { env: Record<string, string> }) {
  const entries = Object.entries(env ?? {});
  if (entries.length === 0) {
    return <p className="text-[12px] leading-5 text-muted-foreground">未设置环境变量</p>;
  }
  return (
    <pre className="overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-muted/30 px-2.5 py-2 font-mono text-[11.5px] leading-4 text-foreground">
      {entries.map(([key, value]) => `${key}=${value}`).join('\n')}
    </pre>
  );
}

/** steps 编辑器：每一步支持 run / cd / env，保持与后端 TaskStep 字段一一对应 */
function StepsField({ readOnly }: { readOnly: boolean }) {
  const { control } = useFormContext<PropertyFormValues>();
  const { fields, append, remove, move } = useFieldArray<PropertyFormValues, 'steps'>({
    control,
    name: 'steps',
  });

  return (
    <div className="flex flex-col gap-3">
      {fields.map((field, index) => (
        <section
          key={field.id}
          aria-label={`步骤 ${index + 1}`}
          className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted-foreground">
              步骤 {index + 1}
            </span>
            <ListItemActions
              index={index}
              total={fields.length}
              readOnly={readOnly}
              itemLabel="步骤"
              onMove={move}
              onRemove={remove}
              removeDisabled={fields.length <= 1}
            />
          </div>
          <FormField
            name={`steps.${index}.run`}
            label="命令"
            render={({ field: inputField, id, invalid, describedBy }) => (
              <CodeEditor
                id={id}
                value={inputField.value ?? ''}
                onChange={inputField.onChange}
                ariaLabel={`步骤 ${index + 1} 命令`}
                readOnly={readOnly}
                invalid={invalid}
                describedBy={describedBy}
              />
            )}
          />
          <FormField
            name={`steps.${index}.cd`}
            label="步骤目录"
            render={({ field: inputField, id, invalid, describedBy }) => (
              <Input
                id={id}
                name={inputField.name}
                disabled={readOnly}
                value={inputField.value ?? ''}
                onChange={inputField.onChange}
                onBlur={inputField.onBlur}
                placeholder="可选，留空继承任务工作目录"
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                className="font-mono"
              />
            )}
          />
          <Controller
            control={control}
            name={`steps.${index}.env`}
            render={({ field: envField }) =>
              readOnly ? (
                <EnvReadOnly env={envField.value ?? {}} />
              ) : (
                <EnvEditor value={envField.value ?? {}} onChange={envField.onChange} />
              )
            }
          />
        </section>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={readOnly}
        onClick={() => append({ run: '', cd: '', env: {} })}
        className="w-full border-dashed text-muted-foreground hover:text-foreground"
      >
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        新增步骤
      </Button>
    </div>
  );
}

/** JSON 字段统一封装：plugin.params / invoke.args / invoke.kwargs 共用同一校验与输入样式 */
function JsonField({
  name,
  label,
  description,
  readOnly,
}: {
  name: 'paramsJson' | 'invokeArgsJson' | 'invokeKwargsJson';
  label: string;
  description?: string;
  readOnly: boolean;
}) {
  return (
    <FormField
      name={name}
      label={label}
      description={description}
      render={({ field, id, invalid, describedBy }) => (
        <Textarea
          id={id}
          name={field.name}
          disabled={readOnly}
          rows={4}
          value={field.value ?? ''}
          onChange={field.onChange}
          onBlur={field.onBlur}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="min-h-[96px] resize-y font-mono text-xs leading-5"
        />
      )}
    />
  );
}

export default function TaskConfigFields({
  taskType,
  commandMode,
  readOnly,
  task,
}: TaskConfigFieldsProps) {
  const sectionTitle = SECTION_TITLES[taskType] ?? '任务配置';
  const meta = TASK_TYPE_META[taskType];

  return (
    <FormSection title={sectionTitle}>
      <FieldGroup className="gap-3">
        {taskType === 'command' &&
          (commandMode === 'list' ? (
            <CommandsField readOnly={readOnly} />
          ) : (
            <FormField
              name="command"
              label="命令"
              render={({ field, id, invalid, describedBy }) => (
                <CodeEditor
                  id={id}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  ariaLabel="命令"
                  readOnly={readOnly}
                  invalid={invalid}
                  describedBy={describedBy}
                />
              )}
            />
          ))}

        {taskType === 'steps' && <StepsField readOnly={readOnly} />}

        {taskType === 'plugin' && (
          <>
            <FormField
              name="plugin"
              label="插件"
              required
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  disabled={readOnly}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="插件名称"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="font-mono"
                />
              )}
            />
            <JsonField
              name="paramsJson"
              label="参数 (JSON)"
              description='JSON 对象，例如 {"message": "hello"}'
              readOnly={readOnly}
            />
          </>
        )}

        {taskType === 'invoke' && (
          <>
            <FormField
              name="invokeTask"
              label="调用任务"
              required
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  disabled={readOnly}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="例如 tasks.review_tasks"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="font-mono"
                />
              )}
            />
            <JsonField
              name="invokeArgsJson"
              label="参数 (JSON 数组)"
              description='JSON 数组，例如 ["build"]'
              readOnly={readOnly}
            />
            <JsonField
              name="invokeKwargsJson"
              label="关键字参数 (JSON 对象)"
              description='JSON 对象，例如 {"file": "Dockerfile"}'
              readOnly={readOnly}
            />
          </>
        )}

        {(taskType === 'git' || taskType === 'nexus' || taskType === 'ssh') && (
          <Alert>
            <AlertTitle>{meta?.label ?? taskType.toUpperCase()} 配置由 YAML 维护</AlertTitle>
            <AlertDescription>
              当前配置：{taskSummary(task, taskType) || '未配置'}。该类型暂不支持在画布面板中结构化编辑，
              请在 YAML 中修改；这里不再显示不相关的命令输入框。
            </AlertDescription>
          </Alert>
        )}

        <FormField
          name="cwd"
          label="工作目录"
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              name={field.name}
              disabled={readOnly}
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              placeholder="/home/user"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="font-mono"
            />
          )}
        />
      </FieldGroup>
    </FormSection>
  );
}
