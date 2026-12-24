// "What came of it" (CONTRACT § 3.8): the shell gives every hand-off to a view an id beside its params, and the view says with it what the
// person made of it (`mini.intents.made`). What the shell knows of a hand-off stays here, in this window's memory: which pane got it, who
// sent it and the way back to it. A view can only speak of what its own pane was given.
import type { Made } from "@mini/types/made";
import { eventWhen } from "./intents";

export interface HandedOver {
  /** The pane that got it, and its app. */
  item: string; app: string;
  /** Who sent it: the host's word, or none for the person's own words. */
  from?: string; back?: { view: string; params: Record<string, unknown> };
  /** What the sender called it. */
  title?: string;
  /** Set once something was made of it: when the ledger has it, and the notice that says so. */
  went?: number; notice?: number;
}

const MOST = 200;
const handed = new Map<string, HandedOver>();
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Pane `item` of `app` is given `params`: the id to send beside them, when they hand something over. */
export function handOver(item: string, app: string, params: unknown): string | undefined {
  const p = rec(params), d = rec(p?.data);
  if (typeof p?.intent !== "string" || !d) return undefined;
  const id = crypto.randomUUID(), b = rec(d.back), at = rec(b?.params);
  const from = typeof p.from === "string" && p.from ? p.from : undefined;
  handed.set(id, {
    item, app, ...(from ? { from } : {}), ...(from && typeof b?.view === "string" && at ? { back: { view: b.view, params: at } } : {}),
    ...(typeof d.title === "string" && d.title.trim() ? { title: d.title.replace(/\s+/g, " ").trim().slice(0, 120) } : {}),
  });
  for (const k of [...handed.keys()].slice(0, Math.max(0, handed.size - MOST))) handed.delete(k);
  return id;
}

/** The hand-off `sent` names, when pane `item` of `app` was the one that got it. */
export function handedOver(sent: string, item: string, app: string): HandedOver | undefined {
  const h = handed.get(sent);
  return h && h.item === item && h.app === app ? h : undefined;
}

const NOUN: Readonly<Record<Made["kind"], [string, string]>> = { task: ["Task", "tasks"], event: ["Event", "events"], note: ["Note", "notes"], file: ["File", "files"], tile: ["Tile", "tiles"], "focus block": ["Focus block", "focus blocks"] };
/** "Event on Mon 28 Dec, 10:00", "5 tasks", "Note". */
export function madeWords(m: Pick<Made, "kind" | "count" | "at">): string {
  const [one, many] = NOUN[m.kind], when = m.at === undefined ? "" : eventWhen(m.at, undefined);
  return m.count ? `${m.count} ${many}` : when ? `${one} on ${when}` : one;
}
