// Cross-app palette search (P6): open tabs, bookmarks and history from the Browser (`browser.*` read actions) and
// conversations from the Agent (`agent.conversations.list.v1`, or a `…search` action when one exists). Only actions
// that are in the catalog are called, so a missing or switched-off app is simply absent; a failing call is ignored.
// The omni-search adds notes, files, board tasks, recipes and bots, each from its app's own read-only (`none`) action.
//
// Workspace search (P8): every call carries the workspace the search started in (`context`), so each app answers from
// its own storage for that workspace and nothing else; each hit records that workspace. The Editor adds the files it has
// open there (`editor.files.recent.v1`). A source that fails is named in `failed` (the palette shows a small notice). An
// answer that lands after a workspace switch is dropped (`currentHits`), and a tab, open file or chat is checked again
// just before it opens (`checkHit`): one that is gone fails with a clear message instead of opening something else.
//
// Search providers (CONTRACT § 3.17): any installed app can declare `search` in its manifest, naming one of its own
// read-only worker actions and the shape of its rows. `searchSources` reads those declarations and `searchWorkspace` asks
// them beside the built-in sources above, which stay as a fallback table for the apps that had a source before the
// declaration existed (a declared provider for an action the table already calls is not asked twice). Every source,
// built in or declared, gets the same timeout and the same few rows; one that is slow or fails is named and left out.
import { REEL_STOPS } from "../frame/palette/reel";
import type { BotAvatarState } from "@mini/kit";
import { botLookOf, type ActionInfo, type BotLookInfo, type Context, type InvokeRequest, type InvokeResponse } from "@mini/types";

/** `found`: a row from an app's declared search provider (the other kinds are the built-in sources). */
export type CrossKind = "tab" | "bookmark" | "history" | "chat" | "note" | "file" | "recent" | "task" | "recipe" | "bot" | "found";
export interface CrossHit {
  id: string; kind: CrossKind; title: string; sub?: string; url?: string; appId: string; ref?: string;
  /** The workspace the search ran in. A hit is only ever opened in it. */
  workspace?: string;
  /** A file hit: the line the text was found on, when the app says. */
  line?: number;
  /** Text the app matched that is not on the row (a note's body, a task's notes), so a stale answer can still be filtered. */
  hay?: string;
  /** A bot that cannot be run now (switched off, paused, or stopped after repeated failures). */
  blocked?: boolean;
  /** A bot: what its avatar is drawn from. `picture` only says it has one; the bytes come from `loadBotPictures`. */
  look?: BotLookInfo;
  /** A bot: the state its avatar shows, from what the list says of it. */
  state?: BotAvatarState;
  /** A provider's row: the view param that takes `ref` when it opens, and which of the app's views (the main one when absent). */
  openParam?: string;
  openView?: string;
}

export const NOTES_APP = "dev.mini.notes";
export const FILES_APP = "dev.mini.files";
export const EDITOR_APP = "dev.mini.editor";
export const TEAMBOARD_APP = "dev.mini.teamboard";
export const RECIPES_APP = "dev.mini.recipes";
export const AGENT_APP = "dev.mini.agent";

export const CROSS_MIN_CHARS = 2;
const PER_KIND = 5;
export const SEARCH_SOURCE_TIMEOUT_MS = 2500;

const low = (s: unknown) => (typeof s === "string" ? s.toLowerCase() : "");
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Every word of the query appears in the title or the URL. */
export function matches(q: string, ...fields: unknown[]): boolean {
  const hay = fields.map(low).join(" ");
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

/** The Browser never lists private tabs; a row marked private is dropped anyway, so one can never reach the palette. */
export function hitsFromTabs(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { tabs?: unknown })?.tabs).filter((t) => t.private !== true && matches(q, t.title, t.url)).slice(0, PER_KIND)
    .map((t) => ({ id: `tab:${appId}:${str(t.id)}`, kind: "tab" as const, title: str(t.title) || str(t.url), sub: [hostOf(str(t.url)), str(t.group)].filter(Boolean).join(" · "), url: str(t.url), appId, ref: str(t.id) }));
}

export function hitsFromBookmarks(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { bookmarks?: unknown })?.bookmarks).filter((b) => matches(q, b.title, b.url, b.folder)).slice(0, PER_KIND)
    .map((b) => ({ id: `bookmark:${appId}:${str(b.id) || str(b.url)}`, kind: "bookmark" as const, title: str(b.title) || str(b.url), sub: [hostOf(str(b.url)), str(b.folder)].filter(Boolean).join(" · "), url: str(b.url), appId }));
}

export function hitsFromHistory(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { entries?: unknown })?.entries).filter((h) => matches(q, h.title, h.url)).slice(0, PER_KIND)
    .map((h) => ({ id: `history:${appId}:${str(h.url)}`, kind: "history" as const, title: str(h.title) || str(h.url), sub: hostOf(str(h.url)), url: str(h.url), appId }));
}

export function hitsFromConversations(out: unknown, q: string, appId: string): CrossHit[] {
  const list = arr((out as { conversations?: unknown; results?: unknown })?.conversations ?? (out as { results?: unknown })?.results);
  return list.filter((c) => matches(q, c.title, c.summary, c.preview)).slice(0, PER_KIND)
    .map((c) => ({ id: `chat:${appId}:${str(c.id)}`, kind: "chat" as const, title: str(c.title) || "Untitled chat", sub: str(c.preview) || str(c.summary) || "Agent conversation", appId, ref: str(c.id) }));
}

const clip = (s: string, n = 120) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? "";

/** `notes.search.v1` → `{ notes: [{ id, title?, text?, snippet?, updatedAt? }] }`. The app already searched; nothing is filtered again. */
export function hitsFromNotes(out: unknown, _q: string, appId: string): CrossHit[] {
  return arr((out as { notes?: unknown })?.notes).filter((n) => str(n.id)).slice(0, PER_KIND).map((n) => {
    const title = clip(str(n.title) || firstLine(str(n.text)), 80) || "Untitled note";
    const snippet = clip(str(n.snippet) || str(n.text));
    return { id: `note:${appId}:${str(n.id)}`, kind: "note" as const, title, sub: snippet && snippet !== title ? snippet : "Note", appId, ref: str(n.id), hay: clip(str(n.text), 4000) };
  });
}

/** `files.search.v1` → `{ results: [{ path, kind, size, snippet?, match, line? }] }` (`matches` is read too). */
export function hitsFromFiles(out: unknown, _q: string, appId: string): CrossHit[] {
  const o = out as { results?: unknown; matches?: unknown } | null;
  return arr(o?.results ?? o?.matches).filter((f) => str(f.path) && (f.kind === undefined || f.kind === "file")).slice(0, PER_KIND).map((f) => {
    const path = str(f.path);
    const cut = path.lastIndexOf("/");
    const line = typeof f.line === "number" && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
    const snippet = clip(str(f.snippet));
    return { id: `file:${appId}:${path}`, kind: "file" as const, title: path.slice(cut + 1), sub: [cut > 0 ? path.slice(0, cut) : "", snippet].filter(Boolean).join(" · ") || "File", appId, ref: path, ...(line ? { line } : {}), hay: path };
  });
}

/** `editor.files.recent.v1` → `{ files: [{ path, active?, line? }] }`: the files open in the Editor, matched on the path. */
export function hitsFromRecentFiles(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { files?: unknown })?.files).filter((f) => str(f.path) && matches(q, f.path)).slice(0, PER_KIND).map((f) => {
    const path = str(f.path);
    const cut = path.lastIndexOf("/");
    const line = f.active === true && typeof f.line === "number" && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
    const where = cut > 0 ? path.slice(0, cut) : "Workspace folder";
    return { id: `recent:${appId}:${path}`, kind: "recent" as const, title: path.slice(cut + 1), sub: `${where} · ${f.active === true ? "In front in the Editor" : "Open in the Editor"}`, appId, ref: path, ...(line ? { line } : {}), hay: path };
  });
}

/** `teamboard.tasks.list.v1` → `{ tasks: [{ id, title, column, assignee?, due? }] }`. */
export function hitsFromTasks(out: unknown, _q: string, appId: string): CrossHit[] {
  return arr((out as { tasks?: unknown })?.tasks).filter((t) => str(t.id)).slice(0, PER_KIND).map((t) => ({
    id: `task:${appId}:${str(t.id)}`, kind: "task" as const, title: str(t.title) || "Untitled task",
    sub: [str(t.column), str(t.assignee), str(t.due) && `due ${str(t.due)}`].filter(Boolean).join(" · ") || "Board task", appId, ref: str(t.id), hay: clip(str(t.notes), 4000),
  }));
}

/** `recipes.list.v1` → `{ recipes: [{ id, title, description, category }] }`. */
export function hitsFromRecipes(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { recipes?: unknown })?.recipes).filter((r) => str(r.id) && matches(q, r.title, r.description, r.category)).slice(0, PER_KIND).map((r) => ({
    id: `recipe:${appId}:${str(r.id)}`, kind: "recipe" as const, title: str(r.title) || str(r.id), sub: clip(str(r.description)) || str(r.category) || "Recipe", appId, ref: str(r.id),
  }));
}

/** `agent.bots.list.v1` → `{ bots: [{ id, title, role, tagline, look, mode, enabled, paused, circuitState, deadLetterCount }] }`. */
export function hitsFromBots(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { bots?: unknown })?.bots).filter((b) => str(b.id) && matches(q, b.title, b.tagline, b.role, b.mode)).slice(0, PER_KIND).map((b) => {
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

// ---------------------------------------------------------------- declared providers (CONTRACT § 3.17)

/** Most declared providers asked for one search, so the work per keystroke stays bounded however many apps are installed. */
export const MAX_PROVIDERS = 12;
/** Only this many of a provider's rows are looked at; of those, at most `PER_KIND` with a title are shown. */
export const PROVIDER_ROWS_READ = 50;
/** The most rows asked for when the provider takes a limit. */
const PROVIDER_LIMIT = 8;
/** A plain property name, as `mini-contract` checks it (`search.rs` `key_ok`): never a path, never `__proto__`. */
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/** The action ids the built-in table calls. An app that also declares one of them as its provider is still asked once. */
const BUILT_IN = new Set([
  "browser.tabs.list.v1", "browser.bookmarks.list.v1", "browser.history.search.v1", "editor.files.recent.v1", "agent.conversations.list.v1",
  "notes.search.v1", "files.search.v1", "teamboard.tasks.list.v1", "recipes.list.v1", "agent.bots.list.v1",
]);
const BUILT_IN_CHAT = /^agent\.(conversations|chats)\.search(\.v\d+)?$/;

/** One declared provider, checked and with its defaults filled in. */
export interface SearchSource {
  appId: string; appName: string;
  /** What its results are called ("Notebook pages"); the app's name when it does not say. */
  label: string;
  action: string;
  query: string; limit?: string; results: string;
  id: string; title: string; snippet?: string;
  openParam?: string; openView?: string;
}

/** An installed app as far as this reads it (a row of the shell's `apps` list). */
export interface SearchApp { id: string; enabled?: boolean; firstParty?: boolean; manifest: { name?: string; search?: unknown } }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const hasControl = (t: string) => [...t].some((c) => c < " " || c === "\u007f");
const key = (v: unknown, fallback: string): string | null => (v === undefined ? fallback : typeof v === "string" && KEY.test(v) ? v : null);
const optKey = (v: unknown): string | null | undefined => (v === undefined ? undefined : typeof v === "string" && KEY.test(v) ? v : null);

/**
 * The providers to ask: one per installed, switched-on app that declares `search` and whose action is its own, read-only
 * and answered by its worker. The host checks the declaration at install; it is checked again here because the palette
 * runs the action as the person. A declaration that does not hold is skipped, never guessed at.
 * `off` is the set of apps the person switched off for search (`state/searchProviders.ts`); leave it out to ask them all.
 */
export function searchSources(apps: readonly SearchApp[], actions: readonly ActionInfo[], off?: ReadonlySet<string> | null): SearchSource[] {
  const out: SearchSource[] = [];
  for (const app of apps) {
    if (out.length >= MAX_PROVIDERS) break;
    // What is typed in Mini's search goes to every provider asked. The person can switch an app's provider off in its
    // settings (`off`); while that choice has not been read (`null`), only what came with Mini is asked.
    if (off === null ? app.firstParty !== true : off?.has(app.id)) continue;
    const p = app.manifest?.search as Record<string, unknown> | undefined;
    if (app.enabled === false || !p || typeof p !== "object" || Array.isArray(p) || typeof p.action !== "string") continue;
    const actionId = p.action;
    if (BUILT_IN.has(actionId) || BUILT_IN_CHAT.test(actionId)) continue;
    const a = actions.find((x) => x.id === actionId && x.appId === app.id);
    // A slim catalog row may not say who handles it; the host refused anything but a worker at install.
    if (a?.sideEffect !== "none" || (a.handler !== undefined && a.handler !== "worker")) continue;
    const fields = p.fields && typeof p.fields === "object" && !Array.isArray(p.fields) ? (p.fields as Record<string, unknown>) : {};
    const open = p.open && typeof p.open === "object" && !Array.isArray(p.open) ? (p.open as Record<string, unknown>) : undefined;
    const query = key(p.query, "query"), results = key(p.results, "results"), id = key(fields.id, "id"), title = key(fields.title, "title");
    const limit = optKey(p.limit), snippet = optKey(fields.snippet), openParam = open ? optKey(open.param) ?? null : undefined;
    if (!query || !results || !id || !title || limit === null || snippet === null || openParam === null || limit === query) continue;
    const appName = str(app.manifest.name) || a.appName || app.id;
    const said = str(p.label).trim();
    // A label is the app's own word for its rows. One that is the name of a place Mini searches by itself ("Notes",
    // "Files") or of another installed app would pass its rows off as theirs, so the app's own name is used instead.
    const borrowed = REEL_STOPS.some((x) => sameName(x.label, said)) || apps.some((o) => o.id !== app.id && sameName(str(o.manifest?.name), said));
    const label = said && said.length <= 40 && !hasControl(said) && !borrowed ? said : appName;
    const openView = open && typeof open.view === "string" && open.view.length <= 100 ? open.view : undefined;
    out.push({ appId: app.id, appName, label, action: actionId, query, ...(limit ? { limit } : {}), results, id, title, ...(snippet ? { snippet } : {}), ...(openParam ? { openParam } : {}), ...(openParam && openView ? { openView } : {}) });
  }
  return out;
}

/** A row property, only when the row itself has it (never something inherited). */
const own = (row: Record<string, unknown>, k: string): unknown => (Object.hasOwn(row, k) ? row[k] : undefined);

/**
 * A provider's answer as rows: only its first `PROVIDER_ROWS_READ` rows are looked at, a row needs a title, and at most
 * `PER_KIND` are kept. Text is clipped and shown as text; anything that is not the declared shape is left out.
 */
export function hitsFromProvider(out: unknown, s: SearchSource): CrossHit[] {
  if (!out || typeof out !== "object" || Array.isArray(out)) return [];
  const listed = own(out as Record<string, unknown>, s.results);
  if (!Array.isArray(listed)) return [];
  const hits: CrossHit[] = [];
  // The app's real name always comes first, whatever it calls its rows.
  const from = s.label === s.appName ? s.appName : `${s.appName} · ${s.label}`;
  for (const row of arr(listed.slice(0, PROVIDER_ROWS_READ))) {
    if (hits.length >= PER_KIND) break;
    const title = clip(str(own(row, s.title)), 80);
    if (!title) continue;
    const rawId = own(row, s.id);
    const ref = typeof rawId === "string" && rawId ? rawId.slice(0, 500) : typeof rawId === "number" && Number.isFinite(rawId) ? String(rawId) : title;
    const snippet = s.snippet ? clip(str(own(row, s.snippet)), 96) : "";
    hits.push({
      id: `found:${s.appId}:${ref}`, kind: "found", title, sub: snippet ? `${from} · ${snippet}` : from, appId: s.appId, ref, hay: snippet,
      ...(s.openParam ? { openParam: s.openParam } : {}), ...(s.openView ? { openView: s.openView } : {}),
    });
  }
  return hits;
}

/** Where a hit opens: the app, the view params it reads and, for a provider that names one, which view. */
export interface HitTarget { appId: string; viewId?: string; params: Record<string, unknown> }

/** Where selecting a hit goes: the owning app and the view params it reads. Null for kinds the palette opens by URL (bookmarks, history). */
export function hitTarget(h: CrossHit, installed: (appId: string) => boolean): HitTarget | null {
  switch (h.kind) {
    // A provider's row: its id in the param the app declared; with none declared the app just opens.
    case "found": return { appId: h.appId, ...(h.openView ? { viewId: h.openView } : {}), params: h.openParam && KEY.test(h.openParam) ? { [h.openParam]: h.ref } : {} };
    // The Browser view brings an open tab to the front by id (it never opens a new tab for an id it does not have).
    case "tab": return { appId: h.appId, params: { tabId: h.ref } };
    case "recent": return { appId: h.appId, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } };
    case "chat": case "bot": return { appId: h.appId, params: { conversationId: h.ref } };
    case "note": return { appId: h.appId, params: { noteId: h.ref } };
    // The Editor opens the file at the line; without it, Files shows it.
    case "file": return installed(EDITOR_APP) ? { appId: EDITOR_APP, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } } : { appId: h.appId, params: { path: h.ref, ...(h.line ? { line: h.line } : {}) } };
    // Teamboard's board reads `task`; `taskId` is the name the action contract uses.
    case "task": return { appId: h.appId, params: { task: h.ref, taskId: h.ref } };
    case "recipe": return { appId: h.appId, params: { recipeId: h.ref } };
    default: return null;
  }
}

/** The input for `agent.bot.trigger.v1`, in the shape the installed Agent declares (`botId` + `event`, or `conversationId` + `kind`). */
export function botTriggerInput(action: Pick<ActionInfo, "input"> | undefined, botId: string): Record<string, unknown> {
  const props = (action?.input as { properties?: Record<string, { type?: unknown }> } | undefined)?.properties ?? {};
  if ("botId" in props || !("conversationId" in props)) return { botId, event: "palette.trigger", payload: {} };
  return { conversationId: botId, kind: "event", payload: props.payload?.type === "object" ? {} : "{}" };
}

/** Drop history and bookmark rows for pages that are already open as tabs. */
export function dedupe(hits: CrossHit[]): CrossHit[] {
  const open = new Set(hits.filter((h) => h.kind === "tab" && h.url).map((h) => h.url));
  const seen = new Set<string>();
  return hits.filter((h) => {
    if (h.kind !== "tab" && h.url && open.has(h.url)) return false;
    if (seen.has(h.id)) return false;
    seen.add(h.id);
    return true;
  });
}

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

/** What one search found, for which workspace, and which sources could not answer (by app name). */
export interface CrossResult { workspace: string; hits: CrossHit[]; failed: string[] }

/** The declared providers to ask beside the built-in sources, and (a Reel stop for one app) the only app to ask. */
export interface SearchMore { sources?: readonly SearchSource[]; app?: string }

/**
 * Search every installed source for `q` in `context`'s workspace (the host's active one when it is not given). Resolves
 * with what answered and the names of the sources that did not (never rejects). With `kinds` (the Reel lab's stop), only
 * the sources for those kinds are asked; the others are not called at all. `more.sources` are the providers apps declare
 * (`searchSources`): each is one more source with the same timeout, and with `more.app` only that app's provider is asked.
 */
export async function searchWorkspace(q: string, actions: readonly ActionInfo[], invoke: Invoke, context?: Context, kinds?: ReadonlySet<CrossKind>, onResults?: (snapshot: CrossResult) => void, more?: SearchMore): Promise<CrossResult> {
  const workspace = context?.workspace ?? "";
  const failed: string[] = [];
  const query = q.trim();
  if (query.length < CROSS_MIN_CHARS) return { workspace, hits: [], failed };
  const byId = new Map(actions.map((a) => [a.id, a]));
  const find = (re: RegExp) => actions.find((a) => re.test(a.id) && a.sideEffect === "none");
  /** A search action by id, only when it is read-only: the palette never runs something that changes things just because a person typed. */
  const read = (id: string) => { const a = byId.get(id); return a?.sideEffect === "none" ? a : undefined; };
  const call = async (a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, q: string, appId: string) => CrossHit[], named?: string): Promise<CrossHit[]> => {
    if (a?.sideEffect !== "none") return [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), SEARCH_SOURCE_TIMEOUT_MS); });
      const r = await Promise.race([invoke({ action: a.id, input, ...(context ? { context } : {}) }), deadline]);
      if (r?.status === "ok") return map(r.output, query, a.appId).map((h) => (context ? { ...h, workspace } : h));
    } catch { /* named below */ }
    finally { if (timer !== undefined) clearTimeout(timer); }
    const name = named || a.appName || a.appId;
    if (!failed.includes(name)) failed.push(name);
    return [];
  };
  const chatSearch = find(/^agent\.(conversations|chats)\.search(\.v\d+)?$/);
  /** A source is asked only when its kind is wanted. */
  const want = (k: CrossKind, a: ActionInfo | undefined) => (!more?.app && (!kinds || kinds.has(k)) ? a : undefined);
  const declared = (!kinds || kinds.has("found") ? more?.sources ?? [] : []).filter((s) => !more?.app || s.appId === more.app).slice(0, MAX_PROVIDERS);
  const sources = [
    call(want("tab", byId.get("browser.tabs.list.v1")), {}, hitsFromTabs),
    call(want("bookmark", byId.get("browser.bookmarks.list.v1")), {}, hitsFromBookmarks),
    call(want("history", byId.get("browser.history.search.v1")), { q: query, limit: 10 }, hitsFromHistory),
    call(want("recent", read("editor.files.recent.v1")), {}, hitsFromRecentFiles),
    chatSearch ? call(want("chat", chatSearch), { q: query, limit: 10 }, hitsFromConversations) : call(want("chat", byId.get("agent.conversations.list.v1")), { limit: 100 }, hitsFromConversations),
    call(want("note", read("notes.search.v1")), { query, limit: 8 }, hitsFromNotes),
    call(want("file", read("files.search.v1")), { query, path: "", maxDepth: 4, byteBudget: 500000 }, hitsFromFiles),
    call(want("task", read("teamboard.tasks.list.v1")), { query, limit: 8 }, hitsFromTasks),
    call(want("recipe", read("recipes.list.v1")), { q: query }, hitsFromRecipes),
    call(want("bot", read("agent.bots.list.v1")), { q: query, limit: 8 }, hitsFromBots),
    // Declared providers come after the built-in ones, in app order. The action must still be that app's own read-only one.
    ...declared.map((s) => call(actions.find((a) => a.id === s.action && a.appId === s.appId), { [s.query]: query, ...(s.limit ? { [s.limit]: PROVIDER_LIMIT } : {}) }, (out) => hitsFromProvider(out, s), s.appName)),
  ];
  // Deliver useful rows while the remaining apps work. Preserve source priority even
  // when results arrive out of order. Later replies must not mutate a prior snapshot.
  const rows: CrossHit[][] = [];
  const snapshot = (): CrossResult => ({ workspace, hits: dedupe(rows.flat()), failed: [...failed] });
  let left = sources.length;
  await Promise.all(sources.map(async (source, index) => {
    const hits = await source;
    rows[index] = hits;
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

export type CheckedHit = { ok: true; target: HitTarget } | { ok: false; message: string };
export interface CheckDeps {
  actions: readonly ActionInfo[];
  invoke: Invoke;
  /** The context in front right now (read again after the check, in case the person switched meanwhile). */
  context: () => Context | undefined;
  installed: (appId: string) => boolean;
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
  const noun = CHECKED_NOUN[h.kind];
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
      if (h.kind === "tab") {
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
      if (h.kind === "tab") return { ok: false, message: `"${h.title}" is no longer available. The tab was closed.` };
      if (h.kind === "recent") return { ok: false, message: `${h.ref} is no longer available. It was moved or deleted.` };
      return { ok: false, message: `The conversation "${h.title}" is no longer available.` };
    }
  }
  if ((deps.context()?.workspace ?? "") !== ws) return { ok: false, message: "The workspace changed before that result opened. Search again here." };
  return { ok: true, target };
}
