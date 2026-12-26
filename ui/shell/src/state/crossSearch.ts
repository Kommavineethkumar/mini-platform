// Cross-app palette search (P6): open tabs, bookmarks and history from the Browser (`browser.*` read actions) and
// conversations from the Agent (`agent.conversations.list.v1`, or a `…search` action when one exists). Only actions
// that are in the catalog are called, so a missing or switched-off app is simply absent; a failing call is ignored.
// The omni-search adds notes, files, board tasks, recipes and bots, each from its app's own read-only (`none`) action.
// Events, PDFs, notebook pages, Capital, terminal sessions and routines come from `crossSources.ts` the same way. Creative's
// sessions come from the rows it shows in the sidebar, which the shell holds (`liveSessions.ts`): no app is asked for them.
//
// Workspace search (P8): every call carries the workspace the search started in (`context`), so each app answers from
// its own storage for that workspace and nothing else; each hit records that workspace. The Editor adds the files it has
// open there (`editor.files.recent.v1`). A source that fails is named in `failed` (the palette shows a small notice). An
// answer that lands after a workspace switch is dropped (`currentHits`), and a tab, open file or chat is checked again
// just before it opens (`checkHit`): one that is gone fails with a clear message instead of opening something else.
import { headOf } from "./headOf";
import type { BotAvatarState } from "@mini/kit";
import { botLookOf, type ActionInfo, type BotLookInfo, type Context, type InvokeRequest, type InvokeResponse } from "@mini/types";
import { dueWords, goneWords, moreNoun, moreSources, stillThere, type MoreKind } from "./crossSources";
import { fileKind } from "./intents";
import { hitsFromLiveRows, liveParams, liveStillThere } from "./liveSessions";
import { titleMatch } from "./rank";
import type { SbEntry } from "./sidebarModel";
import { TEAM_PAGES, hitsFromTeamPages } from "./teamPageHits";
import { findKindly, hasWords } from "./words";

export type CrossKind = "tab" | "bookmark" | "history" | "chat" | "note" | "file" | "recent" | "task" | "recipe" | "bot" | "folder" | "live" | "teampage" | MoreKind;
/** What an app says of a thing beyond its words: what decides which actions fit it (frame/palette/hitActions.ts). Absent: not said. */
export interface HitFacts {
  /** A note is pinned. */
  pinned?: boolean;
  /** Its app keeps it out of other apps (a bookmark made in a private tab): it is never handed on. */
  private?: true;
  /** A board task: its column's id, its day, the board's columns in order, and what the board does not allow from outside its own card. */
  column?: string;
  due?: string | null;
  columns?: readonly { id: string; name: string }[];
  /** The column that takes a review to get into. */
  reviewed?: string;
  readOnly?: true;
  /** An event with a call: from when until when it can be joined (unix ms). */
  call?: { from: number; until: number };
  /** A live session that is on: from when until when (unix ms). */
  on?: { from: number; until: number };
  /** A recipe runs from its row as it is: all steps, nothing to fill in, nothing that asks. */
  runs?: true;
}
export interface CrossHit {
  id: string; kind: CrossKind; title: string; sub?: string; url?: string; appId: string; ref?: string;
  /** The workspace the search ran in. A hit is only ever opened in it. */
  workspace?: string;
  /** The view params that open exactly this (crossSources.ts); the older kinds make theirs in `hitTarget`. */
  params?: Record<string, unknown>;
  /** A file hit: the line the text was found on, when the app says. */
  line?: number;
  /** One matching line of a file or a note (state/fileLines.ts): the exact words it was found by. `line` is its number, `hay` the line. */
  phrase?: string;
  /** Text the app matched that is not on the row (a note's body, a task's notes), so a stale answer can still be filtered. */
  hay?: string;
  /** A live session: what it came to, in its app's words (its row's `about`), shown beside the list. */
  about?: { line?: string; points: readonly string[] };
  facts?: HitFacts;
  /** Found but for a slip in what was typed ("budgte"): the words it was found by. Listed only when nothing has the words themselves. */
  close?: string;
  /** A bot that cannot be run now (switched off, paused, or stopped after repeated failures). */
  blocked?: boolean;
  /** A bot: what its avatar is drawn from. `picture` only says it has one; the bytes come from `loadBotPictures`. */
  look?: BotLookInfo;
  /** A bot: the state its avatar shows, from what the list says of it. */
  state?: BotAvatarState;
}

export const NOTES_APP = "dev.mini.notes";
export const FILES_APP = "dev.mini.files";
export const EDITOR_APP = "dev.mini.editor";
export const TEAMBOARD_APP = "dev.mini.teamboard";
export const RECIPES_APP = "dev.mini.recipes";
export const AGENT_APP = "dev.mini.agent";

export const CROSS_MIN_CHARS = 2;
export const PER_KIND = 5;
export const SEARCH_SOURCE_TIMEOUT_MS = 2500;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Every word of the query appears in the title or the URL, whatever its accents, its number or its spelling. */
export const matches = (q: string, ...fields: unknown[]): boolean => hasWords(q, fields);

const closeBy = (close: string | undefined): Pick<CrossHit, "close"> => (close ? { close } : {});

/** At most `max` of `list`, those whose title says it best first; otherwise in the app's own order. */
const best = <T>(list: T[], q: string, title: (x: T) => string, max: number): T[] =>
  list.map((x) => ({ x, n: titleMatch(q, title(x)) })).sort((a, b) => b.n - a.n).slice(0, max).map((r) => r.x);

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

/** The Browser never lists private tabs; a row marked private is dropped anyway, so one can never reach the palette. */
export function hitsFromTabs(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return best(findKindly(arr((out as { tabs?: unknown })?.tabs).filter((t) => t.private !== true), q, (t) => [t.title, t.url], (t) => str(t.title)), q, ({ x }) => str(x.title), max)
    .map(({ x: t, close }) => ({ ...closeBy(close), id: `tab:${appId}:${str(t.id)}`, kind: "tab" as const, title: str(t.title) || str(t.url), sub: [hostOf(str(t.url)), str(t.group)].filter(Boolean).join(" · "), url: str(t.url), appId, ref: str(t.id) }));
}

export function hitsFromBookmarks(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return findKindly(arr((out as { bookmarks?: unknown })?.bookmarks), q, (b) => [b.title, b.url, b.folder], (b) => str(b.title)).slice(0, max)
    .map(({ x: b, close }) => ({ ...closeBy(close), id: `bookmark:${appId}:${str(b.id) || str(b.url)}`, kind: "bookmark" as const, title: str(b.title) || str(b.url), sub: [hostOf(str(b.url)), str(b.folder)].filter(Boolean).join(" · "), url: str(b.url), appId, ...(b.private === true ? { facts: { private: true as const } } : {}) }));
}

export function hitsFromHistory(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return arr((out as { entries?: unknown })?.entries).filter((h) => matches(q, h.title, h.url)).slice(0, max)
    .map((h) => ({ id: `history:${appId}:${str(h.url)}`, kind: "history" as const, title: str(h.title) || str(h.url), sub: hostOf(str(h.url)), url: str(h.url), appId }));
}

export function hitsFromConversations(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  const list = arr((out as { conversations?: unknown; results?: unknown })?.conversations ?? (out as { results?: unknown })?.results);
  return best(list.filter((c) => matches(q, c.title, c.summary, c.preview)), q, (c) => str(c.title), max)
    .map((c) => ({ id: `chat:${appId}:${str(c.id)}`, kind: "chat" as const, title: str(c.title) || "Untitled chat", sub: str(c.preview) || str(c.summary) || "Agent conversation", appId, ref: str(c.id) }));
}

const clip = (s: string, n = 120) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${headOf(t, n - 1)}…` : t; };
/** A note's words without the signs they are written with, for one line of them ("## Plan", "- [x] Call", "**now**"). */
export const unmarked = (s: string): string => s.replace(/^[ \t]*(?:#{1,6}|>|[-*+](?:[ \t]+\[[ xX]\])?)[ \t]+/gm, "").replace(/(\s)(?:#{2,6}|[-*+] \[[ xX]\])(?=\s)/g, "$1").replace(/\*\*/g, "").replace(/[ \t]{2,}/g, " ");
const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? "";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** `notes.search.v1` → `{ notes: [{ id, title?, text?, snippet?, updatedAt? }] }`. The app already searched; nothing is filtered again. */
export function hitsFromNotes(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return best(arr((out as { notes?: unknown })?.notes).filter((n) => str(n.id)), q, (n) => str(n.title) || firstLine(str(n.text)), max).map((n) => {
    const title = clip(str(n.title) || firstLine(str(n.text)), 80) || "Untitled note";
    const snippet = clip(unmarked(str(n.snippet) || str(n.text)));
    return { id: `note:${appId}:${str(n.id)}`, kind: "note" as const, title, sub: snippet && snippet !== title ? snippet : "Note", appId, ref: str(n.id), hay: clip(str(n.text), 4000), ...(typeof n.pinned === "boolean" ? { facts: { pinned: n.pinned } } : {}) };
  });
}

/** `files.search.v1` → `{ results: [{ path, kind, size, snippet?, match, line? }] }` (`matches` is read too). */
export function hitsFromFiles(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  const o = out as { results?: unknown; matches?: unknown } | null;
  return best(arr(o?.results ?? o?.matches).filter((f) => str(f.path) && (f.kind === undefined || f.kind === "file")), q, (f) => nameOf(str(f.path)), max).map((f) => {
    const path = str(f.path);
    const cut = path.lastIndexOf("/");
    const line = typeof f.line === "number" && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
    const snippet = clip(str(f.snippet));
    return { id: `file:${appId}:${path}`, kind: "file" as const, title: path.slice(cut + 1), sub: [cut > 0 ? path.slice(0, cut) : "", snippet].filter(Boolean).join(" · ") || "File", appId, ref: path, ...(line ? { line } : {}), hay: path };
  });
}

/** `editor.files.recent.v1` → `{ files: [{ path, active?, line? }] }`: the files open in the Editor, matched on the path. */
export function hitsFromRecentFiles(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return best(findKindly(arr((out as { files?: unknown })?.files).filter((f) => str(f.path)), q, (f) => [f.path], (f) => nameOf(str(f.path))), q, ({ x }) => nameOf(str(x.path)), max).map(({ x: f, close }) => {
    const path = str(f.path);
    const cut = path.lastIndexOf("/");
    const line = f.active === true && typeof f.line === "number" && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
    const where = cut > 0 ? path.slice(0, cut) : "Workspace folder";
    return { ...closeBy(close), id: `recent:${appId}:${path}`, kind: "recent" as const, title: path.slice(cut + 1), sub: `${where} · ${f.active === true ? "In front in the Editor" : "Open in the Editor"}`, appId, ref: path, ...(line ? { line } : {}), hay: path };
  });
}

/** `teamboard.tasks.list.v1` → `{ board: { columns: [{ id, name }], doneColumn?, readOnly? }, tasks: [{ id, title, column, columnId, assignee?, due? }] }`. */
export function hitsFromTasks(out: unknown, _q: string, appId: string, max = PER_KIND, now = Date.now()): CrossHit[] {
  const board = (out as { board?: { columns?: unknown; doneColumn?: unknown; readOnly?: unknown } | null } | null)?.board;
  const columns = arr(board?.columns).filter((c) => str(c.id) && str(c.name)).map((c) => ({ id: str(c.id), name: str(c.name) }));
  const factsOf = (t: Record<string, unknown>): HitFacts => ({
    column: str(t.columnId), due: str(t.due) || null, columns,
    ...(str(board?.doneColumn) ? { reviewed: str(board?.doneColumn) } : {}), ...(board?.readOnly === true ? { readOnly: true as const } : {}),
  });
  // A card a new board starts with (`starter`) is about the board: nothing the person has written.
  return arr((out as { tasks?: unknown })?.tasks).filter((t) => str(t.id) && t.starter !== true).slice(0, max).map((t) => ({
    id: `task:${appId}:${str(t.id)}`, kind: "task" as const, title: str(t.title) || "Untitled task",
    sub: [str(t.column), str(t.assignee), str(t.due) && dueWords(str(t.due), now)].filter(Boolean).join(" · ") || "Board task", appId, ref: str(t.id), hay: clip(str(t.notes), 4000),
    ...(columns.length && str(t.columnId) ? { facts: factsOf(t) } : {}),
  }));
}

/** Can a recipe run from its row? The rule Recipes' own launcher screen has (apps/recipes `runsAsIs`): one with a part for the agent, a box to fill or a step that asks (first, or a question) is opened instead. */
const runsAsIs = (r: Record<string, unknown>): boolean => {
  const steps = arr(r.steps);
  return steps.length > 0 && !str(r.prompt).trim() && !steps.some((s) => s.ask || s.action === "recipes.question.v1") && arr(r.inputs).every((i) => !i.required || !!i.default);
};

/** `recipes.list.v1` → `{ recipes: [{ id, title, description, category, steps?, inputs?, prompt? }] }`. */
export function hitsFromRecipes(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return arr((out as { recipes?: unknown })?.recipes).filter((r) => str(r.id) && matches(q, r.title, r.description, r.category)).slice(0, max).map((r) => ({
    id: `recipe:${appId}:${str(r.id)}`, kind: "recipe" as const, title: str(r.title) || str(r.id), sub: clip(str(r.description)) || str(r.category) || "Recipe", appId, ref: str(r.id),
    ...(runsAsIs(r) ? { facts: { runs: true as const } } : {}),
  }));
}

/**
 * `recipes.find.v1` → `{ recipes: [{ id, title, description, match, runsAsIs }] }`, best first. Recipes searched with other words for
 * the same thing, so nothing is filtered again; one that holds only some of the words is for an agent to weigh, not a row here.
 */
export function hitsFromFoundRecipes(out: unknown, _q: string, appId: string, max = PER_KIND): CrossHit[] {
  return arr((out as { recipes?: unknown })?.recipes).filter((r) => str(r.id) && r.match === "all").slice(0, max).map((r) => ({
    id: `recipe:${appId}:${str(r.id)}`, kind: "recipe" as const, title: str(r.title) || str(r.id), sub: clip(str(r.description)) || "Recipe", appId, ref: str(r.id),
    ...(r.runsAsIs === true ? { facts: { runs: true as const } } : {}),
  }));
}

/** `agent.bots.list.v1` → `{ bots: [{ id, title, role, tagline, look, mode, enabled, paused, circuitState, deadLetterCount }] }`. */
export function hitsFromBots(out: unknown, q: string, appId: string, max = PER_KIND): CrossHit[] {
  return arr((out as { bots?: unknown })?.bots).filter((b) => str(b.id) && matches(q, b.title, b.tagline, b.role, b.mode)).slice(0, max).map((b) => {
    const dead = typeof b.deadLetterCount === "number" && b.deadLetterCount > 0 ? b.deadLetterCount : 0;
    const stopped = str(b.circuitState) === "open";
    const off = b.enabled === false || b.paused === true;
    const state = b.enabled === false ? "Off" : b.paused === true ? "Paused" : stopped ? "Stopped after repeated failures" : "";
    const avatar: BotAvatarState = off ? "paused" : stopped ? "trouble" : "idle";
    return {
      id: `bot:${appId}:${str(b.id)}`, kind: "bot" as const, title: str(b.title) || "Untitled bot",
      // Its tagline is what a person knows it by; the role stands in for a bot that has none.
      sub: [clip(str(b.tagline)) || str(b.role), str(b.mode), state, dead ? `${dead} undelivered` : ""].filter(Boolean).join(" · ") || "Bot", appId, ref: str(b.id), ...(state ? { blocked: true } : {}),
      look: botLookOf(b.look, str(b.id)), state: avatar,
    };
  });
}

/** The file or note a matching line stands in, for what is remembered or named by the whole of it. Any other hit as it is. */
export function wholeHit(h: CrossHit): CrossHit {
  if (!h.phrase) return h;
  const { phrase: _phrase, line: _line, hay: _hay, ...rest } = h;
  return { ...rest, id: `${h.kind}:${h.appId}:${h.ref ?? ""}` };
}

export interface HitTarget { appId: string; params: Record<string, unknown>; viewId?: string }
/** Where selecting a hit goes: the owning app and the view params it reads. Null for kinds the palette opens by URL (bookmarks, history, team pages). */
export function hitTarget(h: CrossHit, installed: (appId: string) => boolean): HitTarget | null {
  switch (h.kind) {
    // The Browser view brings an open tab to the front by id (it never opens a new tab for an id it does not have).
    case "tab": return { appId: h.appId, params: { tabId: h.ref } };
    case "recent": return { appId: h.appId, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } };
    case "chat": case "bot": return { appId: h.appId, params: { conversationId: h.ref } };
    case "note": return { appId: h.appId, params: { noteId: h.ref, ...(h.params ?? {}) } };
    // The Editor opens the file at the line; without it, Files shows it.
    // A picture, a PDF or anything else that is no text has nothing to show there, so that is always Files.
    case "folder": return { appId: h.appId, params: { folder: h.ref } };
    case "file": return installed(EDITOR_APP) && fileKind({ path: h.ref }) === "text" ? { appId: EDITOR_APP, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } } : { appId: h.appId, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } };
    // Teamboard's board reads `task`; `taskId` is the name the action contract uses.
    case "task": return { appId: h.appId, params: { task: h.ref, taskId: h.ref } };
    case "recipe": return { appId: h.appId, params: { recipeId: h.ref } };
    case "live": { const params = liveParams(h); return params && { appId: h.appId, params }; }
    default: return h.params ? { appId: h.appId, params: h.params } : null;
  }
}

/** The input for `agent.bot.trigger.v1`, in the shape the installed Agent declares (`botId` + `event`, or `conversationId` + `kind`). */
export function botTriggerInput(action: Pick<ActionInfo, "input"> | undefined, botId: string): Record<string, unknown> {
  const props = (action?.input as { properties?: Record<string, { type?: unknown }> } | undefined)?.properties ?? {};
  if ("botId" in props || !("conversationId" in props)) return { botId, event: "palette.trigger", payload: {} };
  return { conversationId: botId, kind: "event", payload: props.payload?.type === "object" ? {} : "{}" };
}

/** Drop the other rows for pages that are already open as tabs, a bot's chat where the bot itself is listed, and a visit to a page that the team shares: that row says who shared it. */
export function dedupe(hits: CrossHit[]): CrossHit[] {
  const open = new Set(hits.filter((h) => h.kind === "tab" && h.url).map((h) => h.url));
  const shared = new Set(hits.filter((h) => h.kind === "teampage").map((h) => h.url));
  const bots = new Set(hits.filter((h) => h.kind === "bot").map((h) => `${h.appId} ${h.ref}`));
  const seen = new Set<string>();
  return hits.filter((h) => {
    if (h.kind === "chat" && bots.has(`${h.appId} ${h.ref}`)) return false;
    if (h.kind !== "tab" && h.url && open.has(h.url)) return false;
    if (h.kind === "history" && shared.has(h.url)) return false;
    if (seen.has(h.id)) return false;
    seen.add(h.id);
    return true;
  });
}

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

/** What one search found, for which workspace, and which sources could not answer (by app name). */
export interface CrossResult { workspace: string; hits: CrossHit[]; failed: string[]; /** What was found for the words a sentence is about (foundSlips.ts): "budget" of "open budget". */ led?: CrossHit[] }

/**
 * Search every installed source for `q` in `context`'s workspace (the host's active one when it is not given). Resolves
 * with what answered and the names of the sources that did not (never rejects). With `kinds` (the Reel lab's stop), only
 * the sources for those kinds are asked; the others are not called at all. `perKind` raises how many of each kind come back,
 * for a search that is only about one place. `rows` are the sidebar's (state/sidebar.ts `searchRows`): the sessions among them
 * are found right here, so they never wait for an app.
 */
export async function searchWorkspace(q: string, actions: readonly ActionInfo[], invoke: Invoke, context?: Context, kinds?: ReadonlySet<CrossKind>, onResults?: (snapshot: CrossResult) => void, perKind = PER_KIND, rows: readonly SbEntry[] = []): Promise<CrossResult> {
  const workspace = context?.workspace ?? "";
  const failed: string[] = [];
  const query = q.trim();
  if (query.length < CROSS_MIN_CHARS) return { workspace, hits: [], failed };
  const byId = new Map(actions.map((a) => [a.id, a]));
  const find = (re: RegExp) => actions.find((a) => re.test(a.id) && a.sideEffect === "none");
  /** A search action by id, only when it is read-only: the palette never runs something that changes things just because a person typed. */
  const read = (id: string) => { const a = byId.get(id); return a?.sideEffect === "none" ? a : undefined; };
  const ask = async <T>(a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, appId: string) => T): Promise<T | undefined> => {
    if (a?.sideEffect !== "none") return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), SEARCH_SOURCE_TIMEOUT_MS); });
      const r = await Promise.race([invoke({ action: a.id, input, ...(context ? { context } : {}) }), deadline]);
      if (r?.status === "ok") return map(r.output, a.appId);
    } catch { /* named below */ }
    finally { if (timer !== undefined) clearTimeout(timer); }
    const name = a.appName || a.appId;
    if (!failed.includes(name)) failed.push(name);
    return undefined;
  };
  const here = (h: CrossHit): CrossHit => (context ? { ...h, workspace } : h);
  const call = async (a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, q: string, appId: string, max?: number) => CrossHit[]): Promise<CrossHit[]> =>
    (await ask(a, input, (out, appId) => map(out, query, appId, perKind).map(here))) ?? [];
  const chatSearch = find(/^agent\.(conversations|chats)\.search(\.v\d+)?$/);
  /** A source is asked only when its kind is wanted. */
  const want = (k: CrossKind, a: ActionInfo | undefined) => (!kinds || kinds.has(k) ? a : undefined);
  const more = perKind > PER_KIND ? perKind : undefined, now = Date.now();
  const sources = [
    Promise.resolve(!kinds || kinds.has("live") ? hitsFromLiveRows(rows, query, now, more).map(here) : []),
    call(want("tab", byId.get("browser.tabs.list.v1")), {}, hitsFromTabs),
    call(want("bookmark", byId.get("browser.bookmarks.list.v1")), {}, hitsFromBookmarks),
    call(want("teampage", read(TEAM_PAGES)), {}, hitsFromTeamPages),
    call(want("history", byId.get("browser.history.search.v1")), { q: query, limit: Math.max(10, perKind) }, hitsFromHistory),
    call(want("recent", read("editor.files.recent.v1")), {}, hitsFromRecentFiles),
    chatSearch ? call(want("chat", chatSearch), { q: query, limit: Math.max(10, perKind) }, hitsFromConversations) : call(want("chat", byId.get("agent.conversations.list.v1")), { limit: 100 }, hitsFromConversations),
    call(want("note", read("notes.search.v1")), { query, limit: Math.max(8, perKind) }, hitsFromNotes),
    call(want("file", read("files.search.v1")), { query, path: "", maxDepth: 4, byteBudget: 500000 }, hitsFromFiles),
    call(want("task", read("teamboard.tasks.list.v1")), { query, limit: Math.max(8, perKind) }, hitsFromTasks),
    // An older Recipes has no search of its own: its whole list is filtered here.
    read("recipes.find.v1") ? call(want("recipe", read("recipes.find.v1")), { want: query, limit: Math.min(10, perKind) }, hitsFromFoundRecipes) : call(want("recipe", read("recipes.list.v1")), { q: query }, hitsFromRecipes),
    call(want("bot", read("agent.bots.list.v1")), { q: query, limit: Math.max(8, perKind) }, hitsFromBots),
    ...moreSources({ query, now, ...(more ? { max: more } : {}), read: (kind, id) => want(kind, read(id)), ask }).map(async (found) => (await found).map(here)),
  ];
  // Deliver useful rows while the remaining apps work. Preserve source priority even
  // when results arrive out of order. Later replies must not mutate a prior snapshot.
  const answers: CrossHit[][] = [];
  const snapshot = (): CrossResult => ({ workspace, hits: dedupe(answers.flat()), failed: [...failed] });
  let left = sources.length;
  await Promise.all(sources.map(async (source, index) => {
    const hits = await source;
    answers[index] = hits;
    left--;
    if (onResults && left && hits.length) onResults(snapshot());
  }));
  return snapshot();
}

/** Search every installed source for `q`. Resolves with what answered (never rejects). */
export async function crossSearch(q: string, actions: readonly ActionInfo[], invoke: Invoke, context?: Context): Promise<CrossHit[]> {
  return (await searchWorkspace(q, actions, invoke, context)).hits;
}

/** The hits of `result` that may be shown while `activeWorkspace` is in front: none once the person has switched away. */
export function currentHits(result: Pick<CrossResult, "workspace" | "hits">, activeWorkspace: string): CrossHit[] {
  if (result.workspace !== activeWorkspace) return [];
  return result.hits.filter((h) => h.workspace === undefined || h.workspace === activeWorkspace);
}

/** The small line the palette shows when sources could not be searched, or null. */
export function failureNotice(failed: readonly string[]): string | null {
  if (!failed.length) return null;
  const names = failed.length === 1 ? failed[0] : `${failed.slice(0, -1).join(", ")} and ${failed[failed.length - 1]}`;
  return `Couldn't search ${names} just now, so ${failed.length === 1 ? "its" : "their"} results are missing.`;
}

export type CheckedHit = { ok: true; target: HitTarget } | { ok: false; message: string; /** Its app answered that it is not there any more. */ gone?: true };
export interface CheckDeps {
  actions: readonly ActionInfo[];
  invoke: Invoke;
  /** The context in front right now (read again after the check, in case the person switched meanwhile). */
  context: () => Context | undefined;
  installed: (appId: string) => boolean;
  /** The sidebar's rows as they are now, or null when they could not be read. Sessions are looked up in them. */
  rows?: () => Promise<readonly SbEntry[] | null>;
}

const CHECKED_NOUN: Partial<Record<CrossKind, string>> = { tab: "tab", recent: "file", chat: "conversation" };

/**
 * Before a hit opens: is it from the workspace in front, and is its tab, file or conversation still there? Each check
 * reads the owning app's own read-only action for this workspace. Fails closed: when the check cannot run, the hit does
 * not open (opening by a stale id could show another tab, an empty new file or a different chat).
 */
export async function checkHit(h: CrossHit, deps: CheckDeps): Promise<CheckedHit> {
  const ctx = deps.context();
  const ws = ctx?.workspace ?? "";
  if (h.workspace !== undefined && h.workspace !== ws) return { ok: false, message: "That result is from another workspace. Search again here." };
  const target = hitTarget(h, deps.installed);
  if (!target) return { ok: false, message: "Mini can't open that result." };
  if (h.kind === "live") {
    if (!deps.installed(h.appId)) return { ok: false, message: `The app with the session "${h.title}" is turned off.` };
    const rows = await deps.rows?.().catch(() => null);
    if (!rows) return { ok: false, message: "Mini couldn't check that this session is still there, so it didn't open it." };
    if (!liveStillThere(h, rows)) return { ok: false, message: `The session "${h.title}" is no longer in the list of sessions.`, gone: true };
  }
  const more = moreNoun(h.kind);
  const noun = CHECKED_NOUN[h.kind] ?? more;
  if (noun) {
    const has = (id: string) => deps.actions.some((a) => a.id === id && a.appId === h.appId && a.sideEffect === "none");
    const ask = async (id: string, input: Record<string, unknown>): Promise<unknown> => {
      if (!has(id)) throw new Error(`${id} is not available`);
      const r = await deps.invoke({ action: id, input, ...(ctx ? { context: ctx } : {}) });
      if (r.status !== "ok") throw new Error(`${id} did not answer`);
      return r.output;
    };
    let there: boolean;
    try {
      if (more) there = await stillThere(h, ask);
      else if (h.kind === "tab") {
        there = arr((await ask("browser.tabs.list.v1", {}) as { tabs?: unknown })?.tabs).some((t) => t.id === h.ref && t.private !== true);
      } else if (h.kind === "recent") {
        there = arr((await ask("editor.files.recent.v1", { path: h.ref }) as { files?: unknown })?.files).some((f) => f.path === h.ref && f.exists === true);
      } else {
        const listed = (out: unknown) => arr((out as { conversations?: unknown })?.conversations).some((c) => c.id === h.ref);
        there = listed(await ask("agent.conversations.list.v1", { limit: 200 }));
        // Older than the newest 200: look it up by its title, which the search ranks first.
        if (!there && h.title && has("agent.conversations.search.v1")) there = listed(await ask("agent.conversations.search.v1", { q: h.title, limit: 50 }));
      }
    } catch {
      return { ok: false, message: `Mini couldn't check that this ${noun} is still there, so it didn't open it.` };
    }
    if (!there) {
      if (more) return { ok: false, message: goneWords(h), gone: true };
      if (h.kind === "tab") return { ok: false, message: `"${h.title}" is no longer available. The tab was closed.`, gone: true };
      if (h.kind === "recent") return { ok: false, message: `${h.ref} is no longer available. It was moved or deleted.`, gone: true };
      return { ok: false, message: `The conversation "${h.title}" is no longer available.`, gone: true };
    }
  }
  if ((deps.context()?.workspace ?? "") !== ws) return { ok: false, message: "The workspace changed before that result opened. Search again here." };
  return { ok: true, target };
}
