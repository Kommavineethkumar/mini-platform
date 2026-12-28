// `linked.items` (developer/linked-items.md): how an app lets its items be linked to items of other apps, so that a bill, its note
// and its event lead to each other. The app keeps its items. Platform tools keeps which two belong together, and asks the app what
// one is called each time a link is shown, so a name never outlives its item.
//
//   // in the worker
//   async "bills.linked.items.v1"(input, ctx) {
//     const who = whoAsksLinked(ctx.actor, ctx.task);            // "person", "assistant", or it throws for anybody else
//     return linkedItems(input, (await all(ctx)).map((b) => ({ key: mineKey(b.id), title: b.name, kind: "Bill" })));
//   }
//   // in the view
//   mini.shared.linkable(open ? { key: mineKey(open.id), title: open.name } : null);
//   mini.shared.onOpen((key) => { const id = mineId(key); if (id) openBill(id); });
//
// Everything here is pure, so a worker, a view and the tests share one copy. The parsers keep only what the spec names.
import { LINKS_APP, meansKey, parsePreview, type ItemFact, type ItemState } from "@mini/types/linkedItem";
import { parseSharedKey } from "@mini/types/sharedItem";
import { keptLine } from "./kept";
import { isRecord } from "./protocol";

export { MINE, PREVIEW_LIMITS, meansKey, mineId, mineKey, type ItemFact, type ItemState, type ItemTone } from "@mini/types/linkedItem";

export const LINKED_INTERFACE = "linked.items";
export const LINKED_LIMITS = { keys: 100, found: 20, title: 120, kind: 24, detail: 120, query: 200 } as const;

export interface LinkedItem {
  /** What `mini.shared.onOpen` hears when it is opened: `mineKey(id)`, or the key of an item the team shares. */
  key: string;
  title: string;
  /** What it is, in a word: "Bill". */
  kind: string;
  /** A few more words to tell it from another: when it is, or what it is part of. */
  detail?: string;
  /** For the preview: how it stands, in a word or two: "Done". */
  state?: ItemState;
  /** For the preview: up to four plain things about it. Never an amount, an address, a code or a line of its text. */
  facts?: ItemFact[];
  /** Not everyone in the workspace may see it: a place that everyone reads keeps what it is, and not its title. */
  limited?: true;
}
/** Either the items of these keys, or the ones a few words find. */
export type LinkedAsk = { keys: string[] } | { query: string; limit: number };

const refusal = (message: string, code: string) => Object.assign(new Error(message), { code });
const LINKED_ACTION = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\.linked\.items\.v1$/;

/**
 * Who a provider answers: the person (through Platform tools, which asks for them), or an assistant working for them, which gets no
 * more than the app's other actions give one. Anybody else is refused: another app must not read these names by asking.
 */
export function whoAsksLinked(actor: { kind?: string; appId?: string | undefined } | undefined, task: unknown): "person" | "assistant" {
  const run = typeof task === "string" && task !== "", kind = actor?.kind;
  if (!run && (kind === "user" || (kind === "app" && actor?.appId === LINKS_APP))) return "person";
  if (kind === "agent" || kind === "external" || (run && kind === "user")) return "assistant";
  throw refusal("Only you and your assistants can read what an item is called here.", "forbidden");
}

/** What was asked, or a plain sentence that says what is wrong with it. */
export function parseLinkedAsk(raw: unknown): LinkedAsk {
  const o = isRecord(raw) ? raw : {};
  if (Array.isArray(o.keys) && o.query === undefined) {
    if (o.keys.length > LINKED_LIMITS.keys) throw refusal(`Ask for at most ${LINKED_LIMITS.keys} keys at once.`, "invalid_input");
    return { keys: [...new Set(o.keys.flatMap((k) => parseSharedKey(k) ?? []))] };
  }
  if (typeof o.query !== "string" || !o.query.trim() || o.keys !== undefined) throw refusal("Give keys, or a query with at least one letter.", "invalid_input");
  const limit = typeof o.limit === "number" && Number.isInteger(o.limit) ? Math.min(Math.max(o.limit, 1), LINKED_LIMITS.found) : 8;
  return { query: o.query.trim().slice(0, LINKED_LIMITS.query), limit };
}

const plain = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Whether every word of a query is in the text, whatever its accents and capitals. */
export function hasWords(query: string, text: string): boolean {
  const there = plain(text);
  return plain(query).split(/\s+/).filter(Boolean).every((w) => there.includes(w));
}

/** The answer to an ask, from the app's items in the order it wants them found. A key that is not among them is left out, whatever the reason. */
export function linkedItems(raw: unknown, items: Iterable<LinkedItem>): { items: LinkedItem[] } {
  const ask = parseLinkedAsk(raw), out: LinkedItem[] = [];
  const keys = "keys" in ask ? new Set(ask.keys) : null;
  for (const item of items) {
    if (keys ? !keys.has(item.key) && ![...keys].some((k) => meansKey(k, item.key)) : !("query" in ask && hasWords(ask.query, `${item.title} ${item.kind} ${item.detail ?? ""}`))) continue;
    const clean = parseLinkedItem(item);
    if (clean) out.push(clean);
    if (out.length >= (keys ? keys.size : "limit" in ask ? ask.limit : 0)) break;
  }
  return { items: out };
}

/** One item: null when its key, its title or its kind is not usable. Never throws. */
export function parseLinkedItem(raw: unknown): LinkedItem | null {
  if (!isRecord(raw)) return null;
  const key = parseSharedKey(raw.key), title = keptLine(raw.title, LINKED_LIMITS.title), kind = keptLine(raw.kind, LINKED_LIMITS.kind), detail = keptLine(raw.detail, LINKED_LIMITS.detail);
  return key && title && kind ? { key, title, kind, ...(detail ? { detail } : {}), ...parsePreview(raw), ...(raw.limited === true ? { limited: true as const } : {}) } : null;
}
/** An app's whole answer, or null when it is not one. Each key once. Never throws. */
export function parseLinkedAnswer(raw: unknown): LinkedItem[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const out = new Map<string, LinkedItem>();
  for (const v of raw.items.slice(0, LINKED_LIMITS.keys)) { const item = parseLinkedItem(v); if (item && !out.has(item.key)) out.set(item.key, item); }
  return [...out.values()];
}

export interface LinkedProvider { appId: string; appName: string; /** `<ns>.linked.items.v1` */ action: string }
/** The apps whose items can be linked, by app name, from a list of actions. Never throws. */
export function findLinkedProviders(catalog: unknown): LinkedProvider[] {
  const list = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [];
  const found = new Map<string, LinkedProvider>();
  for (const a of list.slice(0, 5000)) {
    if (!isRecord(a) || typeof a.appId !== "string" || typeof a.id !== "string" || a.id.length > 128 || !LINKED_ACTION.test(a.id) || a.sideEffect !== "none" || a.handler !== "worker") continue;
    const had = found.get(a.appId);
    if (!had || a.id < had.action) found.set(a.appId, { appId: a.appId, appName: keptLine(a.appName, 60) ?? a.appId, action: a.id });
  }
  return [...found.values()].sort((a, b) => a.appName.localeCompare(b.appName) || (a.appId < b.appId ? -1 : 1));
}
