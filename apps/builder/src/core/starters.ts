// Starters of the person's own (docs/design/builder-ready.md, "Starters of your own"): a copy of one of their apps, kept beside the
// ready-made ones to begin new apps from. It is the app's page, its name and icon, and what it is for: no history, and none of what
// people put in it, which is never in the page. Kept in Builder's own storage, a row for the list and a page of its own for each, so
// the list opens without reading every page. Pure but for the storage it is given.
import type { AppHeader } from "./app/format";
import { reviveHeader } from "./app/history";
import { surfacesOf } from "./app/surfaces";
import { readFields } from "./fieldsEdit";
import type { KvLike } from "./persist";
import type { ReadyApp } from "./ready";
import { readScreens } from "./screensRead";
import type { Draft } from "./types";

export const STARTERS_KEY = "builder:starters";
export const starterKey = (id: string) => `builder:starter:${id}`;
/** Starters kept at most. */
export const MAX_STARTERS = 60;
export const MAX_ABOUT = 120;
/** What an id of one starts with in the list of all ready-made apps, whose own ids are plain words. */
const OWN = "own:";

export interface StarterRow {
  id: string;
  name: string;
  /** What it is for, in the person's words. */
  about: string;
  icon: string;
  /** What is in it, a few words each. */
  has: readonly string[];
  /** The app it is a copy of. */
  from?: string;
  at: number;
}
export interface StarterKept { html: string; header: AppHeader; plan: string }

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function rowOf(raw: unknown): StarterRow | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !/^[\w-]{1,60}$/.test(raw.id)) return null;
  const name = text(raw.name, 80);
  if (!name) return null;
  return {
    id: raw.id, name, about: text(raw.about, MAX_ABOUT), icon: text(raw.icon, 40),
    has: Array.isArray(raw.has) ? raw.has.map((h) => text(h, 120)).filter(Boolean).slice(0, 3) : [],
    ...(typeof raw.from === "string" ? { from: raw.from } : {}), at: typeof raw.at === "number" && Number.isSafeInteger(raw.at) && raw.at >= 0 ? raw.at : 0,
  };
}
/** The list, newest first. Throws when there is one that cannot be read, so that nothing is written over it. */
function rowsOf(raw: unknown): StarterRow[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("Your starters could not be read. Nothing was changed.");
  return raw.flatMap((r) => rowOf(r) ?? []).sort((a, b) => b.at - a.at);
}

const list = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);
/** What is in an app, read from its page: its screens and what it keeps. */
export function hasOf(html: string): string[] {
  const screens = readScreens(html)?.screens.map((s) => s.name) ?? [];
  const tables = readFields(html)?.tables.map((t) => t.many) ?? surfacesOf(html).tables?.map((t) => t.many) ?? [];
  const some = (all: readonly string[], most: number) => (all.length > most ? [...all.slice(0, most), `${all.length - most} more`] : all);
  return [
    ...(screens.length > 1 ? [`${screens.length} screens: ${list(some(screens, 4))}`] : []),
    ...(tables.length ? [`Keeps ${list(some(tables, 4))}`] : []),
    "Starts with the look and the words of your app",
  ];
}

/** What is kept of an app. Null while there is none. */
export function starterFrom(d: Draft): StarterKept | null {
  if (!d.app) return null;
  const { header, html, turns, head } = d.app;
  const plan = turns.slice(0, head + 1).map((t) => t.plan).find((p) => p?.trim()) ?? "";
  const picked = d.icon?.glyph !== undefined || d.icon?.colour !== undefined;
  const { drawn, ...rest } = header;
  return { html, plan, header: { ...rest, name: d.name.trim() || header.name, ...(d.icon?.glyph !== undefined ? { icon: d.icon.glyph } : {}), ...(drawn && !picked ? { drawn } : {}) } };
}

/** A starter as the list of all ready-made apps shows one. Its id has when it was kept: kept again, it has another picture. `readyParam` (handoff.ts) knows its form. */
export const ownEntry = (r: StarterRow): Omit<ReadyApp, "group"> & { group: "Yours" } =>
  ({ id: `${OWN}${r.id}:${r.at}`, name: r.name, group: "Yours", find: r.about, icon: r.icon || "window", has: r.has, text: r.about, next: [] });
/** The starter an id of that list stands for. */
export const ownId = (id: string): string | null => (id.startsWith(OWN) ? id.slice(OWN.length).replace(/:\d+$/, "") : null);

export interface StarterBook {
  rows(): Promise<StarterRow[]>;
  read(id: string): Promise<StarterKept>;
  /** Keeps one. `over`: the one it takes the place of. */
  keep(kept: StarterKept, said: { about: string; from?: string }, over?: string): Promise<StarterRow>;
  /** Another name or other words for one. */
  say(id: string, said: { name: string; about: string }): Promise<void>;
  /** Takes one away, and answers how to put it back. */
  remove(id: string): Promise<() => Promise<void>>;
}

/** The starters in a storage; without one (Builder open on its own) they last while Builder is open. */
export function openStarters(kv: KvLike | null, now: () => number = Date.now, newId: () => string = () => crypto.randomUUID().slice(0, 8)): StarterBook {
  const memory = new Map<string, unknown>();
  const at: KvLike = kv ?? { get: async (k) => memory.get(k), set: async (k, v) => { memory.set(k, v); } };
  // One change after another, each on the list as it is then: another Builder window may have changed it.
  let line: Promise<unknown> = Promise.resolve();
  const change = <T>(how: (rows: StarterRow[]) => Promise<{ rows: StarterRow[]; answer: T }>): Promise<T> => {
    const run = line.then(async () => {
      const { rows, answer } = await how(rowsOf(await at.get(STARTERS_KEY)));
      await at.set(STARTERS_KEY, rows);
      return answer;
    });
    line = run.catch(() => {});
    return run;
  };
  const gone = () => new Error("This starter is not here any more.");
  return {
    rows: async () => rowsOf(await at.get(STARTERS_KEY)),
    read: async (id) => {
      const raw = await at.get(starterKey(id)), header = isObject(raw) ? reviveHeader(raw.header) : undefined;
      if (!isObject(raw) || typeof raw.html !== "string" || !raw.html || !header) throw gone();
      return { html: raw.html, header, plan: typeof raw.plan === "string" ? raw.plan : "" };
    },
    keep: (kept, said, over) => change(async (rows) => {
      const id = over && rows.some((r) => r.id === over) ? over : newId();
      if (!rows.some((r) => r.id === id) && rows.length >= MAX_STARTERS) throw new Error(`You can keep ${MAX_STARTERS} starters. Remove one first.`);
      const row: StarterRow = { id, name: kept.header.name, about: text(said.about, MAX_ABOUT), icon: kept.header.icon, has: hasOf(kept.html), ...(said.from ? { from: said.from } : {}), at: now() };
      // Its page first: a row with no page would open nothing.
      await at.set(starterKey(id), kept);
      return { rows: [row, ...rows.filter((r) => r.id !== id)], answer: row };
    }),
    say: (id, said) => change(async (rows) => {
      if (!rows.some((r) => r.id === id)) throw gone();
      return { rows: rows.map((r) => (r.id === id ? { ...r, name: text(said.name, 80) || r.name, about: text(said.about, MAX_ABOUT) } : r)), answer: undefined };
    }),
    remove: async (id) => {
      const page = await at.get(starterKey(id));
      const row = await change(async (rows) => {
        const row = rows.find((r) => r.id === id);
        if (!row) throw gone();
        return { rows: rows.filter((r) => r.id !== id), answer: row };
      });
      // Its page goes only once its row has. One that stays behind is in no list.
      await at.set(starterKey(id), null).catch(() => {});
      return () => change(async (rows) => { await at.set(starterKey(id), page); return { rows: [row, ...rows.filter((r) => r.id !== id)], answer: undefined }; });
    },
  };
}
