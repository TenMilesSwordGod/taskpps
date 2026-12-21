import { z } from 'zod'

/**
 * 流水线相对路径校验（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 文件夹/文件路径输入在「新建文件夹 / 新建流水线 / 重命名」三处重复校验；
 *   收敛为一个 helper，保证「去首尾斜杠、拒绝空路径、拒绝 .. 穿越」的语义一致；
 * - 用 superRefine 而不是 min+refine 链，避免输入 "/" 时先通过 min 再报出 ".." 的错误文案。
 */
export function normalizeRelativePath(value: string): string {
  return value.trim().replace(/^\/+|\/+$/g, '')
}

export function relativePathSchema(emptyMessage: string, parentMessage = '路径不能包含 ..') {
  return z
    .string()
    .trim()
    .min(1, emptyMessage)
    .superRefine((value, ctx) => {
      const normalized = normalizeRelativePath(value)
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: emptyMessage })
        return
      }
      if (normalized.split('/').some((segment) => segment === '..')) {
        ctx.addIssue({ code: 'custom', message: parentMessage })
      }
    })
}
