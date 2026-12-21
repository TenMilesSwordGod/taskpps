import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { Combobox, type ComboboxOption } from '@/components/app/combobox'

const options: ComboboxOption[] = [
  { value: 'prod', label: '生产环境', group: '生产' },
  { value: 'staging', label: '预发环境', group: '预发' },
  { value: 'dev', label: '开发环境', group: '预发' },
]

describe('Combobox', () => {
  it('打开后展示分组选项，可搜索并选择', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithProviders(
      <Combobox options={options} onChange={onChange} placeholder="选择环境" aria-label="部署环境" />,
    )
    const trigger = screen.getByRole('combobox', { name: '部署环境' })
    expect(trigger).toHaveTextContent('选择环境')
    await user.click(trigger)
    expect(await screen.findByPlaceholderText('搜索…')).toBeInTheDocument()
    await user.type(screen.getByPlaceholderText('搜索…'), '预发')
    expect(screen.queryByText('生产环境')).not.toBeInTheDocument()
    await user.click(screen.getByText('开发环境'))
    expect(onChange).toHaveBeenCalledWith('dev')
  })

  it('展示当前值并支持清空', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [value, setValue] = useState('prod')
      return <Combobox options={options} value={value} onChange={setValue} clearable aria-label="部署环境" />
    }
    renderWithProviders(<Harness />)
    expect(screen.getByRole('combobox', { name: '部署环境' })).toHaveTextContent('生产环境')
    await user.click(screen.getByRole('button', { name: '清空选择' }))
    expect(screen.getByRole('combobox', { name: '部署环境' })).toHaveTextContent('请选择')
  })

  it('无匹配项显示空文案', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Combobox options={options} onChange={vi.fn()} emptyText="没有该环境" />)
    await user.click(screen.getByRole('combobox'))
    await user.type(screen.getByPlaceholderText('搜索…'), '不存在')
    expect(await screen.findByText('没有该环境')).toBeInTheDocument()
  })

  it('禁用时无法打开', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Combobox options={options} onChange={vi.fn()} disabled />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toBeDisabled()
    await user.click(trigger)
    await waitFor(() => expect(screen.queryByPlaceholderText('搜索…')).not.toBeInTheDocument())
  })
})
