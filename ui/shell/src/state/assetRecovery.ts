// A shell that cannot load its own assets must not limp on with bare chrome. Two ways it happens:
//  - an update replaced the hashed files under a window that was already open, so a lazily loaded chunk (JS or CSS)
//    is requested with a name that no longer exists (vite reports it as `vite:preloadError`);
//  - the main stylesheet itself failed, which nothing reports: the shell boots and draws every control unstyled.
// Recovery is a reload, and only when it can help: the host's index.html names a different entry than the one running
// (the build changed), or the main stylesheet is still missing after one retry. The shell restores its panes on load, so
// a reload keeps the session. A loop guard keyed to the build being left stops a broken host from reload-looping.

const GUARD_KEY = "mini.assetReload";
/** The same build is not reloaded away from twice within this window. */
export const GUARD_MS = 5 * 60_000;
const ENTRY_RE = /\/assets\/index-[A-Za-z0-9_-]+\.js/;

/** The entry script an index.html names (`/assets/index-<hash>.js`), or null when it names none. */
export function entryOf(html: string): string | null {
  return ENTRY_RE.exec(html)?.[0] ?? null;
}

export interface RecoveryDeps {
  /** The entry this window is running. */
  currentEntry: () => string | null;
  /** The host's index.html right now, bypassing every cache; null when it cannot be read. */
  fetchIndex: () => Promise<string | null>;
  now: () => number;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  reload: () => void;
}

export type Recovery = "reloaded" | "same-build" | "unreadable" | "guarded";

/** Reload onto the new build when the host serves a different one. Never reloads twice from the same build in a row. */
export async function recoverFromStaleBuild(d: RecoveryDeps): Promise<Recovery> {
  const running = d.currentEntry();
  const html = await d.fetchIndex();
  if (html === null) return "unreadable";
  const served = entryOf(html);
  if (!served || !running || served === running) return "same-build";
  return reloadOnce(d, running);
}

/** Reload, unless this build was already reloaded away from moments ago. */
export function reloadOnce(d: RecoveryDeps, from: string | null): Recovery {
  const key = from ?? "unknown";
  try {
    const last = JSON.parse(d.storage?.getItem(GUARD_KEY) ?? "null") as { from?: string; at?: number } | null;
    if (last && last.from === key && typeof last.at === "number" && d.now() - last.at < GUARD_MS) return "guarded";
    d.storage?.setItem(GUARD_KEY, JSON.stringify({ from: key, at: d.now() }));
  } catch { /* storage blocked: reload anyway; a hard failure still shows the error screen on the next load */ }
  d.reload();
  return "reloaded";
}

/** Stylesheets that failed: the document finished loading and the link has no sheet. */
export function failedStylesheets(doc: Pick<Document, "querySelectorAll">): HTMLLinkElement[] {
  return [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')].filter((l) => !l.sheet && !l.disabled);
}

/** Ask for a failed stylesheet again, past any cached failure. Resolves true when it applied. */
export function retryStylesheet(link: HTMLLinkElement, doc: Document = document): Promise<boolean> {
  return new Promise((resolve) => {
    const fresh = doc.createElement("link");
    fresh.rel = "stylesheet";
    fresh.crossOrigin = link.crossOrigin;
    const stamp = `retry=${Date.now()}`;
    try { const url = new URL(link.getAttribute("href") ?? link.href, doc.baseURI); url.searchParams.set("retry", String(Date.now())); fresh.href = url.href; }
    catch { fresh.href = `${link.getAttribute("href") ?? link.href}${(link.getAttribute("href") ?? link.href).includes("?") ? "&" : "?"}${stamp}`; }
    fresh.onload = () => { link.remove(); resolve(true); };
    fresh.onerror = () => { fresh.remove(); resolve(false); };
    (link.parentNode ?? doc.head).insertBefore(fresh, link.nextSibling);
  });
}

function browserDeps(): RecoveryDeps {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { /* blocked */ }
  return {
    currentEntry: () => {
      const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]');
      return s ? entryOf(new URL(s.src, document.baseURI).pathname) : null;
    },
    fetchIndex: async () => {
      try {
        const r = await fetch("/index.html", { cache: "no-store" });
        return r.ok ? await r.text() : null;
      } catch { return null; }
    },
    now: () => Date.now(),
    storage,
    reload: () => location.reload(),
  };
}

let installed = false;
/**
 * Call once, first thing in the entry module. Recovers from a lazy chunk that is gone (`vite:preloadError`, which vite
 * raises for a missing JS chunk and for a missing CSS file a chunk depends on) and checks the main stylesheet once the
 * document has loaded.
 */
export function installAssetRecovery(deps: RecoveryDeps = browserDeps()): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let recovering = false;
  // The failure is not swallowed (vite reads `defaultPrevented` the moment this returns): the importer's own error UI
  // may show for an instant, until the reload replaces it. When the build did not change that UI is the honest answer.
  window.addEventListener("vite:preloadError", () => {
    if (recovering) return;
    recovering = true;
    void recoverFromStaleBuild(deps).then((r) => { if (r !== "reloaded") recovering = false; });
  });
  const checkSheets = async () => {
    const failed = failedStylesheets(document);
    if (!failed.length) return;
    const retried = await Promise.all(failed.map((l) => retryStylesheet(l)));
    if (retried.every(Boolean)) return;
    // Still missing: the files are gone from the host (an update) or it is down. Either way bare chrome is worse than a reload.
    const running = deps.currentEntry();
    if (await recoverFromStaleBuild(deps) === "same-build") reloadOnce(deps, running);
  };
  if (document.readyState === "complete") void checkSheets();
  else window.addEventListener("load", () => void checkSheets(), { once: true });
  // Chrome styles must survive the window being inactive: every stylesheet link the page has is remembered, and on the
  // window coming back (focus, visible again) or the colour scheme changing, a link that was removed is put back, one
  // that was disabled is enabled, and one that failed is retried.
  const seen = new Map<string, HTMLLinkElement>();
  const remember = () => document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((l) => { const h = l.getAttribute("href"); if (h) seen.set(h, l); });
  remember();
  // Lazy chunks add their links later: take each one in as it arrives, so it is known when it goes missing.
  new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach((n) => { if (n instanceof HTMLLinkElement && n.rel === "stylesheet") { const h = n.getAttribute("href"); if (h) seen.set(h, n); } }); }).observe(document.head, { childList: true });
  const restore = () => {
    remember();
    for (const [href, link] of seen) {
      if (!link.isConnected) { if (!document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) document.head.appendChild(link); }
      else if (link.disabled) link.disabled = false;
    }
    void checkSheets();
  };
  window.addEventListener("focus", restore);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") restore(); });
  try { window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", restore); } catch { /* no matchMedia */ }
  new MutationObserver(() => restore()).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}

/** For tests. */
export function resetAssetRecovery(): void { installed = false; }
