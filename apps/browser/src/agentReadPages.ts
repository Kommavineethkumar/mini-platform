// "Agents can only read this page" (D91): a page the person marks is read by agents as before and never changed by them. An
// agent may open it, snapshot it, scroll it and take its text; clicking, typing, choosing, pressing keys and answering its
// dialogs are refused, in the person's tab and in the agent's own. The mark is kept in the Browser's own store
// (`browser.agentReadPages`), per workspace as the tabs are, and only the person sets it (the page's right-click menu and the
// command bar). A page is a site and a path: the query and the #fragment are left out, so a page cannot be reached unmarked
// by adding to its address. The pure rules come first; the store and the guard follow.
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { KV, type Tab } from "./core/types";
import { mini } from "./mini";
import { siteKey } from "./siteLayout";

/** Page keys (`pageKey`), oldest mark first. */
export type ReadPages = readonly string[];

/** The most pages kept. A new mark past it is refused, never traded for an old one: a mark must not lift by itself. */
export const READ_PAGES_MAX = 1000;
const PAGE_KEY_MAX = 1024;

/** The page of `url`: its site and path, a trailing slash aside. Null for anything that is not a web page. */
export function pageKey(url: string | null | undefined): string | null {
  const site = siteKey(url);
  if (!site || !url) return null;
  // Percent-escapes are read once, so the same path written two ways is one page. A path that cannot be read stays as written.
  const written = new URL(url).pathname;
  let path = written;
  try { path = decodeURIComponent(written); } catch { /* as written */ }
  const key = site + path.replace(/\/{2,}/g, "/").replace(/\/$/, "");
  return key.length <= PAGE_KEY_MAX ? key : null;
}

/** What was stored, with anything unusable left out. */
export function parseReadPages(raw: unknown): ReadPages {
  return Array.isArray(raw) ? [...new Set(raw.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= PAGE_KEY_MAX))].slice(0, READ_PAGES_MAX) : [];
}

export function readOnlyFor(list: ReadPages, url: string | null | undefined): boolean {
  const k = pageKey(url);
  return !!k && list.includes(k);
}

/** The marks with `url`'s page marked or not. The same list when nothing changes. */
export function withReadPage(list: ReadPages, url: string | null | undefined, on: boolean): ReadPages {
  const k = pageKey(url);
  if (!k || list.includes(k) === on) return list;
  return on ? [...list, k] : list.filter((x) => x !== k);
}

/** Tabs the mark is offered on: a web page that is not in a private tab, which leaves nothing behind. */
export const tabTakesReadMark = (t: Pick<Tab, "private" | "url"> | undefined): boolean => !!t && !t.private && !!pageKey(t.url);

// ---------------------------------------------------------------- store

/** The marks as this view last read them: what the menu draws. The guard reads the store again. */
export const readPages = signal<ReadPages>([]);

const stored = async (): Promise<{ raw: unknown; list: ReadPages }> => {
  const raw = await mini.kv.get<unknown>(KV.agentReadPages);
  return { raw, list: parseReadPages(raw) };
};

export async function loadReadPages(): Promise<void> {
  const ws = mini.context?.workspace;
  try {
    const { list } = await stored();
    if (mini.context?.workspace === ws) readPages.value = list;
  } catch { /* keep what is shown; the guard reads for itself */ }
}

let writes: Promise<unknown> = Promise.resolve();
/** Mark `tab`'s page, or take the mark off. Null when the tab has no page to mark; throws in plain words when it is not kept. */
export function setReadPage(tab: Pick<Tab, "private" | "url"> | undefined, on: boolean): Promise<{ on: boolean } | null> {
  if (!tab || !tabTakesReadMark(tab)) return Promise.resolve(null);
  const { url } = tab, ws = mini.context?.workspace;
  const run = writes.catch(() => {}).then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { raw, list } = await stored();
      if (mini.context?.workspace !== ws) throw new Error("The tabs workspace changed.");
      const next = withReadPage(list, url, on);
      if (next.length > READ_PAGES_MAX) throw new Error(`You can mark up to ${READ_PAGES_MAX} pages. Take the mark off one you no longer need.`);
      if (next !== list) {
        const swapped = await mini.kv.compareExchange?.(KV.agentReadPages, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.agentReadPages, next);
      }
      readPages.value = next;
      return { on };
    }
    throw new Error("Couldn't keep that for this page. Try again.");
  });
  writes = run;
  return run;
}

/** Read the marks at start and again on a workspace switch. */
export function startReadPages(): () => void {
  const stop = mini.on?.("context", () => { readPages.value = []; void loadReadPages(); }) ?? (() => {});
  void loadReadPages();
  return stop;
}

// ---------------------------------------------------------------- guard

/**
 * Before an agent does anything to a page that could change it. Reads the store, so a mark made in another window counts at
 * once; when the marks cannot be read the answer is no, since a page may be marked.
 */
export async function assertMayChange(tab: Pick<Tab, "url">): Promise<void> {
  if (!pageKey(tab.url)) return;
  let list: ReadPages;
  try { ({ list } = await stored()); } catch {
    throw new MiniApiError("upstream_error", "Mini couldn't check whether agents may change this page, so nothing was done. Try again.");
  }
  if (readOnlyFor(list, tab.url)) {
    throw new MiniApiError("denied_by_rule", "The person marked this page so that agents can only read it. Read it with browser.read.v1 or browser.snapshot.v1, and leave clicking and typing here to the person.", 403, { reason: "page_read_only" });
  }
}
