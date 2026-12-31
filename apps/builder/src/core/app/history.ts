// Draft state, snapshots and undo for the html app engine (build plan §1.11, with plan-review items 11
// and 14). Every finished turn stores the html it left under its sha-256, so the same source is kept
// once however many turns return to it. Undo and redo only move `head` through `turns`: they never
// call the model. A new turn after an undo takes the redo tail out of `turns` and sets it aside in `past`,
// where History (core/versionHistory.ts) still finds it.
//
// The whole draft is one storage.kv value, and the host refuses values over 1 MiB
// (`crates/mini-caps/src/kv.rs` MAX_VALUE_BYTES). So the history is pruned to at most
// MAX_SNAPSHOTS sources and APP_BUDGET_BYTES of JSON as it is stored (core/app/pack.ts), and a single source over MAX_SOURCE_BYTES is
// refused before it is ever stored. The first and the current sources are never pruned.
// Pure apart from `commit`, which hashes with Web Crypto (in the worker, which has none, by itself). No DOM, no Preact.
import { type JobTally, readTally } from "./jobTests";
import { type Leftover, readLeftovers } from "./leftover";
import { sha256Hex } from "@mini/sdk/sha256";
import { readIcon } from "@mini/draw";
import type { AppHeader, AppPermission } from "./format";
import { reviveIcon } from "../appIcon";
import { readTook } from "../carried";
import { carryMoved } from "./moved";
import { packApp, pageOrder, unpackPages } from "./pack";
import { isTeamKey, newTeamKey } from "./team";
import type { AppDraft, Draft, PastTurn, Said, Turn, TurnStatus } from "../types";
import { reviveUses } from "./uses";

/** Most distinct sources kept. */
export const MAX_SNAPSHOTS = 120;
/** Most turns kept. The first turn, those with a name and the newest ones stay. */
export const MAX_TURNS = 100;
/** Most turns that stay for their name alone. */
const MAX_NAMED = 50;
/** Most versions kept that a later change took the place of. Those without a name go first, the oldest before the others. */
export const MAX_PAST = 60;
/** The longest name of a version. */
export const MAX_CALLED = 60;
/** A version's name as it is kept: one line, or nothing. */
export const calledOf = (raw: unknown): string | undefined => (typeof raw === "string" && raw.replace(/\s+/g, " ").trim().slice(0, MAX_CALLED).trim()) || undefined;
/** The most the serialised `app` may take, leaving room under the 1 MiB kv value for the rest of the draft. */
export const APP_BUDGET_BYTES = 600 * 1024;
/**
 * The most check.ts's `html.size` allows: a source this large is never stored. Anything smaller passes
 * the checks without a repair turn, so it must save. The first and the current source (2 × 160 KB, plus JSON escaping)
 * still fit inside APP_BUDGET_BYTES.
 */
export const MAX_SOURCE_BYTES = 160 * 1024;
/** The most of a new app's plan (its build brief, on the first turn) that is stored or read back, in characters. */
export const MAX_PLAN_CHARS = 16000;
/** The most of a later change's plan that is stored or read back, so a hundred turns of plans stay well inside the budget. */
export const MAX_CHANGE_PLAN_CHARS = 2400;
const planOf = (plan: string, first: boolean): string => plan.trim().slice(0, first ? MAX_PLAN_CHARS : MAX_CHANGE_PLAN_CHARS);

/** What one finished turn adds. `header` is required for the first turn and replaces the old one when given. */
export interface TurnInput {
  html: string;
  header?: AppHeader;
  ask: string;
  say?: string;
  status: TurnStatus;
  fixes?: number;
  added?: readonly string[];
  /** What Builder found not to work by using the app, and could not put right. */
  left?: readonly Leftover[];
  /** How the app's own tests came out. */
  tests?: JobTally;
  /** The model's raw reply, kept as `lastReply`. */
  reply?: string;
  /** Plan first: the brief (first turn) or the change plan (a large change) this turn was made from. Kept on the turn. */
  plan?: string;
  /** This turn changed the app's name or icon. */
  naming?: Turn["naming"];
  /** This turn took in a version from another workspace, whose page is `page`: kept beside the app's own, to put later changes together from. */
  took?: { from: NonNullable<Turn["took"]>; page: string };
  /** The page came from the person's own ask here. The turn is marked so only when every one before it is (`Turn.mine`). */
  mine?: boolean;
  /** What the change took away that its ask did not name (`Turn.gone`). */
  gone?: readonly string[];
  /** What the change means for the people who use the app (`Turn.said`). */
  said?: Said;
  at?: number;
}

/** The number of turn `i`, as the chat, History and the team say it. It stays the turn's own when older ones are let go. */
export const numberAt = (app: { turns: readonly Turn[] }, i: number): number => app.turns[i]?.n ?? i + 1;
/** The number of the version on screen. */
export const versionNow = (app: Pick<AppDraft, "turns" | "head">): number => numberAt(app, app.head);

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;

/** Bytes `app` takes once stored. */
export const appBytes = (app: AppDraft): number => byteLength(JSON.stringify(packApp(app)));

export async function snapshotSha(html: string): Promise<string> {
  // Builder's worker runs without Web Crypto's digest.
  if (!globalThis.crypto.subtle) return sha256Hex(html);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(html));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * What is set aside once a new turn follows `head`: what was before, and the turns after it that left a version of their own.
 * One whose page is no longer kept, or is in the history already, has nothing to bring back, so it goes unless it has a name.
 */
function setAside(app: AppDraft | undefined): PastTurn[] {
  if (!app) return [];
  const line = new Set([...app.turns.slice(0, app.head + 1), ...(app.past ?? [])].map((t) => t.sha));
  const gone = app.turns.slice(app.head + 1).flatMap((t, k): PastTurn[] => {
    const at = app.head + 1 + k, n = numberAt(app, at), same = t.sha === app.turns[at - 1]?.sha;
    return app.snapshots[t.sha] !== undefined && (t.called || t.naming || (!same && !line.has(t.sha))) ? [{ ...t, n }] : [];
  });
  return [...(app.past ?? []), ...gone];
}

/**
 * Record a finished turn. Starts the history when `app` is undefined. After an undo, the turns past
 * `head` are set aside first. Throws when the source is too large to store.
 */
export async function commit(app: AppDraft | undefined, input: TurnInput): Promise<AppDraft> {
  // A field that got another name some versions ago is still that field (moved.ts).
  const html = app ? carryMoved(app.html, input.html) : input.html;
  const bytes = byteLength(html);
  if (bytes > MAX_SOURCE_BYTES) {
    throw new Error(`The app is too large to save (${Math.ceil(bytes / 1024)} KB). Keep it under ${MAX_SOURCE_BYTES / 1024} KB.`);
  }
  const header = input.header ?? app?.header;
  if (!header) throw new Error("The first turn of an app needs its header.");
  const sha = await snapshotSha(html);
  const kept = app ? app.turns.slice(0, app.head + 1) : [];
  const parent = kept[kept.length - 1]?.sha;
  const n = app ? numberAt(app, kept.length - 1) + 1 : 1;
  const past = setAside(app);
  const turn: Turn = {
    id: globalThis.crypto.randomUUID(),
    header,
    ...(n !== kept.length + 1 ? { n } : {}),
    at: input.at ?? Date.now(),
    ask: input.ask,
    ...(input.say ? { say: input.say } : {}),
    sha,
    ...(parent ? { parent } : {}),
    status: input.status,
    fixes: input.fixes ?? 0,
    added: [...(input.added ?? [])],
    ...(input.left?.length ? { left: [...input.left] } : {}),
    ...(input.tests ? { tests: input.tests } : {}),
    ...(input.plan?.trim() ? { plan: planOf(input.plan, kept.length === 0) } : {}),
    ...(input.naming ? { naming: input.naming } : {}),
    ...(input.took ? { took: input.took.from } : {}),
    ...(input.mine && (kept.length === 0 || kept[kept.length - 1]?.mine) ? { mine: true as const } : {}),
    ...(input.gone?.length ? { gone: [...input.gone] } : {}),
    ...(input.said ? { said: input.said } : {}),
  };
  const turns = [...kept, turn];
  const reply = input.reply ?? app?.lastReply;
  return prune({
    html,
    header,
    turns,
    head: turns.length - 1,
    snapshots: { ...app?.snapshots, ...(input.took ? { [input.took.from.page]: input.took.page } : {}), [sha]: html },
    ...(app?.kept?.length ? { kept: app.kept } : {}),
    ...(past.length ? { past } : {}),
    ...(reply !== undefined ? { lastReply: reply } : {}),
  });
}

/** The nearest turn before (`step` -1) or after (+1) `head` whose source is still kept, or -1. */
function nextHead(app: AppDraft, step: -1 | 1): number {
  for (let i = app.head + step; i >= 0 && i < app.turns.length; i += step) {
    if (app.snapshots[app.turns[i].sha] !== undefined) return i;
  }
  return -1;
}

function moveTo(app: AppDraft, i: number): AppDraft {
  return i < 0 ? app : { ...app, head: i, header: app.turns[i].header ?? app.header, html: app.snapshots[app.turns[i].sha] };
}

export const canUndo = (app: AppDraft): boolean => nextHead(app, -1) >= 0;
export const canRedo = (app: AppDraft): boolean => nextHead(app, 1) >= 0;
/** Back one turn. Turns whose source was pruned are skipped. */
export const undo = (app: AppDraft): AppDraft => moveTo(app, nextHead(app, -1));
/** Forward one turn after an undo. */
export const redo = (app: AppDraft): AppDraft => moveTo(app, nextHead(app, 1));
/** Whether the app can go back to turn `i`'s version: an earlier turn whose source is still kept. */
export const canGoTo = (app: AppDraft, i: number): boolean =>
  i >= 0 && i < app.head && app.snapshots[app.turns[i]?.sha ?? ""] !== undefined;
/** Back to turn `i`'s version, as that many undos would: the later turns stay, undone, so Redo can bring them back. */
export const goTo = (app: AppDraft, i: number): AppDraft => (canGoTo(app, i) ? moveTo(app, i) : app);

/** Whether the app can come forward to an undone turn `i`'s version, as that many redos would (Versions in pictures, Labs). */
export const canGoForwardTo = (app: AppDraft, i: number): boolean =>
  i > app.head && i < app.turns.length && app.snapshots[app.turns[i]?.sha ?? ""] !== undefined;
/** Forward to undone turn `i`'s version; the turns between stay, and Undo walks back through them. */
export const goForwardTo = (app: AppDraft, i: number): AppDraft => (canGoForwardTo(app, i) ? moveTo(app, i) : app);

/**
 * Keep the history inside its limits: at most MAX_TURNS turns (the first and the newest), only the
 * sources a turn still names, at most MAX_SNAPSHOTS of them, and APP_BUDGET_BYTES in all. The
 * least recently used sources go first, set aside or not; the first, the current and the newest published one always stay, and
 * those of versions with a name, and then other published ones (`kept`), go last. Past that, `lastReply` is dropped.
 */
export function prune(app: AppDraft): AppDraft {
  let turns = app.turns;
  let head = app.head;
  if (turns.length > MAX_TURNS) {
    // The first turn, the head, those with a name and the newest turns stay; the oldest of the rest go. Each keeps its number.
    // So does one that renamed the app: going back past it gives the old name again (core/naming.ts `movedTo`).
    const named = app.turns.flatMap((t, i) => (t.called || t.naming ? [i] : [])).slice(-MAX_NAMED);
    const keep = new Set([0, Math.max(head, 0), ...named]);
    for (let i = turns.length - 1; keep.size < MAX_TURNS; i -= 1) keep.add(i);
    const kept = [...keep].sort((a, b) => a - b);
    turns = kept.map((i, at) => { const { n: _n, ...t } = app.turns[i], n = numberAt(app, i); return n === at + 1 ? t : { ...t, n }; });
    head = kept.indexOf(head);
  }
  const first = turns[0]?.sha;
  const current = turns[head]?.sha;
  /** Each kept source, by the last turn that names it: oldest first. */
  const lastUse = new Map<string, number>();
  let past = (app.past ?? []).filter((t) => app.snapshots[t.sha] !== undefined);
  for (let over = past.length - MAX_PAST; over > 0; over -= 1) past = past.filter((_, i) => i !== Math.max(0, past.findIndex((t) => !t.called)));
  // Those set aside stand among the others by when they were made; a turn never counts as older than the one before it.
  let since = 0;
  const timed = [...past.map((t) => ({ t, at: t.at })), ...turns.map((t) => ({ t, at: (since = Math.max(since, t.at)) }))].sort((a, b) => a.at - b.at);
  const named = new Set<string>();
  timed.forEach(({ t }, i) => {
    for (const sha of [t.took?.page, t.sha]) if (sha !== undefined && app.snapshots[sha] !== undefined) lastUse.set(sha, i);
    if (t.called) named.add(t.sha);
  });
  const kept = (app.kept ?? []).filter((sha) => app.snapshots[sha] !== undefined);
  const droppable = [
    ...[...lastUse.entries()].sort((a, b) => Number(named.has(a[0])) - Number(named.has(b[0])) || a[1] - b[1]).map(([sha]) => sha).filter((sha) => !kept.includes(sha)),
    ...kept.slice(1).reverse(),
  ].filter((sha) => sha !== first && sha !== current);
  const snapshots: Record<string, string> = {};
  for (const sha of new Set([...lastUse.keys(), ...kept])) snapshots[sha] = app.snapshots[sha];
  const { past: _past, ...line } = app;
  const withPast = (list: PastTurn[]) => (list.length ? { past: list } : {});
  let next: AppDraft = { ...line, turns, head, snapshots, ...withPast(past) };
  let count = Object.keys(snapshots).length;
  while (droppable.length && (count > MAX_SNAPSHOTS || appBytes(next) > APP_BUDGET_BYTES)) {
    delete snapshots[droppable.shift() as string];
    count -= 1;
  }
  // A version set aside whose page had to go cannot be shown or brought back.
  if (past.some((t) => snapshots[t.sha] === undefined)) {
    const { past: _gone, ...rest } = next;
    next = { ...rest, ...withPast(past.filter((t) => snapshots[t.sha] !== undefined)) };
  }
  if (next.lastReply !== undefined && appBytes(next) > APP_BUDGET_BYTES) {
    const { lastReply: _dropped, ...rest } = next;
    next = rest;
  }
  return next;
}

/** The app with the source of a published version kept: `shas` are the published ones, newest first, and `html` the newest one's page. */
export function keepSource(app: AppDraft, shas: readonly string[], html: string): AppDraft {
  const kept = [...new Set(shas)];
  return prune({ ...app, kept, snapshots: { ...app.snapshots, ...(kept[0] ? { [kept[0]]: html } : {}) } });
}

/** Put an html app on a draft. A draft is either a visual project or an html app, never both. */
export function withApp(draft: Draft, app: AppDraft): Draft {
  if (draft.visual) throw new Error("This draft was made in the visual studio, so it cannot also hold an html app.");
  return { ...draft, app, teamKey: isTeamKey(draft.teamKey) ? draft.teamKey : newTeamKey() };
}

const PERMISSIONS: ReadonlySet<string> = new Set<AppPermission>(["storage.kv", "notify", "net.fetch", "model"]);
const STATUSES: ReadonlySet<string> = new Set<TurnStatus>(["done", "failed", "stopped"]);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";

export function reviveHeader(raw: unknown): AppHeader | undefined {
  if (!isRecord(raw) || !isString(raw.name) || !isString(raw.description) || !isString(raw.icon)) return undefined;
  const permissions = Array.isArray(raw.permissions) ? raw.permissions.filter((p): p is AppPermission => isString(p) && PERMISSIONS.has(p)) : [];
  const uses = reviveUses(raw.uses);
  const drawn = raw.drawn === undefined ? undefined : readIcon(raw.drawn);
  return { name: raw.name, description: raw.description, icon: raw.icon, permissions: [...new Set(permissions)], ...(uses.length ? { uses } : {}), ...(drawn?.ok ? { drawn: drawn.art } : {}) };
}

/** A name and an icon choice from storage. */
export function reviveNamed(v: unknown): { name: string; icon?: NonNullable<ReturnType<typeof reviveIcon>> } | undefined {
  if (!isRecord(v) || !isString(v.name)) return undefined;
  const icon = reviveIcon(v.icon);
  return { name: v.name, ...(icon ? { icon } : {}) };
}

/** A name change from storage; dropped whole when either side cannot be read, so an undo never sets half of it. */
function reviveNaming(raw: unknown): Turn["naming"] {
  const side = reviveNamed;
  if (!isRecord(raw)) return undefined;
  const from = side(raw.from), to = side(raw.to);
  return from && to ? { from, to } : undefined;
}

function reviveSaid(raw: unknown): Said | undefined {
  if (!isRecord(raw) || !isString(raw.records) || !raw.records.trim()) return undefined;
  const people = Array.isArray(raw.people) ? raw.people.filter(isString).slice(0, 4).map((p) => p.slice(0, 300)) : [];
  return { people, records: raw.records.slice(0, 600), ...(raw.goes === true ? { goes: true as const } : {}) };
}

function reviveTurn(raw: unknown, index: number): Turn | undefined {
  if (!isRecord(raw) || !isString(raw.id) || !isString(raw.ask) || !isString(raw.sha) || !isString(raw.status) || !STATUSES.has(raw.status)) return undefined;
  const naming = reviveNaming(raw.naming), took = readTook(raw.took), called = calledOf(raw.called), left = readLeftovers(raw.left), said = reviveSaid(raw.said), tests = readTally(raw.tests);
  return {
    id: raw.id,
    at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0,
    ask: raw.ask,
    ...(isString(raw.say) ? { say: raw.say } : {}),
    sha: raw.sha,
    header: reviveHeader(raw.header),
    ...(isString(raw.parent) ? { parent: raw.parent } : {}),
    status: raw.status as TurnStatus,
    fixes: typeof raw.fixes === "number" && Number.isInteger(raw.fixes) && raw.fixes >= 0 ? raw.fixes : 0,
    added: Array.isArray(raw.added) ? raw.added.filter(isString) : [],
    ...(left.length ? { left } : {}),
    ...(tests ? { tests } : {}),
    ...(isString(raw.plan) && raw.plan.trim() ? { plan: planOf(raw.plan, index === 0) } : {}),
    ...(naming ? { naming } : {}),
    ...(took ? { took } : {}),
    ...(raw.mine === true ? { mine: true as const } : {}),
    ...(called ? { called } : {}),
    ...(typeof raw.n === "number" && Number.isInteger(raw.n) && raw.n > 0 ? { n: raw.n } : {}),
    ...(Array.isArray(raw.gone) && raw.gone.some(isString) ? { gone: raw.gone.filter(isString).slice(0, 8).map((g) => g.slice(0, 200)) } : {}),
    ...(said ? { said } : {}),
  };
}

/** The versions set aside, from storage. One that cannot be read, or whose page is not there, is left out; the others stay. */
function revivePast(raw: unknown, snapshots: Record<string, string>): PastTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): PastTurn[] => {
    const t = reviveTurn(r, 1), n = isRecord(r) ? r.n : undefined;
    return t && snapshots[t.sha] !== undefined && typeof n === "number" && Number.isInteger(n) && n > 0 ? [{ ...t, n }] : [];
  });
}

/** An html app from storage that may be old or damaged. Undefined when there is no usable source or header. */
export function reviveApp(raw: unknown): AppDraft | undefined {
  if (!isRecord(raw) || !isString(raw.html)) return undefined;
  const header = reviveHeader(raw.header);
  if (!header) return undefined;
  const turns = Array.isArray(raw.turns) ? raw.turns.map(reviveTurn).filter((t): t is Turn => !!t) : [];
  const pages = unpackPages(isRecord(raw.snapshots)
    ? Object.fromEntries(Object.entries(raw.snapshots).filter((e): e is [string, string] => isString(e[1])))
    : {}, raw.packed);
  const head = typeof raw.head === "number" && Number.isInteger(raw.head) ? Math.min(Math.max(raw.head, 0), turns.length - 1) : turns.length - 1;
  const past = revivePast(raw.past, pages);
  // Always in one order, so that the same app read twice compares as the same (core/persist.ts `newerThan`).
  const snapshots = Object.fromEntries(pageOrder({ turns, past, snapshots: pages }).map((sha) => [sha, pages[sha]]));
  const kept = Array.isArray(raw.kept) ? raw.kept.filter((s): s is string => isString(s) && snapshots[s] !== undefined) : [];
  return { html: raw.html, header, turns, head, snapshots, ...(past.length ? { past } : {}), ...(kept.length ? { kept } : {}), ...(isString(raw.lastReply) ? { lastReply: raw.lastReply } : {}) };
}
