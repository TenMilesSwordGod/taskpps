/**
 * EnvEditor 测试（v3 2026-12 迁移适配）
 *
 * 为什么改写：
 * - 组件迁移到 shadcn Input/Button/Tooltip 后，Tooltip 依赖 TooltipProvider，
 *   旧测试直接用 RTL render 会抛出「must be used within TooltipProvider」；
 * - 删除按钮不再渲染 AntD 的 span.anticon-delete，改用可访问名称「删除环境变量」定位，
 *   同时断言仅剩空行时删除按钮禁用（避免把唯一空行删没后无法输入）；
 * 业务场景（连续输入不丢、受控同步、增删行）保持原样。
 */
import { describe, it, expect, vi } from 'vitest'
import { renderWithProviders, screen, fireEvent, userEvent } from '@/test/render'
import EnvEditor from '../EnvEditor'

function getKeyInputs() {
  return screen.getAllByPlaceholderText('KEY') as HTMLInputElement[]
}
function getValueInputs() {
  return screen.getAllByPlaceholderText('VALUE') as HTMLInputElement[]
}

describe('EnvEditor', () => {
  it('渲染初始空行', () => {
    renderWithProviders(<EnvEditor />)
    expect(getKeyInputs()).toHaveLength(1)
    expect(getValueInputs()).toHaveLength(1)
    // 唯一空行的删除按钮禁用，保证编辑区至少保留一行可输入
    expect(screen.getByRole('button', { name: '删除环境变量' })).toBeDisabled()
  })

  it('值连续输入不丢失', () => {
    const onChange = vi.fn()
    renderWithProviders(<EnvEditor onChange={onChange} />)

    const keyInput = getKeyInputs()[0]
    const valueInput = getValueInputs()[0]

    fireEvent.change(keyInput, { target: { value: 'M' } })
    fireEvent.change(keyInput, { target: { value: 'MY' } })
    fireEvent.change(keyInput, { target: { value: 'MY_KEY' } })

    expect(keyInput.value).toBe('MY_KEY')

    fireEvent.change(valueInput, { target: { value: 'v' } })
    fireEvent.change(valueInput, { target: { value: 'va' } })
    fireEvent.change(valueInput, { target: { value: 'val' } })
    fireEvent.change(valueInput, { target: { value: 'value' } })

    expect(valueInput.value).toBe('value')
  })

  it('受控模式连续输入不丢失', () => {
    const onChange = vi.fn()
    renderWithProviders(<EnvEditor value={{}} onChange={onChange} />)

    const keyInput = getKeyInputs()[0]
    const valueInput = getValueInputs()[0]

    fireEvent.change(keyInput, { target: { value: 'K' } })
    fireEvent.change(keyInput, { target: { value: 'KE' } })
    fireEvent.change(keyInput, { target: { value: 'KEY' } })

    fireEvent.change(valueInput, { target: { value: '1' } })
    fireEvent.change(valueInput, { target: { value: '12' } })
    fireEvent.change(valueInput, { target: { value: '123' } })

    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1]
    expect(lastCall[0]).toEqual({ KEY: '123' })
  })

  it('添加/删除行后输入正常', () => {
    const onChange = vi.fn()
    renderWithProviders(<EnvEditor onChange={onChange} />)

    fireEvent.change(getKeyInputs()[0], { target: { value: 'A' } })

    const addBtn = screen.getByText('添加')
    fireEvent.click(addBtn)
    expect(getKeyInputs()).toHaveLength(2)

    fireEvent.change(getKeyInputs()[1], { target: { value: 'B' } })
    expect(getKeyInputs()[1].value).toBe('B')

    const deleteBtns = screen.getAllByRole('button', { name: '删除环境变量' })
    expect(deleteBtns).toHaveLength(2)
    fireEvent.click(deleteBtns[1])
    expect(getKeyInputs()).toHaveLength(1)
    // 删除第二行后第一行输入保留
    expect(getKeyInputs()[0].value).toBe('A')
  })

  it('帮助按钮可聚焦并展示环境变量语法说明', async () => {
    const user = userEvent.setup()
    renderWithProviders(<EnvEditor />)

    const helpBtn = screen.getByRole('button', { name: '环境变量语法说明' })
    // 用 userEvent.tab 走真实键盘聚焦路径（内部包 act），避免直接 .focus() 触发未包裹的状态更新
    await user.tab()
    expect(helpBtn).toHaveFocus()
    expect(await screen.findByText(/支持以下变量引用语法/)).toBeInTheDocument()
  })
})
