import { describe, expect, it } from 'vitest';
import { validateChatMessages } from '../src/messages';
import type { ChatMessage } from '../src/types';

const message = (url: string): ChatMessage[] => [{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }];
describe('proxy image references', () => {
  it('accepts rooted references only when a proxy resolves them', () => {
    expect(() => validateChatMessages(message('/uploads/image?token=opaque'), ['image'], { allowRelativeImageURLs: true })).not.toThrow();
    expect(() => validateChatMessages(message('/uploads/image'), ['image'])).toThrow();
  });
  it('keeps image model checks and rejects local file or scheme-relative references', () => {
    expect(() => validateChatMessages(message('/uploads/image'), ['text'], { allowRelativeImageURLs: true })).toThrow('不支持图片');
    for (const address of ['//host/image', '/\\host/image', 'file:///tmp/image', 'blob:https://host/image', 'image.png']) {
      expect(() => validateChatMessages(message(address), ['image'], { allowRelativeImageURLs: true })).toThrow();
    }
  });
});
