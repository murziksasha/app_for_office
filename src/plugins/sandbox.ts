/**
 * Sandboxed plugin runtime: each plugin (or macro run) gets a hidden iframe
 * with sandbox="allow-scripts" and no allow-same-origin, so it has an opaque
 * origin: no access to the Folio DOM, storage, or Tauri. A CSP inside the
 * frame blocks network access (connect-src 'none'). Communication is only
 * postMessage RPC, and the host checks event.source against the frame window.
 */
import { FOLIO_PLUGIN_API_VERSION } from './api';
import { RPC_TAG, isRpcRequest, respondToRpc, type RpcHostOptions } from './host';

export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src 'none'; style-src 'unsafe-inline'; font-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'";

/** Bootstrap that defines the folio object inside the frame. */
export const SANDBOX_BOOTSTRAP = [
  "(function () {",
  "  var pending = {};",
  "  var seq = 0;",
  "  var buttons = {};",
  "  function call(method, args) {",
  "    return new Promise(function (resolve, reject) {",
  "      seq += 1;",
  "      pending[seq] = { resolve: resolve, reject: reject };",
  "      parent.postMessage({ tag: TAG, type: 'call', id: seq, method: method, args: args }, '*');",
  "    });",
  "  }",
  "  function m(method) {",
  "    return function () { return call(method, Array.prototype.slice.call(arguments)); };",
  "  }",
  "  var folio = {",
  "    apiVersion: API_VERSION,",
  "    pluginId: '',",
  "    app: { getActive: m('app.getActive') },",
  "    document: {",
  "      getText: m('document.getText'),",
  "      getSelection: m('document.getSelection'),",
  "      replaceSelection: m('document.replaceSelection'),",
  "      insertText: m('document.insertText'),",
  "      appendText: m('document.appendText'),",
  "      replaceAll: m('document.replaceAll')",
  "    },",
  "    sheet: {",
  "      getSelection: m('sheet.getSelection'),",
  "      getCell: m('sheet.getCell'),",
  "      getRange: m('sheet.getRange'),",
  "      getSheetNames: m('sheet.getSheetNames'),",
  "      setCell: m('sheet.setCell'),",
  "      setCells: m('sheet.setCells'),",
  "      setRange: m('sheet.setRange')",
  "    },",
  "    slides: {",
  "      getOutline: m('slides.getOutline'),",
  "      getActiveIndex: m('slides.getActiveIndex'),",
  "      addSlides: m('slides.addSlides')",
  "    },",
  "    ribbon: {",
  "      addButton: function (button) {",
  "        if (!button || typeof button !== 'object') return Promise.reject(new Error('Button must be an object.'));",
  "        var id = String(button.id || '');",
  "        if (typeof button.onClick === 'function') buttons[id] = button.onClick;",
  "        return call('ribbon.addButton', [{ id: id, label: String(button.label || id), title: button.title, kinds: button.kinds }]);",
  "      }",
  "    },",
  "    ui: { notify: m('ui.notify') },",
  "    storage: { get: m('storage.get'), set: m('storage.set') }",
  "  };",
  "  Object.defineProperty(window, 'folio', { value: Object.freeze(folio), writable: false });",
  "  function report(type, extra) {",
  "    var msg = { tag: TAG, type: type };",
  "    for (var k in extra) msg[k] = extra[k];",
  "    parent.postMessage(msg, '*');",
  "  }",
  "  window.addEventListener('error', function (e) { report('log', { level: 'error', message: String(e.message || e.error) }); });",
  "  window.addEventListener('unhandledrejection', function (e) { report('log', { level: 'error', message: String((e.reason && e.reason.message) || e.reason) }); });",
  "  window.addEventListener('message', function (event) {",
  "    if (event.source !== parent) return;",
  "    var data = event.data;",
  "    if (!data || data.tag !== TAG) return;",
  "    if (data.type === 'result') {",
  "      var p = pending[data.id];",
  "      if (!p) return;",
  "      delete pending[data.id];",
  "      if (data.ok) p.resolve(data.value);",
  "      else p.reject(new Error(data.error || 'Plugin call failed'));",
  "      return;",
  "    }",
  "    if (data.type === 'load') {",
  "      folio.pluginId = String(data.pluginId || '');",
  "      try {",
  "        (0, eval)(String(data.code || ''));",
  "        Promise.resolve().then(function () { report('loaded', {}); });",
  "      } catch (err) {",
  "        report('failed', { message: String((err && err.message) || err) });",
  "      }",
  "      return;",
  "    }",
  "    if (data.type === 'invoke') {",
  "      var fn = buttons[data.buttonId];",
  "      if (!fn) { report('invoked', { invokeId: data.invokeId, ok: false, error: 'Unknown button' }); return; }",
  "      Promise.resolve().then(function () { return fn(); }).then(",
  "        function () { report('invoked', { invokeId: data.invokeId, ok: true }); },",
  "        function (err) { report('invoked', { invokeId: data.invokeId, ok: false, error: String((err && err.message) || err) }); }",
  "      );",
  "      return;",
  "    }",
  "    if (data.type === 'run-macro') {",
  "      Promise.resolve().then(function () {",
  "        var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;",
  "        var fn = new AsyncFunction('folio', String(data.code || ''));",
  "        return fn(folio);",
  "      }).then(",
  "        function (value) {",
  "          var out;",
  "          try { out = value === undefined ? undefined : JSON.parse(JSON.stringify(value)); } catch (e) { out = String(value); }",
  "          report('macro-done', { ok: true, value: out });",
  "        },",
  "        function (err) { report('macro-done', { ok: false, error: String((err && err.message) || err) }); }",
  "      );",
  "    }",
  "  });",
  "  report('ready', {});",
  "})();",
].join('\n').split('TAG').join("'" + RPC_TAG + "'").replace('API_VERSION', String(FOLIO_PLUGIN_API_VERSION));

export function sandboxHtml(): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    SANDBOX_CSP +
    '"></head><body><script>' +
    SANDBOX_BOOTSTRAP +
    '</script></body></html>'
  );
}

export interface SandboxOptions extends RpcHostOptions {
  onLog?: (level: string, message: string) => void;
  loadTimeoutMs?: number;
}

export class PluginSandbox {
  private iframe: HTMLIFrameElement;
  private ready: Promise<void>;
  private listener: (event: MessageEvent) => void;
  private invokeSeq = 0;
  private invokes = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  private macroWaiter: { resolve: (v: unknown) => void; reject: (e: Error) => void } | null = null;
  private loadedResolve: (() => void) | null = null;
  private loadedReject: ((e: Error) => void) | null = null;
  private disposed = false;

  constructor(private options: SandboxOptions, container?: HTMLElement) {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    iframe.dataset.folioPlugin = options.owner;
    iframe.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden;';
    let resolveReady!: () => void;
    this.ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    this.listener = (event: MessageEvent) => {
      if (this.disposed || event.source !== iframe.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.tag !== RPC_TAG) return;
      if (isRpcRequest(data)) {
        void respondToRpc(this.options, data).then((response) => {
          iframe.contentWindow?.postMessage(response, '*');
        });
        return;
      }
      switch (data.type) {
        case 'ready':
          resolveReady();
          break;
        case 'loaded':
          this.loadedResolve?.();
          break;
        case 'failed':
          this.loadedReject?.(new Error(String(data.message || 'Plugin failed to load')));
          break;
        case 'log':
          this.options.onLog?.(String(data.level || 'log'), String(data.message || ''));
          break;
        case 'invoked': {
          const waiter = this.invokes.get(data.invokeId);
          if (!waiter) break;
          this.invokes.delete(data.invokeId);
          if (data.ok) waiter.resolve();
          else waiter.reject(new Error(String(data.error || 'Plugin button failed')));
          break;
        }
        case 'macro-done': {
          const waiter = this.macroWaiter;
          this.macroWaiter = null;
          if (!waiter) break;
          if (data.ok) waiter.resolve(data.value);
          else waiter.reject(new Error(String(data.error || 'Macro failed')));
          break;
        }
      }
    };
    window.addEventListener('message', this.listener);
    iframe.srcdoc = sandboxHtml();
    (container || document.body).appendChild(iframe);
    this.iframe = iframe;
  }

  private post(message: Record<string, unknown>): void {
    this.iframe.contentWindow?.postMessage({ tag: RPC_TAG, ...message }, '*');
  }

  private withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(label + ' timed out.')), ms);
      promise.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        }
      );
    });
  }

  /** Loads plugin code and waits until it has run. */
  async load(code: string): Promise<void> {
    await this.withTimeout(this.ready, this.options.loadTimeoutMs ?? 10000, 'Plugin sandbox start');
    const done = new Promise<void>((resolve, reject) => {
      this.loadedResolve = resolve;
      this.loadedReject = reject;
    });
    this.post({ type: 'load', code, pluginId: this.options.owner });
    await this.withTimeout(done, this.options.loadTimeoutMs ?? 10000, 'Plugin load');
  }

  async invokeButton(buttonId: string, timeoutMs = 60000): Promise<void> {
    this.invokeSeq += 1;
    const invokeId = this.invokeSeq;
    const done = new Promise<void>((resolve, reject) => {
      this.invokes.set(invokeId, { resolve, reject });
    });
    this.post({ type: 'invoke', buttonId, invokeId });
    return this.withTimeout(done, timeoutMs, 'Plugin button');
  }

  async runMacro(code: string, timeoutMs = 60000): Promise<unknown> {
    await this.withTimeout(this.ready, this.options.loadTimeoutMs ?? 10000, 'Macro sandbox start');
    const done = new Promise<unknown>((resolve, reject) => {
      this.macroWaiter = { resolve, reject };
    });
    this.post({ type: 'run-macro', code });
    return this.withTimeout(done, timeoutMs, 'Macro');
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('message', this.listener);
    this.iframe.remove();
  }
}
