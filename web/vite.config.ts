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
      output: {
        // 拆分 vendor 提升缓存命中率 + 减少首屏 JS 体积
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('react-flow') || id.includes('@xyflow') || id.includes('dagre')) {
            return 'flow-vendor'
          }
          if (id.includes('@codemirror') || id.includes('@lezer')) {
            return 'editor-vendor'
          }
          if (
            id.includes('@radix-ui') ||
            id.includes('radix-ui') ||
            id.includes('lucide-react') ||
            id.includes('sonner') ||
            id.includes('cmdk') ||
            id.includes('next-themes') ||
            id.includes('react-hook-form') ||
            id.includes('@hookform') ||
            id.includes('zod')
          ) {
            return 'ui-vendor'
          }
          if (id.includes('@tanstack')) {
            return 'query-vendor'
          }
          if (id.includes('html-to-image')) {
            return 'image-vendor'
          }
          if (id.includes('react-window')) {
            return 'window-vendor'
          }
          if (id.match(/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/)) {
            return 'react-vendor'
          }
          if (id.match(/[\\/]node_modules[\\/](dayjs|zustand|axios)[\\/]/)) {
            return 'misc-vendor'
          }
          return 'vendor'
        },
      },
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
