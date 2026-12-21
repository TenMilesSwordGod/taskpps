import { test, expect } from '@playwright/test'
import { login, navigateTo, expectHealthyPage, ADMIN_USERNAME, ADMIN_PASSWORD } from './helpers'

/**
 * 服务器域 e2e（真实 Docker 审阅环境 + 种子 Agent/凭据/执行环境）
 *
 * 用管理员登录覆盖：Agent 卡片真实在线状态、主机详情、客户端设置、Web REPL 与凭据管理弹窗，
 * 全部只读查看后关闭，不改变种子配置。
 */
test.describe('服务器与 Agent', () => {
  test('管理员查看真实 Agent 卡片及主机详情/客户端设置/REPL/凭据弹窗', async ({ page }) => {
    await login(page, ADMIN_USERNAME, ADMIN_PASSWORD)
    await navigateTo(page, '服务器', /\/servers$/)
    await expectHealthyPage(page)
    await expect(page.getByRole('heading', { name: '服务器列表' })).toBeVisible()

    // 种子脚本注册并运行本地 Agent（local-agent），页面应有真实卡片
    await expect(page.getByText('local-agent').first()).toBeVisible()

    // 状态过滤与搜索可用
    const search = page.getByPlaceholder('搜索 ID / 名称 / IP / 系统 / 架构 / 类型')
    await expect(search).toBeVisible()
    await search.fill('zzz_no_such_server_e2e')
    await expect(page.getByText('无匹配的服务器')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(page.getByText('local-agent').first()).toBeVisible()

    // 主机详情弹窗
    await page.getByRole('button', { name: '主机详情' }).first().click()
    const hostDialog = page.getByRole('dialog', { name: /主机详情/ })
    await expect(hostDialog).toBeVisible()
    await expect(hostDialog.getByText('local-agent').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(hostDialog).toBeHidden()

    // 客户端设置（执行环境）弹窗
    await page.getByRole('button', { name: '客户端设置' }).first().click()
    const envDialog = page.getByRole('dialog', { name: /客户端设置/ })
    await expect(envDialog.getByRole('heading', { name: /客户端设置/ })).toBeVisible()
    await expect(envDialog.getByText(/Shell|环境变量/).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(envDialog).toBeHidden()

    // 凭据管理（管理员入口）弹窗：种子凭据真实存在
    await page.getByRole('button', { name: /凭据管理/ }).click()
    const credDialog = page.getByRole('dialog', { name: '凭据管理' })
    await expect(credDialog.getByRole('heading', { name: '凭据管理' })).toBeVisible()
    await expect(credDialog.getByText(/本地演示 SSH 凭据|预发环境 SSH 私钥|构建机 SSH 密码/).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(credDialog).toBeHidden()

    // Web REPL：种子 local-agent 在线，按钮可点击；仅验证弹窗打开/关闭，不执行命令
    const replButton = page.getByRole('button', { name: /Web REPL/ }).first()
    await expect(replButton).toBeEnabled()
    await replButton.click()
    const replDialog = page.getByRole('dialog', { name: /Web REPL/ })
    await expect(replDialog.getByRole('heading', { name: /Web REPL/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(replDialog).toBeHidden()
  })
})
