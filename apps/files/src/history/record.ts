// History (Labs): Files' worker notes what was done as it is done. It stands around the actions that change something: each still does
// what it did, and once it has answered, what it answered becomes an entry with the way back it gave. New entries are written only while
// the switch is on. A note that cannot be kept is only not there: what it is about is as it should be.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash } from "../core";
import { parentPath } from "../policy";
import { MANY_PREFIX } from "../writeMany";
import { TIDY_PREFIX } from "../tidyActions";
import { undoMove, undoNamedMove, undoRename } from "../undo";
import { HISTORY_KEY, inTrash, MOST_ITEMS, MOST_ROWS, newId, oldest, readRow, ROWS, timeOf, under, type Item, type Kind, type Row, type Stamp, type Step } from "./model";

export interface Meta { exists?: boolean; kind?: string; size?: number; mtime?: number | null }
export interface HistoryHost {
  stat(ctx: WorkerCtx, path: string): Promise<Meta>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string; kind: string }[]>;
  kv: { get<T>(ctx: WorkerCtx, key: string): Promise<T | null>; set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>; remove(ctx: WorkerCtx, key: string): Promise<unknown>; keys(ctx: WorkerCtx, prefix: string): Promise<string[]> };
}
// biome-ignore lint/suspicious/noExplicitAny: each action's own types hold where it is written and where it is called.
export type AnyActions = Record<string, (input: any, ctx: WorkerCtx) => any>;

export const historyOn = (ctx: WorkerCtx) => ctx.settings?.[HISTORY_KEY] === true;
/** Several done one after another, no further apart than this, are one entry. */
const RUN_MS = 4000;
/** One who goes on writing in the same file is changing it once. An undo in this time takes the entry back, as the undo offered beside it does. */
const GO_ON_MS = 10 * 60 * 1000;
const LOOK_BACK = 12, SAMPLE = 12;

/** The same context, for what a folder rule does by itself (rules/). */
export const byRule = (ctx: WorkerCtx): WorkerCtx => Object.create(ctx, { historyBy: { value: "rule" } });
/** Who asked for it, as far as the host says. */
export function whoAsked(ctx: WorkerCtx): string {
  if ((ctx as { historyBy?: unknown }).historyBy === "rule") return "rule";
  const actor = ctx.actor as { kind?: string; appId?: string; name?: string } | undefined;
  if (ctx.task || actor?.kind === "agent") return "agent";
  if (actor?.kind === "external") return `x:${(actor.name ?? "").slice(0, 60)}`;
  if (actor?.kind === "system") return "mini";
  return actor?.kind === "app" && actor.appId && actor.appId !== "dev.mini.files" ? actor.appId : "";
}

const step = (undo: unknown): Step | undefined => { const u = undo as Step | undefined; return u && typeof u.action === "string" && u.input ? { action: u.action, input: u.input } : undefined; };
const withUndo = (undo: unknown) => { const s = step(undo); return s ? { undo: s } : {}; };
interface Draft { kind: Kind; items: Item[]; how?: Row["how"]; folder?: string; count?: number; undo?: Step }
type Reader = (input: Record<string, unknown>, out: Record<string, unknown>, ctx: WorkerCtx, host: HistoryHost) => Promise<Draft | undefined> | Draft | undefined;
const str = (v: unknown) => typeof v === "string" ? v : "", strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const join = (folder: string, name: string) => folder ? `${folder}/${name}` : name;
const file = (to: string, undo?: unknown): Item => ({ to, kind: "file", ...withUndo(undo) });
const some = (items: Item[]) => ({ items: items.slice(0, MOST_ITEMS), ...(items.length > MOST_ITEMS ? { count: items.length } : {}) });
/** To Trash again, only while it is as it was made: the check before a taking back sees to that (takeBack.ts). */
const away = (path: string): Step => ({ action: "files.trash.v1", input: { path } });
const jobId = (undo: unknown) => str(step(undo)?.input.id);

const tidied: Reader = async (_input, out, ctx, host) => {
  const id = jobId(out.undo), folder = str(out.path);
  if (!id) return undefined;
  const kept = await host.kv.get<{ moves?: [string, string, string?][] }>(ctx, TIDY_PREFIX + id);
  const items = (kept?.moves ?? []).map(([name, into, as]): Item => ({ from: join(folder, name), to: join(folder, `${into}/${as ?? name}`), kind: "file" }));
  return items.length ? { kind: "tidied", folder, ...some(items), ...withUndo(out.undo) } : undefined;
};
const wroteMany: Reader = async (_input, out, ctx, host) => {
  const id = jobId(out.undo), folder = str(out.folder);
  if (!id) return undefined;
  const names = (await host.kv.get<{ files?: [string, string][] }>(ctx, MANY_PREFIX + id))?.files?.map(([name]) => name) ?? [];
  return names.length ? { kind: "made", folder, ...some(names.map((name) => file(join(folder, name)))), ...withUndo(out.undo) } : undefined;
};

/** What each action that changes something becomes. */
const READERS: Record<string, Reader> = {
  "files.write.v1": (_input, out) => {
    const undo = step(out.undo), path = str(out.path);
    // The same text again changed nothing.
    if (!undo && out.checkpointId) return undefined;
    return { kind: undo?.action === "files.trash.v1" ? "made" : "changed", items: [file(path, undo)] };
  },
  "files.create.v1": (_input, out) => ({ kind: "made", items: [file(str(out.path), out.undo)] }),
  "files.folder.create.v1": (_input, out) => ({ kind: "made", items: [{ to: str(out.path), kind: "dir", ...withUndo(out.undo) }] }),
  "files.copy.v1": (_input, out) => ({ kind: "copied", items: [{ ...file(str(out.path), out.undo), from: str(out.from) }] }),
  // Between two folders side by side (twofolders/). What a copy replaced is in Trash.
  "files.folders.put.v1": (_input, out) => out.trashId ? { kind: "changed", items: [file(str(out.path))] } : { kind: "copied", items: [{ ...file(str(out.path), { action: "files.trash.v1", input: { path: str(out.path), expectedState: str(out.state) } }), from: str(out.from) }] },
  "files.picture.keep.v1": (_input, out) => ({ kind: "made", items: [file(str(out.path), away(str(out.path)))] }),
  "files.recording.keep.v1": (_input, out) => ({ kind: "made", items: [file(str(out.path), away(str(out.path)))] }),
  "files.pdf.keep.v1": (_input, out) => ({ kind: "made", items: [file(str(out.path), away(str(out.path)))] }),
  "files.made.keep.v1": (_input, out) => ({ kind: out.replaced === true ? "changed" : "made", items: [file(str(out.path), out.undo)] }),
  "files.rename.v1": (_input, out) => { const from = str(out.from), to = str(out.path); return from === to ? undefined : { kind: "renamed", items: [{ ...file(to, out.undo ?? undoRename(from, to)), from }] }; },
  "files.move.v1": (_input, out) => { const from = str(out.from), to = str(out.path); return { kind: "moved", items: [{ ...file(to, out.undo ?? undoMove(from, to) ?? undoNamedMove(from, to)), from }] }; },
  "files.trash.v1": (_input, out) => { const item = out.item as { id: string; from: string; kind: string }; return { kind: "trashed", items: [{ from: item.from, trash: item.id, kind: item.kind === "dir" ? "dir" : "file", ...withUndo(out.undo) }] }; },
  "files.trash.restore.v1": (input, out) => ({ kind: "back", items: [{ ...file(str(out.path), away(str(out.path))), from: str(out.from), trash: str(input.id) }] }),
  "files.trash.empty.v1": (_input, out) => typeof out.removed === "number" && out.removed > 0 ? { kind: "emptied", items: [], count: out.removed } : undefined,
  "files.tidy.apply.v1": tidied, "files.tidy.move.v1": tidied,
  "files.write.many.v1": wroteMany, "files.page.keep.v1": (input, out, ctx, host) => out.path ? wroteMany(input, out, ctx, host) : undefined,
  "files.arrive.v1": (_input, out) => {
    const made = (Array.isArray(out.made) ? out.made : []) as { path: string; kind: "file" | "dir"; state?: string }[];
    return made.length ? { kind: "made", how: "added", ...some(made.map((m): Item => ({ to: m.path, kind: m.kind, undo: { action: "files.trash.v1", input: { path: m.path, ...(m.state ? { expectedState: m.state } : {}) } } }))) } : undefined;
  },
  "files.checkpoint.restore.v1": (_input, out) => !out.undo && out.safetyCheckpointId ? undefined : { kind: "changed", how: "version", items: [file(str(out.path), out.undo)] },
  "files.folder.checkpoint.restore.v1": (_input, out) => {
    const items = [...strings(out.back).map((path): Item => ({ to: path, kind: "file" })), ...strings(out.trashed).map((path): Item => ({ from: path, kind: "file" }))];
    return items.length ? { kind: "changed", how: "kept", folder: str(out.path), ...some(items), ...withUndo(out.undo) } : undefined;
  },
};
/** These only take a whole job back. */
const JOB_UNDOS: ReadonlySet<string> = new Set(["files.tidy.undo.v1", "files.write.many.undo.v1", "files.folder.checkpoint.undo.v1"]);

/** Whether `input` asks for just what `undo` offered. One without a condition of its own is too loose to tell. */
function isUndo(undo: Step | undefined, action: string, input: Record<string, unknown>, loose: boolean): boolean {
  if (!undo || undo.action !== action) return false;
  if (action === "files.trash.v1" && !loose && undo.input.expectedRevision === undefined && undo.input.expectedState === undefined) return false;
  return Object.entries(undo.input).every(([key, value]) => JSON.stringify(input[key]) === JSON.stringify(value));
}

/** Every entry, oldest first. */
export async function allRows(ctx: WorkerCtx, host: HistoryHost): Promise<Row[]> {
  try {
    const reply = await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix: ROWS, limit: MOST_ROWS + 200 });
    if (Array.isArray(reply?.entries)) return reply.entries.flatMap((e) => readRow(e.key, e.value) ?? []);
  } catch { /* An older host: one by one. */ }
  return (await Promise.all((await host.kv.keys(ctx, ROWS)).map(async (key) => readRow(key, await host.kv.get(ctx, key))))).flatMap((row) => row ?? []);
}
export const saveRow = (ctx: WorkerCtx, host: HistoryHost, row: Row) => host.kv.set(ctx, ROWS + row.id, row);

/** What it is like now, to know it again. */
export async function stampOf(ctx: WorkerCtx, host: HistoryHost, path: string): Promise<{ kind: "file" | "dir"; stamp: Stamp } | undefined> {
  const at = await host.stat(ctx, path);
  if (!at.exists) return undefined;
  if (at.kind === "dir") return { kind: "dir", stamp: { names: (await host.list(ctx, path)).map((e) => e.name).filter((n) => !n.startsWith(".")).sort().slice(0, SAMPLE) } };
  return { kind: "file", stamp: { size: at.size ?? 0, ...(typeof at.mtime === "number" ? { mtime: at.mtime } : {}) } };
}

/** The folder a run of single ones is about: only those of the same folder are one entry. */
const about = (kind: Kind, item: Item | undefined) => item && parentPath((kind === "trashed" ? item.from : item.to) ?? "");
const RUNS: ReadonlySet<Kind> = new Set(["made", "renamed", "moved", "copied", "trashed", "back"]);

async function keep(ctx: WorkerCtx, host: HistoryHost, action: string, input: Record<string, unknown>, out: Record<string, unknown>): Promise<void> {
  const now = Date.now(), by = whoAsked(ctx), keys = (await host.kv.keys(ctx, ROWS)).sort();
  const rows = (await Promise.all(keys.slice(-LOOK_BACK).map(async (key) => readRow(key, await host.kv.get(ctx, key))))).flatMap((row) => row ?? []).reverse();
  const save = (row: Row) => saveRow(ctx, host, row);

  // An undo from the bar or the line that said it: that entry was taken back, and is not one more.
  if (JOB_UNDOS.has(action)) {
    const row = rows.find((r) => r.undo?.action === action && r.undo.input.id === input.id) ?? (await allRows(ctx, host)).find((r) => r.undo?.action === action && r.undo.input.id === input.id);
    const left = Number(out.leftCount ?? 0), more = Number(out.more ?? 0);
    if (row && !row.back && !more) await save({ ...row, ...(left && action === "files.tidy.undo.v1" ? {} : { back: { at: now, by } }), ...(left ? { said: str(out.text) } : {}) });
    return;
  }
  if (action === "files.rules.undo.v1") {
    const moved = (Array.isArray(out.moved) ? out.moved : []) as { from: string; to: string }[];
    for (const row of moved.length ? await allRows(ctx, host) : []) {
      const items = row.by !== "rule" ? row.items : row.items.map((i) => !i.back && moved.some((m) => m.from === i.to && m.to === i.from) ? { ...i, back: { at: now, by } } : i);
      if (items.some((i, n) => i !== row.items[n])) await save({ ...row, items });
    }
    return;
  }
  if (action === "files.trash.restore.v1") {
    // However long ago it went to Trash, it is not there any more.
    const hit = (r: Row) => r.items.some((i) => i.trash === input.id && !i.back && r.kind === "trashed");
    const row = rows.find(hit) ?? (await allRows(ctx, host)).find(hit);
    if (row) {
      await save({ ...row, items: row.items.map((i) => i.trash === input.id ? { ...i, back: { at: now, by, ...(out.path === i.from ? {} : { path: str(out.path) }) } } : i) });
      if (now - (row.end ?? row.at) < GO_ON_MS) return;
    }
  } else for (const row of rows) {
    if (now - (row.end ?? row.at) >= GO_ON_MS || row.back) continue;
    const n = row.items.findIndex((i) => !i.back && isUndo(i.undo, action, input, row.kind === "back"));
    if (n < 0) continue;
    await save({ ...row, items: row.items.map((i, at) => at === n ? { ...i, back: { at: now, by } } : i) });
    return;
  }

  const draft = await READERS[action]?.(input, out, ctx, host);
  if (!draft || draft.items.some((i) => [i.from, i.to].some((p) => p !== undefined && (!p || inTrash(p))))) return;
  // One job in several calls: each says more of it.
  if (draft.undo) {
    const same = rows.find((r) => r.undo?.action === draft.undo?.action && r.undo?.input.id === draft.undo?.input.id && !r.back);
    if (same) { await save({ ...same, ...draft, end: now }); return; }
  } else if (draft.items.length === 1) for (const item of draft.items) {
    if (item.to !== undefined) { const at = await stampOf(ctx, host, item.to); if (at) Object.assign(item, at); }
  }

  const [one] = draft.items, last = rows[0];
  if (action === "files.write.v1" && one?.to !== undefined && typeof input.content === "string") {
    const to = one.to, touched = rows.find((r) => r.items.some((i) => [i.to, i.from].some((p) => p !== undefined && under(to, p)))), was = touched?.items[0], hash = contentHash(input.content);
    if (touched && was?.to === to && !was.back && !touched.back && touched.items.length === 1 && !touched.undo && touched.by === by && now - (touched.end ?? touched.at) < GO_ON_MS && (touched.kind === "changed" || touched.kind === "made") && one.undo?.action !== "files.trash.v1") {
      // One change that goes on: back is still to what was there before the first of it.
      const undo = was.undo?.action === "files.checkpoint.restore.v1" ? { ...was.undo, input: { ...was.undo.input, review: { path: to, currentHash: hash } } }
        : touched.kind === "made" && was.undo ? { action: "files.trash.v1", input: { path: to, expectedRevision: hash } } : was.undo ?? one.undo;
      await save({ ...touched, end: now, items: [{ ...was, ...one, ...(undo ? { undo } : {}) }] });
      return;
    }
  }
  if (last && RUNS.has(draft.kind) && action !== "files.write.v1" && !draft.undo && !last.undo && !last.back && last.kind === draft.kind && last.how === draft.how && last.by === by && now - (last.end ?? last.at) < RUN_MS
    && last.items.length + draft.items.length <= MOST_ITEMS && about(draft.kind, one) === about(last.kind, last.items.at(-1)) && !last.items.some((i) => i.back)) {
    await save({ ...last, end: now, items: [...last.items, ...draft.items] });
    return;
  }
  const newest = rows[0]?.at ?? 0, at = Math.max(now, newest + 1);
  await save({ id: newId(at), at, by, ...draft });
  const past = keys.filter((key, n) => n < keys.length + 1 - MOST_ROWS || timeOf(key) < oldest(now));
  for (const key of past) await host.kv.remove(ctx, key);
}

/** The same actions, noted. `noted`: waits for what is still being noted, so that two done at once do not write over each other. */
export function recorder(host: HistoryHost) {
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(work: () => Promise<T>): Promise<T> => { const next = line.then(work, work); line = next.catch(() => undefined); return next; };
  const wrap = <A extends object>(actions: A): A => {
    const all = actions as unknown as AnyActions, noted: AnyActions = {};
    for (const action of [...Object.keys(READERS), ...JOB_UNDOS, "files.rules.undo.v1"]) {
      const run = all[action];
      if (run) noted[action] = async (input, ctx) => {
        const out = await run(input, ctx);
        if (historyOn(ctx)) try { await inLine(() => keep(ctx, host, action, input ?? {}, out ?? {})); } catch { /* It was done all the same. */ }
        return out;
      };
    }
    return { ...actions, ...noted };
  };
  return { wrap, inLine };
}
