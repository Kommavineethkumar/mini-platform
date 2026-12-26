// Links between items in different apps (docs/design/item-links.md): the shapes that an app, Platform tools and Mini's window share.
// An item is named by its app and its key, as a link to a shared item names it (itemLink.ts). A key that starts with `mine:` is of
// something only this person has. Nothing here has a title in it: a name is asked of the item's own app each time it is shown.
import * as MINI from "./appIds.ts";
import { appNameFromId } from "./appNames";
import { parseSharedKey } from "./sharedItem";

/** In front of the id of something only this person has: their own bill, note or event. */
export const MINE = "mine:";
export const mineKey = (id: string): string => `${MINE}${id}`;
/** The id in such a key, or null when the key names something else. */
export const mineId = (key: string): string | null => (key.startsWith(MINE) && key.length > MINE.length ? key.slice(MINE.length) : null);
/**
 * Whether `asked` means the item with this key: the key itself, or the id that the app's own actions give for a team's item, where the
 * key has a word in front of it (`task:<id>`). Never for the person's own: those are asked for with `mineKey`.
 */
export const meansKey = (asked: string, key: string): boolean => asked === key || (mineId(key) === null && /^[a-z]+:/.test(key) && key.slice(key.indexOf(":") + 1) === asked);
export interface ItemRef { app: string; key: string }

/** The app that keeps which items belong together (Platform tools), and its actions. */
export const LINKS_APP = MINI.platform;
export const ITEMS_LINKED = "platform.items.linked.v1";
export const ITEMS_FIND = "platform.items.find.v1";
export const ITEMS_LINK = "platform.items.link.v1";
export const ITEMS_UNLINK = "platform.items.unlink.v1";
/** The most items linked at once. */
export const LINK_AT_ONCE = 10;

/** How an item stands, for its preview: a word or two, and how the words are coloured. The words always say it; the colour never does alone. */
export interface ItemState { label: string; tone?: ItemTone }
export type ItemTone = "neutral" | "ok" | "progress" | "warn";
/** One more plain thing about an item, for its preview: "Room" and "Kitchen". */
export interface ItemFact { label: string; value: string }
export const PREVIEW_LIMITS = { facts: 4, state: 24, label: 24, value: 80 } as const;
const TONES: readonly string[] = ["neutral", "ok", "progress", "warn"];

/** An item as Mini shows it in a list. `there` is false for one that cannot be shown, and then nothing of it is said but its app. */
export interface LinkedRow {
  /** The link itself, to take it away by. Absent in what `find` answers. */
  id?: string;
  app: string;
  appName: string;
  there: boolean;
  key?: string;
  title?: string;
  /** What it is, in a word: "Bill". */
  kind?: string;
  detail?: string;
  state?: ItemState;
  facts?: ItemFact[];
  /** The link was made at that item, and leads here. Absent when it was made at the one that was asked about. */
  from?: true;
  /** Opens it in Mini. */
  link?: string;
  /** Its app did not answer in time: the item may be fine, and asking again is worth it. */
  late?: true;
  /** Why it is not shown, in words. */
  why?: string;
}
/** Said of an item that is not there and of one that is not this reader's to see, so that neither can be told from the other. */
export const LINKED_GONE = "This item is gone, or you can’t open it.";

const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
/** One line of plain text. */
const oneLine = (v: unknown, max: number): string | undefined => text(typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ") : v, max);
/** What an app says of an item besides its name, for its preview. What does not read as that is left out; an app that says none is as good. Never throws. */
export function parsePreview(raw: unknown): { state?: ItemState; facts?: ItemFact[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, s = (r.state && typeof r.state === "object" ? r.state : {}) as Record<string, unknown>;
  const label = oneLine(s.label, PREVIEW_LIMITS.state), tone = typeof s.tone === "string" && TONES.includes(s.tone) ? (s.tone as ItemTone) : undefined;
  const facts = (Array.isArray(r.facts) ? r.facts.slice(0, 20) : []).flatMap((f): ItemFact[] => {
    const x = (f && typeof f === "object" ? f : {}) as Record<string, unknown>, name = oneLine(x.label, PREVIEW_LIMITS.label), value = oneLine(x.value, PREVIEW_LIMITS.value);
    return name && value ? [{ label: name, value }] : [];
  }).slice(0, PREVIEW_LIMITS.facts);
  return { ...(label ? { state: { label, ...(tone ? { tone } : {}) } } : {}), ...(facts.length ? { facts } : {}) };
}
/** The rows of an answer of Platform tools; what is not one is left out. */
export function parseLinkedRows(raw: unknown): LinkedRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).flatMap((v): LinkedRow[] => {
    const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, app = text(r.app, 128), key = parseSharedKey(r.key), title = text(r.title, 200);
    if (!app) return [];
    const there = r.there === true && !!key && !!title, id = text(r.id, 64), kind = text(r.kind, 24), detail = text(r.detail, 160), link = text(r.link, 2048), why = text(r.why, 200);
    const row = { ...(id ? { id } : {}), ...(r.from === true ? { from: true as const } : {}), app, appName: text(r.appName, 60) ?? appNameFromId(app), there };
    return [there && key && title ? { ...row, key, title, ...(kind ? { kind } : {}), ...(detail ? { detail } : {}), ...parsePreview(r), ...(link ? { link } : {}) } : { ...row, there: false, ...(r.late === true ? { late: true as const } : {}), why: why ?? LINKED_GONE }];
  });
}
