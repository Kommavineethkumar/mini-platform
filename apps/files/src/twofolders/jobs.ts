// Two folders side by side: the work of one job, done one item at a time through Files' own actions, each with the step that takes
// it back. The job itself (its progress, its stop and its one Undo) is Files' own (pick/useJobs.ts).
import { nextFreeName } from "../core";
import { countItems, type JobKind, type JobResult, type JobWatch } from "../pick/job";
import { joinPath, parentPath } from "../policy";
import type { Put, PutAsk, PutBackAsk } from "./actions";
import { fold } from "../tidy/plan";
import { itemsWord, type Step } from "./model";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** What to do with a name that is taken: the person's choice for each one. */
export type Taken = "both" | "replace" | "skip";
export interface Going { path: string; kind: string; size: number; /** Something with this name is there already. */ taken?: Taken }

export interface TwoSteps {
  listAll(path: string): Promise<{ folders: string[]; files: { path: string; size: number }[]; leftOut: number }>;
  list(path: string): Promise<{ entries: { name: string; path: string }[] }>;
  createFolder(path: string): Promise<unknown>;
  put(ask: PutAsk): Promise<Put>;
  unput(ask: PutBackAsk): Promise<unknown>;
  move(path: string, to: string): Promise<{ path: string; from: string }>;
  rename(path: string, name: string): Promise<{ path: string; from: string }>;
  trashItem(path: string, state?: string): Promise<{ item: { id: string; from: string } }>;
  restoreTrash(id: string): Promise<{ path: string }>;
}

type Back = (watch: JobWatch) => Promise<void>;
/** What was done and how each of it is taken back, the first one first. */
export type Trail = { path: string; back: Back }[];
export interface TwoJob { result: JobResult; trail: Trail }

const into = (folder: string) => (folder ? `“${leaf(folder)}”` : "the workspace folder");
const both = (words: (string | false | 0 | undefined)[]) => words.filter(Boolean).join(" ");
const putBackOf = (out: Put): PutBackAsk => ({ path: out.path, state: out.state, ...(out.trashId ? { trashId: out.trashId } : {}), ...(out.made.length ? { made: out.made } : {}) });
class Stopped extends Error {}

/** Copy or move `items` into `folder`. A copied folder is whole or not there at all. */
export async function carry(kind: "copy" | "move", items: readonly Going[], folder: string, api: TwoSteps, watch: JobWatch): Promise<TwoJob> {
  const going = items.filter((item) => item.taken !== "skip"), skipped = items.length - going.length;
  const result: JobResult = { kind, total: going.length, done: [], failed: [], stopped: false, folder }, trail: Trail = [];
  let replaced = 0, numbered = 0, leftOut = 0;
  // How much there is, so a job of one large folder has a bar that moves. A move is one step for each item.
  const lists = new Map<string, Awaited<ReturnType<TwoSteps["listAll"]>>>();
  let bytes = 0, copied = 0;
  if (kind === "copy") for (const item of going) {
    if (!watch.go()) break;
    if (item.kind === "dir") {
      try { const list = await api.listAll(item.path); lists.set(item.path, list); bytes += list.files.reduce((n, f) => n + f.size + 1, 0); } catch { /* said when its turn comes */ }
    } else bytes += item.size + 1;
  }
  const at = (index: number) => watch.progress(index, kind === "copy" && bytes ? Math.min(1, copied / bytes) : undefined);

  /** What an item replaces, by the name it has there: that may differ in capitals or accents, and it gets it back on Undo. */
  const standsAt = async (item: Going) => {
    const name = leaf(item.path), names = (await api.list(folder)).entries.map((e) => e.name);
    return joinPath(folder, names.includes(name) ? name : names.find((n) => fold(n) === fold(name)) ?? name);
  };

  const copyFolder = async (item: Going, index: number, over: string): Promise<{ path: string; back: Back }> => {
    const list = lists.get(item.path) ?? await api.listAll(item.path);
    let to = joinPath(folder, leaf(item.path)), old: string | undefined;
    if (item.taken === "both") to = joinPath(folder, nextFreeName(leaf(item.path), (await api.list(folder)).entries.map((e) => e.name), "dir"));
    if (item.taken === "replace") old = (await api.trashItem(over)).item.id;
    let made = false;
    const clear = async () => { if (made) await api.trashItem(to); if (old) await api.restoreTrash(old); };
    try {
      await api.createFolder(to); made = true;
      for (const sub of list.folders) await api.createFolder(joinPath(to, sub));
      for (const file of list.files) {
        if (!watch.go()) throw new Stopped();
        await api.put({ path: joinPath(item.path, file.path), to: joinPath(to, file.path) }).catch((error) => { throw new Error(`“${file.path}” could not be copied. ${watch.words(error)}`); });
        copied += file.size + 1; at(index);
      }
    } catch (error) {
      try { await clear(); } catch (undone) { throw new Error(`Only part of it was copied, and it could not be cleared away. ${watch.words(undone)}`); }
      throw error;
    }
    leftOut += list.leftOut;
    if (old) replaced++;
    return { path: to, back: async (w) => { await clear(); w.moved(to, null); } };
  };
  const copyFile = async (item: Going, over: string) => {
    const out = await api.put({ path: item.path, to: over, ifTaken: item.taken === "both" ? "number" : item.taken === "replace" ? "replace" : "stop" });
    copied += item.size + 1;
    if (out.trashId) replaced++;
    return { path: out.path, back: async (w: JobWatch) => { await api.unput(putBackOf(out)); if (!out.trashId) w.moved(out.path, null); } };
  };
  const moveOne = async (item: Going, over: string) => {
    const old = item.taken === "replace" ? (await api.trashItem(over)).item.id : undefined;
    let out: { path: string; from: string };
    try { out = await api.move(item.path, folder); }
    catch (error) {
      if (old) await api.restoreTrash(old).catch(() => { throw new Error(`${watch.words(error)} The “${leaf(over)}” that was there is in Trash.`); });
      throw error;
    }
    if (out?.from !== item.path || !out.path) throw new Error("Files could not confirm this. Check both folders before trying again.");
    if (old) replaced++;
    watch.moved(item.path, out.path);
    return { path: out.path, back: async (w: JobWatch) => {
      let now = (await api.move(out.path, parentPath(item.path))).path;
      // A taken name gave it a number: it gets its own back when that is free.
      if (leaf(now) !== leaf(item.path)) now = await api.rename(now, leaf(item.path)).then((r) => r.path, () => now);
      w.moved(out.path, now);
      if (old) await api.restoreTrash(old);
    } };
  };

  for (const [index, item] of going.entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    at(index);
    try {
      const held = watch.hold?.(item.path);
      if (held) throw new Error(held);
      const over = item.taken === "replace" ? await standsAt(item) : joinPath(folder, leaf(item.path));
      if (item.taken === "replace" && item.path.startsWith(`${over}/`)) throw new Error("It is inside the folder it would replace.");
      const one = kind === "move" ? await moveOne(item, over) : item.kind === "dir" ? await copyFolder(item, index, over) : await copyFile(item, over);
      if (fold(leaf(one.path)) !== fold(leaf(item.path))) numbered++;
      result.done.push({ from: item.path, to: one.path });
      trail.push(one);
    } catch (error) {
      if (error instanceof Stopped) { result.stopped = true; break; }
      result.failed.push({ path: item.path, why: watch.words(error) });
    }
  }
  watch.progress(result.done.length + result.failed.length);
  const n = result.done.length, verb = kind === "copy" ? "Copied" : "Moved";
  result.said = both([
    n ? `${verb} ${n === result.total ? countItems(n) : `${n} of ${countItems(result.total)}`} to ${into(folder)}.` : `Nothing was ${verb.toLowerCase()}.`,
    replaced && `${replaced} ${replaced === 1 ? "was replaced; the old one is" : "were replaced; the old ones are"} in Trash.`,
    numbered && `${numbered} ${numbered === 1 ? "has a number in its name" : "have a number in their names"}.`,
    skipped && `${skipped} skipped.`,
    leftOut && `${leftOut === 1 ? "1 item that can't be copied was" : `${leftOut} items that can't be copied were`} left out.`,
    result.stopped && "Stopped before the rest.",
  ]);
  return { result, trail };
}

/** Do the steps of a plan ("Make them match"), each only while its file is as it was when the folders were compared. */
export async function match(steps: readonly Step[], api: TwoSteps, watch: JobWatch): Promise<TwoJob> {
  const kind: JobKind = steps.every((step) => step.kind === "trash") ? "trash" : "copy";
  const result: JobResult = { kind, total: steps.length, done: [], failed: [], stopped: false }, trail: Trail = [];
  const bytes = steps.reduce((n, step) => n + step.size + 1, 0);
  let did = 0, copied = 0, replaced = 0, trashed = 0;
  for (const [index, step] of steps.entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(index, did / bytes);
    try {
      const held = watch.hold?.(step.kind === "trash" ? step.from : step.to);
      if (held) throw new Error(held);
      if (step.kind === "trash") {
        const { item } = await api.trashItem(step.from, step.state);
        watch.moved(step.from, null);
        trail.push({ path: step.from, back: async () => { await api.restoreTrash(item.id); } });
        result.done.push({ from: step.from, to: "", trashId: item.id }); trashed++;
      } else {
        const out = await api.put({ path: step.from, to: step.to, ifTaken: step.replaces ? "replace" : "stop", state: step.state, ...(step.over === undefined ? {} : { over: step.over }) });
        trail.push({ path: out.path, back: async (w) => { await api.unput(putBackOf(out)); if (!out.trashId) w.moved(out.path, null); } });
        result.done.push({ from: step.from, to: out.path }); copied++; if (out.trashId) replaced++;
      }
    } catch (error) { result.failed.push({ path: step.from, why: watch.words(error) }); }
    did += step.size + 1;
  }
  watch.progress(result.done.length + result.failed.length);
  const copies = steps.filter((step) => step.kind === "copy").length;
  result.said = both([
    copied ? `Copied ${copied === copies ? itemsWord(copied) : `${copied} of ${itemsWord(copies)}`}.` : copies > 0 && "Nothing was copied.",
    replaced && `${replaced} ${replaced === 1 ? "was replaced; the old one is" : "were replaced; the old ones are"} in Trash.`,
    trashed && `Moved ${itemsWord(trashed)} to Trash.`,
    result.stopped && "Stopped before the rest.",
  ]);
  result.missed = `${result.failed.length} ${result.failed.length === 1 ? "was" : "were"} left as ${result.failed.length === 1 ? "it is" : "they are"}`;
  return { result, trail };
}

/** One Undo for the whole job, the last thing first. What can't be taken back is named, and stays in `trail` for another go. */
export async function takeBack(job: JobResult, trail: Trail, watch: JobWatch): Promise<JobResult> {
  const result: JobResult = { kind: job.kind, total: trail.length, done: [], failed: [], stopped: false, undo: true };
  for (const [index, step] of [...trail].reverse().entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(index);
    try {
      const held = watch.hold?.(step.path);
      if (held) throw new Error(held);
      await step.back(watch);
      result.done.push({ from: step.path, to: "" });
      trail.splice(trail.indexOf(step), 1);
    } catch (error) {
      const why = watch.words(error);
      result.failed.push({ path: step.path, why });
      if (/changed since/i.test(why)) trail.splice(trail.indexOf(step), 1); // the person's now: nothing more to try
    }
  }
  watch.progress(result.done.length + result.failed.length);
  const n = result.done.length;
  result.said = both([
    n === result.total ? "Undone. Both folders are as they were." : n ? `Undid ${n} of ${itemsWord(result.total)}.` : "Nothing was undone.",
    job.kind !== "move" && n > 0 && job.done.some((d) => d.to) && "The copies are in Trash.",
    result.stopped && "Stopped before the rest.",
  ]);
  return trail.length ? { ...result, rest: trail.map((step) => job.done.find((d) => (d.to || d.from) === step.path) ?? { from: step.path, to: step.path }) } : result;
}
