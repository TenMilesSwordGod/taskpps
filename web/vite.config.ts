import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  build: {
    // 关闭源码映射体积警告：开发环境 sourcemap 很有用，生产可关掉
    sourcemap: false,
    // 1.5MB 阈值放宽：单 chunk > 2MB 警告
    // v3 (2026-12): 已移除 antd/@ant-design/Tailwind3 依赖，分包改按新栈（React/Query/Flow/编辑器/Radix UI）组织，
    // 让重路由页（流水线详情/运行详情）的 CodeMirror、React Flow 各自按需加载并独立缓存。
    chunkSizeWarningLimit: 1500,
    // 用 esbuild 做压缩：比 terser 快 20-40x
    minify: 'esbuild',
    target: 'es2020',
    cssCodeSplit: true,
    // 关闭压缩大小评估可让 build 更快
    reportCompressedSize: false,
    rollupOptions: {
      // v14 (2026-12): 移除手写 manualChunks。
      // 为什么删除：Vite 8 / Rolldown 下该函数会把 react 核心等公共依赖归入
      // flow-vendor，并被入口静态 import，导致每个页面首屏预加载 React Flow /
      // Recharts / react-day-picker 等约 1.6MB 原始体积（504KB gzip）；
      // 另外兜底 'vendor' 与 recharts/react-day-picker/marked 混在一起，任何页面
      // 用到 clsx 都会整包加载图表库。改由 Rolldown 自动按路由动态导入拆分，
      // 首屏只保留入口真正需要的依赖（实测 ~559KB 原始 / 182KB gzip）。
      // 旧注释保留：
      // 拆分 vendor 提升缓存命中率 + 减少首屏 JS 体积
    },
  },
  esbuild: {
    // 生产环境剥离 console/debugger；error 保留以防关键日志丢失
    drop: process.env.NODE_ENV === 'production' ? ['console', 'debugger'] : [],
  },
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  server: {
    proxy: {
      '/api': {
        // v6 (2026-08): 支持环境变量覆盖代理目标（联调远程后端时
        ///   `VITE_API_TARGET=http://host:port npm run dev`），默认本机自托管
        target: process.env.VITE_API_TARGET || 'http://localhost:26521',
        changeOrigin: true,
      },
    },
  },
})
