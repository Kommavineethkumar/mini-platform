// `page.links` v1 (docs/design/page-links.md, developer/page-links.md): which of an app's things name a web page, so Mini's
// Browser can say on a page "3 things link here" and open each one where it lives.
//
// It is ACTION-based, like `kept.items` (kept.ts): an app answers one read-only worker action, `<ns>.page.links.v1`, headlessly,
// and the Browser finds the apps that have one in Mini's action catalogue. The direction is the point. The Browser is never the
// one to say which page is open: it asks each app once for ALL the pages its things name, keeps the answer in memory, and
// compares there. So no app, no page and no activity row ever learns what a person is looking at.
//
//   // a provider's worker
//   if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };        // the Browser acting for the person, nobody else
//   const found = pageLinksCollector();
//   for (const t of tasks) found.add({ id: t.id, title: t.title, kind: "Task", sub: t.column, updatedAt: t.updatedAt,
//     open: { view: "main", params: { task: t.id } } }, pagesIn(t.notes));
//   return found.answer();
//
//   // the consumer (the Browser)
//   const apps = findPageLinksProviders(await mini.cap("actions.invoke", "list", {}), { exclude: mini.app.id });
//   const links = parsePageLinks((await mini.invoke(apps[0].action, {}, { waitMs: 0 })).output);   // never throws; null = nonsense
//
// Everything here is pure (no SDK, no DOM, no `URL`: a worker's runtime has none), so workers, the Browser and the tests share
// one copy. The parsers are the boundary (docs/INTEGRATION.md, rule 4): they never throw, drop what cannot be trusted and cap.
import * as MINI from "@mini/types/appIds";
import { keptLine, parseKeptAddress, parseKeptOpen, type KeptOpen } from "./kept";
import { isRecord } from "./protocol";

export const PAGE_LINKS_INTERFACE = "page.links";
export const PAGE_LINKS_VERSION = "1.0.0";
/** The action id a provider answers: its own action namespace, then this. */
export const PAGE_LINKS_SUFFIX = ".page.links.v1";
/** The one app that may ask. */
export const PAGE_LINKS_ASKER = MINI.browser;

export const PAGE_LINKS_LIMITS = {
  /** Things in one answer, the most recently changed first. */
  items: 1000,
  /** Pages one thing may name. */
  pagesPerItem: 40,
  /** Pages in one answer, over all its things. */
  pages: 5000,
  id: 128, title: 200, kind: 24, sub: 120, address: 2048,
} as const;

/** One thing of the app's that names web pages. */
export interface PageLinksItem {
  /** At most 128 characters, stable, the app's own id. */
  id: string;
  /** What the person calls it: one line of plain text, at most 200 characters. */
  title: string;
  /** What it is, in one or two everyday words: "Task", "Note", "Event". At most 24 characters. */
  kind?: string;
  /** One muted line that tells two alike apart: a column, a date, a board's name. At most 120 characters. */
  sub?: string;
  /** Milliseconds since the epoch. */
  updatedAt?: number;
  /** A view of the PROVIDER's own app that shows the thing, with the params it already takes (at most 1 KB of JSON). */
  open: KeptOpen;
  /** The http(s) addresses it names, as they were written. */
  pages: string[];
}

export interface PageLinks {
  items: PageLinksItem[];
  /** There were more things than fit. */
  more?: boolean;
}

// ---------------------------------------------------------------- addresses

/**
 * An address in running text starts a word: at the start, after white space or after an opening bracket, quote or Markdown
 * mark, so `https://b.example/x` after `?u=` is part of that other address and never one of its own. A bare `www.` counts too.
 */
const IN_TEXT = /(^|[\s([<>{"'`*_~|“‘«])((?:https?:\/\/|www\.)[^\s<>"'`\\]+)/gi;

/** Cut what follows an address in a sentence or a Markdown link: closing punctuation, and a `)` it did not open. */
function trimTail(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (last === undefined) return u;
    if (".,;:!?'\"*_~]}”’»|".includes(last)) { u = u.slice(0, -1); continue; }
    if (last === ")" && u.split(")").length > u.split("(").length) { u = u.slice(0, -1); continue; }
    return u;
  }
}

/** `raw` as an http(s) address a provider may name, or null: no user name or password, no white space, at most 2048 characters. */
export function pageAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const url = /^www\./i.test(s) ? `https://${s}` : s;
  return parseKeptAddress(url) ? url : null;
}

/** Every http(s) address written in `text`, once each, in order, at most `max`. */
export function pagesIn(text: unknown, max: number = PAGE_LINKS_LIMITS.pagesPerItem): string[] {
  if (typeof text !== "string" || !/https?:\/\/|www\./i.test(text)) return [];
  const out = new Set<string>();
  for (const m of text.matchAll(IN_TEXT)) {
    const a = pageAddress(trimTail(m[2] ?? ""));
    if (a) out.add(a);
    if (out.size >= max) break;
  }
  return [...out];
}

// ---------------------------------------------------------------- the provider's side

/** True when the host-verified caller is the Browser itself with no agent run (`task`) attached. Everyone else hears nothing. */
export function isPageLinksActor(actor: { kind?: string; appId?: string } | undefined, task?: unknown): boolean {
  return actor?.kind === "app" && actor.appId === PAGE_LINKS_ASKER && !(typeof task === "string" && task);
}

/** Gathers a provider's things and answers within the limits: a thing with no page is left out, the newest stay when there are too many. */
export function pageLinksCollector() {
  const rows: PageLinksItem[] = [];
  return {
    /** `pages`: addresses as they stand (use `pagesIn` for text). What is not an http(s) address is dropped. */
    add(item: Omit<PageLinksItem, "pages">, pages: readonly unknown[]): void {
      const own = [...new Set(pages.flatMap((p) => pageAddress(p) ?? []))].slice(0, PAGE_LINKS_LIMITS.pagesPerItem);
      const row = own.length ? parsePageLinksItem({ ...item, pages: own }) : null;
      if (row) rows.push(row);
    },
    answer(): PageLinks {
      const sorted = [...rows].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      const items: PageLinksItem[] = [];
      let left: number = PAGE_LINKS_LIMITS.pages;
      for (const r of sorted) {
        if (items.length >= PAGE_LINKS_LIMITS.items || r.pages.length > left) return { items, more: true };
        left -= r.pages.length;
        items.push(r);
      }
      return { items };
    },
  };
}

// ---------------------------------------------------------------- the consumer's side

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/** One thing, or null when it cannot be used: no usable id, title, way to open it or page. Text is cut to one line; unknown fields are not copied. */
export function parsePageLinksItem(raw: unknown): PageLinksItem | null {
  try {
    if (!isRecord(raw)) return null;
    const id = own(raw, "id");
    if (typeof id !== "string" || !id || id.length > PAGE_LINKS_LIMITS.id || id !== keptLine(id, PAGE_LINKS_LIMITS.id)) return null;
    const title = keptLine(own(raw, "title"), PAGE_LINKS_LIMITS.title);
    const open = parseKeptOpen(own(raw, "open"));
    const given = own(raw, "pages");
    if (!title || !open || !Array.isArray(given)) return null;
    const pages = [...new Set(given.slice(0, PAGE_LINKS_LIMITS.pagesPerItem * 2).flatMap((p) => pageAddress(p) ?? []))].slice(0, PAGE_LINKS_LIMITS.pagesPerItem);
    if (!pages.length) return null;
    const out: PageLinksItem = { id, title, open, pages };
    const kind = keptLine(own(raw, "kind"), PAGE_LINKS_LIMITS.kind);
    if (kind) out.kind = kind;
    const sub = keptLine(own(raw, "sub"), PAGE_LINKS_LIMITS.sub);
    if (sub) out.sub = sub;
    const at = own(raw, "updatedAt");
    if (typeof at === "number" && Number.isFinite(at) && at > 0 && at <= 253_402_300_799_999) out.updatedAt = Math.floor(at);
    return out;
  } catch {
    return null;
  }
}

/** A `<ns>.page.links.v1` answer, or null when it is not one. Bad things are dropped, a repeated id keeps the first, every count is capped. Never throws. */
export function parsePageLinks(raw: unknown): PageLinks | null {
  try {
    if (!isRecord(raw)) return null;
    const given = own(raw, "items");
    if (!Array.isArray(given)) return null;
    const items: PageLinksItem[] = [];
    const seen = new Set<string>();
    let left: number = PAGE_LINKS_LIMITS.pages;
    for (const r of given.slice(0, PAGE_LINKS_LIMITS.items * 2)) {
      const item = parsePageLinksItem(r);
      if (!item || seen.has(item.id)) continue;
      if (items.length >= PAGE_LINKS_LIMITS.items || item.pages.length > left) return { items, more: true };
      seen.add(item.id);
      left -= item.pages.length;
      items.push(item);
    }
    return own(raw, "more") === true || given.length > PAGE_LINKS_LIMITS.items * 2 ? { items, more: true } : { items };
  } catch {
    return null;
  }
}

/** One app that answers `page.links`, as the action catalogue names it: who was asked is this, never the reply. */
export interface PageLinksProvider { appId: string; appName: string; action: string }

const ACTION = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\.page\.links\.v1$/;
const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;

/** The apps that answer `page.links`, from the action catalogue: read-only actions answered by a worker, one for an app, by app name. Never throws. */
export function findPageLinksProviders(catalog: unknown, opts: { exclude?: string } = {}): PageLinksProvider[] {
  try {
    const list = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(own(catalog, "actions")) ? (own(catalog, "actions") as unknown[]) : [];
    const out = new Map<string, PageLinksProvider>();
    for (const a of list.slice(0, 5000)) {
      if (!isRecord(a)) continue;
      const appId = own(a, "appId"), action = own(a, "id");
      if (typeof appId !== "string" || !APP_ID.test(appId) || appId === opts.exclude || typeof action !== "string" || !ACTION.test(action)) continue;
      if (own(a, "sideEffect") !== "none" || own(a, "handler") !== "worker") continue;
      const was = out.get(appId);
      if (!was || action < was.action) out.set(appId, { appId, appName: keptLine(own(a, "appName"), 60) ?? appId, action });
    }
    return [...out.values()].sort((a, b) => a.appName.localeCompare(b.appName) || (a.appId < b.appId ? -1 : 1));
  } catch {
    return [];
  }
}
