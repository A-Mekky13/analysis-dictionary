/** Bounded immutable-file cache. Consumer cancellation never cancels another reader. */
export function createRequestCache(limit = 64) {
  const ready = new Map<string, unknown>();
  const pending = new Map<string, Promise<unknown>>();
  return function read<T>(key: string, loader: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let request: Promise<T>;
    if (ready.has(key)) {
      const value = ready.get(key) as T;
      ready.delete(key);
      ready.set(key, value);
      request = Promise.resolve(value);
    } else {
      request = pending.get(key) as Promise<T>;
      if (!request) {
        request = Promise.resolve().then(loader).then(value => {
          ready.set(key, value);
          while (ready.size > limit) ready.delete(ready.keys().next().value!);
          return value;
        }).finally(() => pending.delete(key));
        pending.set(key, request);
      }
    }
    if (!signal) return request;
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      request.then(value => {
        if (!signal.aborted) resolve(value);
      }, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  };
}
