// "Bring in from other apps…" (docs/apps/creative.md, "Bring in from inside a session"): what the project's other apps have that can become a card,
// picked from inside the session. This file asks the apps and reads what they answer; BringIn.tsx draws the sheet.
//
// - Only read-only actions the app offers to every caller are asked, as the person, for the session's own workspace or project, and
//   only while the sheet is open. An app that is missing, turned off or refuses is not offered. An action a rule makes the person
//   approve first counts as refused: a list to look through must not raise a question.
// - Of what an app answers only a title, a few words beside it and the way back are kept, in memory, while the sheet is open. A
//   note's text comes with its title and is dropped here.
// - A card gets the same words and the same source (cardSource.ts) as when the app itself sends it (sessionTalk.tsx in Board,
//   sessionAbout.ts in Notes, highlightsSession.ts in Browser), so the board knows it for the same thing either way.
//
// Pure but for the two calls it is handed.
import { parseSource, SESSION_CARDS_LIMITS } from "@mini/sdk";
import { agoInline } from "@mini/kit";
import { recordLine, type RecordCard } from "@mini/types/recordCard";
import { fitCard, type NewCard } from "./arrivals";
import { appNameOf, cardSourceKey, readCardSource, sourceWords } from "./cardSource";
import { recordCard, recordKey } from "./cardRecord";
import { BOARD_APP, LIST_MAX, LIST_TASKS, readBoard } from "./cardTasks";
import { oneLine } from "./model";

const NOTES_APP = "dev.mini.notes", BROWSER_APP = "dev.mini.browser", BUILDER_APP = "dev.mini.builder", CANVAS_APP = "dev.mini.canvas";
const LIST_NOTES = "notes.list.v1", SEARCH_NOTES = "notes.search.v1", LIST_TABS = "browser.tabs.list.v1", LIST_BOOKMARKS = "browser.bookmarks.list.v1";
const LIST_APPS = "builder.apps.list.v1", LIST_BOARDS = "canvas.boards.cards.v1";

/** How many rows are drawn, and how many things can be brought in at once: as many as an app can send. */
export const SHOWN_MAX = 50, PICKED_MAX = SESSION_CARDS_LIMITS.cards;
const BOOKMARKS_MAX = 2000;
/** An app that has not answered by then has failed. */
export const ANSWER_MS = 15_000;

export type SourceId = "tasks" | "notes" | "records" | "pages" | "apps" | "boards";
/** One thing that can become a card. `key`: the same for the same thing, however it was found (`cardSourceKey`). */
export interface Found { key: string; card: NewCard; /** What it is called here, where its card says something else: a record's name, for whoever may read it. */ name?: string; /** A few quiet words beside it. */ detail: string; /** What a search looks through. */ hay: string; /** A task that is done, shown only to a search. */ done?: true }
/** `whole`: that is all the app has, so a search needs no second question. */
export interface Answer { found: Found[]; whole: boolean; /** Some of it could not be read. */ missed?: true }

export interface BringHost {
  /** Asks once and never waits for an approval: `mini.invoke` with `waitMs: 0`. */
  invoke(action: string, input: unknown): Promise<{ status: string; output?: unknown }>;
  /** What the installed, switched-on apps can do: `mini.cap("actions.invoke", "list")`. */
  actions(): Promise<unknown>;
  /** Records of the apps the team made, as this person may see them (`mini.shared.find`). Absent where there are none to ask for: a personal session, an older Mini. */
  records?(query: string): Promise<{ records: RecordCard[]; missed: boolean } | null>;
}

// ------------------------------------------------------------------ reading what came

type Row = Record<string, unknown>;
const rec = (v: unknown): Row | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : null);
/** The rows under `key`; null when the answer is not a list, so that it is said and not shown as empty. */
const rows = (answer: unknown, key: string): Row[] | null => { const list = rec(answer)?.[key]; return Array.isArray(list) ? list.flatMap((x): Row[] => { const r = rec(x); return r ? [r] : []; }) : null; };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const words = (v: unknown): string => (typeof v === "string" ? v.slice(0, 4000).replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim() : "");
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function found(text: string, source: unknown, detail: string, also = ""): Found | null {
  const from = readCardSource(source);
  return text && from ? { key: cardSourceKey(from), card: { text: fitCard(text), source: from }, detail, hay: fold(`${text} ${detail} ${also}`) } : null;
}

/** The Board's tasks in its own order: a title, who has it and its column. */
export function readTasks(answer: unknown): Answer | null {
  const board = readBoard(answer);
  if (!board) return null;
  return { whole: board.whole, found: [...board.tasks.values()].flatMap((t) => {
    const title = words(t.title), it = found(title, { app: BOARD_APP, title: oneLine(title), back: { view: "main", params: { task: t.id } } }, [t.holder, t.column].filter(Boolean).join(" · "));
    return it ? [t.done ? { ...it, done: true as const } : it] : [];
  }) };
}

/** Notes by their title. A box to tick at its start is not part of the name, as in Notes itself (todos/model.ts `noteName`). */
export function readNotes(answer: unknown, now: number, asked: number): Answer | null {
  const list = rows(answer, "notes");
  return list && { whole: list.length < asked, found: list.flatMap((n) => {
    const title = words(n.title).replace(/^\[[ xX]\]\s*/, "") || "Untitled", at = typeof n.updatedAt === "number" && Number.isFinite(n.updatedAt) ? n.updatedAt : 0;
    return found(title, { app: NOTES_APP, title, ref: { kind: "note", id: n.id, title } }, at > 0 ? `Edited ${sentenceAgo(at, now)}` : "") ?? [];
  }) };
}
/** "Edited just now", "Edited yesterday", and a date as it is. */
const sentenceAgo = (at: number, now: number): string => agoInline(at, now);

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** One web page by its title, else its site. What is no web page has no source, and is left out. */
function page(r: Row, saved: boolean): Found[] {
  const ref = parseSource({ kind: "page", url: r.url, title: r.title });
  if (ref?.kind !== "page" || r.private === true) return [];
  const site = sourceWords({ app: BROWSER_APP, ref }), title = words(r.title) || site;
  const it = found(title, { app: BROWSER_APP, title, ref }, saved ? `${site} · Bookmark` : site, ref.url);
  return it ? [it] : [];
}
/** Browser's open pages, the last used first. It never lists a private one; a page the Agent opened is not the person's. */
export const readTabs = (answer: unknown): Found[] | null =>
  rows(answer, "tabs")?.filter((t) => t.agent !== true).sort((a, b) => num(b.lastActive) - num(a.lastActive)).flatMap((t) => page(t, false)) ?? null;
/** Its bookmarks, the newest first. One made in a private tab is for the person alone, and Browser leaves it out for another app. */
export const readBookmarks = (answer: unknown): Found[] | null =>
  rows(answer, "bookmarks")?.sort((a, b) => num(b.addedAt) - num(a.addedAt)).flatMap((b) => page(b, true)) ?? null;

/** Apps in Builder: name, published/draft status, summary, and a link back to the project in Builder. */
export function readApps(answer: unknown): Answer | null {
  const list = rows(answer, "apps");
  if (!list) return null;
  const more = num(rec(answer)?.more);
  return {
    whole: more === 0,
    found: list.flatMap((a) => {
      const id = words(a.draftId), title = words(a.name);
      if (!id || !title) return [];
      const about = words(a.about);
      const published = a.published === true, unpublished = a.unpublishedChanges === true, ver = num(a.version);
      const status = published ? (unpublished ? "Unpublished changes" : "Published") : ver > 0 ? `v${ver}` : "Draft";
      const detail = [status, about].filter(Boolean).join(" · ");
      const it = found(title, { app: BUILDER_APP, title: oneLine(title), back: { view: "main", params: { project: id } } }, detail, about);
      return it ? [it] : [];
    }),
  };
}

/** Personal Canvas boards on this device: title, frame/shape count, preview snippet, and a link back to the board. */
export function readBoards(answer: unknown): Answer | null {
  const list = rows(answer, "boards");
  if (!list) return null;
  const more = num(rec(answer)?.more);
  return {
    whole: more === 0,
    found: list.flatMap((b) => {
      const id = words(b.id), title = words(b.title);
      if (!id || !title) return [];
      const shapes = num(b.shapes), frames = num(b.frames), preview = words(b.preview);
      const counts = frames > 0 ? `${frames} ${frames === 1 ? "frame" : "frames"}` : shapes > 0 ? `${shapes} ${shapes === 1 ? "shape" : "shapes"}` : "";
      const detail = [counts, preview].filter(Boolean).join(" · ");
      const params: Record<string, unknown> = id === "main" ? {} : { board: id };
      const it = found(title, { app: CANVAS_APP, title: oneLine(title), back: { view: "main", params } }, detail, preview);
      return it ? [it] : [];
    }),
  };
}

/** Records of the team's own apps. The card of one says only which app it is in; its name is for this list (cardRecord.ts). */
export function readRecords(answer: { records: RecordCard[]; missed: boolean }, now: number): Answer {
  return { whole: false, ...(answer.missed ? { missed: true as const } : {}), found: answer.records.map((r) => {
    const detail = [recordLine(r, now), r.status?.label, r.appName].filter(Boolean).join(" · ");
    return { key: recordKey(r), card: recordCard(r), name: r.title, detail, hay: fold(`${r.title} ${detail}`) };
  }) };
}

// ------------------------------------------------------------------ asking

/** The app may not be read from here: it is not offered, rather than offered to fail again. */
export class Refused extends Error {}
const REFUSED = new Set(["forbidden", "not_found", "unauthenticated", "capability_not_declared", "capability_not_granted", "denied_by_rule", "request_denied", "request_expired"]);

async function ask(host: BringHost, action: string, input: unknown): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("No answer yet.")), ANSWER_MS); });
    const r = await Promise.race([host.invoke(action, input), late]);
    // Waiting for an approval, or denied by a rule.
    if (r.status !== "ok") throw new Refused(action);
    return r.output;
  } catch (e) {
    if (!(e instanceof Refused) && REFUSED.has(String((e as { code?: unknown } | null)?.code ?? ""))) throw new Refused(action);
    throw e;
  } finally { clearTimeout(timer); }
}
const readable = <T>(read: T | null): T => { if (read === null) throw new Error("Creative could not read the answer."); return read; };

/** Open pages and bookmarks are two questions to one app: one that answers is enough, unless it has nothing and the other failed. */
async function pages(host: BringHost, can: (action: string) => boolean): Promise<Answer> {
  const asks = ([[LIST_TABS, {}, readTabs], [LIST_BOOKMARKS, { limit: BOOKMARKS_MAX }, readBookmarks]] as const).filter(([id]) => can(id));
  const got = await Promise.allSettled(asks.map(async ([id, input, read]) => readable(read(await ask(host, id, input)))));
  const all = got.flatMap((g) => (g.status === "fulfilled" ? g.value : [])), no = got.flatMap((g) => (g.status === "rejected" ? [g.reason as unknown] : []));
  const failed = no.find((e) => !(e instanceof Refused)) ?? (no.length === got.length ? no[0] ?? new Refused(LIST_TABS) : undefined);
  if (!all.length && failed) throw failed;
  return { found: all, whole: true };
}

export interface BringSource { id: SourceId; label: string; app: string; actions: readonly string[]; /** Whether it is there to be asked, for what is no action of an app. */ here?(host: BringHost): boolean; read(host: BringHost, q: string, can: (action: string) => boolean, now: number): Promise<Answer> }
/** In the order they are offered: what a session is most often about first. */
export const SOURCES: readonly BringSource[] = [
  { id: "tasks", label: "Tasks", app: BOARD_APP, actions: [LIST_TASKS], read: async (host, q) => readable(readTasks(await ask(host, LIST_TASKS, { limit: LIST_MAX, ...(q ? { query: q } : {}) }))) },
  { id: "notes", label: "Notes", app: NOTES_APP, actions: [LIST_NOTES], read: async (host, q, _can, now) => {
    const limit = SHOWN_MAX + 1;
    return readable(readNotes(await ask(host, q ? SEARCH_NOTES : LIST_NOTES, q ? { query: q, limit } : { limit }), now, limit));
  } },
  { id: "records", label: "Records", app: "", actions: [], here: (host) => host.records !== undefined, read: async (host, q, _can, now) => {
    const got = await host.records?.(q);
    if (!got || (got.missed && !got.records.length)) throw new Error("The records could not be read.");
    return readRecords(got, now);
  } },
  { id: "pages", label: "Pages", app: BROWSER_APP, actions: [LIST_TABS, LIST_BOOKMARKS], read: (host, _q, can) => pages(host, can) },
  { id: "apps", label: "Apps", app: BUILDER_APP, actions: [LIST_APPS], read: async (host, q) => readable(readApps(await ask(host, LIST_APPS, q ? { find: q } : {}))) },
  { id: "boards", label: "Boards", app: CANVAS_APP, actions: [LIST_BOARDS], read: async (host, q) => {
    try {
      return readable(readBoards(await ask(host, LIST_BOARDS, { ...(q ? { query: q } : {}), limit: 30 })));
    } catch (e) {
      // Personal boards are not offered inside team workspaces: hide the tab quietly rather than showing an error.
      if (String((e as { code?: unknown } | null)?.code ?? "") === "conflict") throw new Refused(LIST_BOARDS);
      throw e;
    }
  } },
];
export const APPS_NAMED = SOURCES.flatMap((s) => (s.app ? [appNameOf(s.app)] : [])).join(", ").replace(/, (?=[^,]*$)/, " and ");

/** What the apps here offer, or null when that cannot be told: then each is asked, and one that is not here refuses. */
export async function actionsHere(host: BringHost): Promise<ReadonlySet<string> | null> {
  try { const list = rows(await host.actions(), "actions"); return list && new Set(list.flatMap((a) => (typeof a.id === "string" ? [a.id] : []))); } catch { return null; }
}

/** Whether what is typed needs a question of its own. Notes looks through the text too, which is not kept here; the Board, Builder and Canvas only when they hold more than they listed at once. */
export const asksAgain = (id: SourceId, first: Answer | undefined, q: string): boolean =>
  q !== "" && (id === "notes" || id === "records" ? first !== undefined : (id === "tasks" || id === "apps" || id === "boards") && first?.whole === false);

/** What the list shows: open tasks until something is typed, then whatever matches with what is done last, each thing once. `searched`: the app's own answer to what is typed, when it was asked. */
export function shownOf(first: Answer, searched: Answer | undefined, q: string): Found[] {
  const seen = new Set<string>(), typed = fold(q).split(/\s+/).filter(Boolean);
  const all = searched ? searched.found : first.found.filter((f) => (typed.length ? typed.every((w) => f.hay.includes(w)) : !f.done));
  return [...all.filter((f) => !f.done), ...all.filter((f) => f.done)].filter((f) => !seen.has(f.key) && !!seen.add(f.key));
}

// ------------------------------------------------------------------ in words

export const BRING_TITLE = "Bring in from other apps";
export const BRING_SUB = "Tasks, notes, pages, apps and boards from your other apps, as cards.";
export const NONE_HERE = `Cards can come from ${APPS_NAMED}. None of them can be read here.`;
export const MOST_PICKED = `${PICKED_MAX} cards is the most at a time.`;
export const MORE_THERE = `The first ${SHOWN_MAX} are shown. Search to find more.`;
export const SHOW_PICKED = "Show picked", SHOW_ALL = "Show all";
/** Said when other people can open the session: a card there is for all of them. */
export const seenByAll = (pages: boolean): string => `Everyone in this session will see the titles${pages ? " and page addresses" : ""} you bring in.`;

/** The same for records, whose cards say only which app they are in. */
export const SEEN_RECORDS = "Each person sees only what the record's own app shows them.";
export const SOME_MISSED = "Some apps could not be read.";

export type Where = "project" | "workspace" | "personal";
const ONE: Record<SourceId, string> = { tasks: "task", notes: "note", records: "record", pages: "page", apps: "app", boards: "board" };
/** "No open tasks on this project's Board.", and that a search finds the done ones. */
export function emptyWords(id: SourceId, where: Where, done: boolean): string {
  const here = where === "personal" ? "your" : `this ${where}'s`;
  if (id === "tasks") return `No open tasks on ${here} Board.${done ? " Search to find one that is done." : ""}`;
  if (id === "notes") return where === "personal" ? "No notes yet." : `No notes in this ${where}.`;
  if (id === "records") return "No records in the apps your team made yet.";
  if (id === "apps") return where === "personal" ? "No apps in Builder yet." : `No apps in Builder in this ${where}.`;
  if (id === "boards") return "No personal boards with shapes in Canvas yet.";
  return "No open pages or bookmarks in Browser.";
}
export const failedWords = (app: string): string => (app ? `${appNameOf(app)} did not answer.` : "The records could not be read.");
/** For a screen reader, as the list changes: "12 tasks", "1 note matches". */
export function countWords(id: SourceId, n: number, searching: boolean): string {
  const of = n === 1 ? `1 ${ONE[id]}` : `${n > SHOWN_MAX ? `More than ${SHOWN_MAX}` : n} ${ONE[id]}s`;
  return searching ? `${of} ${n === 1 ? "matches" : "match"}` : of;
}
/** The one app they all came from, for the notice; "" for several. */
export function fromApp(cards: readonly Pick<NewCard, "source" | "record">[]): string {
  const [first] = cards, app = (c: Pick<NewCard, "source" | "record">): string => c.record?.app ?? c.source?.app ?? "";
  return first && cards.every((c) => app(c) === app(first)) ? first.record?.name ?? appNameOf(first.source?.app) : "";
}
