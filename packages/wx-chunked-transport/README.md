# wx-chunked-transport

CommonJS `wx.request` adapter. For requests with `Accept: text/event-stream`,
it receives chunks where available, preserves UTF-8 across byte boundaries and
falls back to the complete response when the runtime does not provide chunks.
It returns `{ ok, status, json(), streamText() }`, and leaves SSE protocol parsing
to the caller. The response body can be streamed once.

```js
const { createWxTransport } = require('@ww028/wx-chunked-transport');
const transport = createWxTransport(wx);
```

Source preview: `npm ci && npm test` runs the transport against a local
`wx.request` stub. Validate on the target WeChat runtime before deploying.
