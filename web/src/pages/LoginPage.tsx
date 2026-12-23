import { useEffect, useId, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Controller, FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import TaskPpsLogo from '@/components/TaskPpsLogo'
import { ThemeToggle } from '@/components/theme-toggle'
import { Form } from '@/components/form/form'
import { FormField } from '@/components/form/form-field'
import { SubmitButton } from '@/components/app/submit-button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useLogin, useRegister, type LoginRequest, type RegisterRequest } from '@/api/auth'

/**
 * 登录/注册页（v2 2026-12，shadcn/Tailwind v4 焕新）
 *
 * 设计决策（为什么这么写）：
 * - 从 AntD Form 迁移到 react-hook-form + zod：校验规则与错误文案逐条对应旧实现，
 *   提交入口不变（useLogin/useRegister mutateAsync），避免后端错误分支（401/409/断网）回归；
 * - 保留「登录 / 注册」双 Tab、注册成功切回登录并预填用户名的既有流程；
 * - 登录密码框显式 autoComplete="current-password"，不设置 autoComplete="off"，
 *   保证浏览器密码管理器可用（沿用旧测试契约）。
 *
 * v7（2026-12，参考 Vercel / Linear / GitHub 登录的克制形态；替代 v6 的营销式分栏）：
 * 为什么重做：
 * - 用户明确反馈 v6 的左栏大标题、DAG 示意框、终端条、能力清单、印刷十字属于“AI 生成的 landing page/AI 味”，
 *   且其中 CLI 命令是未确认的，违反“不编造产品能力/命令”；
 * - 参考真实开发者工具登录页：平实底色 + 居中单列 380px，顶部只有品牌 mark + Taskpps 字标，
 *   一句来自 README 的真实产品描述（“轻量级、可扩展的任务编排系统”），下划线式 登录/注册，
 *   40px 输入与主按钮，唯一的深墨蓝实心主按钮；暗色下主按钮反相为纸白实心，不再出现亮蓝色块；
 * - 不做 bg 网格/光晕/卡片投影/假终端/编号/营销栏目；所有颜色走语义 token；
 * - 表单行为、文案、role/label、测试选择器、redirect 安全校验、记住我语义全部保持与旧实现一致。
 *
 * v8（2026-12，用户反馈仍不好看，要求真正按 shadcn 官方 UI 重做，允许推倒旧视觉）：
 * 为什么重做：
 * - v7 的“整页白底 + 无卡片居中单列”在 1440×900 下大面积留白，主按钮和 Tabs 是自创压低高度/下划线样式，
 *   与官方 shadcn 的组件语言不一致；
 * - 改为官方 login-03 block 模式：`bg-muted` 全屏中性底 + 居中 `max-w-sm` 单列，
 *   顶部品牌 lockup（官方 primary 瓦片 + Taskpps 字标），中间一张官方 Card（CardHeader 居中标题/描述 +
 *   CardContent 内 Tabs/表单），Card 下方只留 README 原文的一句真实描述；
 * - Tabs 用官方 TabsList 默认分段（bg-muted，网格等分「登录 / 注册」）；表单回默认控件高度（h-8）
 *   与 FormField/Field/FieldLabel/Input 官方间距，主按钮为官方默认 Button 全宽，不再手写 h-10/rounded-md；
 * - 保留：30天内免登录、注册昵称、401/409/网络错误 toast、注册成功切回登录并预填、redirect 安全校验、
 *   全部既有 label/role/按钮可访问名与测试选择器；右上角保留唯一的主题切换以便预览深浅色。
 * v9 (2026-12): 随品牌 mark 重画，顶部品牌 lockup 统一为 36px 圆角瓦片 + 22px 新 TaskPpsLogo + 20px 字标，
 * 与壳层侧栏品牌区（36px 瓦片 / 22px mark）保持一致的比例与圆角。
 * v11 (2026-12-23): 随品牌定稿（B1 Step + S1）更新：
 * - 顶部 40px 瓦片内 TaskPpsLogo 18→30px（字标占比约 55%，修复 v10 留白偏大）；
 * - 页脚品牌 slogan 从“轻量级、可扩展的任务编排系统”改为“编排，不必大费周章。”并附英文
 *   “Orchestration without ceremony.”；页面布局、表单行为、label/role 与测试契约保持不变。
 */

/** 用户名正则：字母/数字/下划线/连字符，3-32 位（与后端/旧实现保持一致） */
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]+$/

const loginSchema = z.object({
  username: z
    .string()
    .min(1, '请输入用户名')
    .min(3, '长度 3-32 位')
    .max(32, '长度 3-32 位')
    .regex(USERNAME_PATTERN, '仅支持字母、数字、下划线、连字符'),
  password: z
    .string()
    .min(1, '请输入密码')
    .min(6, '长度 6-64 位')
    .max(64, '长度 6-64 位'),
  remember_me: z.boolean(),
})

const registerSchema = z.object({
  username: z
    .string()
    .min(1, '请输入用户名')
    .min(3, '长度 3-32 位')
    .max(32, '长度 3-32 位')
    .regex(USERNAME_PATTERN, '仅支持字母、数字、下划线、连字符'),
  nickname: z.string().min(1, '请输入昵称').max(32, '长度 1-32 位'),
  password: z
    .string()
    .min(1, '请输入密码')
    .min(6, '长度 6-64 位')
    .max(64, '长度 6-64 位'),
})

type LoginValues = z.infer<typeof loginSchema>
type RegisterValues = z.infer<typeof registerSchema>
type AuthTab = 'login' | 'register'

/** 把后端错误映射为可理解的中文提示（401 统一提示防账号枚举） */
function describeLoginError(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status
  if (status === 401) return '用户名或密码错误'
  if (!(err as { response?: unknown })?.response) return '网络连接失败，请检查网络后重试'
  return (err as Error)?.message || '登录失败'
}

function describeRegisterError(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status
  if (status === 409) return '该用户名已被注册'
  if (!(err as { response?: unknown })?.response) return '网络连接失败，请检查网络后重试'
  return (err as Error)?.message || '注册失败'
}

export default function LoginPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState<AuthTab>('login')
  // 注册成功后预填到登录表单的用户名
  const [prefillUsername, setPrefillUsername] = useState('')

  const loginMutation = useLogin()
  const registerMutation = useRegister()

  /**
   * 安全跳转：只允许站内路径（防开放重定向）
   * v2 (2026-12): 在原有 startsWith('/') 基础上额外拒绝 '//host' 协议相对地址，
   * 否则浏览器会把它当跨站地址，构成开放重定向。
   */
  const safeRedirect = () => {
    const redirect = searchParams.get('redirect')
    if (redirect && redirect.startsWith('/') && !redirect.startsWith('//')) {
      navigate(redirect, { replace: true })
    } else {
      navigate('/dashboard', { replace: true })
    }
  }

  const onLogin = async (values: LoginValues) => {
    try {
      await loginMutation.mutateAsync(values as LoginRequest)
      toast.success('登录成功')
      safeRedirect()
    } catch (err: unknown) {
      toast.error(describeLoginError(err))
    }
  }

  const onRegister = async (values: RegisterValues) => {
    try {
      await registerMutation.mutateAsync(values as RegisterRequest)
      toast.success('注册成功，请登录')
      // 注册成功不自动登录（spec 明确）：切回登录 Tab 并预填用户名
      setPrefillUsername(values.username)
      setActiveTab('login')
    } catch (err: unknown) {
      toast.error(describeRegisterError(err))
    }
  }

  const isLogin = activeTab === 'login'

  return (
    <div className="auth-backdrop relative flex min-h-svh flex-col items-center justify-center p-6 md:p-10">
      {/* v10 (2026-12-18): 参考 Apple 登录页 + Linear/Vercel 的黑白产品：柔和光感壁纸 + 毛玻璃卡片；
          主按钮黑/白胶囊，蓝色只留给链接/焦点；右上角保留圆形主题切换；不堆插画、假终端或营销内容 */}
      <div className="absolute top-5 right-5 z-10">
        <ThemeToggle className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground" />
      </div>

      <main className="flex w-full max-w-[420px] flex-col gap-6">
        {/* 品牌 lockup：反相黑白圆角 Step 瓦片 + 17px/600 字标；登录前也可点击回公开的仪表盘
            v11 (2026-12-23): TaskPpsLogo 18→30（瓦片仍 40），保持 lockup 与侧栏比例一致 */}
        <Link
          to="/dashboard"
          aria-label="Taskpps 首页"
          className="flex items-center justify-center gap-2.5 self-center rounded-full focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <span
            aria-hidden="true"
            className="flex size-10 items-center justify-center rounded-[13px] bg-primary text-primary-foreground"
          >
            <TaskPpsLogo size={30} />
          </span>
          <span className="text-[17px] font-semibold tracking-[-0.025em]">Taskpps</span>
        </Link>

        <Card className="login-card gap-6 py-0">
          <CardHeader className="gap-2 px-7 pt-7 text-center">
            {/* v10: Apple 大标题 + 说明；标题随 Tab 切换，保持既有 h1/标题契约 */}
            <CardTitle className="text-[28px] font-semibold leading-tight tracking-[-0.032em]">
              {isLogin ? '欢迎回到 Taskpps' : '创建你的 Taskpps 账号'}
            </CardTitle>
            <CardDescription className="text-[14px]">
              {isLogin ? '登录你的账号以继续' : '填写账号信息，开始使用 Taskpps'}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-7 pb-7 pt-0">
            <Tabs
              value={activeTab}
              onValueChange={(value) => setActiveTab(value as AuthTab)}
              className="gap-6"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="login" className="h-8">登录</TabsTrigger>
                <TabsTrigger value="register" className="h-8">注册</TabsTrigger>
              </TabsList>
              <TabsContent value="login">
                <LoginForm
                  onSubmit={onLogin}
                  loading={loginMutation.isPending}
                  prefillUsername={prefillUsername}
                />
              </TabsContent>
              <TabsContent value="register">
                <RegisterForm onSubmit={onRegister} loading={registerMutation.isPending} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        {/* README 原文产品描述，作为页面唯一的说明句（不编造能力/卖点）
            v11 (2026-12-23): 改为品牌主 slogan S1（中英双语，仍只用 PRODUCT.md 已确认的“轻量/自托管”定位） */}
        <p className="text-center text-[12.5px] leading-relaxed text-muted-foreground">
          编排，不必大费周章。
          <span className="block text-[11px] leading-relaxed">Orchestration without ceremony.</span>
        </p>
      </main>
    </div>
  )
}

// ---------- 登录表单 ----------

interface LoginFormProps {
  onSubmit: (values: LoginValues) => void
  loading: boolean
  prefillUsername: string
}

function LoginForm({ onSubmit, loading, prefillUsername }: LoginFormProps) {
  const rememberId = useId()
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: prefillUsername, password: '', remember_me: false },
  })

  // 注册成功后若登录表单已挂载，也要把用户名同步进去（stay-mounted 场景）
  useEffect(() => {
    if (prefillUsername) {
      form.setValue('username', prefillUsername, { shouldValidate: true })
    }
  }, [prefillUsername, form])

  return (
    <FormProvider {...form}>
      <Form onSubmit={form.handleSubmit(onSubmit)}>
        <FormField
          name="username"
          label="用户名"
          required
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              autoFocus
              autoComplete="username"
              placeholder="请输入用户名"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="h-11 rounded-2xl"
            />
          )}
        />
        <FormField
          name="password"
          label="密码"
          required
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="h-11 rounded-2xl"
            />
          )}
        />
        <Controller
          control={form.control}
          name="remember_me"
          render={({ field }) => (
            <Field orientation="horizontal">
              <Checkbox
                id={rememberId}
                name={field.name}
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                onBlur={field.onBlur}
              />
              <FieldLabel htmlFor={rememberId} className="font-normal">
                30天内免登录
              </FieldLabel>
            </Field>
          )}
        />
        <SubmitButton type="submit" className="h-11 w-full" pending={loading} pendingText="登录中…">
          登录
        </SubmitButton>
      </Form>
    </FormProvider>
  )
}

// ---------- 注册表单 ----------

interface RegisterFormProps {
  onSubmit: (values: RegisterValues) => void
  loading: boolean
}

function RegisterForm({ onSubmit, loading }: RegisterFormProps) {
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { username: '', nickname: '', password: '' },
  })

  return (
    <FormProvider {...form}>
      <Form onSubmit={form.handleSubmit(onSubmit)}>
        <FormField
          name="username"
          label="用户名"
          required
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              autoComplete="username"
              placeholder="字母/数字/下划线，3-32 位"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="h-11 rounded-2xl"
            />
          )}
        />
        <FormField
          name="nickname"
          label="昵称"
          required
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              autoComplete="nickname"
              placeholder="显示给他人的名字"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="h-11 rounded-2xl"
            />
          )}
        />
        <FormField
          name="password"
          label="密码"
          required
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              type="password"
              autoComplete="new-password"
              placeholder="至少 6 位"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="h-11 rounded-2xl"
            />
          )}
        />
        <SubmitButton type="submit" className="h-11 w-full" pending={loading} pendingText="注册中…">
          注册
        </SubmitButton>
      </Form>
    </FormProvider>
  )
}
