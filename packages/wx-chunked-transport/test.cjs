const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWxTransport } = require('./index.cjs');

function fake() {
  const controls = {};
  const transport = createWxTransport({
    request(options) {
      controls.options = options;
      return {
        onHeadersReceived(fn) { controls.headers = fn; },
        onChunkReceived(fn) { controls.chunk = fn; },
        abort() { controls.aborted = true; options.fail({ errMsg: 'aborted' }); },
      };
    },
  });
  return { controls, transport };
}

test('uses incremental UTF-8 decoding across chunk boundaries', async () => {
  const { transport, controls } = fake();
  const request = transport.request({ url: 'https://example.org/stream', headers: { accept: 'text/event-stream' } });
  assert.equal(controls.options.enableChunked, true);
  const data = new TextEncoder().encode('中🙂文');
  controls.chunk({ data: data.slice(0, 2) });
  controls.headers({ statusCode: 200 });
  const response = await request;
  const parts = [];
  const reading = response.streamText(text => parts.push(text));
  controls.chunk({ data: data.slice(2, 6) });
  controls.chunk({ data: data.slice(6) });
  controls.options.success({ statusCode: 200, data });
  await reading;
  assert.equal(parts.join(''), '中🙂文');
});

test('falls back to the actual HTTP status and whole response on older runtimes', async () => {
  const transport = createWxTransport({
    request(options) {
      queueMicrotask(() => options.success({ statusCode: 429, data: '{"retry":true}' }));
      return {};
    },
  });
  const response = await transport.request({ url: 'https://example.org/stream', headers: { Accept: 'text/event-stream' } });
  assert.equal(response.status, 429);
  assert.equal(response.ok, false);
  assert.deepEqual(await response.json(), { retry: true });
});

test('abort settles a pending request and stops the platform task', async () => {
  const { transport, controls } = fake();
  const controller = new AbortController();
  const request = transport.request({ url: 'https://example.org/json', signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(controls.aborted, true);
});
