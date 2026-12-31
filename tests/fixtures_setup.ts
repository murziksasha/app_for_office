import { buildFixtures } from '../fixtures/buildBinaryFixtures';

if (typeof (Uint8Array.prototype as any).toHex !== 'function') {
  (Uint8Array.prototype as any).toHex = function () {
    return Array.from(this as unknown as Uint8Array)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  };
}

if (typeof (Math as any).sumPrecise !== 'function') {
  (Math as any).sumPrecise = function (items: Iterable<number>) {
    let sum = 0;
    for (const item of items) {
      sum += Number(item);
    }
    return sum;
  };
}

/**
 * In-memory Web Storage used by every test file.
 *
 * Node 25 exposes a global `localStorage` getter that shadows the jsdom one and
 * is unusable unless Node was started with `--localstorage-file` (then
 * `localStorage.clear is not a function`). When that flag points at a file, all
 * Vitest workers share it, which made storage-dependent tests such as
 * theme_toggle race in parallel runs. A fresh in-memory Storage per test file
 * removes both problems on Node 24 and Node 25.
 */
export class MemoryStorage implements Storage {
  #items = new Map<string, string>();

  get length(): number {
    return this.#items.size;
  }

  clear(): void {
    this.#items.clear();
  }

  getItem(key: string): string | null {
    const value = this.#items.get(String(key));
    return value === undefined ? null : value;
  }

  key(index: number): string | null {
    return Array.from(this.#items.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.#items.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.#items.set(String(key), String(value));
  }
}

function installStorage(name: 'localStorage' | 'sessionStorage'): void {
  const storage = new MemoryStorage();
  const define = (target: object | undefined) => {
    if (!target) return;
    try {
      Object.defineProperty(target, name, { value: storage, configurable: true, writable: true });
    } catch {
      // A non-configurable host property cannot be replaced; tests that stub storage still work.
    }
  };
  define(globalThis);
  if (typeof window !== 'undefined' && (window as unknown) !== globalThis) define(window);
}

if (typeof window !== 'undefined') {
  installStorage('localStorage');
  installStorage('sessionStorage');
}

await buildFixtures();
