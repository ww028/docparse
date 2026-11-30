import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getLocale,
  isLocale,
  registerTranslations,
  setLocale,
  subscribeLocale,
  t,
  translateFor,
} from '../src/i18n.js';
import '../src/i18n/en-US.js';

afterEach(() => {
  setLocale('zh-CN');
});

describe('i18n', () => {
  it('默认中文：原文直出并支持占位符', () => {
    expect(getLocale()).toBe('zh-CN');
    expect(t('新对话')).toBe('新对话');
    expect(t('第 {current} / {total} 次', { current: 1, total: 3 })).toBe('第 1 / 3 次');
  });

  it('切换到英文后使用已注册词表', () => {
    setLocale('en-US');
    expect(getLocale()).toBe('en-US');
    expect(t('新对话')).toBe('New chat');
    expect(t('未识别的模型，请从模型列表重新选择。')).toBe('Unknown model. Choose another model from the list.');
  });

  it('未翻译的条目回退中文原文', () => {
    setLocale('en-US');
    expect(t('这条文案还没有英文')).toBe('这条文案还没有英文');
  });

  it('缺失的占位符保持原样，避免出现 undefined', () => {
    setLocale('en-US');
    expect(t('Hello {name}')).toBe('Hello {name}');
    expect(t('Hello {name}', { name: 'Ada' })).toBe('Hello Ada');
  });

  it('registerTranslations 按语言覆盖，translateFor 不受当前语言影响', () => {
    registerTranslations('en-US', { '自定义文案': 'Custom copy' });
    registerTranslations('zh-CN', { '自定义文案': '自定义文案（覆盖）' });

    expect(translateFor('en-US', '自定义文案')).toBe('Custom copy');
    expect(translateFor('zh-CN', '自定义文案')).toBe('自定义文案（覆盖）');
    expect(t('自定义文案')).toBe('自定义文案（覆盖）');
  });

  it('订阅只收到真实变化', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);

    setLocale('zh-CN');
    setLocale('en-US');
    setLocale('en-US');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('en-US');

    unsubscribe();
    setLocale('zh-CN');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('isLocale 只接受受支持的语言', () => {
    expect(isLocale('zh-CN')).toBe(true);
    expect(isLocale('en-US')).toBe(true);
    expect(isLocale('fr-FR')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});
