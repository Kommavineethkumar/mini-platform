// Live cards for websites (Labs: `labs.sitecards`, off; docs/design/live-cards.md): what the sidebar may draw of the Browser's
// answer about a tab (`sidebar.action {id, action: "site:card"}`, frame/sidebar/siteCard.tsx). What is in it was written by a web
// page, so it is read again here, field by field: plain text and numbers in three simple shapes, never a link, a button, a picture
// or a colour of its own. Pure.
import { copyShows, readPageCopy, type PageCopy } from "@mini/types/pageCopy";
import type { SbEntry } from "./sidebarModel";

/** The Browser's side: apps/browser/src/core/siteCards.ts `SITE_CARD_ACTION`, `EDIT_CARD_ACTION`. */
export const SITE_CARD_ACTION = "site:card";
export const EDIT_CARD_ACTION = "siteCard";

type Item = { title: string; subtitle?: string; icon?: string; tint?: "ok" | "warn" | "danger" | "accent" };
export type LiveData =
  | { kind: "metric"; value: string; unit?: string; caption?: string }
  | { kind: "progress"; progress: { value: number; max: number; label?: string } }
  | { kind: "list"; items: Item[] };
export type LiveCard = { name: string; at: number; kept: boolean; note: string; data: LiveData; /** The parts as the page draws them (@mini/types/pageCopy), checked. */ copies?: PageCopy[] } | { name: string; note: string; data: null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 140): string => (typeof v === "string" ? v.slice(0, max * 4).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim().slice(0, max) : "");
const maybe = <K extends string>(key: K, v: unknown, max?: number): Partial<Record<K, string>> => { const s = text(v, max); return s ? ({ [key]: s } as Record<K, string>) : {}; };
const TINTS = ["ok", "warn", "danger", "accent"] as const;
const ICONS = ["check", "clock", "warn", "users", "x"];
/** Parts drawn as the page draws them, at most. */
export const LIVE_COPIES = 4;
/** Rows a card draws, at most. */
export const LIVE_ROWS = 6;

function dataOf(v: unknown): LiveData | null {
  if (!isObj(v)) return null;
  if (v.kind === "metric") { const value = text(v.value, 40); return value ? { kind: "metric", value, ...maybe("unit", v.unit, 20), ...maybe("caption", v.caption, 60) } : null; }
  if (v.kind === "progress" && isObj(v.progress)) {
    const { value, max } = v.progress;
    if (typeof value !== "number" || typeof max !== "number" || !(max > 0) || !(value >= 0) || value > max || !Number.isFinite(max)) return null;
    return { kind: "progress", progress: { value, max, ...maybe("label", v.progress.label, 60) } };
  }
  if (v.kind === "list" && Array.isArray(v.items)) {
    const items = v.items.slice(0, LIVE_ROWS).flatMap((i: unknown): Item[] => {
      const title = isObj(i) ? text(i.title) : "";
      if (!isObj(i) || !title) return [];
      const tint = TINTS.find((t) => t === i.tint), icon = ICONS.find((n) => n === i.icon);
      return [{ title, ...maybe("subtitle", i.subtitle, 60), ...(icon ? { icon } : {}), ...(tint ? { tint } : {}) }];
    });
    return items.length ? { kind: "list", items } : null;
  }
  return null;
}

/** The Browser's answer (`{ok, card}`), checked; null when the tab has no live card or the answer is not one. */
export function readLiveCard(raw: unknown): LiveCard | null {
  const c = isObj(raw) ? raw.card : null;
  if (!isObj(c)) return null;
  const name = text(c.name, 60), note = text(c.note, 120);
  if (!name) return null;
  if (c.state === "say") return note ? { name, note, data: null } : null;
  const data = c.state === "live" || c.state === "kept" ? dataOf(c.data) : null;
  if (!data || typeof c.at !== "number" || !Number.isFinite(c.at)) return null;
  const copies = (Array.isArray(c.copies) ? c.copies.slice(0, LIVE_COPIES) : []).flatMap((x: unknown) => { const ok = readPageCopy(x); return ok && copyShows(ok.root) ? [ok] : []; });
  return { name, at: c.at, kept: c.state === "kept", note, data, ...(copies.length ? { copies } : {}) };
}

/** A row that may have a live card: a Browser tab on a web page that is not private, hidden or driven by an agent. */
export const mayHaveLiveCard = (e: SbEntry, browser: string): boolean =>
  e.kind === "tab" && e.appId === browser && !e.private && !e.redacted && !e.state?.agent && /^https?:\/\//i.test(e.url ?? "");
