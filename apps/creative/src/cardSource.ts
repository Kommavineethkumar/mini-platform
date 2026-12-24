// Where a card came from (docs/design/sources.md): a card made from a page, a PDF, a note, a chat or a task remembers the place, so
// one press on its foot opens it again. The card keeps it in one optional field, `source` (model.ts), read here and nowhere else: a
// malformed one is no source, and the card stands without it.
//
// Two rules decide where a source is kept, the same two Canvas goes by (apps/canvas/src/shapeSource.ts):
//
// - In a personal workspace it lives on the card, whatever it is.
// - In a session other people can open, only what they can open too goes on the card: a page's address, and a task of the Board they
//   share. A PDF's path, a note, a chat and any other app's way back are about this computer: they are kept on this device, against
//   the card's id. The same rule is applied on reading (`sourceOn`), so nothing else a teammate's build wrote is offered or opened.
//
// Pure but for `openCardSource`, which is handed the shell; cardSources.tsx reads and writes the storage and draws the button.
import { parseIntentBack, parseSource, sourceKey, sourceLabel, sourceView, type SourceRef } from "@mini/sdk";
import type { IntentBack } from "@mini/types";
import type { SendHost, Sent } from "./handoff";

/** The app it came from, and the way back: a place as every app names it (`ref`), or the view params that open it there (`back`). */
export interface CardSource { app: string; title?: string; ref?: SourceRef; back?: IntentBack }

/** The apps a card can say it came from, by the name and the icon the rest of Mini shows them with. Any other is "another app". */
const APPS: Readonly<Record<string, { name: string; icon: string } | undefined>> = {
  "dev.mini.browser": { name: "Browser", icon: "globe" }, "dev.mini.reader": { name: "Reader", icon: "book" },
  "dev.mini.articles": { name: "Articles", icon: "book" }, "dev.mini.notes": { name: "Notes", icon: "note" },
  "dev.mini.agent": { name: "Agent", icon: "agent" }, "dev.mini.teamboard": { name: "Board", icon: "kanban" },
  "dev.mini.files": { name: "Files", icon: "folder" }, "dev.mini.canvas": { name: "Canvas", icon: "note" },
  "dev.mini.builder": { name: "Builder", icon: "puzzle" }, "dev.mini.editor": { name: "Editor", icon: "code" },
  "dev.mini.terminal": { name: "Terminal", icon: "term" }, "dev.mini.schedule": { name: "Schedule", icon: "cal" },
  "dev.mini.trips": { name: "Trips", icon: "map" }, "dev.mini.people": { name: "People", icon: "users" },
  "dev.mini.voice": { name: "Voice", icon: "mic" }, "dev.mini.cookbook": { name: "Cookbook", icon: "book" },
  "dev.mini.flashcards": { name: "Flashcards", icon: "layers" }, "dev.mini.recipes": { name: "Recipes", icon: "list" },
};
/** Words in the middle of a sentence, for an app Creative does not know by name. */
export const ANOTHER_APP = "another app";
const known = (app: string | undefined) => (app && Object.hasOwn(APPS, app) ? APPS[app] : undefined);
export const appNameOf = (app: string | undefined): string => known(app)?.name ?? ANOTHER_APP;
export const appIconOf = (app: string | undefined): string => known(app)?.icon ?? "grid";

const BROWSER = "dev.mini.browser", BOARD = "dev.mini.teamboard";
const APP_ID = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){1,8}$/;
/** A task's id, by Board's own rule (apps/teamboard/src/linkedWork.ts). */
const TASK = /^[^\s:]{1,200}$/;
const TITLE_MAX = 200;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const titleOf = (v: unknown): string => {
  if (typeof v !== "string") return "";
  const one = v.slice(0, TITLE_MAX * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  return one.length <= TITLE_MAX ? one : `${[...one.slice(0, TITLE_MAX - 1)].filter((c) => !/^[\ud800-\udfff]$/.test(c)).join("").trimEnd()}…`;
};

/** A source as it was sent or stored, or null when it opens nothing. Only the fields above are kept, cut to size. */
export function readCardSource(raw: unknown): CardSource | null {
  const r = rec(raw);
  if (!r || typeof r.app !== "string" || r.app.length > 100 || !APP_ID.test(r.app)) return null;
  const ref = parseSource(r.ref), back = parseIntentBack(r.back), title = titleOf(r.title);
  if (!ref && !back) return null;
  return { app: r.app, ...(title ? { title } : {}), ...(ref ? { ref } : {}), ...(back ? { back } : {}) };
}

/** What of a source other people may have: a page, or exactly a task of the Board. Null for every other, which stays on this device. */
export function teamSource(s: CardSource): CardSource | null {
  const title = s.title ? { title: s.title } : {};
  if (s.ref?.kind === "page") return { app: known(s.app) ? s.app : BROWSER, ...title, ref: s.ref };
  if (s.app !== BOARD || s.ref || s.back?.view !== "main") return null;
  const params = rec(s.back.params) ?? {}, task = params.task;
  if (Object.keys(params).length !== 1 || typeof task !== "string" || !TASK.test(task)) return null;
  return { app: BOARD, ...title, back: { view: "main", params: { task } } };
}

/** The Board task a card was made from; null for a card from anywhere else. The team's rule reads it in a personal session too: it names
 *  exactly one task and nothing more, and a task is always kept on the card itself. */
export function sourceTask(card: { source?: unknown }): { task: string; title?: string } | null {
  const s = sourceOn(card, true), task = s?.app === BOARD ? s.back?.params?.task : undefined;
  return typeof task === "string" ? { task, ...(s?.title ? { title: s.title } : {}) } : null;
}

/** The source a card itself carries, as it may be shown here. `shared`: other people can open this session. */
export function sourceOn(card: { source?: unknown }, shared: boolean): CardSource | null {
  if (card.source === undefined) return null;
  const s = readCardSource(card.source);
  return s && shared ? teamSource(s) : s;
}

const sorted = (v: unknown): unknown => {
  const r = rec(v);
  return Array.isArray(v) ? v.map(sorted) : r ? Object.fromEntries(Object.keys(r).sort().map((k) => [k, sorted(r[k])])) : v;
};
/** The same for two sources that open the same thing; "" for none. */
export const cardSourceKey = (s: CardSource | null | undefined): string => (!s ? "" : s.ref ? sourceKey(s.ref) : `${s.app} ${JSON.stringify(sorted(s.back))}`);

// ------------------------------------------------------------------ in words

const siteOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";
/** The few words on the card's foot: a page's site, a PDF's page, else the app. */
export function sourceWords(s: CardSource): string {
  if (s.ref?.kind === "page") return siteOf(s.ref.url);
  if (s.ref?.kind === "document" && s.ref.page) return `p. ${s.ref.page}`;
  const name = appNameOf(openedBy(s));
  return name === ANOTHER_APP ? "Another app" : name;
}
export const sourceIcon = (s: CardSource): string => (s.ref ? { page: "globe", document: "book", note: "note", chat: "agent", file: "image", task: "kanban", event: "cal", board: "grid", session: "users", app: "box" }[s.ref.kind] : appIconOf(s.app));
/** What the button does, in full: "Open where this came from: Fix login, Board". */
export function sourceName(s: CardSource): string {
  const what = s.ref?.kind === "page" ? sourceLabel(s.ref.title || !s.title ? s.ref : { ...s.ref, title: s.title })
    : [s.ref ? sourceLabel(s.ref.title || !s.title ? s.ref : { ...s.ref, title: s.title }) : s.title, appNameOf(openedBy(s))].filter(Boolean).join(", ");
  return `Open where this came from: ${what}`;
}
/** ` ([site](address))` for a card that came from a page, in what is copied or saved as Markdown; nothing for any other source. */
export function sourceMarkdown(card: { source?: unknown }): string {
  const s = card.source === undefined ? null : readCardSource(card.source);
  if (s?.ref?.kind !== "page") return "";
  // A bracket in an address would end the link early.
  return ` ([${siteOf(s.ref.url)}](${s.ref.url.replace(/[()<>\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}))`;
}

// ------------------------------------------------------------------ opening it

/** The same list handoff.ts asks for (`APPS_PATH`); model.ts reads this file, so it takes nothing but types from there. */
const APPS_PATH = "/api/v1/apps?context=current";
const openedBy = (s: CardSource): string => (s.ref ? sourceView(s.ref).app : s.app);

/** Open the place a card came from. The installed apps are asked first, as every hand-off does (handoff.ts `sendTo`), because the
 *  shell does not say whether an open worked. */
export async function openCardSource(s: CardSource, host: SendHost): Promise<Sent> {
  const id = openedBy(s), name = known(id)?.name ?? "The app this came from";
  try {
    const apps = await host.request("GET", APPS_PATH).catch(() => null);
    if (Array.isArray(apps)) {
      const app = apps.find((a) => rec(a)?.id === id) as { enabled?: unknown } | undefined;
      if (!app) return { ok: false, message: `${name} is not installed here. Install it from the Library, then try again.` };
      if (app.enabled === false) return { ok: false, message: `${name} is turned off. Turn it on in the Library, then try again.` };
    }
    if (s.ref) host.openView(sourceView(s.ref));
    else if (s.back) host.openView({ app: s.app, view: s.back.view, params: s.back.params });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `${name} could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ------------------------------------------------------------------ kept on this device

/** Device storage: where the cards of shared sessions came from, for what may not go on the card itself. */
export const HELD_KEY = "mini.creative.sources.v1";
export const HELD_MAX = 500;
/** One card's source: whose it is and in which workspace, as one key; the card; and when it was kept. */
export interface HeldRow { room: string; card: string; source: CardSource; at: number }
/** Another account on this device never sees what this one kept. */
export const heldRoom = (scope: string, person: string): string => JSON.stringify([scope, person]);

export function readHeld(stored: unknown): HeldRow[] {
  const s = rec(stored);
  if (s?.v !== 1 || !Array.isArray(s.rows)) return [];
  return (s.rows as unknown[]).slice(-HELD_MAX).flatMap((raw): HeldRow[] => {
    const r = rec(raw), source = readCardSource(r?.source);
    if (!r || !source || typeof r.room !== "string" || r.room.length > 800 || typeof r.card !== "string" || r.card.length > 256 || typeof r.at !== "number") return [];
    return [{ room: r.room, card: r.card, source, at: r.at }];
  });
}
/** The book with these added (each card's newest wins), the oldest dropped past the limit. */
export function keepHeld(rows: readonly HeldRow[], room: string, add: ReadonlyMap<string, CardSource>, at: number): { v: 1; rows: HeldRow[] } {
  return { v: 1, rows: [...rows.filter((r) => r.room !== room || !add.has(r.card)), ...[...add].map(([card, source]) => ({ room, card, source, at }))].slice(-HELD_MAX) };
}
export const heldIn = (rows: readonly HeldRow[], room: string): Map<string, CardSource> =>
  new Map(rows.flatMap((r) => (r.room === room ? [[r.card, r.source] as const] : [])));
