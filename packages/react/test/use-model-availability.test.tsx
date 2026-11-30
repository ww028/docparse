import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ASSUMED_AVAILABLE } from '@allen-wei/model-hub-core';
import { useModelAvailability } from '../src/use-model-availability';

describe('useModelAvailability（模型可用性探测）', () => {
  it('后端返回可用性时按 key 映射', async () => {
    const resp = {
      ok: true,
      json: async () => ({
        models: [
          { key: 'zhipu', available: true },
          { key: 'qwen', available: false },
        ],
      }),
    } as Response;
    const fetchMock = vi.fn(async () => resp);
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useModelAvailability('/api/models'));
    // 初始 state 即 reachable=true（拉取中不阻塞），须等 fetch 完成后断言
    await waitFor(() => expect(result.current.availability.qwen).toBe(false));
    expect(result.current.availability.zhipu).toBe(true);
    expect(result.current.availability.xing).toBe(false); // 未上报视为不可用
    expect(result.current.reachable).toBe(true);
    vi.unstubAllGlobals();
  });

  it('接口失败时保持「全部可用」且 reachable=false，不阻塞', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const { result } = renderHook(() => useModelAvailability('/api/models'));
    await waitFor(() => expect(result.current.reachable).toBe(false));
    expect(result.current.availability).toEqual(ASSUMED_AVAILABLE);
    vi.unstubAllGlobals();
  });

  it('后端 4xx（未实现接口）时按 4xx 语义：不标 reachable=false', async () => {
    const resp = { ok: false, status: 404 } as Response;
    const fetchMock = vi.fn(async () => resp);
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useModelAvailability('/api/models'));
    // core fetchModelAvailability：!ok 时 reachable = status < 500，404 → true
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.reachable).toBe(true);
    expect(result.current.availability).toEqual(ASSUMED_AVAILABLE);
    vi.unstubAllGlobals();
  });
});
