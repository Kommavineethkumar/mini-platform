// Vitest setup file: gives DOM tests a working `localStorage` and `sessionStorage` on every Node version.
//
// Node 25 and later define both globals themselves, and Node's `localStorage` is undefined unless the process was
// started with `--localstorage-file`. Vitest copies a DOM global onto the test's global object only where Node has
// none, so on those Node versions a DOM test reads Node's and `localStorage.clear()` throws. Where that has happened,
// this installs the DOM library's own storage instead: a fresh happy-dom `Storage`, or the jsdom window's. A global
// that already works is left alone, and without a DOM (the node environment) nothing happens.
//
// `defineMiniApp` (`@mini/sdk/vite`) lists this file in `test.setupFiles`, so every mini app has it. A package with
// its own Vitest config names it there: `setupFiles: ["@mini/types/testStorage.ts"]`.
type Globals = Record<string, unknown> & { jsdom?: { window?: Record<string, unknown> } };

function domStorage(g: Globals, key: string): unknown {
  const fromJsdom = g.jsdom?.window?.[key];
  if (fromJsdom) return fromJsdom;
  try {
    return new (g.Storage as new () => unknown)();
  } catch {
    return undefined; // Node's own Storage cannot be constructed; leave the global as it is
  }
}

const g = globalThis as Globals;
if (g.document) {
  for (const key of ["localStorage", "sessionStorage"]) {
    if (g[key]) continue;
    const value = domStorage(g, key);
    if (value) Object.defineProperty(g, key, { value, configurable: true, enumerable: true, writable: true });
  }
  if (typeof process !== "undefined" && process.env?.MINI_VITEST_SHARED === "1") {
    const doc = g.document as Document;
    try {
      if (doc.body) doc.body.innerHTML = "";
      if (doc.head) doc.head.innerHTML = "";
      const root = doc.documentElement;
      if (root) {
        for (const attr of [...root.attributes]) root.removeAttribute(attr.name);
      }
      doc.title = "";
    } catch { /* stubbed DOM */ }
    try { (g.localStorage as Storage | undefined)?.clear?.(); } catch {}
    try { (g.sessionStorage as Storage | undefined)?.clear?.(); } catch {}
  }
}

export {};
