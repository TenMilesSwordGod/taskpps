import type { StorybookConfig } from '@storybook/react-vite'

/**
 * Storybook 主配置（2026-12 新增）
 *
 * 为什么这么写：
 * - React 19 + Vite 8 + Tailwind v4 已由 @storybook/react-vite 11.x 原生支持（其 peerDependencies 声明
 *   vite ^8 / react ^19），因此无需降级框架；Vite 配置（@ 别名、@tailwindcss/vite 插件）由框架
 *   预设自动读取 web/vite.config.ts，不再在 Storybook 里重复配置一份 Tailwind/PostCSS；
 * - Storybook 11 已内置 controls/actions/viewport/backgrounds 等能力，只需要额外注册 docs（autodocs 文档页）
 *   与 a11y（无障碍检查）两个 addon；
 * - stories 只扫描 src 下的 __stories__ 目录，避免把业务测试或实现文件误识别为 story；
 * - 不引入 MDX 文档页，组件文档统一由组件 JSDoc + autodocs 生成，降低维护成本。
 */
const config: StorybookConfig = {
  stories: ['../src/**/__stories__/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
}

export default config
