// The Browser's one place that touches `@mini/sdk`: the `mini` client, plus the few shell facts the SDK does not keep
// for us (is this view visible, where is its iframe, which instance am I).
//
// Outside the shell (a page opened directly in a tab: `vite dev`, a screenshot harness) the Browser keeps working:
//  * `?host=<url>&token=<token>` talks to a real or dev host with that token (same convention as the Portal);
//  * otherwise kv lives in localStorage and every other capability answers `unsupported_role`.
// Either way the Browser then shows pages in its own <iframe> (see pages.ts).
import { createMini, mini as sdkMini, windowEnv, type Bounds, type InitInfo, type Mini, type Slot } from "@mini/sdk";

const query = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const top = typeof window !== "undefined" && window.parent === window;
const devHost = query.get("host");
const devToken = query.get("token");

/** True when the page is not framed by the shell. */
export const standalone = top;

// ---------------------------------------------------------------- storage-only host for standalone previews

const LS = "mini.browser.dev.";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A just-enough host for `storage.kv` (localStorage) and `notify`; everything else is `unsupported_role`. */
export async function standaloneFetch(url: string, init?: RequestInit): Promise<Response> {
  const m = /\/api\/v1\/cap\/([^/?]+)\/([^/?]+)/.exec(url);
  if (!m) return json(404, { error: { code: "not_found", message: "Only capabilities are available outside the Mini desktop app." } });
  const [, capability, op] = m;
  let a: Record<string, any> = {};
  try { a = init?.body ? JSON.parse(String(init.body)) : {}; } catch { /* empty */ }
  if (capability === "storage.kv") {
    if (op === "get") { const v = localStorage.getItem(LS + a.key); return json(200, { value: v == null ? null : JSON.parse(v) }); }
    if (op === "set") { localStorage.setItem(LS + a.key, JSON.stringify(a.value)); return json(200, {}); }
    if (op === "delete") { localStorage.removeItem(LS + a.key); return json(200, {}); }
    if (op === "list") return json(200, { keys: Object.keys(localStorage).filter((k) => k.startsWith(LS + (a.prefix ?? ""))).map((k) => k.slice(LS.length)) });
  }
  if (capability === "notify") return json(200, {});
  return json(501, { error: { code: "unsupported_role", message: `${capability} is not available outside the Mini desktop app.` } });
}

export const mini: Mini = top && !(devHost && devToken)
  ? createMini({ bridge: windowEnv(), fetch: standaloneFetch, root: document.documentElement, document })
  : sdkMini;

/** Handshake with the shell (or set up the standalone preview). Safe to call repeatedly. */
export function ready(): Promise<InitInfo> {
  if (!top) return mini.ready();
  const dark = query.get("theme") ? query.get("theme") === "dark" : !!matchMedia?.("(prefers-color-scheme: dark)").matches;
  return mini.ready({
    standalone: {
      hostUrl: devHost ?? "http://standalone.invalid", token: devToken ?? "standalone-dev-token",
      app: { id: "dev.mini.browser", version: "dev" },
      view: { id: query.get("view") ?? "main", instance: query.get("instance") ?? "standalone", slot: (query.get("slot") as Slot) ?? "pane" },
      context: { workspace: "local:standalone" }, theme: dark ? "dark" : "light",
    },
  });
}

// ---------------------------------------------------------------- shell facts

/** The shell sends `visibility` right after `init`, before the views mount; remember the latest value. */
let visibleNow = true;
mini.on("visibility", (v) => { visibleNow = v; });
export const isVisible = () => visibleNow;

let lastRect: Bounds | null = null;
mini.on("rect", (r) => { lastRect = r; });

/** Rect of this app's iframe in window coordinates; null when there is no shell (standalone) or it did not answer. */
export async function iframeRect(): Promise<Bounds | null> {
  if (standalone) return null;
  if (lastRect) return lastRect;
  try { lastRect = await mini.ui.rect(); return lastRect; } catch { return null; }
}

export const viewId = () => (mini.isReady ? mini.view.id : "main");
export const viewInstance = () => (mini.isReady ? mini.view.instance : "main");
export const viewParams = (): Record<string, any> => ((mini.isReady ? mini.view.params : undefined) ?? {}) as Record<string, any>;
