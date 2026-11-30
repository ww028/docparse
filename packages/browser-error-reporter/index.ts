export type Source = 'window' | 'unhandledrejection' | 'manual';

export interface ErrorReport {
  source: Source;
  name: string;
  time: number;
  fingerprint: string;
  route?: string;
}

export interface Options {
  send(report: ErrorReport): void | Promise<void>;
  /** Return a normalized route template, e.g. '/orders/:id'. Raw URLs are not read automatically. */
  getRoute?: () => string;
  maxReports?: number;
  dedupeWindowMs?: number;
  clock?: () => number;
}

/** Builds a collector with no implicit network requests, messages or stacks. */
export function createErrorReporter(options: Options) {
  const { maxReports = 20, dedupeWindowMs = 60_000, clock = Date.now } = options;
  if (!Number.isSafeInteger(maxReports) || maxReports < 0 || !Number.isFinite(dedupeWindowMs) || dedupeWindowMs < 0) {
    throw new RangeError('Invalid error report limits');
  }
  const lastSeen = new Map<string, number>();
  let accepted = 0;

  function report(error: unknown, source: Source = 'manual'): boolean {
    if (accepted >= maxReports) return false;
    try {
      const time = clock();
      const name = (error instanceof Error ? error.name : 'Error') || 'Error';
      const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      const frame = error instanceof Error ? error.stack?.split('\n').find(line => /^\s*at\s/.test(line)) ?? '' : '';
      const input = `${name}\0${message}\0${frame}`;
      let hash = 5381;
      for (let i = 0; i < input.length; i++) hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
      const fingerprint = (hash >>> 0).toString(36);
      const previous = lastSeen.get(fingerprint);
      if (previous !== undefined && time - previous < dedupeWindowMs) return false;
      const route = options.getRoute?.().split(/[?#]/, 1)[0]?.slice(0, 256);
      lastSeen.set(fingerprint, time);
      accepted++;
      void Promise.resolve(options.send({ source, name: name.slice(0, 120), time, fingerprint, ...(route ? { route } : {}) })).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  function install(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | undefined = globalThis.window) {
    if (!target) return () => {};
    const onError: EventListener = event => {
      const entry = event as ErrorEvent;
      if (entry.error != null || entry.message) report(entry.error ?? entry.message, 'window');
    };
    const onRejection: EventListener = event => report((event as PromiseRejectionEvent).reason, 'unhandledrejection');
    target.addEventListener('error', onError);
    target.addEventListener('unhandledrejection', onRejection);
    return () => {
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
    };
  }

  return { report, install };
}
