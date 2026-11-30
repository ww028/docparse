import { useMemo, useSyncExternalStore } from 'react';
import {
  createChatStore,
  type ChatStore,
  type ChatStoreOptions,
  type ChatStoreState,
  type TurnPersistence,
} from '@allen-wei/model-hub-core';
import { indexedDBPersistence } from './indexeddb-persistence.js';

/** 订阅 core store 状态（useSyncExternalStore：任意 React 版本可用的稳定订阅）。 */
export function useChatStore(store: ChatStore): ChatStoreState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export interface UseChatOptions extends ChatStoreOptions {
  /** 共享 store：多实例共享同一会话状态时由调用方传入（默认每个组件实例独立 store）。 */
  store?: ChatStore;
}

export interface UseChatResult extends ChatStoreState {
  /** store 实例：可继续调用 send/stop/newSession 等动作。 */
  store: ChatStore;
}

/**
 * 对话 store 的 React 入口。
 * - 不传 store：每个组件实例创建一个独立会话 store（多实例默认隔离）；
 * - 传 store：多个组件共享同一会话状态（通过 createChatStore 注入同一实例）。
 * - 不传 persistence：浏览器默认 IndexedDB 本地持久化（不可用时降级内存）；
 *   显式传值（如 createServerPersistence / memoryPersistence）则覆盖默认。
 * 注意：options 中的注入函数（getEnv 等）只在创建时生效，请勿依赖运行时变更。
 */
export function useChat(options: UseChatOptions = {}): UseChatResult {
  const { store: externalStore, persistence, ...rest } = options;
  const storeOptions: ChatStoreOptions = { ...rest, persistence: persistence ?? indexedDBPersistence };
  const created = useMemo(() => externalStore ?? createChatStore(storeOptions), []);
  const store = externalStore ?? created;
  const state = useChatStore(store);
  return { ...state, store };
}
