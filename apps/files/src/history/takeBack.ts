// History (Labs): taking one entry back, or some of what is in it. First it is looked at whether that is still safe: that the item is where
// it was left and as it was left, that its old place is free, and that nothing done since stands on it. When not, the reason is said and
// nothing is changed. Then the way back that the action itself gave is taken, by that same action and its own checks.
import type { WorkerCtx } from "@mini/sdk/worker";
import { CHECKPOINT_PREFIX, contentHash, MAX_CHECKPOINTS, TRASH_PREFIX, type TrashItem } from "../core";
import { PUT_BACK_PREFIX } from "../keepfolder/putBack";
import { parentPath } from "../policy";
import { TIDY_PREFIX } from "../tidyActions";
import { MANY_PREFIX } from "../writeMany";
import { byGroup, fits, isBackAll, KINDS, leaf, mayTry, placeOf, plural, readRow, ROWS, said, sizeOf, sortRows, tookLater, historyOf, whoWords, type Back, type Item, type Row, type Stamp, type Step } from "./model";
import { allRows, historyOn, saveRow, stampOf, whoAsked, type AnyActions, type HistoryHost } from "./record";

export interface TakenBack { id: string; back: number; left: { path: string; why: string }[]; leftCount: number; text: string; /** Where each is now, and what is gone from where. */ moved: { from: string; to?: string }[] }
export interface EntrySaid { id: string; at: number; what: string; kind: string; by: string; paths: string[]; count: number; takenBack: boolean; canTry: boolean }
export type HistoryActions = {
  "files.history.list.v1": { input: { path?: string; words?: string; kind?: string; by?: "person" | "agent" | "others"; since?: number; until?: number; limit?: number } | undefined; output: { entries: EntrySaid[]; total: number; more: boolean } };
  "files.history.back.v1": { input: { id: string; items?: number[]; check?: boolean }; output: TakenBack };
};
export interface TakeBackHost extends HistoryHost {
  read(ctx: WorkerCtx, path: string): Promise<{ content: string }>;
  /** What an item holds now, as one short text (worker.ts). */
  state(ctx: WorkerCtx, path: string): Promise<string | undefined>;
  itemPath(input: unknown): string;
  /** What comes back there is not new to the folder's rules (rules/). */
  known(ctx: WorkerCtx, path: string): Promise<void>;
}

const coded = (code: "not_found" | "invalid_input" | "conflict" | "forbidden", message: string) => Object.assign(new Error(message), { code });
const OFF = "History is off. Turn on “History of what was done” in Settings › Advanced › Labs first.";
const CHANGED = "It changed since, so it was left as it is.", LISTED = 50, READ = 50, MOST_READ = 300, PATHS = 20;
const q = (path: string) => `“${leaf(path)}”`;
const why = (error: unknown) => { const m = (error as { message?: unknown } | null)?.message; return typeof m === "string" && m ? m : "It could not be taken back."; };
const JOBS: Record<string, string> = { "files.tidy.undo.v1": TIDY_PREFIX, "files.write.many.undo.v1": MANY_PREFIX, "files.folder.checkpoint.undo.v1": PUT_BACK_PREFIX };

export function takeBackActions(host: TakeBackHost, run: AnyActions, inLine: <T>(work: () => Promise<T>) => Promise<T>): { [K in keyof HistoryActions]: (input: HistoryActions[K]["input"], ctx: WorkerCtx) => Promise<HistoryActions[K]["output"]> } {
  const names = async (ctx: WorkerCtx, folder: string) => new Set((await host.list(ctx, folder)).map((e) => e.name));

  /** Why this one cannot be taken back now, or nothing when it can. Changes nothing. */
  const whyNot = async (ctx: WorkerCtx, rows: readonly Row[], row: Row, item: Item): Promise<string | undefined> => {
    if (item.back) return "It was taken back already.";
    if (!item.undo) return "Nothing was kept to go back to.";
    if (item.undo.action === "files.trash.restore.v1") return await host.kv.get(ctx, TRASH_PREFIX + String(item.undo.input.id)) ? undefined : "It is no longer in Trash.";
    const at = item.to;
    if (!at) return "Nothing was kept to go back to.";
    const later = tookLater(rows, row, item);
    if (later) return later.row.kind === "trashed" ? `${later.item.from === at ? "It" : `The folder ${q(later.item.from ?? "")} it is in`} was moved to Trash since. Take that back first.` : `${later.item.from === at ? "It" : `The folder ${q(later.item.from ?? "")} it is in`} was ${later.row.kind === "renamed" ? `renamed to ${q(later.item.to ?? "")}` : `moved to ${placeOf(parentPath(later.item.to ?? ""))}`} since. Take that back first.`;
    const now = await stampOf(ctx, host, at);
    if (!now) return `It is no longer in ${placeOf(parentPath(at))}. It was moved, renamed or deleted some other way.`;
    if (now.kind !== item.kind) return "Something else has its name now.";
    const input = item.undo.input, was = item.stamp;
    if (item.undo.action === "files.checkpoint.restore.v1") {
      const review = input.review as { currentHash?: unknown } | undefined;
      if (contentHash((await host.read(ctx, at)).content) !== review?.currentHash) return CHANGED;
      return await host.kv.get(ctx, CHECKPOINT_PREFIX + String(input.id)) ? undefined : `The version from before is no longer kept. Files keeps the newest ${MAX_CHECKPOINTS}.`;
    }
    if (item.undo.action === "files.trash.v1" && input.expectedRevision !== undefined) return contentHash((await host.read(ctx, at)).content) === input.expectedRevision ? undefined : CHANGED;
    if (item.undo.action === "files.trash.v1" && input.expectedState !== undefined) return await host.state(ctx, at) === input.expectedState ? undefined : CHANGED;
    // Written since, but in Files, and as Files left it: still the same file, so its name or place can go back with the new text in it.
    const same = (s: Stamp | undefined) => !!s && s.size === now.stamp.size && s.mtime === now.stamp.mtime;
    const known = item.undo.action !== "files.trash.v1" && rows.some((r) => r.at >= row.at && r.items.some((i) => i.to === at && same(i.stamp)));
    // A folder is known by what is in it: things may have come and gone, but one that holds none of it is another folder.
    if (now.kind === "dir" ? !!was?.names?.length && !was.names.some((n) => now.stamp.names?.includes(n)) && !await names(ctx, at).then((all) => was.names?.some((n) => all.has(n))) : !same(was) && !known) return now.kind === "dir" ? "Another folder has its name now." : CHANGED;
    if (item.undo.action === "files.trash.v1") return undefined;
    if (item.undo.action !== "files.rename.v1" && item.undo.action !== "files.move.v1") return "Nothing was kept to go back to.";
    const from = item.from ?? "", folder = parentPath(from);
    if (folder && (await host.stat(ctx, folder)).kind !== "dir") return `The folder ${q(folder)} it came from is no longer there.`;
    if ((await names(ctx, folder)).has(leaf(from))) return `There is another ${q(from)} in ${placeOf(folder)} now.`;
    return undefined;
  };
  const whyNotJob = async (ctx: WorkerCtx, undo: Step): Promise<string | undefined> => {
    const prefix = JOBS[undo.action];
    return prefix && await host.kv.get(ctx, prefix + String(undo.input.id)) ? undefined : "This was too long ago: Files no longer keeps the list it needs to take it back.";
  };

  const takeBack = async (input: { id: string; items?: number[]; check?: boolean }, ctx: WorkerCtx): Promise<TakenBack> => {
    if (!historyOn(ctx)) throw coded("forbidden", OFF);
    if (typeof input?.id !== "string" || !/^[0-9a-z]{9}-[0-9a-f]{8}$/.test(input.id)) throw coded("invalid_input", '"id" must be one that files.history.list.v1 answered.');
    if (input.items !== undefined && (!Array.isArray(input.items) || !input.items.every((n) => Number.isInteger(n) && n >= 0))) throw coded("invalid_input", '"items" must be places in the entry, from 0.');
    const rows = await allRows(ctx, host);
    let row: Row | undefined = rows.find((r) => r.id === input.id);
    if (!row) throw coded("not_found", "This is no longer in the history.");
    if (isBackAll(row)) throw coded("conflict", "This was taken back already.");
    const by = whoAsked(ctx), done = (back: number, left: TakenBack["left"], moved: TakenBack["moved"], text: string): TakenBack => ({ id: input.id, back, left: left.slice(0, LISTED), leftCount: left.length, text, moved });

    if (row.undo) {
      const first = row.items[0], stop = await whyNotJob(ctx, row.undo);
      if (stop || input.check) return done(0, stop ? [{ path: row.folder ?? first?.to ?? "", why: stop }] : [], [], stop ?? "It can be taken back.");
      let out: Record<string, unknown>;
      try { out = await run[row.undo.action]?.(row.undo.input, ctx) as Record<string, unknown>; }
      catch (error) { return done(0, [{ path: row.folder ?? "", why: why(error) }], [], why(error)); }
      const left = Number(out?.leftCount ?? 0), back = Number(out?.putBack ?? out?.putAway ?? ((out?.back as unknown[])?.length ?? 0) + ((out?.gone as unknown[])?.length ?? 0)), text = String(out?.text ?? "Taken back.");
      // What stayed because its name is taken can be tried again: a tidy keeps the list of it.
      const now = readRow(ROWS + row.id, await host.kv.get(ctx, ROWS + row.id)) ?? row, whole = !left || (row.undo.action !== "files.tidy.undo.v1" && back > 0);
      if (whole || back) await saveRow(ctx, host, { ...now, ...(whole ? { back: { at: Date.now(), by } } : {}), ...(left ? { said: text } : { said: undefined }) });
      const skipped = (Array.isArray(out?.left) ? out.left : []) as { name?: string; path?: string; reason?: string }[];
      return { ...done(back, skipped.map((s) => ({ path: s.path ?? s.name ?? "", why: s.reason ?? "" })), row.items.flatMap((i) => i.to !== undefined && i.from !== undefined ? [{ from: i.to, to: i.from }] : i.to !== undefined ? [{ from: i.to }] : i.from !== undefined ? [{ from: i.from, to: i.from }] : []), text), leftCount: left };
    }

    // The last one first, as they were done.
    const wanted = (input.items ?? row.items.flatMap((i, n) => i.back ? [] : [n])).filter((n) => row?.items[n]).sort((a, b) => b - a);
    const left: TakenBack["left"] = [], moved: TakenBack["moved"] = [];
    let back = 0;
    const renamed: string[] = [];
    for (const n of wanted) {
      const item: Item | undefined = row.items[n];
      if (!item) continue;
      const path = item.to ?? item.from ?? "";
      let stop: string | undefined;
      try { stop = await whyNot(ctx, rows.map((r) => r.id === input.id && row ? row : r), row, item); } catch (error) { stop = why(error); }
      if (stop) { left.push({ path, why: stop }); continue; }
      if (input.check) { back++; continue; }
      try {
        const home = item.undo?.action === "files.trash.restore.v1" ? (await host.kv.get<TrashItem>(ctx, TRASH_PREFIX + String(item.undo.input.id)))?.home ?? item.from : item.from;
        if (home !== undefined && item.undo?.action !== "files.trash.v1") await host.known(ctx, home).catch(() => undefined);
        const out = await run[item.undo?.action ?? ""]?.(item.undo?.input, ctx) as { path?: string } | undefined, to: string | undefined = item.undo?.action === "files.trash.v1" ? undefined : out?.path;
        back++;
        moved.push({ from: item.to ?? item.from ?? "", ...(to === undefined ? {} : { to }) });
        const mark: Back = { at: Date.now(), by, ...(to !== undefined && to !== item.from ? { path: to } : {}) };
        if (to !== undefined && item.from !== undefined && leaf(to) !== leaf(item.from)) renamed.push(leaf(to));
        // Kept after each, so that one that fails does not lose what the ones before it did.
        row = { ...row, items: row.items.map((i, at) => at === n ? { ...i, back: mark } : i) };
        await saveRow(ctx, host, row).catch(() => undefined);
      } catch (error) { left.push({ path, why: why(error) }); }
    }
    const [one] = left, many = plural(back, "item");
    if (input.check) return { ...done(0, left, [], left.length ? one?.why ?? "" : "It can be taken back."), back };
    const text = !back ? wanted.length === 1 && one ? one.why : `Nothing was taken back. ${one ? `${q(one.path)}: ${one.why}` : ""}`.trim()
      : `Took back: ${said(row).replace(/^./, (c) => c.toLowerCase())}.${left.length ? ` ${plural(left.length, "item")} stayed, ${many} went back.` : ""}${renamed.length ? ` ${renamed.length === 1 ? `It is “${renamed[0]}” now, because its old name is in use.` : `${plural(renamed.length, "item")} got another name, because the old one is in use.`}` : ""}`;
    return done(back, left, moved, text);
  };

  return {
    "files.history.back.v1": (input, ctx) => inLine(() => takeBack(input, ctx)),

    async "files.history.list.v1"(input, ctx) {
      if (!historyOn(ctx)) throw coded("forbidden", OFF);
      const all = await allRows(ctx, host), words = typeof input?.words === "string" ? input.words.toLowerCase().split(/\s+/).filter(Boolean) : [];
      if (input?.kind !== undefined && !KINDS.some((k) => k.id === input.kind)) throw coded("invalid_input", `"kind" must be one of ${KINDS.map((k) => k.id).join(", ")}.`);
      if (input?.by !== undefined && !["person", "agent", "others"].includes(input.by)) throw coded("invalid_input", '"by" must be person, agent or others.');
      const asked = input?.path ? historyOf(all, host.itemPath(input.path)) : sortRows(all);
      const found = asked.filter((r) => (!input?.kind || r.kind === input.kind) && (!input?.by || byGroup(r) === input.by) && (input?.since === undefined || r.at >= input.since) && (input?.until === undefined || r.at <= input.until) && fits(r, words));
      const limit = Math.min(MOST_READ, Math.max(1, Math.floor(input?.limit ?? READ)));
      return {
        entries: found.slice(0, limit).map((r) => ({ id: r.id, at: r.at, what: said(r), kind: r.kind, by: whoWords(r.by), paths: r.items.slice(0, PATHS).map((i) => i.to ?? i.from ?? ""), count: sizeOf(r), takenBack: isBackAll(r), canTry: mayTry(r) })),
        total: found.length, more: found.length > limit,
      };
    },
  };
}
