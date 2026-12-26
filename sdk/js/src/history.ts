// Version history for the records an app keeps in its own `storage.kv` (developer/version-history.md): what changed, when and by whom,
// a look at an earlier version, and the way back for one change, a version or a deleted item.
//
//   const past = keepHistory({ app: "dev.mini.countdowns", kinds: { "count:": { kind: "Countdown", name: (c) => c.name, fields: { name: { label: "Name" }, date: { label: "Day" } } } } });
//
//   // in the worker, in place of storing it by hand
//   const { versions } = await past.change(ctx, [{ key: "count:" + c.id, was, now: c }]);
//   export default defineWorker({ ...own, ...past.actions("countdowns") });
//
// The past of an item is one record beside it, `past:<its key>`, in the same storage: a backup, a move to another computer and "Delete
// this app's data" take it along. Both are written in ONE step that only goes through while the item still is what was read, so there is
// never a change without its version, or a version of a change that did not happen. Who did it is `ctx.actor` and `ctx.task`, which the
// host gives; an input cannot say it.
import { isRecord } from "./protocol";
import type { WorkerCtx } from "./worker";

export interface HistoryField<T = any> {
  /** What the field is called where people read it: "Day". */
  label: string;
  /** Its value in words, given the whole item too. A list is told by what came and what went. Left out: as it is. Empty for nothing. */
  say?(value: any, item: T): string | string[];
  /** A password, a key or a number of a card: never kept in the history. An earlier version leaves the one of now as it is. */
  secret?: true;
}
export interface HistoryKind<T = any> {
  /** What it is, in a word: "Countdown". */
  kind: string;
  name(item: T): string;
  /** The fields people know, in the order to show them. A change to any other is told as "Other details". */
  fields: Record<string, HistoryField<T>>;
  /** What is stored, checked: null when it cannot be read here. An unreadable version is never put back. */
  read?(raw: unknown): T | null;
  /** Asked before a version is put back (is there room, is what it belongs to still there). Throws the reason. */
  mayPut?(ctx: WorkerCtx, key: string, item: T, there: boolean): Promise<void>;
  /** Asked before an undo takes an item away that was added (does something hang on it by now). Throws the reason. */
  mayTake?(ctx: WorkerCtx, key: string): Promise<void>;
  /** Records of the app that go along with every write of the item, in the same step. */
  along?(change: { key: string; was: T | null; now: T | null }): Along;
}
export interface Along { checks?: Record<string, { present: boolean; value?: unknown }>; entries?: Record<string, unknown>; deleteKeys?: string[] }

export type How = "before" | "outside" | "add" | "change" | "delete" | "restore" | "undo";
/** Who made a change, as the host knows it. `name` is an outside assistant's own, or the id of an app. */
export interface Who { kind: "person" | "assistant" | "outside" | "app" | "mini" | "unknown"; name?: string }
export interface Difference { label: string; from?: string; to?: string; added?: string[]; removed?: string[] }
export interface VersionRow {
  /** Names this version in `restore`, `undo` and `look`. */
  id: string; at: number; who: Who; how: How; name: string;
  changes: Difference[];
  /** The item is like this now. */
  now?: true;
  /** It was too large to keep: that it changed is known, not what it was. */
  tooLarge?: true;
}
export interface DeletedRow { id: string; item: string; kind: string; name: string; at: number; who: Who; until: number }
export interface HistoryAsk { item?: string; version?: string; limit?: number }
export interface HistoryAnswer {
  item?: { key: string; kind: string; name: string; there: boolean };
  versions?: VersionRow[];
  /** Asked for one version: how it was, what is different now, and the fields that are never kept. */
  look?: { version: string; at: number; name: string; shows: { label: string; value: string }[]; differs: Difference[]; lacks: string[]; /** The newest version, to give back as `seen`. */ seen: string };
  deleted?: DeletedRow[];
}
export interface RestoreAsk { version?: string; undo?: string[]; /** The newest version the person was shown: nothing is written when there is a newer one. */ seen?: string }
export interface RestoreAnswer { text: string; items: { item: string; name: string; version: string }[]; undo: { action: string; input: { undo: string[] }; title: string } }

/** How much is kept. The state an item is in, and the one before it, always stay. */
export const HISTORY_LIMITS = {
  /** Versions of one item, and how long. */
  versions: 50, days: 90,
  /** A deleted item can be brought back this long. */
  deletedDays: 30,
  /** All versions of one item together, and of the whole app. */
  itemBytes: 256 * 1024, appBytes: 4 * 1024 * 1024,
  /** One state of an item. A larger one is not kept. */
  stateBytes: 100 * 1024,
  /** Changes that go back in one step. */
  group: 100,
} as const;

interface Kept { n: number; at: number; who: Who; how: How; /** The item after it; null when it was deleted. */ value: unknown; big?: true }
interface Doc { v: 1; key: string; list: Kept[] }
export interface Step { key: string; /** Exactly what is stored, or null when nothing is. */ was: unknown; now: unknown }
export interface Written { /** One for each step; "" where nothing changed. */ versions: string[] }

export const PAST = "past:";
const TIDIED = "past~tidied", ASIDE = "past~aside:", DAY = 86_400_000, TRIES = 4;
/** Kept for the app itself and never told as a change. */
const INNER: readonly string[] = ["v", "id"];
const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "limit"): Error => Object.assign(new Error(message), { code });
const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === "object"
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)])) : v ?? null);
const json = (v: unknown): string => JSON.stringify(plain(v));
const same = (a: unknown, b: unknown): boolean => json(a) === json(b);
const chunks = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
function bytes(s: string): number {
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 0x7ff) n += c >= 0xd800 && c < 0xe000 ? 1 : 2; else if (c > 0x7f) n++; }
  return n;
}
const HOWS: readonly string[] = ["before", "outside", "add", "change", "delete", "restore", "undo"];
function readDoc(raw: unknown, key: string): Doc | null {
  if (!isRecord(raw) || raw.v !== 1 || raw.key !== key || !Array.isArray(raw.list)) return null;
  const ok = raw.list.every((e, i, all) => isRecord(e) && Number.isSafeInteger(e.n) && typeof e.at === "number" && HOWS.includes(String(e.how)) && isRecord(e.who) && "value" in e && (!i || (e.n as number) > (all[i - 1] as Kept).n));
  return ok ? (raw as unknown as Doc) : null;
}

const AGENT = "dev.mini.agent", RECIPES = "dev.mini.recipes";
/** Who is behind a call. The host fills in `actor` and `task`; nothing here is from the input. `own`: the app's id. What its own window
 *  asks for comes as that app, and is the person's doing. */
export function whoDid(ctx: Pick<WorkerCtx, "actor" | "task">, own?: string): Who {
  const a = ctx.actor as { kind?: string; appId?: string; name?: string } | undefined;
  if (a?.kind === "external") return { kind: "outside", ...(a.name ? { name: String(a.name).slice(0, 60) } : {}) };
  if (a?.kind === "agent") return a.appId && a.appId !== AGENT ? { kind: "assistant", name: a.appId } : { kind: "assistant" };
  if (a?.kind === "app" && own && a.appId === own) return ctx.task ? { kind: "assistant" } : { kind: "person" };
  if (a?.kind === "app") return { kind: "app", ...(a.appId ? { name: a.appId } : {}) };
  if (a?.kind === "system") return { kind: "mini" };
  if (a?.kind === "user") return ctx.task ? { kind: "assistant" } : { kind: "person" };
  return { kind: "unknown" };
}
/** "You", "Mini's Agent", "A routine", "Claude Code". `appName` gives the name of an app by its id. */
export function whoSays(who: Who, appName: (id: string) => string | undefined = () => undefined): string {
  if (who.kind === "person") return "You";
  if (who.kind === "assistant") return who.name ? appName(who.name) || "An assistant" : "Mini's Agent";
  if (who.kind === "outside") return who.name || "An outside assistant";
  if (who.kind === "app") return who.name === RECIPES ? "A routine" : (who.name ? appName(who.name) : "") || "Another app";
  return who.kind === "mini" ? "Mini" : "Not known";
}

export const versionId = (key: string, n: number): string => `${key}@${n}`;
function splitId(id: unknown): { key: string; n: number } {
  const s = typeof id === "string" ? id : "", at = s.lastIndexOf("@"), n = Number(s.slice(at + 1));
  if (at < 1 || !Number.isSafeInteger(n)) throw problem("That is not a version of anything here.", "invalid_input");
  return { key: s.slice(0, at), n };
}

/** Drops the oldest beyond the limits. The last two, the state of now and the one before it, always stay. */
export function trimmed<T extends { at: number; value: unknown }>(list: readonly T[], now: number): T[] {
  const sizes = list.map((e) => bytes(json(e))), must = Math.max(0, list.length - 2);
  let from = Math.max(0, list.length - HISTORY_LIMITS.versions), total = sizes.slice(from).reduce((a, b) => a + b, 0);
  while (from < must && (total > HISTORY_LIMITS.itemBytes || (list[from]?.at ?? 0) < now - HISTORY_LIMITS.days * DAY)) total -= sizes[from++] ?? 0;
  return list.slice(from);
}

type Restored = Omit<RestoreAnswer, "undo"> & { versions: string[] };
export interface History {
  /** Writes items and what they were in one step: all of it, or nothing. Throws `conflict` when one is no longer what was read. */
  change(ctx: WorkerCtx, steps: readonly Step[], along?: Along): Promise<Written>;
  read(ctx: WorkerCtx, ask: HistoryAsk): Promise<HistoryAnswer>;
  restore(ctx: WorkerCtx, ask: RestoreAsk): Promise<Restored>;
  /** Takes the earlier versions of an item out for good. The item itself stays. */
  forget(ctx: WorkerCtx, item: string): Promise<{ removed: number }>;
  /** Every state that is kept of items whose key starts with `prefix`, for an app that sweeps what nothing refers to (pictures). */
  states(ctx: WorkerCtx, prefix: string): Promise<unknown[]>;
  /** The three actions, to spread into the worker. The manifest declares them (developer/version-history.md). */
  actions<N extends string>(ns: N): HistoryActions<N>;
}
export type HistoryActions<N extends string> =
  Record<`${N}.history.v1`, (input: HistoryAsk, ctx: WorkerCtx) => Promise<HistoryAnswer>> &
  Record<`${N}.history.restore.v1`, (input: RestoreAsk, ctx: WorkerCtx) => Promise<RestoreAnswer>> &
  Record<`${N}.history.forget.v1`, (input: { item: string }, ctx: WorkerCtx) => Promise<{ removed: number }>>;

export function keepHistory(def: { /** The app's own id, as in its manifest: what is done in its window is "You" then. */ app: string; kinds: Record<string, HistoryKind> }): History {
  const prefixes = Object.keys(def.kinds).sort((a, b) => b.length - a.length);
  const kindOf = (key: string): HistoryKind => {
    const p = prefixes.find((x) => key.startsWith(x)), k = p === undefined ? undefined : def.kinds[p];
    if (!k) throw problem("There is no history of that.", "invalid_input");
    return k;
  };
  const secrets = (k: HistoryKind) => Object.keys(k.fields).filter((f) => k.fields[f]?.secret);
  /** The item without what is never kept. */
  const keepable = (k: HistoryKind, v: unknown): unknown => {
    const hide = secrets(k);
    return isRecord(v) && hide.length ? Object.fromEntries(Object.entries(v).filter(([f]) => !hide.includes(f))) : v ?? null;
  };
  const nameOf = (k: HistoryKind, v: unknown): string => { try { return (v ? k.name(v) : "") || k.kind; } catch { return k.kind; } };
  const words = (f: HistoryField | undefined, v: unknown, item: unknown): string | string[] => {
    try {
      const said = f?.say ? f.say(v, item) : v;
      if (Array.isArray(said)) return said.map(String);
      if (said === undefined || said === null || said === false) return "";
      return said === true ? "On" : typeof said === "object" ? "" : String(said);
    } catch { return ""; }
  };
  function differences(k: HistoryKind, a: unknown, b: unknown): Difference[] {
    const from = isRecord(a) ? a : {}, to = isRecord(b) ? b : {}, out: Difference[] = [], seen = new Set<string>();
    for (const [f, field] of Object.entries(k.fields)) {
      seen.add(f);
      if (same(from[f], to[f])) continue;
      if (field.secret) { out.push({ label: field.label }); continue; }
      const x = words(field, from[f], a), y = words(field, to[f], b);
      if (Array.isArray(x) || Array.isArray(y)) {
        const xs = Array.isArray(x) ? x : x ? [x] : [], ys = Array.isArray(y) ? y : y ? [y] : [], added = ys.filter((w) => !xs.includes(w)), removed = xs.filter((w) => !ys.includes(w));
        out.push({ label: field.label, ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}) });
      } else out.push({ label: field.label, ...(x ? { from: x } : {}), ...(y ? { to: y } : {}) });
    }
    if ([...new Set([...Object.keys(from), ...Object.keys(to)])].some((f) => !seen.has(f) && !INNER.includes(f) && !same(from[f], to[f]))) out.push({ label: "Other details" });
    return out;
  }

  const many = async (ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> => (await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys })).values ?? {};
  const present = (v: unknown) => (v === null || v === undefined ? { present: false } : { present: true, value: v });

  async function put(ctx: WorkerCtx, steps: readonly Step[], how: How | null, extra: Along = {}): Promise<Written> {
    if (steps.length > HISTORY_LIMITS.group) throw problem(`At most ${HISTORY_LIMITS.group} changes go in one step.`, "limit");
    if (new Set(steps.map((s) => s.key)).size !== steps.length) throw problem("An item can change once in one step.", "invalid_input");
    const who = whoDid(ctx, def.app);
    for (let turn = 0; turn < TRIES; turn++) {
      const now = Date.now(), raw = steps.length ? await many(ctx, steps.map((s) => PAST + s.key)) : {}, versions: string[] = [];
      const checks: Record<string, unknown> = { ...extra.checks }, entries: Record<string, unknown> = { ...extra.entries }, deleteKeys = [...(extra.deleteKeys ?? [])];
      for (const { key, was, now: next } of steps) {
        const k = kindOf(key), at = PAST + key, had = raw[at] ?? null, doc = readDoc(had, key), list: Kept[] = [...(doc?.list ?? [])];
        checks[key] = present(was);
        if (same(was, next)) { versions.push(""); continue; }
        const state = (v: unknown): Pick<Kept, "value" | "big"> => { const kept = keepable(k, v); return kept !== null && bytes(json(kept)) > HISTORY_LIMITS.stateBytes ? { value: {}, big: true } : { value: kept }; };
        // One this app does not understand (a newer Mini wrote it) is put aside, never written over.
        if (had !== null && !doc) entries[`${ASIDE}${now.toString(36)}:${key}`] = had;
        const last = list.at(-1), before = state(was);
        // Nothing is written over that no version holds: an item from before there was a history, or one that something else changed.
        if (last ? !same(last.value, before.value) || !!last.big !== !!before.big : before.value !== null) list.push({ n: (last?.n ?? 0) + 1, at: now, who: { kind: "unknown" }, how: last ? "outside" : "before", ...before });
        const n = (list.at(-1)?.n ?? 0) + 1;
        list.push({ n, at: now, who, how: how ?? (next === null ? "delete" : was === null ? "add" : "change"), ...state(next) });
        checks[at] = present(had);
        entries[at] = { v: 1, key, list: trimmed(list, now) } satisfies Doc;
        if (next === null) deleteKeys.push(key); else entries[key] = next;
        const more = k.along?.({ key, was: was as never, now: next as never });
        Object.assign(checks, more?.checks); Object.assign(entries, more?.entries); deleteKeys.push(...(more?.deleteKeys ?? []));
        versions.push(versionId(key, n));
      }
      const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys: [...new Set(deleteKeys)].filter((x) => !(x in entries)) });
      if (swapped) { await tidy(ctx).catch(() => undefined); return { versions }; }
      // It was the item, or only its past (two changes at once, of which one lost): only the second is worth another try.
      const here = steps.length ? await many(ctx, steps.map((s) => s.key)) : {};
      if (!steps.length || steps.some((s) => !same(here[s.key] ?? null, s.was ?? null))) break;
    }
    throw problem("This was changed somewhere else just now, so nothing was written. Look at it again first.", "conflict");
  }

  /** Once a day: what is past its days goes, and what is oldest where the whole is too large. Nothing here can fail a change. */
  async function tidy(ctx: WorkerCtx): Promise<void> {
    const now = Date.now(), { value } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: TIDIED });
    if (typeof value === "number" && now - value < DAY && value <= now) return;
    await ctx.cap("storage.kv", "set", { key: TIDIED, value: now });
    const aside = (await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: ASIDE })).keys, stale = aside.filter((k) => Number.parseInt(k.slice(ASIDE.length), 36) < now - HISTORY_LIMITS.days * DAY);
    if (stale.length) await ctx.cap("storage.kv", "deleteMany", { keys: stale.slice(0, 400) });
    const docs: { at: string; raw: unknown; doc: Doc; size: number; last: number }[] = [];
    for await (const { at, raw, doc } of pasts(ctx)) docs.push({ at, raw, doc, size: bytes(json(raw)), last: doc.list.at(-1)?.at ?? 0 });
    const swap = async (d: (typeof docs)[number], list: Kept[] | null) => {
      const next = list && ({ v: 1, key: d.doc.key, list } satisfies Doc);
      const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [d.at]: { present: true, value: d.raw } }, entries: next ? { [d.at]: next } : {}, deleteKeys: next ? [] : [d.at] });
      if (swapped) { d.size = next ? bytes(json(next)) : 0; if (next) { d.raw = next; d.doc = next; } }
    };
    for (const d of docs) {
      const end = d.doc.list.at(-1);
      if (!end || (end.value === null && end.at < now - HISTORY_LIMITS.deletedDays * DAY)) { await swap(d, null); continue; }
      const list = trimmed(d.doc.list, now);
      if (list.length < d.doc.list.length) await swap(d, list);
    }
    let total = docs.reduce((n, d) => n + d.size, 0);
    for (const d of docs.sort((a, b) => a.last - b.last)) {
      if (total <= HISTORY_LIMITS.appBytes) break;
      if (d.doc.list.length <= 2 || !d.size) continue;
      const was = d.size;
      await swap(d, d.doc.list.slice(-2));
      total -= was - d.size;
    }
  }
  async function* pasts(ctx: WorkerCtx, prefix = ""): AsyncGenerator<{ at: string; raw: unknown; doc: Doc }> {
    const { keys } = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: PAST + prefix });
    for (const some of chunks(keys, 40)) for (const [at, raw] of Object.entries(await many(ctx, some))) { const doc = readDoc(raw, at.slice(PAST.length)); if (doc) yield { at, raw, doc }; }
  }

  async function both(ctx: WorkerCtx, key: string): Promise<{ k: HistoryKind; item: unknown; doc: Doc | null }> {
    const k = kindOf(key), v = await many(ctx, [key, PAST + key]);
    return { k, item: v[key] ?? null, doc: readDoc(v[PAST + key], key) };
  }
  /** What a version shows, for a deletion what was deleted. */
  const shownBy = (list: readonly Kept[], i: number): Kept | undefined => { const e = list[i]; return e?.value === null && !e.big ? list[i - 1] : e; };
  const find = (doc: Doc | null, n: number): Kept | undefined => (doc ? shownBy(doc.list, doc.list.findIndex((e) => e.n === n)) : undefined);
  const gone = () => problem("That version is not kept any more.", "not_found");
  const large = () => problem("It is too large for its versions to be kept, so nothing was changed.", "limit");

  async function read(ctx: WorkerCtx, ask: HistoryAsk): Promise<HistoryAnswer> {
    if (ask?.version) {
      const { key, n } = splitId(ask.version), { k, item, doc } = await both(ctx, key), e = find(doc, n);
      if (!doc || !e || e.value === null) throw gone();
      if (e.big) throw problem("This version was too large to keep.", "limit");
      const shows = Object.entries(k.fields).flatMap(([f, field]) => { if (field.secret) return []; const w = words(field, (e.value as Record<string, unknown>)[f], e.value), value = Array.isArray(w) ? w.join("\n") : w; return value ? [{ label: field.label, value }] : []; });
      return { look: { version: versionId(key, n), at: e.at, name: nameOf(k, e.value), shows, differs: item === null ? [] : differences(k, keepable(k, item), e.value), lacks: secrets(k).map((f) => k.fields[f]?.label ?? f), seen: versionId(key, doc.list.at(-1)?.n ?? 0) } };
    }
    if (ask?.item) {
      const key = String(ask.item), { k, item, doc } = await both(ctx, key), list = doc?.list ?? [], limit = Math.min(Math.max(Math.trunc(Number(ask.limit)) || HISTORY_LIMITS.versions, 1), HISTORY_LIMITS.versions);
      if (item === null && !list.length) throw problem("That is not here any more, and nothing of it is kept.", "not_found");
      const here = keepable(k, item), end = list.at(-1);
      const versions = list.map((e, i): VersionRow => {
        const prev = list[i - 1], holds = shownBy(list, i);
        const told = e.value !== null && !e.big && prev && prev.value !== null && !prev.big ? differences(k, prev.value, e.value) : [];
        return { id: versionId(key, e.n), at: e.at, who: e.who, how: e.how, name: nameOf(k, holds?.big ? null : holds?.value), changes: told, ...(e === end && same(e.value, here) ? { now: true as const } : {}), ...(holds?.big ? { tooLarge: true as const } : {}) };
      });
      return { item: { key, kind: k.kind, name: nameOf(k, item ?? shownBy(list, list.length - 1)?.value), there: item !== null }, versions: versions.reverse().slice(0, limit) };
    }
    const deleted: DeletedRow[] = [];
    for await (const { doc } of pasts(ctx)) {
      const end = doc.list.at(-1), was = doc.list.at(-2), p = prefixes.find((x) => doc.key.startsWith(x)), k = p === undefined ? undefined : def.kinds[p];
      const until = (end?.at ?? 0) + HISTORY_LIMITS.deletedDays * DAY;
      // One that was added and taken back at once was never the person's to miss.
      if (!k || !end || end.value !== null || end.how === "undo" || !was || was.value === null || was.big || until < Date.now()) continue;
      deleted.push({ id: versionId(doc.key, end.n), item: doc.key, kind: k.kind, name: nameOf(k, was.value), at: end.at, who: end.who, until });
    }
    const here = new Set<string>();
    for (const some of chunks(deleted.map((d) => d.item), 400)) for (const [x, v] of Object.entries(await many(ctx, some))) if (v !== null && v !== undefined) here.add(x);
    return { deleted: deleted.filter((d) => !here.has(d.item)).sort((a, b) => b.at - a.at).slice(0, 200) };
  }

  /** What is kept, with the secrets of now, which no version holds. */
  const whole = (k: HistoryKind, value: unknown, item: unknown): unknown => (isRecord(value) ? { ...value, ...(isRecord(item) ? Object.fromEntries(secrets(k).filter((f) => f in item).map((f) => [f, item[f]])) : {}) } : value);

  async function restore(ctx: WorkerCtx, ask: RestoreAsk): Promise<Restored> {
    const steps: Step[] = [], names: string[] = [];
    const add = async (k: HistoryKind, key: string, was: unknown, now: unknown) => {
      // The state of now must be kept before it is written over. One that cannot be is not written over.
      if (was !== null && bytes(json(keepable(k, was))) > HISTORY_LIMITS.stateBytes) throw large();
      if (now !== null) {
        const item = k.read ? k.read(now) : now;
        if (item === null) throw problem("That version cannot be read here, so nothing was changed.", "conflict");
        await k.mayPut?.(ctx, key, item, was !== null);
      } else await k.mayTake?.(ctx, key);
      steps.push({ key, was, now }); names.push(nameOf(k, now ?? was));
    };
    if (ask?.version) {
      const { key, n } = splitId(ask.version), { k, item, doc } = await both(ctx, key), e = find(doc, n), end = doc?.list.at(-1);
      if (!end || !e || e.value === null) throw gone();
      if (e.big) throw large();
      // Shown to the person, never written over: somebody changed it after they looked.
      if (ask.seen !== undefined && (ask.seen !== versionId(key, end.n) || !same(keepable(k, item), end.value))) throw problem(`“${nameOf(k, item ?? e.value)}” was changed again since you looked, so nothing was written. See what changed, then choose again.`, "conflict");
      const now = whole(k, e.value, item);
      if (same(now, item)) throw problem("It is like that already.", "conflict");
      await add(k, key, item, now);
      const { versions } = await put(ctx, steps, "restore");
      return { text: item === null ? `Brought back: ${names[0]}` : `Brought back an earlier version: ${names[0]}`, items: [{ item: key, name: names[0] ?? "", version: versions[0] ?? "" }], versions };
    }
    const ids = Array.isArray(ask?.undo) ? [...new Set(ask.undo)] : [];
    if (!ids.length) throw problem("Say which version to bring back, or which changes to undo.", "invalid_input");
    if (ids.length > HISTORY_LIMITS.group) throw problem(`At most ${HISTORY_LIMITS.group} changes go back in one step.`, "limit");
    const byKey = new Map<string, number[]>();
    for (const id of ids) { const { key, n } = splitId(id); byKey.set(key, [...(byKey.get(key) ?? []), n]); }
    for (const [key, ns] of byKey) {
      const { k, item, doc } = await both(ctx, key);
      let work: unknown = item;
      for (const n of ns.sort((a, b) => b - a)) {
        const i = doc?.list.findIndex((e) => e.n === n) ?? -1, e = doc?.list[i], prev = e?.how === "add" ? { value: null, big: undefined } : doc?.list[i - 1];
        if (!e || !prev) throw gone();
        if (e.big || prev.big) throw large();
        work = whole(k, takenBack(k, prev.value, e.value, work, nameOf(k, work ?? e.value ?? prev.value)), work);
      }
      if (same(work, item)) throw problem("That is undone already.", "conflict");
      await add(k, key, item, work);
    }
    const { versions } = await put(ctx, steps, "undo");
    return { text: names.length === 1 ? `Undone: ${names[0]}` : `Undone: ${names.length} changes`, items: steps.map((s, i) => ({ item: s.key, name: names[i] ?? "", version: versions[i] ?? "" })), versions };
  }
  /** Only what that change did goes back. What was changed later in other fields stays; in the same field it is not written over. */
  function takenBack(k: HistoryKind, before: unknown, after: unknown, work: unknown, name: string): unknown {
    const now = keepable(k, work);
    if (same(now, after)) return before;
    const since = (what?: string) => problem(`${what ? `“${what}” of ` : ""}“${name}” was changed again since, so it was left as it is.`, "conflict");
    if (!isRecord(before) || !isRecord(after) || !isRecord(now)) throw since();
    const out: Record<string, unknown> = { ...now };
    for (const f of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (same(before[f], after[f])) continue;
      if (!same(now[f], after[f])) throw since(k.fields[f]?.label);
      if (f in before) out[f] = before[f]; else delete out[f];
    }
    return out;
  }

  async function forget(ctx: WorkerCtx, item: string): Promise<{ removed: number }> {
    const { doc } = await both(ctx, String(item ?? "")), at = PAST + item;
    if (!doc) return { removed: 0 };
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [at]: { present: true, value: doc } }, deleteKeys: [at] });
    if (!swapped) throw problem("It was changed just now. Look at its history again first.", "conflict");
    return { removed: doc.list.length };
  }

  return {
    change: (ctx, steps, along) => put(ctx, steps, null, along), read, restore, forget,
    async states(ctx, prefix) { const out: unknown[] = []; for await (const { doc } of pasts(ctx, prefix)) out.push(...doc.list.flatMap((e) => (e.value === null || e.big ? [] : [e.value]))); return out; },
    actions: (ns) => ({
      [`${ns}.history.v1`]: (input: HistoryAsk, ctx: WorkerCtx) => read(ctx, input ?? {}),
      [`${ns}.history.restore.v1`]: async (input: RestoreAsk, ctx: WorkerCtx): Promise<RestoreAnswer> => {
        const { versions, ...done } = await restore(ctx, input ?? {});
        return { ...done, undo: { action: `${ns}.history.restore.v1`, input: { undo: versions }, title: "Undo that" } };
      },
      [`${ns}.history.forget.v1`]: (input: { item: string }, ctx: WorkerCtx) => forget(ctx, input?.item),
    }) as never,
  };
}
