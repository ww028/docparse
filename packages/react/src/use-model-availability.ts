import { useEffect, useState } from 'react';
import {
  ASSUMED_AVAILABLE,
  fetchModelAvailability,
  type ModelAvailabilityState,
} from '@allen-wei/model-hub-core';

/**
 * 模型可用性探测（通用能力，消费端勿重复实现）：
 * 启动时读取后端模型可用性接口（默认 `GET /api/models`），
 * 供模型选择、备用链与提示使用。
 *
 * 拉取失败或后端未实现该接口时保持「全部可用」（ASSUMED_AVAILABLE），
 * 不阻塞对话——具体错误由发送时的后端/网络层给出。
 *
 * @param url 模型可用性接口地址，默认 '/api/models'（与 core fetchModelAvailability 默认值一致）
 * @returns { availability, reachable } 可用性映射 + 接口是否可达
 */
export function useModelAvailability(url = '/api/models'): ModelAvailabilityState {
  const [state, setState] = useState<ModelAvailabilityState>({
    availability: ASSUMED_AVAILABLE,
    reachable: true,
  });

  useEffect(() => {
    const controller = new AbortController();
    void fetchModelAvailability(url, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setState(result);
    });
    return () => controller.abort();
  }, [url]);

  return state;
}
