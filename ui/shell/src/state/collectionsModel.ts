// The person's own collections of apps (Library › Collections): how they are stored, changed, copied as text and read from text. Pure,
// unit tested; state/collections.ts keeps the list in the core settings.
//
// Stored as `{v: 1, items: [...]}`. A list a newer Mini wrote, or one that can't be read, is left as it is and never written over. An item
// that can't be read is kept word for word beside the others and written back with them.
import { HOME_TONES, type HomeTone } from "@mini/kit";

export const COLLECTIONS_KEY = "library.collections";
export const COLLECTIONS_MAX = 30;
export const COLLECTION_APPS_MAX = 40;
export const COLLECTION_NAME_MAX = 40;
/** What "Paste a collection" reads at most. */
export const PASTE_MAX = 8_000;

export const COLLECTION_ICONS = ["star", "house", "wallet", "graduation", "briefcase", "luggage", "pen", "laptop", "heart", "book", "pot", "music", "game", "camera", "paw", "sprout", "people", "gift"] as const;
export type CollectionIcon = (typeof COLLECTION_ICONS)[number];

export interface MyCollection { id: string; name: string; icon: CollectionIcon; tone: HomeTone; apps: string[] }
/** `kept`: items this Mini can't read, as they were stored. */
export type Stored = { kind: "ok"; mine: MyCollection[]; kept: unknown[] } | { kind: "held"; why: "newer" | "damaged" };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const APP_ID = /^(?=.{3,100}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
export const isAppId = (v: unknown): v is string => typeof v === "string" && APP_ID.test(v);
const ID = /^c-[a-z0-9]{4,40}$/;

/** A name as it is kept: one line, no control or direction marks, at most `COLLECTION_NAME_MAX` letters. */
export function cleanName(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
  const one = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return [...one].slice(0, COLLECTION_NAME_MAX).join("").trim();
}

function readItem(v: unknown): MyCollection | null {
  if (!isObj(v)) return null;
  const { id, name, icon, tone, apps } = v;
  if (typeof id !== "string" || !ID.test(id) || typeof name !== "string" || !name || cleanName(name) !== name) return null;
  if (!COLLECTION_ICONS.includes(icon as CollectionIcon) || !HOME_TONES.includes(tone as HomeTone)) return null;
  if (!Array.isArray(apps) || apps.length > COLLECTION_APPS_MAX || !apps.every(isAppId)) return null;
  return { id, name, icon: icon as CollectionIcon, tone: tone as HomeTone, apps: [...new Set(apps)] };
}

export function parseCollections(raw: unknown): Stored {
  if (raw === undefined || raw === null) return { kind: "ok", mine: [], kept: [] };
  if (!isObj(raw)) return { kind: "held", why: "damaged" };
  if (typeof raw.v === "number" && raw.v > 1) return { kind: "held", why: "newer" };
  if (raw.v !== 1 || !Array.isArray(raw.items)) return { kind: "held", why: "damaged" };
  const mine: MyCollection[] = [], kept: unknown[] = [], ids = new Set<string>();
  for (const item of raw.items) {
    const read = readItem(item);
    if (read && !ids.has(read.id) && mine.length < COLLECTIONS_MAX) { ids.add(read.id); mine.push(read); } else kept.push(item);
  }
  return { kind: "ok", mine, kept };
}
export const serializeCollections = (mine: readonly MyCollection[], kept: readonly unknown[]) => ({ v: 1, items: [...mine, ...kept] });

// ------------------------------------------------------------------ changes; each gives null when there is nothing to change

export type Change = (list: readonly MyCollection[]) => MyCollection[] | null;

export const sameName = (a: string, b: string): boolean => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();
/** The name, or "Name 2" when another collection has it. */
export function freeName(name: string, list: readonly Pick<MyCollection, "name">[]): string {
  const base = cleanName(name) || "Collection";
  for (let i = 1; ; i++) {
    const tail = i === 1 ? "" : ` ${i}`, n = `${[...base].slice(0, COLLECTION_NAME_MAX - tail.length).join("").trim()}${tail}`;
    if (!list.some((c) => sameName(c.name, n))) return n;
  }
}
/** Put a collection in, at `at` or first. */
export const adding = (c: MyCollection, at = 0): Change => (list) => (list.some((x) => x.id === c.id) || list.length >= COLLECTIONS_MAX ? null : [...list.slice(0, at), c, ...list.slice(at)]);
export const removing = (id: string): Change => (list) => (list.some((c) => c.id === id) ? list.filter((c) => c.id !== id) : null);
export const looking = (id: string, look: Pick<MyCollection, "name" | "icon" | "tone">): Change => (list) =>
  list.some((c) => c.id === id) ? list.map((c) => (c.id === id ? { ...c, name: cleanName(look.name) || c.name, icon: look.icon, tone: look.tone } : c)) : null;

function step<T>(list: readonly T[], from: number, by: -1 | 1): T[] | null {
  const to = from + by, moved = list[from];
  if (from < 0 || moved === undefined || to < 0 || to >= list.length) return null;
  const out = list.filter((_, i) => i !== from);
  out.splice(to, 0, moved);
  return out;
}
export const moving = (id: string, by: -1 | 1): Change => (list) => step(list, list.findIndex((c) => c.id === id), by);

const onApps = (id: string, change: (apps: readonly string[]) => string[] | null): Change => (list) => {
  const c = list.find((x) => x.id === id), apps = c && change(c.apps);
  return apps ? list.map((x) => (x.id === id ? { ...x, apps } : x)) : null;
};
/** As many as there is room for, each once; `at` puts them back where they stood. */
export const withApps = (id: string, more: readonly string[], at?: number): Change => onApps(id, (apps) => {
  const fresh = [...new Set(more)].filter((a) => isAppId(a) && !apps.includes(a)).slice(0, COLLECTION_APPS_MAX - apps.length);
  return fresh.length ? [...apps.slice(0, at ?? apps.length), ...fresh, ...apps.slice(at ?? apps.length)] : null;
});
export const withoutApp = (id: string, app: string): Change => onApps(id, (apps) => (apps.includes(app) ? apps.filter((a) => a !== app) : null));
export const movingApp = (id: string, app: string, by: -1 | 1): Change => onApps(id, (apps) => step(apps, apps.indexOf(app), by));

// ------------------------------------------------------------------ as text

/** Plain lines another person can read and Mini can read back. No link, and nothing about who made it. */
export function collectionText(c: { name: string; apps: readonly string[] }, nameOf: (id: string) => string | undefined): string {
  return [
    c.name, `A Mini collection of ${c.apps.length} ${c.apps.length === 1 ? "app" : "apps"}`, "",
    ...c.apps.map((id) => `- ${cleanName(nameOf(id) ?? id)} (${id})`), "",
    "To use it, open Library › Collections in Mini and choose Paste a collection.",
  ].join("\n");
}

export type PasteRead =
  | { kind: "empty" }
  | { kind: "bad"; why: string }
  /** `found`: ids that are in the catalogue or installed. `unknown`: what else was listed, as plain words. `over`: how many were past the limit. */
  | { kind: "ok"; name: string; found: string[]; unknown: string[]; over: number };

const BULLET = /^\s*(?:[-*•‣–]|\d{1,2}[.)])\s+/;
const IN_BRACKETS = /\(([^()\s]+)\)\s*$/;

/** Reads a copied collection. Nothing in the text is trusted: an app counts by its id, and is shown by the name this Mini knows for it. */
export function readCollectionText(text: string, known: ReadonlyMap<string, string>): PasteRead {
  if (!text.trim()) return { kind: "empty" };
  if (text.length > PASTE_MAX) return { kind: "bad", why: "That is too long to be a collection. Copy only its lines." };
  const byName = new Map<string, string>();
  for (const [id, name] of known) if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), id);
  const lines = text.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);
  const found: string[] = [], unknown: string[] = [];
  let name = "";
  for (const l of lines) {
    const listed = BULLET.test(l), body = l.replace(BULLET, "").trim();
    const id = (IN_BRACKETS.exec(body)?.[1] ?? body).toLowerCase();
    if (isAppId(id)) { if (known.has(id)) found.push(id); else unknown.push(id); continue; }
    const named = byName.get(body.toLowerCase());
    if (listed) { if (named) found.push(named); else unknown.push(cleanName(body)); }
    else if (!name) name = cleanName(body.replace(/^#+\s*/, ""));
  }
  const apps = [...new Set(found)], not = [...new Set(unknown)].filter(Boolean);
  if (!apps.length && !not.length) return { kind: "bad", why: "No apps were found in that text. Copy a collection in Mini with Copy as text, then paste it here." };
  return { kind: "ok", name: name || "Collection", found: apps.slice(0, COLLECTION_APPS_MAX), unknown: not.slice(0, COLLECTION_APPS_MAX), over: Math.max(0, apps.length - COLLECTION_APPS_MAX) };
}

// ------------------------------------------------------------------ finding

/** Whether every word typed begins a word of the collection's name, or (from three letters) one of the words it goes by. */
export function matchesCollection(c: { name: string; words?: string }, query: string): boolean {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!typed.length) return false;
  const name = c.name.toLowerCase(), words = name.split(/\s+/), more = (c.words ?? "").split(" ");
  if (name.includes(typed.join(" "))) return true;
  return typed.every((t) => words.some((w) => w.startsWith(t)) || (t.length > 2 && more.some((w) => w.startsWith(t))) || "collections".startsWith(t) && t.length > 4);
}
