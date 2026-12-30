// Folder layouts (Labs): makes what the plan shows, folders first. Nothing is ever replaced: what has a name by then is left alone. One
// that cannot be made is told with its reason and the rest go on. Then the one Undo. Pure but for its steps.
import { contentHash, MAX_COPY_ITEMS } from "../core";
import type { Done, Failed, JobResult, JobWatch } from "../pick/job";
import { parentPath } from "../policy";
import { fill, type Blank } from "./blanks";
import { amount, type Body, type Row } from "./model";

export interface MakeSteps {
  /** Makes one folder. False when a folder has the name. */
  folder(path: string): Promise<boolean>;
  /** Fails, and writes nothing, when the name is taken. */
  create(path: string, bytes: Uint8Array): Promise<void>;
  /** What stands there now. */
  kind(path: string): Promise<string | undefined>;
  words(error: unknown): string;
}
export interface Made { done: Done[]; failed: Failed[]; folders: number; files: number; /** There already, and left alone. */ already: number; stopped: boolean }

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A starter file's bytes with the blanks inside it filled in. One left empty says its own name, “[Client]”, so that it is seen. */
export function bytesFor(body: Body, value: (blank: string) => string, blanks: readonly Blank[]): Uint8Array {
  if ("base64" in body) { const bin = atob(body.base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  return new TextEncoder().encode(fill(body.text, (id) => value(id).trim() || `[${blanks.find((b) => b.id === id)?.name ?? ""}]`));
}

/** `rows` are all of the plan's; `bytes` was read for every file before the first folder is made. */
export async function make(rows: readonly Row[], bytes: ReadonlyMap<string, Uint8Array>, steps: MakeSteps, watch: Pick<JobWatch, "go" | "progress">): Promise<Made> {
  const out: Made = { done: [], failed: [], folders: 0, files: 0, already: 0, stopped: false };
  const mine = new Set<string>(), shut = new Set<string>(), todo = rows.filter((row) => !row.off && row.state === "new");
  out.already = rows.filter((row) => !row.off && row.state === "here").length;
  for (const [index, row] of todo.entries()) {
    if (!watch.go()) { out.stopped = true; break; }
    watch.progress(index);
    const inside = parentPath(row.path);
    if (shut.has(inside)) { shut.add(row.path); continue; }
    try {
      if (row.kind === "dir") {
        if (await steps.folder(row.path)) out.folders++;
        // Made by someone else since the plan was drawn: it is used as it is.
        else if (await steps.kind(row.path) === "dir") { out.already++; continue; }
        else throw new Error("Something else has this name now.");
      } else {
        const data = bytes.get(row.key);
        if (!data) throw new Error("Its contents are no longer kept.");
        try { await steps.create(row.path, data); }
        catch (error) { if (await steps.kind(row.path).catch(() => undefined) === "file") { out.already++; continue; } throw error; }
        out.files++;
      }
      mine.add(row.path);
      // Undo takes the outermost new items; what is in them goes along.
      if (!mine.has(inside)) out.done.push({ from: row.path, to: row.path });
    } catch (error) { if (row.kind === "dir") shut.add(row.path); out.failed.push({ path: row.path, why: `${steps.words(error)}${row.kind === "dir" ? " What goes in it was not made either." : ""}` }); }
  }
  watch.progress(todo.length);
  return out;
}

/** The line it ends with. `into` is the folder that holds it all. */
export function madeWords(made: Made, planned: number, into: string, own: boolean): string {
  const { folders, files } = made, did = folders + files, name = into ? `“${leaf(into)}”` : "the workspace folder", said: string[] = [];
  if (!did) said.push("Nothing was made.");
  else if (own && did === planned) said.push(did === 1 ? `Made ${name}.` : `Made ${name} with ${amount(folders - 1, files)}.`);
  else said.push(did < planned && (made.failed.length || made.stopped) ? `Made ${amount(folders, files)} of ${planned} items in ${name}.` : `Added ${amount(folders, files)} to ${name}.`);
  if (made.stopped) said.push(did ? "Stopped before the rest." : "Stopped before the first item.");
  if (made.already) said.push(made.already === 1 ? "1 was already here and was left alone." : `${made.already} were already here and were left alone.`);
  return said.join(" ");
}

export interface StateSteps { stat(path: string): Promise<{ exists?: boolean; kind?: string; size?: number; mtime?: number | null }>; list(path: string): Promise<{ name: string; kind: string; size: number; mtime?: number | null }[]> }
/** What an item is like now, the same short text files.trash.v1 makes of it (worker.ts, `expectedState`). */
export async function stateOf(path: string, steps: StateSteps): Promise<string | undefined> {
  const top = await steps.stat(path);
  const seen = [`${top.kind}:${top.kind === "file" ? `${top.size}:${top.mtime}` : ""}`], todo = top.kind === "dir" ? [""] : [];
  for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
    for (const entry of await steps.list(dir ? `${path}/${dir}` : path)) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (seen.length > MAX_COPY_ITEMS * 2) return undefined;
      seen.push(`${rel}:${entry.kind}:${entry.kind === "file" ? `${entry.size}:${entry.mtime}` : ""}`);
      if (entry.kind === "dir") todo.push(rel);
    }
  }
  return contentHash(seen.sort().join("\n"));
}

/** The list says the name before the reason already. */
const withoutName = (why: string, name: string) => why.startsWith(`“${name}” `) ? why.slice(name.length + 3).replace(/^\p{Ll}/u, (first) => first.toUpperCase()) : why;

const CHANGED = /changed since/i;
/** Take it back: each outermost item to Trash, only while nothing in it changed since. */
export async function takeBack(job: JobResult, states: ReadonlyMap<string, string>, trash: (path: string, state: string) => Promise<{ item?: { id?: string; from?: string } }>, watch: JobWatch): Promise<JobResult> {
  const out: JobResult = { kind: job.kind, total: job.done.length, done: [], failed: [], stopped: false, undo: true };
  for (const [index, item] of [...job.done].reverse().entries()) {
    if (!watch.go()) { out.stopped = true; break; }
    watch.progress(index);
    try {
      const held = watch.hold?.(item.to), state = states.get(item.to);
      if (held) throw new Error(held);
      if (!state) throw new Error("Files could not check whether it changed since, so it was left as it is.");
      const reply = await trash(item.to, state);
      if (reply?.item?.from !== item.to || !reply.item.id) throw new Error("Files could not confirm the move to Trash. Open Trash to check.");
      watch.moved(item.to, null);
      out.done.push({ from: item.to, to: "", trashId: reply.item.id });
    } catch (error) { out.failed.push({ path: item.to, why: withoutName(watch.words(error), leaf(item.to)) }); }
  }
  watch.progress(job.done.length);
  const n = out.done.length, left = out.failed.length;
  out.said = !n ? "Nothing was taken back." : left || out.stopped ? `Moved ${n} of ${out.total} to Trash.` : "Undone. What was made is in Trash.";
  if (left) out.missed = left === 1 ? "1 stays as it is" : `${left} stay as they are`;
  // Another go is for what was not tried, or could not be reached. What someone has changed stays.
  const over = new Set([...out.done.map((item) => item.from), ...out.failed.filter((item) => CHANGED.test(item.why)).map((item) => item.path)]), rest = job.done.filter((item) => !over.has(item.to));
  return rest.length ? { ...out, rest } : out;
}
