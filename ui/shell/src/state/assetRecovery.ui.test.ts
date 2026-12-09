// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { failedStylesheets, installAssetRecovery, resetAssetRecovery, retryStylesheet, type RecoveryDeps } from "./assetRecovery";

const flush = () => new Promise((r) => setTimeout(r, 0));
const OLD = "/assets/index-OLDHASH.js";

function deps(served: string | null): RecoveryDeps & { reload: ReturnType<typeof vi.fn> } {
  const mem = new Map<string, string>();
  return {
    currentEntry: () => OLD,
    fetchIndex: async () => served,
    now: () => 5_000_000,
    storage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
    reload: vi.fn(),
  } as never;
}

beforeEach(() => {
  resetAssetRecovery();
  const hd = (window as unknown as { happyDOM?: { setURL(u: string): void; settings?: Record<string, unknown> } }).happyDOM;
  hd?.setURL("http://127.0.0.1:7479/");
  if (hd?.settings) hd.settings.disableCSSFileLoading = true; // the test decides when a stylesheet loads or fails
  document.head.innerHTML = "";
});

describe("vite:preloadError", () => {
  it("reloads onto the new build when a lazy chunk is gone", async () => {
    const d = deps('<script type="module" src="/assets/index-NEWHASH.js"></script>');
    installAssetRecovery(d);
    window.dispatchEvent(new Event("vite:preloadError"));
    await flush();
    expect(d.reload).toHaveBeenCalledOnce();
  });
  it("leaves the error alone when the build did not change", async () => {
    const d = deps(`<script type="module" src="${OLD}"></script>`);
    installAssetRecovery(d);
    const e = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(e);
    await flush();
    expect(d.reload).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });
  it("answers a burst of failures with one check", async () => {
    const d = deps('<script type="module" src="/assets/index-NEWHASH.js"></script>');
    const fetchIndex = vi.fn(d.fetchIndex);
    installAssetRecovery({ ...d, fetchIndex });
    for (let i = 0; i < 5; i++) window.dispatchEvent(new Event("vite:preloadError"));
    await flush();
    expect(fetchIndex).toHaveBeenCalledTimes(1);
  });
});

describe("main stylesheet", () => {
  const link = (href: string, sheet: unknown, disabled = false) => ({ href, sheet, disabled }) as unknown as HTMLLinkElement;
  const docOf = (...links: HTMLLinkElement[]) => ({ querySelectorAll: () => links }) as unknown as Document;
  it("names the stylesheets that never applied", () => {
    const bad = link("/assets/index-gone.css", null);
    expect(failedStylesheets(docOf(link("/assets/index-ok.css", {}), bad, link("/assets/off.css", null, true)))).toEqual([bad]);
  });
  // happy-dom reports a stylesheet it will not fetch as failed the moment it is inserted, so the retry is driven with a
  // minimal document where the test decides when the new link loads or fails.
  type Fake = Record<string, unknown>;
  type FakeLink = Fake & { href: string; onload(): void; onerror(): void };
  function fakeDoc() {
    const created: Fake[] = [];
    const inserted: Fake[] = [];
    const doc = { baseURI: "http://127.0.0.1:7479/", head: {}, createElement: () => { const l: Fake = { setAttribute() {}, remove() { l.removed = true; } }; created.push(l); return l; } };
    const parent = { insertBefore: (n: Fake) => { inserted.push(n); } };
    const dead: Fake = { getAttribute: () => "/assets/index-gone.css", href: "http://127.0.0.1:7479/assets/index-gone.css", crossOrigin: "anonymous", parentNode: parent, nextSibling: null, remove() { dead.removed = true; } };
    return { doc: doc as unknown as Document, dead: dead as unknown as HTMLLinkElement, deadRaw: dead, fresh: () => created[0] as FakeLink, inserted };
  }
  it("retries a failed stylesheet under a fresh URL and drops the dead link when it loads", async () => {
    const f = fakeDoc();
    const p = retryStylesheet(f.dead, f.doc);
    expect(f.inserted).toHaveLength(1);
    expect(f.fresh().href).toMatch(/\/assets\/index-gone\.css\?retry=\d+$/);
    f.fresh().onload();
    expect(await p).toBe(true);
    expect(f.deadRaw.removed).toBe(true);
  });
  it("reports a retry that fails too and keeps the original", async () => {
    const f = fakeDoc();
    const p = retryStylesheet(f.dead, f.doc);
    f.fresh().onerror();
    expect(await p).toBe(false);
    expect(f.fresh().removed).toBe(true);
    expect(f.deadRaw.removed).toBeUndefined();
  });
});

describe("chrome styles through the window being inactive", () => {
  beforeEach(() => { resetAssetRecovery(); document.head.innerHTML = ""; document.documentElement.className = ""; });
  const mk = (href: string) => { const l = document.createElement("link"); l.rel = "stylesheet"; l.setAttribute("href", href); document.head.append(l); return l; };

  it("puts back a stylesheet removed while the window was away, when it returns", () => {
    const tb = mk("/assets/TopBand-AAA.css");
    installAssetRecovery(deps(null));
    tb.remove();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.head.querySelector('link[href="/assets/TopBand-AAA.css"]')).toBeTruthy();
  });

  it("puts back a lazily added stylesheet that went missing", async () => {
    installAssetRecovery(deps(null));
    const late = mk("/assets/Panes-AAA.css");
    await new Promise((r) => setTimeout(r, 10));
    late.remove();
    window.dispatchEvent(new Event("focus"));
    expect(document.head.querySelector('link[href="/assets/Panes-AAA.css"]')).toBeTruthy();
  });

  it("enables a stylesheet that was disabled, when the scheme class changes while the window is inactive", async () => {
    const sb = mk("/assets/Sidebar-AAA.css");
    installAssetRecovery(deps(null));
    sb.disabled = true;
    document.documentElement.classList.toggle("dark");
    await Promise.resolve(); await new Promise((r) => setTimeout(r, 0));
    expect(sb.disabled).toBe(false);
  });

  it("keeps the theme-pack attributes and Liquid Glass classes it is not responsible for", () => {
    const root = document.documentElement;
    root.setAttribute("data-frame", "lamp"); root.classList.add("mini-vibrant", "mini-macos"); root.setAttribute("data-overlays-lifted", "");
    mk("/assets/TopBand-AAA.css");
    installAssetRecovery(deps(null));
    window.dispatchEvent(new Event("blur")); root.classList.toggle("dark"); window.dispatchEvent(new Event("focus"));
    expect([root.getAttribute("data-frame"), root.classList.contains("mini-vibrant"), root.classList.contains("mini-macos"), root.hasAttribute("data-overlays-lifted")]).toEqual(["lamp", true, true, true]);
  });
});
