import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 复制文本并短暂标记“已复制”。
 * Clipboard API 不可用时退回 execCommand；失败不抛出，避免打断消息流。
 */
export function useCopy(resetMs = 2000) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const copy = useCallback(async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        try {
          area.select();
          if (!document.execCommand('copy')) return;
        } finally {
          area.remove();
        }
      }
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), resetMs);
    } catch {
      // 复制失败不打断阅读。
    }
  }, [resetMs]);

  return { copied, copy };
}
