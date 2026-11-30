# @allen-wei/model-hub-react

React hooks 绑定层，消费 `@allen-wei/model-hub-core`，提供 `useChat` / `useChatStore` 和 IndexedDB 持久化。

## 安装

```bash
npm install @allen-wei/model-hub-react
```

依赖：React >= 18、`@allen-wei/model-hub-core`

## useChat

```tsx
import { useChat } from '@allen-wei/model-hub-react';

function MyChat() {
  const { turns, store, isStreaming } = useChat({
    chatEndpoint: '/api/chat',
  });

  return (
    <div>
      {turns.map(t => (
        <div key={t.id}>
          <p>Q: {t.question}</p>
          <p>A: {t.kind === 'text' ? t.answer : `${t.assets.length} image(s) · ${t.status}`}</p>
        </div>
      ))}
      <input onKeyDown={e => e.key === 'Enter' && void store.send(e.currentTarget.value)} />
      {isStreaming && <button onClick={store.stop}>停止</button>}
    </div>
  );
}
```

## useChatStore

多组件共享同一会话状态：

```tsx
import { useChatStore } from '@allen-wei/model-hub-react';
import { createChatStore } from '@allen-wei/model-hub-core';

// 外部创建 store，传入多个组件
const store = createChatStore({ chatEndpoint: '/api/chat' });

<ComponentA store={store} />
<ComponentB store={store} />
```

## indexedDBPersistence

浏览器 IndexedDB 会话持久化实现：

```tsx
import { indexedDBPersistence } from '@allen-wei/model-hub-react';

useChat({
  chatEndpoint: '/api/chat',
  persistence: indexedDBPersistence,
});
```

`useChat` 未显式传入 `persistence` 时默认使用该适配器，不可用时降级内存。
本仓库 client 首页已显式传入 `createServerPersistence({ fallback: indexedDBPersistence })`：
登录后多端同步，IndexedDB 仅作离线兜底。第三方接入可沿用默认值或自行覆盖。

## 图片与文档会话

React 层复用 core 的消息协议和 store；文件选择、上传、解析轮询及预览由消费端实现：

```tsx
await store.send(question, modelKey, {
  content: [
    { type: 'document', document: { url: uploadedPDFURL, name: '材料.pdf' } },
    { type: 'text', text: question },
  ],
});
```

PDF 上传成功且解析 `ready` 后才能发送；图片以 `image_url` 分片传入并选择图文模型。
`turn.content` 随会话持久化，后续问题复用原引用；React 包不保存原文件或 PDF 全文。

## License

[MIT](LICENSE)
