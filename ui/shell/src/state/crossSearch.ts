// Cross-app palette search (P6): open tabs, bookmarks and history from the Browser (`browser.*` read actions) and
// conversations from the Agent (`agent.conversations.list.v1`, or a `…search` action when one exists). Only actions
// that are in the catalog are called, so a missing or switched-off app is simply absent; a failing call is ignored.
// The omni-search adds notes, files, board tasks, recipes and bots, each from its app's own read-only (`none`) action.
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";

export type CrossKind = "tab" | "bookmark" | "history" | "chat" | "note" | "file" | "task" | "recipe" | "bot";
export interface CrossHit {
  id: string; kind: CrossKind; title: string; sub?: string; url?: string; appId: string; ref?: string;
  /** A file hit: the line the text was found on, when the app says. */
  line?: number;
  /** Text the app matched that is not on the row (a note's body, a task's notes), so a stale answer can still be filtered. */
  hay?: string;
  /** A bot that cannot be run now (switched off, paused, or its circuit is open). */
  blocked?: boolean;
}

export const NOTES_APP = "dev.mini.notes";
export const FILES_APP = "dev.mini.files";
export const EDITOR_APP = "dev.mini.editor";
export const TEAMBOARD_APP = "dev.mini.teamboard";
export const RECIPES_APP = "dev.mini.recipes";
export const AGENT_APP = "dev.mini.agent";

export const CROSS_MIN_CHARS = 2;
const PER_KIND = 5;

const low = (s: unknown) => (typeof s === "string" ? s.toLowerCase() : "");
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Every word of the query appears in the title or the URL. */
export function matches(q: string, ...fields: unknown[]): boolean {
  const hay = fields.map(low).join(" ");
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

export function hitsFromTabs(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { tabs?: unknown })?.tabs).filter((t) => matches(q, t.title, t.url)).slice(0, PER_KIND)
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

/** `agent.bots.list.v1` → `{ bots: [{ id, title, role, mode, enabled, paused, circuitState, deadLetterCount }] }`. */
export function hitsFromBots(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { bots?: unknown })?.bots).filter((b) => str(b.id) && matches(q, b.title, b.role, b.mode)).slice(0, PER_KIND).map((b) => {
    const dead = typeof b.deadLetterCount === "number" && b.deadLetterCount > 0 ? b.deadLetterCount : 0;
    const open = str(b.circuitState) === "open";
    const state = b.enabled === false ? "Off" : b.paused === true ? "Paused" : open ? "Circuit open" : "";
    return {
      id: `bot:${appId}:${str(b.id)}`, kind: "bot" as const, title: str(b.title) || "Untitled bot",
      sub: [str(b.role), str(b.mode), state, dead ? `${dead} failed` : ""].filter(Boolean).join(" · ") || "Bot", appId, ref: str(b.id), ...(state ? { blocked: true } : {}),
    };
  });
}

/** Where selecting a hit goes: the owning app and the view params it reads. Null for kinds the palette opens another way (tabs, URLs). */
export function hitTarget(h: CrossHit, installed: (appId: string) => boolean): { appId: string; params: Record<string, unknown> } | null {
  switch (h.kind) {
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

/** Search every installed source for `q`. Resolves with what answered (never rejects). */
export async function crossSearch(q: string, actions: readonly ActionInfo[], invoke: Invoke): Promise<CrossHit[]> {
  const query = q.trim();
  if (query.length < CROSS_MIN_CHARS) return [];
  const byId = new Map(actions.map((a) => [a.id, a]));
  const find = (re: RegExp) => actions.find((a) => re.test(a.id) && a.sideEffect === "none");
  /** A search action by id, only when it is read-only: the palette never runs something that changes things just because a person typed. */
  const read = (id: string) => { const a = byId.get(id); return a?.sideEffect === "none" ? a : undefined; };
  const call = async (a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, q: string, appId: string) => CrossHit[]) => {
    if (!a) return [];
    const r = await invoke({ action: a.id, input });
    return r.status === "ok" ? map(r.output, query, a.appId) : [];
  };
  const chatSearch = find(/^agent\.(conversations|chats)\.search(\.v\d+)?$/);
  const jobs = [
    call(byId.get("browser.tabs.list.v1"), {}, hitsFromTabs),
    call(byId.get("browser.bookmarks.list.v1"), {}, hitsFromBookmarks),
    call(byId.get("browser.history.search.v1"), { q: query, limit: 10 }, hitsFromHistory),
    chatSearch ? call(chatSearch, { q: query, limit: 10 }, hitsFromConversations) : call(byId.get("agent.conversations.list.v1"), { limit: 100 }, hitsFromConversations),
    call(read("notes.search.v1"), { query, limit: 8 }, hitsFromNotes),
    call(read("files.search.v1"), { query, path: "", maxDepth: 4, byteBudget: 500000 }, hitsFromFiles),
    call(read("teamboard.tasks.list.v1"), { query, limit: 8 }, hitsFromTasks),
    call(read("recipes.list.v1"), { q: query }, hitsFromRecipes),
    call(read("agent.bots.list.v1"), { q: query, limit: 8 }, hitsFromBots),
  ];
  const done = await Promise.allSettled(jobs);
  return dedupe(done.flatMap((d) => (d.status === "fulfilled" ? d.value : [])));
}
