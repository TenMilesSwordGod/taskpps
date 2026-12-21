import { describe, expect, it } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { ThemeToggle } from '@/components/theme-toggle'

describe('ThemeToggle', () => {
  it('展示三种主题模式并切换为深色/浅色，持久化到 localStorage', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ThemeToggle />)
    const trigger = screen.getByRole('button', { name: '切换主题' })
    await user.click(trigger)
    expect(await screen.findByText('跟随系统')).toBeInTheDocument()
    expect(screen.getByText('浅色')).toBeInTheDocument()
    expect(screen.getByText('深色')).toBeInTheDocument()
    await user.click(screen.getByText('深色'))
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'))
    expect(localStorage.getItem('taskpps-theme')).toBe('dark')

    await user.click(trigger)
    await user.click(await screen.findByText('浅色'))
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'))
    expect(localStorage.getItem('taskpps-theme')).toBe('light')
  })
})
