import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { toast } from 'sonner';
import { useDeployAgent, useUpdateDeployAgent } from './agents';

const mockPost = vi.fn();

vi.mock('./client', () => ({
  default: {
    get: vi.fn(),
    post: (...args: unknown[]) => mockPost(...args),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

// v2 (2026-12): API 层不再直接调用 UI 通知。这里 mock sonner 断言 hooks 不触碰 toast，
// 一旦有人把提示逻辑重新塞回 API 层，测试会立即失败（提示应由调用方按返回值展示）。
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { wrapper, queryClient };
}

describe('agents API hooks', () => {
  beforeEach(() => {
    mockPost.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.warning).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('部署请求超时必须大于后端 60s 握手等待，否则 UI 先超时看不到诊断信息', async () => {
    mockPost.mockResolvedValue({ data: { success: true, agent_id: 'a1' } });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useDeployAgent(), { wrapper });

    await result.current.mutateAsync('a1');

    expect(mockPost).toHaveBeenCalledWith(
      '/api/agents/deploy',
      { agent_id: 'a1', timeout: 30 },
      { timeout: 90000 },
    );
  });

  it('部署成功时返回结构化结果并刷新 agent 缓存，不直接弹 UI 通知', async () => {
    const payload = { success: true, agent_id: 'a1' };
    mockPost.mockResolvedValue({ data: payload });
    const { wrapper, queryClient } = createWrapper();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useDeployAgent(), { wrapper });

    const data = await result.current.mutateAsync('a1');

    expect(data).toEqual(payload);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['agents', 'all'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['agents', 'list'] });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('部署未完成时把 success=false 与 message 原样交给调用方决策', async () => {
    const payload = { success: false, agent_id: 'a1', message: 'agent 端超时' };
    mockPost.mockResolvedValue({ data: payload });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useDeployAgent(), { wrapper });

    const data = await result.current.mutateAsync('a1');

    expect(data).toEqual(payload);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('部署请求失败时错误原样抛出，由调用方决定错误提示', async () => {
    const error = Object.assign(new Error('boom'), { response: { data: { detail: 'SSH 连接失败' } } });
    mockPost.mockRejectedValue(error);
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useDeployAgent(), { wrapper });

    await expect(result.current.mutateAsync('a1')).rejects.toBe(error);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('更新部署请求参数与超时保持不变，并返回结构化结果', async () => {
    const payload = { success: true, agent_id: 'a2' };
    mockPost.mockResolvedValue({ data: payload });
    const { wrapper, queryClient } = createWrapper();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useUpdateDeployAgent(), { wrapper });

    const data = await result.current.mutateAsync('a2');

    expect(mockPost).toHaveBeenCalledWith(
      '/api/agents/update-deploy',
      { agent_id: 'a2', timeout: 60 },
      { timeout: 90000 },
    );
    expect(data).toEqual(payload);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['agents', 'all'] });
    expect(toast.success).not.toHaveBeenCalled();
  });
});
