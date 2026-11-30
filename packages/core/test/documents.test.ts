import { describe, expect, it, vi } from 'vitest';
import { chat } from '../src/llm';
import { validateChatMessages } from '../src/messages';
import { truncateMessages } from '../src/context';
import type { ChatMessage, DocumentContentPart } from '../src/types';

const document: DocumentContentPart = { type: 'document', document: { url: '/uploads/file?token=opaque', name: 'invoice.pdf' } };
describe('document reference protocol', () => {
  it('sends document references through the actual server transport', async () => {
    const fetchMock = vi.fn(async () => new Response('data: {"text":"7420"}\n\ndata: {"done":true}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      let answer = '';
      await chat([{ role: 'user', content: [document, { type: 'text', text: 'What is the amount?' }] }], chunk => { answer += chunk; }, { chatEndpoint: '/api/chat', modelKey: 'qwen' });
      expect(answer).toBe('7420');
      expect(fetchMock.mock.calls.length).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('allows text models only through an explicit document gateway', () => {
    const messages: ChatMessage[] = [{ role: 'user', content: [document, { type: 'text', text: 'What is the amount?' }] }];
    expect(() => validateChatMessages(messages, ['text'])).toThrow('chatEndpoint');
    expect(() => validateChatMessages(messages, ['text'], { allowDocumentReferences: true })).not.toThrow();
    expect(() => validateChatMessages(messages, ['image'], { allowDocumentReferences: true })).toThrow('需要图片');
  });
  it('keeps document references when the source turn is truncated', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'Answer with sources.' },
      { role: 'user', content: [document, { type: 'text', text: 'read' }] },
      { role: 'assistant', content: 'old '.repeat(3000) },
      { role: 'user', content: 'What is the total?' },
    ];
    const result = truncateMessages(messages, 1000);
    expect(result.droppedTurns).toBe(1);
    expect(result.messages.at(-1)?.content).toContainEqual(document);
    expect(messages.at(-1)?.content).toBe('What is the total?');
  });
});
