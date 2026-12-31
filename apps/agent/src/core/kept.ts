// Kept in Notes (`kept.items` v1, provider side): the Agent lists what it keeps (Memory and Skills) for the Notes app's
// shelf, through `agent.kept.list.v1` and `agent.kept.about.v1`. Notes only shows the rows and opens each one here, in the
// Agent's own view; memory keeps exactly one store (D41) and every privacy rule is applied here, before a row leaves.
//
// Who gets memory. Memory is the most private thing in Mini (D19). Its rows go only to the Notes app acting for the person:
// the host-verified actor `{ kind: "app", appId: "dev.mini.notes" }` with no run attached (`ctx.task`). The host mints an
// app token only for the app itself (an agent's run gets an `agent` token, an external agent an `external` one, and a
// worker called inside an agent's run keeps calling as that agent), and the `dev.mini.*` ids are reserved for Mini's own
// apps. Everyone else (Mini's Agent or any agent run, an external agent, the person's CLI, any other app, the Agent itself)
// gets the Skills source only: the Memory source is left out of the list altogether, so nothing about it (not even a
// count) is shown to them. An agent that needs memory has `agent.memory.recall.v1`, with its own rules.
//
// What memory lists. What the person sees as live notes in the Memory sheet for the scopes that apply where Notes is:
// about them (person-wide, when this host has it), this workspace and this project. Never a proposal, a faded or replaced
// note, a line they struck out or one still waiting for them in Notebook (labs), an episode whose time is up, nor a note
// kept in a Customs Room (labs): Notes is not told which Room a window is in, so a walled note never leaves. A chat's own
// notes are listed only by `about` for that chat. Reading never writes: no sweep, no migration, no "used" count.
//
// Pure apart from the reads passed in as `KeptDeps`.
import { NOTES_APP } from "./customs-notes";
import { K, tombstoneKey } from "./store";
import { MEMORY_TYPES, type MemoryItem, type ScopeKind } from "./memory/types";
import { KEY } from "./memory/keys";
import { scopeWords, typeWords } from "./memory/inject";
import { usableNote } from "./memory/notebook";
import { redactSecrets } from "./memory/safety";
import { usable } from "./skills";
import type { SkillInfo } from "./types";

export const KEPT_LIST = "agent.kept.list.v1";
export const KEPT_ABOUT = "agent.kept.about.v1";
/** kept.items 1.1 (feature `item`): one row in full, for the detail Notes shows when the person opens it. */
export const KEPT_ITEM = "agent.kept.item.v1";

/** The spec's limits (`kept.items` v1). */
export const KEPT_LIMITS = { title: 200, snippet: 300, badge: 24, scope: 60, id: 128, sourceLabel: 40, list: 100, about: 50, params: 1024, text: 4000, facts: 8, factLabel: 40, factValue: 200 } as const;
const DEFAULT_LIST = 50;
const DEFAULT_ABOUT = 10;
const MAX_QUERY = 200;
const MAX_WORDS = 8;
/** How many of a chat's runs `about` looks through for the notes put in front of the model (newest first). */
const MAX_RUNS = 50;

/** A memory note's id, as the engine makes them (`m_` and 8 characters) or close enough; anything else is not listed or opened. */
export const MEMORY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHAT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PROJECT_ID = /^[A-Za-z0-9_.:-]{1,120}$/;

export interface KeptSource { id: string; label: string; icon?: string; count?: number; private?: boolean }
export interface KeptItem {
  id: string; source: string; title: string; snippet?: string; badge?: string; scope?: string; updatedAt?: number; pinned?: boolean;
  open: { view: string; params?: Record<string, unknown> };
}
export interface KeptList { sources: KeptSource[]; items: KeptItem[]; total: number; nextCursor?: string }
export interface KeptSection { id: string; label: string; total: number; items: KeptItem[] }
export interface KeptFact { label: string; value: string }
export interface KeptDetail { item: KeptItem | null; text?: string; facts?: KeptFact[] }

type Actor = { kind?: string; appId?: string } | undefined;

/**
 * May this caller read memory rows? Only the Notes app itself, as the host verified its token, with no run behind the call.
 * A run id (`task`) on the call means an agent is somewhere behind it: no memory then, whoever relays it.
 */
export function readsMemory(actor: Actor, task: unknown): boolean {
  return actor?.kind === "app" && actor.appId === NOTES_APP && !(typeof task === "string" && task);
}

/** The reads the two actions make. Nothing here can write. */
export interface KeptDeps {
  kv: { get<T = unknown>(key: string): Promise<T | undefined> };
  /** storage.person; absent when the host gives none. */
  person?: { get<T = unknown>(key: string): Promise<T | undefined> };
  /** The memory settings that change what is listed: person-wide memory on, and Notebook's hold (labs). */
  memory: { personWide: boolean; hold?: boolean };
  /** Where Notes is: the call's own context. */
  context: { workspace?: string; org?: string; project?: string };
  skills(): Promise<SkillInfo[]>;
  now?: () => number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** One line of plain text within `max`: control characters and runs of space become one space; a cut ends in "…". */
export function oneLine(raw: unknown, max: number): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this turns into spaces
  const t = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Plain text for a row: no secret-looking run of characters, one line, within `max`. */
const plain = (raw: unknown, max: number) => oneLine(redactSecrets(String(raw ?? "")).text, max);

// ---------------------------------------------------------------- memory

interface Loc { scope: ScopeKind; id?: string }

async function shard(store: KeptDeps["kv"] | undefined, key: string): Promise<MemoryItem[]> {
  if (!store) return [];
  let raw: unknown;
  try {
    raw = await store.get<unknown>(key);
  } catch {
    // a store the host refuses reads as empty, as the sheet reads it
    return [];
  }
  const items = isRecord(raw) && Array.isArray(raw.items) ? raw.items : [];
  return items.filter((i): i is MemoryItem => isRecord(i) && typeof i.id === "string" && typeof i.text === "string");
}

/**
 * Is this note one the person sees as live, here, with no wall around it? The engine's origin check (`visible`: what an
 * organisation taught never shows in another one or a personal workspace), then: active, not struck or held (Notebook),
 * not kept in a Room (Customs), not an episode whose time is up.
 */
function listable(i: MemoryItem, ctx: KeptDeps["context"], memory: KeptDeps["memory"], now: number): boolean {
  if (i.origin?.org && i.origin.org !== ctx.org) return false;
  if (i.scope !== "person" && i.origin?.workspace && ctx.workspace && i.origin.workspace !== ctx.workspace) return false;
  if (i.status !== "active" || !MEMORY_TYPES.includes(i.type)) return false;
  if (!usableNote(i, memory.hold)) return false;
  if (i.room || i.brought) return false;
  if (i.type === "episode" && !i.pinned && typeof i.expiresAt === "number" && i.expiresAt <= now) return false;
  return MEMORY_ID.test(i.id);
}

/** The scopes Notes' context sees: about the person (when person-wide memory works here), this workspace, this project. */
function locs(deps: KeptDeps, project: string | undefined, chatId?: string): Loc[] {
  return [
    ...(deps.person && deps.memory.personWide ? [{ scope: "person" as const }] : []),
    { scope: "workspace" },
    ...(project && PROJECT_ID.test(project) ? [{ scope: "project" as const, id: project }] : []),
    ...(chatId ? [{ scope: "chat" as const, id: chatId }] : []),
  ];
}

const locKey = (l: Loc) => (l.scope === "person" ? KEY.person : l.scope === "workspace" ? KEY.ws : l.scope === "project" ? KEY.project(l.id ?? "") : KEY.chat(l.id ?? ""));

interface Held { item: MemoryItem; scope: ScopeKind }

async function memoryOf(deps: KeptDeps, where: Loc[]): Promise<Held[]> {
  const now = (deps.now ?? Date.now)();
  const shards = await Promise.all(where.map((l) => shard(l.scope === "person" ? deps.person : deps.kv, locKey(l))));
  const seen = new Set<string>();
  const out: Held[] = [];
  where.forEach((l, k) => {
    for (const item of shards[k]) {
      if (seen.has(item.id) || !listable(item, deps.context, deps.memory, now)) continue;
      seen.add(item.id);
      out.push({ item, scope: l.scope });
    }
  });
  return out;
}

/** A note as a row: its words, the sheet's words for its type and scope, and the way back to it in the Memory sheet. */
export function memoryRow({ item: i, scope }: Held): KeptItem | undefined {
  const title = plain(i.text, KEPT_LIMITS.title);
  if (!title) return undefined;
  // Only an episode's outcome is extra text the sheet shows under the note; nothing else (sources, aliases) leaves.
  const detail = i.type === "episode" && i.detail ? plain(i.detail, KEPT_LIMITS.snippet) : "";
  const badge = i.digest ? (i.digest.period === "week" ? "Weekly digest" : "Daily digest") : typeWords(i.type);
  return {
    id: i.id, source: "memory", title,
    ...(detail && detail !== title ? { snippet: detail } : {}),
    badge, scope: scopeWords(scope),
    ...(typeof i.updatedAt === "number" && Number.isFinite(i.updatedAt) ? { updatedAt: i.updatedAt } : {}),
    ...(i.pinned === true ? { pinned: true } : {}),
    open: { view: "main", params: { memory: i.id } },
  };
}

// ---------------------------------------------------------------- skills

function skillBadge(source: string): string | undefined {
  if (source === "profile") return "Your skill";
  if (source.startsWith("app:")) return "App skill";
  if (source.startsWith("team:")) return "Team skill";
  return undefined;
}

/** Where a team skill applies, in words: the team (its org) or one workspace or project of it. */
function teamScope(s: SkillInfo): string | undefined {
  if (!s.source.startsWith("team:")) return undefined;
  const org = s.source.slice(5);
  const words = s.scope === "workspace" ? `Your team's workspace (${org})` : s.scope === "project" ? `Your team's project (${org})` : `Your team (${org})`;
  return plain(words, KEPT_LIMITS.scope);
}

/** A skill as a row: its name and description, never its body. Opening it starts it the way "/" does: `/name ` in a new chat's message box, not sent. */
export function skillRow(s: SkillInfo): KeptItem | undefined {
  if (!s.id || s.id.length > KEPT_LIMITS.id || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s.name)) return undefined;
  const snippet = plain(s.description, KEPT_LIMITS.snippet);
  const badge = skillBadge(s.source);
  const scope = teamScope(s);
  return {
    id: s.id, source: "skills", title: s.name,
    ...(snippet ? { snippet } : {}), ...(badge ? { badge } : {}), ...(scope ? { scope } : {}),
    open: { view: "main", params: { prefill: `/${s.name} ` } },
  };
}

async function skillRows(deps: KeptDeps): Promise<KeptItem[] | undefined> {
  let list: SkillInfo[];
  try {
    list = await deps.skills();
  } catch {
    return undefined;
  }
  return usable(list).map(skillRow).filter((r): r is KeptItem => !!r);
}

// ---------------------------------------------------------------- list

export interface KeptListInput { source?: unknown; query?: unknown; limit?: unknown; cursor?: unknown }

function limitOf(v: unknown, max: number, dflt: number): number {
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) throw invalid(`limit must be a whole number from 1 to ${max}.`);
  return v;
}

const CURSOR = /^[1-9][0-9]{0,5}$/;

/** Plain words, any case, each of which must be in the row's title or snippet. */
function wordsOf(query: unknown): string[] {
  if (query === undefined || query === null) return [];
  if (typeof query !== "string") throw invalid("query must be text.");
  return query.slice(0, MAX_QUERY).toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}

const matches = (r: KeptItem, words: readonly string[]) => {
  if (!words.length) return true;
  const hay = `${r.title} ${r.snippet ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
};

/** Pinned first, then newest; rows with no date after the dated ones, by title. */
export function keptOrder(a: KeptItem, b: KeptItem): number {
  if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
  const ta = a.updatedAt ?? -Infinity, tb = b.updatedAt ?? -Infinity;
  if (ta !== tb) return tb - ta;
  return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export async function keptList(input: KeptListInput, deps: KeptDeps, withMemory: boolean): Promise<KeptList> {
  const p = isRecord(input) ? input : {};
  if (p.source !== undefined && p.source !== null && typeof p.source !== "string") throw invalid("source must be text.");
  const source = typeof p.source === "string" && p.source ? p.source : undefined;
  const words = wordsOf(p.query);
  const limit = limitOf(p.limit, KEPT_LIMITS.list, DEFAULT_LIST);
  if (p.cursor !== undefined && p.cursor !== null && (typeof p.cursor !== "string" || !CURSOR.test(p.cursor))) throw invalid("cursor is not one this action gave.");
  const offset = typeof p.cursor === "string" ? Number(p.cursor) : 0;

  const [memory, skills] = await Promise.all([
    withMemory ? memoryOf(deps, locs(deps, deps.context.project)).then((h) => h.map(memoryRow).filter((r): r is KeptItem => !!r)) : Promise.resolve(undefined),
    skillRows(deps),
  ]);
  const sources: KeptSource[] = [
    ...(memory ? [{ id: "memory", label: "Memory", icon: "note", count: memory.length, private: true }] : []),
    { id: "skills", label: "Skills", icon: "wand", ...(skills ? { count: skills.length } : {}) },
  ];
  const pool = [...(source === undefined || source === "memory" ? memory ?? [] : []), ...(source === undefined || source === "skills" ? skills ?? [] : [])];
  const hits = pool.filter((r) => matches(r, words)).sort(keptOrder);
  const items = hits.slice(offset, offset + limit);
  const next = offset + limit;
  return { sources, items, total: hits.length, ...(next < hits.length ? { nextCursor: String(next) } : {}) };
}

// ---------------------------------------------------------------- about

export interface KeptAboutInput { subject?: unknown; limit?: unknown; /** kept.items 1.2: a page or PDF as a `sourceKey` (core/usedIn.ts). */ source?: unknown }

/** The site a page's provenance can name: memory keeps the hosts a run had read (`source.web`), never the page itself. */
function siteOf(url: unknown): string | undefined {
  if (typeof url !== "string" || url.length > 4096) return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return u.hostname.replace(/^www\./, "").toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

function section(id: string, label: string, held: Held[], limit: number): KeptSection | undefined {
  const rows = held.map(memoryRow).filter((r): r is KeptItem => !!r);
  return rows.length ? { id, label, total: rows.length, items: rows.slice(0, limit) } : undefined;
}

/** The ids of the notes put in front of the model in this chat's runs, newest run first: recorded only with Notebook (labs) on. */
async function usedIn(kv: KeptDeps["kv"], chatId: string): Promise<string[]> {
  const index = await kv.get<unknown>(K.runIndex).catch(() => undefined);
  const runs = (Array.isArray(index) ? index : [])
    .filter((r): r is { id: string; conversationId: string; startedAt?: number } => isRecord(r) && r.conversationId === chatId && typeof r.id === "string")
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
    .slice(0, MAX_RUNS);
  const records = await Promise.all(runs.map((r) => kv.get<unknown>(K.run(r.id)).catch(() => undefined)));
  const ids: string[] = [];
  for (const run of records) {
    const mem = isRecord(run) && run.conversationId === chatId && isRecord(run.memory) ? run.memory : undefined;
    if (Array.isArray(mem?.ids)) for (const id of mem.ids) if (typeof id === "string" && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export async function keptAbout(input: KeptAboutInput, deps: KeptDeps, withMemory: boolean): Promise<{ sections: KeptSection[] }> {
  const p = isRecord(input) ? input : {};
  if (!isRecord(p.subject) || typeof p.subject.kind !== "string") throw invalid("subject is required: { kind: \"page\" | \"chat\" | \"document\", … }.");
  const limit = limitOf(p.limit, KEPT_LIMITS.about, DEFAULT_ABOUT);
  const subject = p.subject;
  // Skills are about no page or chat; everything `about` can say is memory, so a caller without memory hears nothing.
  if (!withMemory) return { sections: [] };
  if (subject.kind === "chat") {
    const chatId = typeof subject.chatId === "string" && CHAT_ID.test(subject.chatId) ? subject.chatId : undefined;
    if (!chatId) return { sections: [] };
    const [conv, gone] = await Promise.all([deps.kv.get<unknown>(K.conv(chatId)).catch(() => undefined), deps.kv.get<unknown>(tombstoneKey(chatId)).catch(() => null)]);
    // a chat being deleted (or one whose tombstone could not be read) says nothing
    if (!isRecord(conv) || conv.id !== chatId || conv.leaving || gone !== undefined) return { sections: [] };
    const project = typeof conv.projectId === "string" ? conv.projectId : deps.context.project;
    const held = await memoryOf(deps, locs(deps, project, chatId));
    const used = new Set(await usedIn(deps.kv, chatId));
    const byNewest = (a: Held, b: Held) => (b.item.updatedAt ?? 0) - (a.item.updatedAt ?? 0);
    const learned = held.filter(({ item, scope }) => scope === "chat" || item.source?.chatId === chatId || (Array.isArray(item.chats) && item.chats.includes(chatId))).sort(byNewest);
    return {
      sections: [
        section("memory-used", "Memory used in this chat", held.filter((h) => used.has(h.item.id)).sort(byNewest), limit),
        section("memory-learned", "Memory learned in this chat", learned, limit),
      ].filter((s): s is KeptSection => !!s),
    };
  }
  if (subject.kind === "page") {
    const site = siteOf(subject.url);
    if (!site) return { sections: [] };
    const held = await memoryOf(deps, locs(deps, deps.context.project));
    const from = held.filter(({ item }) => Array.isArray(item.source?.web) && item.source.web.some((w) => typeof w === "string" && w.toLowerCase() === site));
    const s = section("memory-site", "Memory learned on this site", from.sort((a, b) => (b.item.updatedAt ?? 0) - (a.item.updatedAt ?? 0)), limit);
    return { sections: s ? [s] : [] };
  }
  return { sections: [] };
}

// ---------------------------------------------------------------- open

/** Notes' view param for this app's Memory source: Notes' main view opens on Agent › Memory in its sources rail. */
export const NOTES_MEMORY_PARAMS = { source: "dev.mini.agent/memory" } as const;

/** The way from the Memory sheet into Notes: Notes' main view, on the Agent's memory. Notes shows it and keeps no copy. */
export const notesMemoryView = (item?: string) => ({ app: NOTES_APP, view: "main", params: { ...NOTES_MEMORY_PARAMS, ...(item && MEMORY_ID.test(item) ? { item } : {}) } });

/**
 * The Agent view's `memory` param (a row from Notes' shelf): the id of the note to show in the Memory sheet. Untrusted:
 * only a note id of the engine's shape is taken; anything else is no such param.
 */
export function keptMemoryParam(params: unknown): string | undefined {
  if (!isRecord(params)) return undefined;
  const id = params.memory;
  return typeof id === "string" && MEMORY_ID.test(id) ? id : undefined;
}

// ---------------------------------------------------------------- item (kept.items 1.1)

export interface KeptItemInput { source?: unknown; id?: unknown }

/** Several lines of plain text: no secret-looking run of characters, no control characters but the line break, within `max`. */
function plainText(raw: unknown, max: number): string {
  const t = redactSecrets(String(raw ?? "")).text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .split("\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this turns into spaces
    .map((l) => l.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim())
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const fact = (label: string, value: unknown): KeptFact[] => {
  const v = plain(value, KEPT_LIMITS.factValue);
  return v ? [{ label: oneLine(label, KEPT_LIMITS.factLabel), value: v }] : [];
};

const day = (t: unknown) => (typeof t === "number" && Number.isFinite(t) && t > 0 ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

const AUTHOR_WORDS: Record<MemoryItem["author"], string> = {
  person: "You", agent: "The Agent, while working", dream: "The Agent's tidy-up", external: "Another tool, through the Agent", import: "Imported from earlier notes",
};

/** The chat a note was learned in, by its title, when that chat is still here and not being deleted. */
async function chatTitle(kv: KeptDeps["kv"], chatId: unknown): Promise<string | undefined> {
  if (typeof chatId !== "string" || !CHAT_ID.test(chatId)) return undefined;
  const [conv, gone] = await Promise.all([kv.get<unknown>(K.conv(chatId)).catch(() => undefined), kv.get<unknown>(tombstoneKey(chatId)).catch(() => null)]);
  if (!isRecord(conv) || conv.id !== chatId || conv.leaving || gone !== undefined || typeof conv.title !== "string") return undefined;
  return oneLine(conv.title, 80) || undefined;
}

/** What the Memory sheet says about a note, as facts: its kind and scope, who wrote it, where, how much it is used. */
async function memoryDetail(held: Held, deps: KeptDeps): Promise<KeptDetail> {
  const { item: i, scope } = held;
  const row = memoryRow(held);
  if (!row) return { item: null };
  const body = i.type === "episode" && i.detail ? `${i.text}\n\n${i.detail}` : i.text;
  const chat = await chatTitle(deps.kv, i.source?.chatId);
  const sites = Array.isArray(i.source?.web) ? i.source.web.filter((w): w is string => typeof w === "string").slice(0, 3).join(", ") : "";
  const used = typeof i.uses === "number" && i.uses > 0 ? `${i.uses === 1 ? "Once" : `${i.uses} times`}${day(i.lastUsedAt) ? `, last ${day(i.lastUsedAt)}` : ""}` : "Not used yet";
  const facts = [
    ...fact("Kind", row.badge),
    ...fact("Applies to", scopeWords(scope)),
    ...fact("Written by", AUTHOR_WORDS[i.author] ?? ""),
    ...(chat ? fact("Learned in", `Chat “${chat}”`) : []),
    ...(sites ? fact("Read from", sites) : []),
    ...fact("Added", day(i.createdAt)),
    ...fact("Used", used),
    ...fact("In each turn", i.pinned ? "Pinned: it goes into every turn where it applies" : "When a turn is about it"),
  ].slice(0, KEPT_LIMITS.facts);
  const text = plainText(body, KEPT_LIMITS.text);
  return { item: row, ...(text ? { text } : {}), facts };
}

/**
 * `agent.kept.item.v1`: one row of `agent.kept.list.v1` in full, for the detail Notes shows when the person opens it. The
 * same rule as the list decides who gets what: a memory note only for the Notes app with no run behind the call, and only
 * one the list would show here (live, in this workspace's scopes, no wall); anyone else, and any id the list would not
 * show, gets `{ item: null }`, the same answer as an id that never existed, so nothing can be learned by asking. A skill
 * gives its name and full description, never its instructions. Reading never writes.
 */
export async function keptItem(input: KeptItemInput, deps: KeptDeps, withMemory: boolean): Promise<KeptDetail> {
  const p = isRecord(input) ? input : {};
  if (typeof p.source !== "string" || !/^[a-z0-9-]{1,32}$/.test(p.source)) throw invalid("source must be a source id from agent.kept.list.v1.");
  if (typeof p.id !== "string" || !p.id || p.id.length > KEPT_LIMITS.id) throw invalid("id must be an item id from agent.kept.list.v1.");
  const id = p.id;
  if (p.source === "memory") {
    if (!withMemory || !MEMORY_ID.test(id)) return { item: null };
    const held = (await memoryOf(deps, locs(deps, deps.context.project))).find((h) => h.item.id === id);
    return held ? memoryDetail(held, deps) : { item: null };
  }
  if (p.source === "skills") {
    let list: SkillInfo[];
    try {
      list = usable(await deps.skills());
    } catch {
      return { item: null };
    }
    const s = list.find((x) => x.id === id);
    const row = s ? skillRow(s) : undefined;
    if (!s || !row) return { item: null };
    const text = plainText(s.description, KEPT_LIMITS.text);
    return { item: row, ...(text ? { text } : {}), facts: [...fact("Kind", row.badge ?? "Skill"), ...(row.scope ? fact("Applies to", row.scope) : []), ...fact("Use it", `Type /${s.name} in a chat`)] };
  }
  return { item: null };
}
