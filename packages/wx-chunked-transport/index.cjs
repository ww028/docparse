function createDecoder() {
  let tail = new Uint8Array(0);
  return (input, final = false) => {
    if (typeof input === 'string') {
      const prefix = tail.length ? '\uFFFD' : '';
      tail = new Uint8Array(0);
      return prefix + input;
    }
    const incoming = input instanceof Uint8Array ? input : new Uint8Array(input ?? 0);
    const bytes = new Uint8Array(tail.length + incoming.length);
    bytes.set(tail);
    bytes.set(incoming, tail.length);
    tail = new Uint8Array(0);
    let output = '';
    for (let i = 0; i < bytes.length;) {
      const start = bytes[i];
      if (start < 0x80) { output += String.fromCharCode(start); i++; continue; }
      const length = start >= 0xc2 && start <= 0xdf ? 2
        : start >= 0xe0 && start <= 0xef ? 3
        : start >= 0xf0 && start <= 0xf4 ? 4 : 0;
      if (length === 0) { output += '\uFFFD'; i++; continue; }
      let value = start & (0x7f >> length);
      let consumed = 1;
      while (consumed < length && i + consumed < bytes.length) {
        const next = bytes[i + consumed];
        const low = consumed === 1 && start === 0xe0 ? 0xa0 : consumed === 1 && start === 0xf0 ? 0x90 : 0x80;
        const high = consumed === 1 && start === 0xed ? 0x9f : consumed === 1 && start === 0xf4 ? 0x8f : 0xbf;
        if (next < low || next > high) break;
        value = (value << 6) | (next & 0x3f);
        consumed++;
      }
      if (consumed === length) output += String.fromCodePoint(value);
      else if (!final && i + consumed === bytes.length) { tail = bytes.slice(i); break; }
      else output += '\uFFFD';
      i += consumed;
    }
    return output;
  };
}

function abortError() {
  const error = new Error('Request was aborted');
  error.name = 'AbortError';
  return error;
}

/** Adapt a WeChat-like wx.request API. SSE framing is left to the caller. */
function createWxTransport(runtime = globalThis.wx) {
  if (typeof runtime?.request !== 'function') throw new TypeError('wx.request is required');
  return {
    request({ url, method = 'GET', headers = {}, body, signal }) {
      if (signal?.aborted) return Promise.reject(abortError());
      const chunked = Object.entries(headers).some(([key, value]) =>
        key.toLowerCase() === 'accept' && value.toLowerCase().split(',').some(type => type.trim().split(';', 1)[0].trim() === 'text/event-stream'));
      return new Promise((resolve, reject) => {
        const decode = createDecoder();
        const parts = [];
        let task, receiver, responseSent = false, receivedChunk = false, done = false, error;
        let usedStream = false;
        let settle;
        const completed = new Promise(doneCallback => { settle = doneCallback; });
        function finish(reason) {
          if (done) return;
          done = true;
          error = reason;
          signal?.removeEventListener('abort', abort);
          if (!responseSent && error) reject(error);
          settle();
        }
        function abort() {
          if (done) return;
          finish(abortError());
          task?.abort?.();
        }
        function emit(text) {
          if (!text) return;
          parts.push(text);
          receiver?.(text);
        }
        function respond(status) {
          if (responseSent || !Number.isInteger(status)) return;
          responseSent = true;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            async json() {
              await completed;
              if (error) throw error;
              try { return JSON.parse(parts.join('')); } catch { return null; }
            },
            async streamText(onChunk, streamSignal) {
              if (usedStream) throw new Error('Response stream has already been consumed');
              usedStream = true;
              if (streamSignal?.aborted) { abort(); return; }
              streamSignal?.addEventListener('abort', abort, { once: true });
              try {
                let offset = 0;
                while (offset < parts.length && !streamSignal?.aborted && error?.name !== 'AbortError') onChunk(parts[offset++]);
                receiver = onChunk;
                await completed;
                if (error && error.name !== 'AbortError') throw error;
              } catch (cause) {
                abort();
                throw cause;
              } finally {
                receiver = undefined;
                streamSignal?.removeEventListener('abort', abort);
              }
            },
          });
        }
        function receive(text) {
          try { emit(text); } catch (cause) { finish(cause); task?.abort?.(); }
        }
        task = runtime.request({
          url, method, header: headers, data: body,
          responseType: 'arraybuffer',
          ...(chunked ? { enableChunked: true } : {}),
          success({ statusCode, data }) {
            if (done) return;
            if (!receivedChunk) receive(decode(data, true));
            else receive(decode(undefined, true));
            if (done) return;
            respond(statusCode);
            finish(responseSent ? undefined : new Error('wx.request did not provide an HTTP status'));
          },
          fail(info) { finish(new Error(info?.errMsg || 'wx.request failed')); },
        });
        if (done) return;
        if (chunked) {
          task.onHeadersReceived?.(({ statusCode }) => { if (!done) respond(statusCode); });
          task.onChunkReceived?.(({ data }) => {
            if (done) return;
            receivedChunk = true;
            receive(decode(data));
          });
        }
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      });
    },
  };
}

module.exports = { createWxTransport };
