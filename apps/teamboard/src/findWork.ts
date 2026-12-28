// "Link something…" on a task: what the person already has in other apps, found while they type, or a web address they paste. Each
// app is asked on its own through its own read-only action, as this app and never waiting for a person: one that is missing, slow,
// failing or answers nonsense is simply not in the list. An app whose call would ask the person first is not asked again.
// Every row goes through the same strict reading as a link that is sent (taskLinks.ts `thingIn`), so one that could not open is
// never offered. Nothing here is kept, and nothing is added. LinkFind.tsx draws it. Pure apart from the client it is given.
//
// Not asked, and why: Reader's own list (it answers Reader and the person alone; PDFs are found through Files), Browser's history
// (it asks the person every time; open tabs name a pasted address instead), and Creative (it has no list to ask for).
// Apps made in Builder are asked too, for the records they share with the workspace (docs/design/made-app-links.md).
import { keptLine, parseKeptList } from "@mini/sdk/kept";
import { parseLinkedAnswer } from "@mini/sdk/linked";
import { sourceKey, sourceUrl } from "@mini/sdk/source";
import { taskLinkTitle } from "@mini/sdk/taskLink";
import { parseItemLink } from "@mini/types/itemLink";
import { recordOfKey } from "@mini/types/recordLinks";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { WORK_APPS, forTeam, rec, wayTo } from "./linkedWork";
import { dayWords } from "./listTasks";
import { isDay } from "./plan";
import { keyOf, readPrivateBack } from "./privateWork";
import type { AnyWork } from "./privateWork";
import { madeProviders } from "./recordsNow";
import { pageTitle, thingIn } from "./taskLinks";

/** The most actions that are looked through: a full Mini has well over a thousand, and an app made here comes with its own. */
const ACTIONS_MOST = 5000;
/** An app that has not answered by then shows nothing. */
export const ANSWER_MS = 2500;
/** With nothing typed: this many, the latest of every app. */
export const RECENT_MAX = 8;
/** Rows of one app before "More from …", and the most of one app behind it. */
export const FEW = 4;
export const MOST = 20;
export const QUERY_MAX = 200;
const DAYS_AHEAD = 30;
const DAY_MS = 86_400_000;

const NOTES = WORK_APPS.notes.id, CANVAS = WORK_APPS.canvas.id, BROWSER = WORK_APPS.browser.id;
const FILES = "dev.mini.files", READER = "dev.mini.reader", AGENT = "dev.mini.agent", BUILDER = "dev.mini.builder", SCHEDULE = "dev.mini.schedule";
export const NEW_NOTE = "notes.create.v1";

export interface FindClient {
  /** The host's list of what the apps here can do: `{ actions: [{ id }] }`. */
  actions(): Promise<unknown>;
  /** One call, never waiting for the person: `{ status, output }`. */
  invoke(action: string, input: unknown): Promise<unknown>;
}

/** Whose board this is, for who may see a link. */
export interface Place {
  /** A team's board. On a personal one everything is only here, so nothing is told apart. */
  team: boolean;
  /** This person may change the board. Someone who can only view it keeps links of their own. */
  canShare: boolean;
  /** The board is a project's, not the whole workspace's. */
  project: boolean;
}

/** One thing to link. `id` is the same for the same thing, whoever found it. */
export interface Found { id: string; app: string; work: AnyWork; /** Where it is, in a few words. */ sub?: string; /** When it was last changed, or when it is. */ at?: number }

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rows = (out: unknown, key: string, most = 500): Row[] => { const list = rec(out)?.[key]; return Array.isArray(list) ? list.slice(0, most).flatMap((x) => { const r = rec(x); return r ? [r] : []; }) : []; };
const time = (v: unknown): { at?: number } => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 8.64e15 ? { at: v } : {});
const words = (v: unknown): { sub?: string } => { const sub = keptLine(v, 80); return sub ? { sub } : {}; };
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (q: string): string[] => fold(q).split(/\s+/).filter(Boolean);
const says = (typed: readonly string[], text: string): boolean => { const hay = fold(text); return typed.every((w) => hay.includes(w)); };

/**
 * A thing of `app` as a link, or null when it could not be opened from one. `mine`: the team does not have it. Such a thing, and
 * everything for someone who can only view the board, is a link only this person sees.
 */
function thing(place: Place, app: string, params: Row, title: unknown, more: { sub?: string; at?: number } = {}, mine = false): Found | null {
  const name = taskLinkTitle(title), read = name ? thingIn(app, { view: "main", params }) : null;
  if (!read) return null;
  let work = { ...read, title: name } as AnyWork;
  if (place.team && "from" in work) {
    if (!mine && place.canShare) work = forTeam(work);
    else {
      const back = readPrivateBack(app, { view: "main", params: wayTo(work).params });
      if (!back) return null;
      work = { app, title: name, back };
    }
  }
  return { id: keyOf("t", work), app, work, ...more };
}

interface Asking { q: string; typed: readonly string[]; place: Place; now: number; /** The apps that can open something here. */ has: (app: "reader") => boolean }
interface Ask { action: string; input: Row; read: (out: unknown) => (Found | null)[] }
interface Source { app: string; asks: (a: Asking) => Ask[] }

const pad = (n: number): string => String(n).padStart(2, "0");
const dayOf = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** "Today 3:00 PM", "Tue, Jan 5 3:00 PM". */
function whenWords(start: number, now: number): string {
  const day = dayOf(start), clock = new Date(start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  return `${day === dayOf(now) ? "Today" : dayWords(day, dayOf(now))} ${clock}`;
}

function filePath(a: Asking, path: string, at: { at?: number }): Found | null {
  const slash = path.lastIndexOf("/"), sub = words(path.slice(0, Math.max(0, slash)));
  const app = /\.pdf$/i.test(path) && a.has("reader") ? READER : FILES;
  return thing(a.place, app, { path }, path.slice(slash + 1), { ...sub, ...at });
}

/** In the order their results are shown. The names of the actions and their answers are each app's own (its manifest.json). */
const SOURCES: readonly Source[] = [
  // What Notes answers another app is the person's own notes on this device. A team's notes are in the team's room, which these
  // actions never read (apps/notes/src/worker.ts), so on a team's board every one of them is a note the team does not have.
  { app: NOTES, asks: (a) => [{
    ...(a.q ? { action: "notes.search.v1", input: { query: a.q, limit: MOST } } : { action: "notes.list.v1", input: { limit: 40 } }),
    read: (out) => rows(out, "notes").map((n) => thing(a.place, NOTES, { noteId: n.id }, str(n.title).trim() || "Untitled", time(n.updatedAt), true)),
  }] },
  // Boards of the person's own are named by a `board`; without one it is the board of the place that is open, the team's here.
  { app: CANVAS, asks: (a) => [{
    action: "canvas.widget.boards.v1", input: {},
    read: (out) => rows(out, "items").flatMap((b) => {
      const board = rec(rec(b.open)?.params)?.board, title = str(b.title);
      if (a.q && !says(a.typed, title)) return [];
      if (board !== undefined) return [thing(a.place, CANVAS, { board }, title, time(b.time), true)];
      // Of the shared ones only the board that opens from here; the personal canvas has no way of its own to be opened from a team's place.
      if (a.place.team && !str(b.id).startsWith(a.place.project ? "project-" : "workspace-")) return [];
      return [thing(a.place, CANVAS, {}, title, time(b.time))];
    }),
  }] },
  { app: BROWSER, asks: (a) => [{
    action: "browser.kept.list.v1", input: { source: "bookmarks", limit: MOST, ...(a.q ? { query: a.q } : {}) },
    read: (out) => (parseKeptList(out, MOST)?.items ?? []).filter((i) => i.source === "bookmarks").map((i) => thing(a.place, BROWSER, { url: i.open.params?.url }, i.title, time(i.updatedAt))),
  }] },
  { app: FILES, asks: (a) => [a.q
    ? { action: "files.search.v1", input: { query: a.q }, read: (out) => rows(out, "results").filter((f) => f.kind === "file").map((f) => filePath(a, str(f.path), {})) }
    : { action: "files.widget.recent.v1", input: { limit: RECENT_MAX }, read: (out) => rows(out, "items").map((f) => filePath(a, str(rec(rec(f.open)?.params)?.path), time(f.time))) }] },
  // Bots, and the chats that belong to a bot's mail or to a task, are not chats a person had. An archived one was put away.
  { app: AGENT, asks: (a) => [{
    ...(a.q ? { action: "agent.conversations.search.v1", input: { q: a.q, limit: MOST, includeBots: false } } : { action: "agent.conversations.list.v1", input: { limit: 40 } }),
    read: (out) => rows(out, "conversations").filter((c) => c.bot !== true && c.archived !== true && c.private !== true && c.mailOf === undefined && c.workOf === undefined)
      .map((c) => thing(a.place, AGENT, { conversationId: c.id }, c.title, time(c.updatedAt))),
  }] },
  { app: BUILDER, asks: (a) => [{
    action: "builder.apps.list.v1", input: a.q ? { find: a.q.slice(0, 100) } : {},
    read: (out) => rows(out, "apps").map((b) => thing(a.place, BUILDER, { project: b.draftId }, str(b.name).trim() || "Untitled app")),
  }] },
  // The next meetings are told to Board with the name of an event only the person sees; the longer list may say only "busy" for one.
  { app: SCHEDULE, asks: (a) => {
    const event = (id: unknown, day: string, title: unknown, start: number, end: number): Found | null =>
      (end > a.now && Number.isFinite(start) && (!a.q || says(a.typed, str(title))) ? thing(a.place, SCHEDULE, { eventId: id, day }, title, { sub: whenWords(start, a.now), at: start }) : null);
    const next: Ask = { action: "schedule.meetings.next.v1", input: {}, read: (out) => rows(out, "meetings").map((m) => {
      const start = Number(m.start), key = str(m.key), series = str(m.series), own = (series || key).replace(/^me:/, "");
      const day = series && key.startsWith(`${series}@`) ? key.slice(series.length + 1) : Number.isFinite(start) ? dayOf(start) : "";
      return isDay(day) ? event(own, day, m.title, start, Number(m.end)) : null;
    }) };
    const list: Ask = { action: "schedule.events.list.v1", input: { from: dayOf(a.now), to: dayOf(a.now + DAYS_AHEAD * DAY_MS), limit: 100 }, read: (out) => {
      const seen = new Set<string>();
      // A repeating event is one thing: the next time it is held.
      return rows(out, "events").map((e) => {
        const id = str(e.id);
        if (!id || seen.has(id) || !LOCAL.test(str(e.start)) || !LOCAL.test(str(e.end))) return null;
        const found = event(id, str(e.day), e.title, new Date(str(e.start)).getTime(), new Date(str(e.end)).getTime());
        if (found) seen.add(id);
        return found;
      });
    } };
    return a.q ? [next, list] : [next];
  } },
];

/** The most made apps that are asked at once. */
const MADE_MOST = 20;
/**
 * The records that made apps share with the workspace, by a word of their name. Only while something is typed, for that is all such an
 * app can be asked, and only for a team: what is found is what everyone in the workspace can open.
 */
const madeSources = (actions: unknown): Source[] => madeProviders(actions).slice(0, MADE_MOST).map(({ appId, appName, action }) => ({ app: appId, asks: (a) => (a.q && a.place.team ? [{
  action, input: { query: a.q, limit: MOST },
  // A task is read by everyone on the board: where not all of them may see the record, the task says only its app. The person sees which it is.
  // The word for how it stands tells two of the same name apart; without one, what it is does.
  read: (out) => (parseLinkedAnswer(out) ?? []).map((r) => (recordOfKey(r.key) ? thing(a.place, appId, { [SHARED_PARAM]: r.key }, r.limited ? `A record in ${appName}` : r.title, words([...(r.limited ? [r.title] : []), r.state?.label ?? r.kind].join(" · "))) : null)),
}] : []) }));

/** What a typed or pasted text is, when it is a web address: the page, or why it cannot be one. Null for words. */
export type Typed = { url: string } | { problem: string } | null;
export function typedAddress(text: string): Typed {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : /^(?:www\.[^/?#@:]+\.[a-z]{2,}|[^/?#@:]+\.[a-z]{2,}(?=\/))(?::\d+)?(?:[/?#].*)?$/i.test(t) ? `https://${t}` : "";
  if (!whole) return null;
  const url = sourceUrl(whole);
  if (!url && parseItemLink(whole)) return { problem: "A link to something in Mini goes in the notes of the task. It opens from there with one press." };
  return url ? { url } : { problem: "Only a web address can be added this way. It starts with https:// or http://." };
}
/** The page at an address as a row, called `title` when Browser knows it. */
export const pageFound = (url: string, title: string, place: Place): Found | null => thing(place, BROWSER, { url }, title || pageTitle(url));

/** What one app found, as it is shown: `rows` is all of it. */
export interface Group { app: string; rows: Found[] }

const once = (list: readonly (Found | null)[], seen = new Set<string>()): Found[] => list.filter((f): f is Found => !!f && !seen.has(f.id) && !!seen.add(f.id));

/** Everything found by app, each thing once: a title that begins with what was typed, then one that has it, then the rest. */
export function grouped(parts: readonly (readonly Found[])[], q: string): Group[] {
  const typed = wordsOf(q), start = fold(q.trim());
  const rank = (f: Found) => (fold(f.work.title).startsWith(start) ? 0 : says(typed, f.work.title) ? 1 : 2);
  const out = new Map<string, Found[]>();
  for (const f of once(parts.flat())) { const list = out.get(f.app); if (list) list.push(f); else out.set(f.app, [f]); }
  return [...out].map(([app, list]) => ({ app, rows: list.map((f, i) => ({ f, i, r: rank(f) })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, MOST).map((x) => x.f) }));
}

/** The latest of every app, nearest to now first: a note of an hour ago and a meeting in an hour stand together. */
export const recent = (parts: readonly (readonly Found[])[], now: number): Found[] => {
  const away = (f: Found) => (f.at === undefined ? Number.MAX_SAFE_INTEGER : Math.abs(now - f.at));
  return once(parts.flat()).map((f, i) => ({ f, i })).sort((a, b) => away(a.f) - away(b.f) || a.i - b.i).slice(0, RECENT_MAX).map((x) => x.f);
};

/** `work`, or undefined when it failed or took too long. What comes later is dropped. */
const inTime = <T>(work: Promise<T>, ms: number): Promise<T | undefined> => new Promise((done) => {
  const timer = setTimeout(() => done(undefined), ms);
  work.then((x) => { clearTimeout(timer); done(x); }, () => { clearTimeout(timer); done(undefined); });
});

export interface Finder {
  /** Whether Notes is here to make a note. */
  canMakeNote(): Promise<boolean>;
  /** Asks every app here. `onPart` hears what there is each time one answers, so a slow one holds nothing up. Never rejects. */
  find(q: string, onPart: (parts: Found[][]) => void): Promise<Found[][]>;
  /** What Browser calls the page at `url`: its bookmark, else a tab that shows it. "" when it does not know it. Never rejects. */
  titleOf(url: string): Promise<string>;
}

/** One for each time the dialog is open: the apps that would ask the person are remembered in it. */
export function createFinder(client: FindClient, place: Place, now: () => number = Date.now): Finder {
  const held = new Set<string>();
  let list: Promise<{ ids: ReadonlySet<string>; made: Source[] }> | undefined;
  const here = () => list ??= inTime(Promise.resolve().then(() => client.actions()), ANSWER_MS).then((r) => ({ ids: new Set(rows(r, "actions", ACTIONS_MOST).map((a) => str(a.id))), made: madeSources(r) }), () => ({ ids: new Set<string>(), made: [] }));
  const can = async () => (await here()).ids;
  /** One app's answer, or undefined. A call that waits for the person says so even when it is late. */
  const ask = async (app: string, action: string, input: unknown): Promise<unknown> => {
    if (held.has(app) || !(await can()).has(action)) return undefined;
    const answer = await inTime(Promise.resolve().then(() => client.invoke(action, input)).then((r) => { if (rec(r)?.status === "pending") held.add(app); return r; }), ANSWER_MS);
    const r = rec(answer);
    return r?.status === "ok" ? r.output : undefined;
  };
  return {
    canMakeNote: async () => (await can()).has(NEW_NOTE),
    async find(raw, onPart) {
      const q = raw.trim().slice(0, QUERY_MAX), { ids, made } = await here();
      const asking: Asking = { q, typed: wordsOf(q), place, now: now(), has: (app) => [...ids].some((id) => id.startsWith(`${app}.`)) };
      const asks = [...SOURCES, ...made].flatMap((s) => s.asks(asking).map((x) => ({ ...x, app: s.app })));
      const parts: Found[][] = asks.map(() => []);
      await Promise.all(asks.map(async (x, i) => {
        const out = await ask(x.app, x.action, x.input);
        if (out === undefined) return;
        try { parts[i] = once(x.read(out)); } catch { return; }
        if (parts[i]?.length) onPart([...parts]);
      }));
      return parts;
    },
    async titleOf(url) {
      const same = sourceKey({ kind: "page", url });
      const named = (list: { url: unknown; title: unknown }[]): string => {
        for (const x of list) { const at = sourceUrl(x.url); if (at && sourceKey({ kind: "page", url: at }) === same) { const title = taskLinkTitle(x.title); if (title) return title; } }
        return "";
      };
      const host = new URL(url).host.replace(/^www\./, "");
      const [marks, tabs] = await Promise.all([ask(BROWSER, "browser.kept.list.v1", { source: "bookmarks", query: host, limit: 100 }), ask(BROWSER, "browser.tabs.list.v1", {})]);
      return named((parseKeptList(marks)?.items ?? []).map((i) => ({ url: i.open.params?.url, title: i.title }))) || named(rows(tabs, "tabs").filter((t) => t.agent !== true && t.private !== true).map((t) => ({ url: t.url, title: t.title })));
    },
  };
}

// ---- a new note, named after the task

/** What Notes is asked to make: a plain note whose first line is the task's title. */
export const newNoteInput = (title: string, workspace: string | undefined) => ({ text: taskLinkTitle(title) || "Untitled", kind: "note", ...(workspace ? { expectedWorkspace: workspace } : {}) });
/** The note that was made as a link, or why there is none, in words. */
export function madeNote(answer: unknown, title: string, place: Place): Found | string {
  const r = rec(answer);
  if (r?.status === "pending") return "Mini asks you first. Answer in Requests, then find the note here.";
  const found = r?.status === "ok" ? thing(place, NOTES, { noteId: rec(r.output)?.id }, title || "Untitled", {}, true) : null;
  return found ?? "The note was not made. Try again.";
}
