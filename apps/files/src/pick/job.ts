// Pick several files (Labs): one job over many items, done one at a time through Files' own actions, and its one Undo.
// Pure but for the functions it is handed, so what it says can be checked.
import { roughly } from "../sendready/plan";
import { parentPath } from "../policy";
import { asMade, type AsMade } from "../undoLast";

export type JobKind = "move" | "copy" | "rename" | "trash";

/** One item's step. `name` is the new name of a rename; `to` is this item's own folder, where a move has several. */
export interface JobItem { path: string; name?: string; to?: string }
/** What happened to an item that worked, and what takes it back. */
export interface Done { from: string; to: string; trashId?: string; skipped?: number; trackingIncomplete?: boolean; /** What a copy was like when it was made: one written in since is left alone. */ as?: AsMade }
export interface Failed { path: string; why: string }
export interface JobResult { kind: JobKind; total: number; done: Done[]; failed: Failed[]; stopped: boolean; folder?: string; undo?: boolean;
  /** A move into several folders (tidy/): the ones made for it, which an Undo takes away again when they are empty. */ made?: string[]; /** That tidy, by which its Undo finds it. */ tidy?: string;
  /** A job that says how it ended in its own words (zip/): the line, and what heads the list of what did not work. */ said?: string; missed?: string;
  /** `folder` is the one file it made, not a folder. */ file?: true;
  /** Of an Undo that was stopped, or could not take everything back: what is still to take back, for another go. */ rest?: Done[];
  /** Of an Undo: how many of those are gone again, and how many stay because something is in them. */ cleared?: number; kept?: number;
  /** Copies made ready to send (sendready/): what they weighed, what they weigh now, and the folder or file to show. */ ready?: { before: number; after: number; show: string } }

export interface JobSteps {
  move(path: string, to: string): Promise<{ from?: string; path?: string; trackingIncomplete?: true }>;
  copy(path: string, to?: string): Promise<{ from?: string; path?: string; skipped?: number; undo?: Parameters<typeof asMade>[0] }>;
  rename(path: string, name: string): Promise<{ from?: string; path?: string; trackingIncomplete?: true }>;
  trash(path: string, as?: AsMade): Promise<{ item?: { id?: string; from?: string } }>;
  restore(id: string): Promise<{ from?: string; path?: string }>;
}

export interface JobWatch {
  /** False once the job should end before the next item: the person stopped it, or the view it belongs to is gone. */
  go(): boolean;
  /** `share`: how far it is, from 0 to 1, when that is not `finished` of the total; `total`: a total found out on the way. */
  progress(finished: number, share?: number, total?: number): void;
  /** Said right after each item that changed place, so the view can follow it. `to` is null when it went to Trash. */
  moved(from: string, to: string | null): void;
  /** Words for why an item must be left alone right now (unsaved edits begun while the job ran), or nothing. */
  hold?(path: string): string | undefined;
  words(error: unknown): string;
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const text = (value: unknown): value is string => typeof value === "string" && !!value;

/** Do `kind` to each item in turn. A step that fails, or whose answer does not name the item, is kept as failed and the rest go on. */
export async function runJob(kind: JobKind, items: readonly JobItem[], folder: string | undefined, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind, total: items.length, done: [], failed: [], stopped: false, ...(folder === undefined ? {} : { folder }) };
  for (const [index, item] of items.entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(index);
    const from = item.path;
    try {
      const held = watch.hold?.(from);
      if (held) throw new Error(held);
      if (kind === "trash") {
        const out = await steps.trash(from);
        if (out?.item?.from !== from || !text(out.item.id)) throw new Error("Files could not confirm the move to Trash. Open Trash to check.");
        result.done.push({ from, to: "", trashId: out.item.id });
        watch.moved(from, null);
        continue;
      }
      const out: { from?: string; path?: string; skipped?: number; trackingIncomplete?: true; undo?: Parameters<typeof asMade>[0] } = kind === "move" ? await steps.move(from, item.to ?? folder ?? "")
        : kind === "copy" ? await steps.copy(from, folder) : await steps.rename(from, item.name ?? leaf(from));
      if (out?.from !== from || !text(out.path) || out.path === from) throw new Error("Files could not confirm this. Check the folder before trying again.");
      const as = kind === "copy" ? asMade(out.undo) : undefined;
      result.done.push({ from, to: out.path, ...(as ? { as } : {}), ...(out.skipped ? { skipped: out.skipped } : {}), ...(out.trackingIncomplete ? { trackingIncomplete: true } : {}) });
      if (kind !== "copy") watch.moved(from, out.path);
    } catch (error) { result.failed.push({ path: from, why: watch.words(error) }); }
  }
  watch.progress(result.done.length + result.failed.length);
  return result;
}

/** Take a finished job back, newest first. `failed` names the items that stayed where the job put them, and why. */
export async function undoJob(job: JobResult, steps: JobSteps, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: job.kind, total: job.done.length, done: [], failed: [], stopped: false, undo: true }, back = new Set<Done>();
  for (const [index, item] of [...job.done].reverse().entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(index);
    const at = item.to || item.from;
    try {
      const held = watch.hold?.(at);
      if (held) throw new Error(held);
      if (job.kind === "copy") {
        const out = await steps.trash(item.to, item.as);
        if (out?.item?.from !== item.to || !text(out.item.id)) throw new Error("Files could not confirm the move to Trash. Open Trash to check.");
        watch.moved(item.to, null);
        result.done.push({ from: item.to, to: "", trashId: out.item.id });
        back.add(item);
        continue;
      }
      if (job.kind === "trash") {
        const out = await steps.restore(item.trashId ?? "");
        if (!text(out?.path) || out.from !== item.from) throw new Error("Files could not confirm this was put back. Open Trash to check.");
        result.done.push({ from: item.from, to: out.path });
        back.add(item);
        continue;
      }
      let now = item.to;
      if (job.kind === "move") {
        const out = await steps.move(now, parentPath(item.from));
        if (out?.from !== now || !text(out.path)) throw new Error("Files could not confirm this move. Check both folders.");
        now = out.path;
      }
      // A clash gave it a number on the way there (or back): give it its own name again when that is free.
      if (now !== item.from) {
        try {
          const out = await steps.rename(now, leaf(item.from));
          if (out?.from !== now || !text(out.path)) throw new Error("Files could not confirm this rename. Check the folder.");
          now = out.path;
        } catch (error) { if (job.kind === "rename") throw error; }
      }
      // Once, where it ended: the view does not look for the name it had for a moment.
      if (now !== item.to) watch.moved(item.to, now);
      result.done.push({ from: item.from, to: now });
      back.add(item);
    } catch (error) { result.failed.push({ path: at, why: watch.words(error) }); }
  }
  watch.progress(result.done.length + result.failed.length);
  const rest = job.done.filter((item) => !back.has(item));
  return rest.length ? { ...result, rest } : result;
}

export const countItems = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
const place = (folder: string | undefined) => folder ? `“${leaf(folder)}”` : "the workspace folder";

/** What the job is doing now: "Moving 3 of 12". */
export function progressWords(kind: JobKind, undo: boolean, finished: number, total: number, doing?: string): string {
  const verb = doing ?? (undo ? "Putting back" : kind === "move" ? "Moving" : kind === "copy" ? "Copying" : kind === "rename" ? "Renaming" : "Moving to Trash");
  if (!total) return verb;
  return `${verb} ${Math.min(finished + 1, total)} of ${total}`;
}

/** The one line a finished job ends with, honest about what worked and what did not. */
export function resultWords(job: JobResult): string {
  if (job.said) return job.said;
  const did = job.done.length, all = did === job.total, some = all ? countItems(did) : `${did} of ${countItems(job.total)}`;
  const said: string[] = [];
  if (job.undo) said.push(did ? job.kind === "copy" ? `Moved ${all ? did === 1 ? "the copy" : `the ${did} copies` : `${did} of ${job.total} copies`} to Trash.` : `Put back ${some}.` : "Nothing was put back.");
  else if (!did) said.push(job.kind === "copy" ? "Nothing was copied." : job.kind === "rename" ? "Nothing was renamed." : "Nothing was moved.");
  else if (job.ready) said.push(`Made ${did === 1 ? all ? "a copy" : "1 copy" : `${did} copies`}${did === 1 && all ? `, “${leaf(job.done[0]?.to ?? "")}”` : ` in “${leaf(job.ready.show)}”`}.`);
  else if (job.made) { const n = new Set(job.done.map((d) => parentPath(d.to))).size; said.push(`Moved ${some} into ${n} ${n === 1 ? "folder" : "folders"}.`); }
  else if (job.kind === "move") said.push(`Moved ${some} to ${place(job.folder)}.`);
  else if (job.kind === "copy") said.push(`Copied ${some} to ${place(job.folder)}.`);
  else if (job.kind === "rename") said.push(`Renamed ${some}.`);
  else said.push(`Moved ${some} to Trash.`);
  // A tidy takes its empty folders away itself; the folder of some copies goes to Trash with them.
  if (job.cleared && job.kind === "copy") said.push("The folder made for them went to Trash.");
  else if (job.cleared) said.push(job.cleared === 1 ? "The empty folder made for them is gone." : `The ${job.cleared} empty folders made for them are gone.`);
  if (job.kept) said.push(job.kept === 1 ? "1 folder stays, because it is not empty." : `${job.kept} folders stay, because they are not empty.`);
  if (job.ready && did) said.push(`${roughly(job.ready.before)} became ${roughly(job.ready.after)}.`);
  if (job.stopped) said.push(did ? "Stopped before the rest." : "Stopped before the first item.");
  const renamed = job.ready ? 0 : job.undo ? job.done.filter((d) => d.to && leaf(d.to) !== leaf(d.from) && job.kind !== "copy").length
    : job.kind === "move" ? job.done.filter((d) => leaf(d.to) !== leaf(d.from)).length : job.kind === "copy" ? job.done.filter((d) => leaf(d.to) !== leaf(d.from)).length : 0;
  if (renamed) said.push(`${renamed === 1 ? "1 has a number in its name, because the name was" : `${renamed} have a number in their names, because the names were`} taken.`);
  const skipped = job.done.reduce((n, d) => n + (d.skipped ?? 0), 0);
  if (skipped) said.push(`${skipped === 1 ? "1 protected item was" : `${skipped} protected items were`} left out.`);
  if (job.done.some((d) => d.trackingIncomplete)) said.push("Some saved bookmarks, Recent entries, or checkpoints may still use the old place.");
  return said.join(" ");
}

/** The button that takes a job back, or goes on with an Undo that left something. Nothing: there is nothing to take back. */
export const undoLabel = (job: JobResult): string | undefined => job.undo ? job.rest?.length ? job.done.length ? "Undo the rest" : "Try again" : undefined : job.done.length ? "Undo" : undefined;
/** What a press on it would take back. */
export const undoable = (job: JobResult): readonly Done[] => job.undo ? job.rest ?? [] : job.done;

/** Heads the list of what did not work: "2 were not moved". */
export function failedWords(job: JobResult): string {
  if (job.missed) return job.missed;
  const n = job.failed.length, was = n === 1 ? "was" : "were";
  if (job.undo) return `${n} ${n === 1 ? "stays as it is" : "stay as they are"}`;
  return `${n} ${was} not ${job.kind === "copy" ? "copied" : job.kind === "rename" ? "renamed" : "moved"}`;
}
