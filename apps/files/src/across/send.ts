// The sending side of "Copy to another workspace…" (Labs): reads each file here, a piece at a time, and hands it to Files' own action in
// the other workspace (receive.ts). Nothing here changes. Pure but for the steps it is handed.
import type { Context } from "@mini/types";
import { toBase64 } from "../add/addFiles";
import type { JobResult, JobWatch } from "../pick/job";
import { type AcrossPlan, leaf } from "./plan";
import { type Arrived, type ArriveInput, type ArriveOutput, type ArrivePart, MOST_PARTS, PIECE_BYTES } from "./receive";

export interface AcrossSteps {
  /** Up to `length` bytes of a file here, and how large the file is now. */
  read(path: string, offset: number, length: number): Promise<{ bytes: Uint8Array; size: number }>;
  /** Files' action in the other workspace. */
  arrive(input: ArriveInput): Promise<ArriveOutput>;
  /** Move one copy there to that workspace's Trash, only while nothing in it changed. */
  trash(path: string, state: string | undefined): Promise<{ item?: { from?: string } }>;
}
export interface Sent { result: JobResult; made: Arrived[] }

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
/** The first three by name, and how many more. */
function named(names: readonly string[]): string {
  const shown = names.slice(0, 3).map((n) => `“${n}”`), more = names.length - shown.length;
  const last = more ? `${more} more` : shown.length > 1 ? shown.pop() : undefined;
  return last ? `${shown.join(", ")} and ${last}` : shown.join("");
}

/** `from` is the workspace this is, `where` the other one's name. */
export async function sendAcross(plan: AcrossPlan, from: Context, where: string, steps: AcrossSteps, watch: JobWatch): Promise<Sent> {
  let id: string | undefined, parts: ArrivePart[] = [], held = 0, sent = 0, over = "", stopped = false;
  /** Source paths: all that went whole, and what did not with why. */
  const whole: string[] = [], failed = new Map<string, string>(), sources = new Map<string, string>();
  const key = (item: number, path: string) => `${item}:${path}`;
  const flush = async (end = false): Promise<ArriveOutput | undefined> => {
    if (!parts.length && !end) return undefined;
    const now = parts;
    parts = []; held = 0;
    let out: ArriveOutput;
    try { out = await steps.arrive({ ...(id ? { id } : { from }), parts: now, ...(end ? { end } : {}) }); }
    catch (error) { over = watch.words(error); throw error; } // not one file but the whole copy: the workspace is gone, or may not be written in
    id = out.id;
    for (const m of out.missed) { const source = sources.get(key(m.item, m.path)); if (source !== undefined && !failed.has(source)) failed.set(source, m.why); }
    return out;
  };
  const push = async (part: ArrivePart, bytes = 0) => {
    if (parts.length >= MOST_PARTS || held + bytes > PIECE_BYTES) await flush();
    parts.push(part); held += bytes;
  };
  const sendFile = async (item: number, f: AcrossPlan["items"][number]["files"][number]) => {
    let at = 0;
    try {
      do {
        const got = await steps.read(f.path, at, Math.min(PIECE_BYTES, Math.max(1, f.size - at)));
        if (got.size !== f.size || (f.size > at && !got.bytes.length)) throw new Error("It changed while it was being copied. Try again.");
        if (!watch.go()) { stopped = true; break; }
        const begun = at > 0;
        at += got.bytes.length; sent += got.bytes.length;
        const more = at < f.size;
        await push({ item, path: f.rel, data: toBase64(got.bytes.slice().buffer), ...(more ? { more } : {}) }, got.bytes.length);
        // A large file goes piece by piece: what the other side says of one is known before the next is read.
        if (more || begun) await flush();
        watch.progress(whole.length + failed.size, plan.bytes ? sent / plan.bytes : undefined);
        if (!more) { whole.push(f.path); return; }
      } while (!failed.has(f.path));
    } catch (error) {
      if (over) throw error;
      failed.set(f.path, watch.words(error));
    }
    if (at) await push({ item, path: f.rel, drop: true });
  };
  let made: Arrived[] = [];
  try {
    for (const [item, x] of plan.items.entries()) {
      if (stopped || !watch.go()) { stopped = true; break; }
      sources.set(key(item, x.name), x.path);
      for (const path of x.folders) await push({ item, path, dir: true });
      for (const f of x.files) {
        if (!watch.go()) stopped = true;
        if (stopped) break;
        sources.set(key(item, f.rel), f.path);
        await sendFile(item, f);
      }
    }
    if (id || parts.length) made = (await flush(true))?.made ?? [];
  } catch (error) {
    over ||= watch.words(error);
    // What did arrive can still be taken back when the other side answers once more.
    if (id) made = await steps.arrive({ id, end: true }).then((out) => out.made ?? [], () => []);
  }
  const did = whole.filter((path) => !failed.has(path)).length;
  if (over && !failed.size) for (const x of plan.items) if (!made.some((m) => plan.items[m.item] === x)) failed.set(x.path, over);
  const result: JobResult = {
    kind: "copy", total: plan.items.length, stopped,
    done: made.map((m) => ({ from: plan.items[m.item]?.path ?? "", to: "" })), // `to` is in the other workspace: nothing here may take it for a path of this one
    failed: [...failed].map(([path, why]) => ({ path, why })),
    said: sentWords(plan, where, did, made, stopped, over), missed: `${failed.size} ${failed.size === 1 ? "was" : "were"} not copied`,
  };
  return { made, result };
}

/** The one line it ends with. */
export function sentWords(plan: AcrossPlan, where: string, did: number, made: readonly Arrived[], stopped: boolean, over = ""): string {
  const [only] = plan.items, all = did === plan.files, said: string[] = [];
  if (!made.length) said.push(over || `Nothing was copied to ${where}.`);
  else if (only && plan.items.length === 1 && all) said.push(`Copied “${only.name}” to ${where}.`);
  else said.push(`Copied ${plan.files ? all ? plural(did, "file") : `${did} of ${plural(plan.files, "file")}` : plural(made.length, "folder")} to ${where}.`);
  if (made.length && over) said.push(over);
  if (stopped) said.push(made.length ? "Stopped before the rest." : "Stopped before the first file.");
  const numbered = made.filter((m) => leaf(m.path) !== plan.items[m.item]?.name).map((m) => leaf(m.path));
  if (numbered.length) said.push(`${named(numbered)} ${numbered.length === 1 ? "has a number, because its name was" : "have a number, because their names were"} taken there.`);
  if (made.length && plan.left.length) said.push(`Left here: ${named(plan.left.map((l) => l.name))}.`);
  return said.join(" ");
}

/** Take the copies back: each goes to the other workspace's Trash, unless it changed since. `gone` are the ones that went. */
export async function undoAcross(made: readonly Arrived[], where: string, steps: AcrossSteps, watch: JobWatch): Promise<{ result: JobResult; gone: string[] }> {
  const gone: string[] = [], result: JobResult = { kind: "copy", total: made.length, done: [], failed: [], stopped: false, undo: true };
  for (const m of [...made].reverse()) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(gone.length + result.failed.length);
    try {
      const out = await steps.trash(m.path, m.state);
      if (out?.item?.from !== m.path) throw new Error(`Files could not confirm the move to Trash. Open Trash in ${where} to check.`);
      gone.push(m.path); result.done.push({ from: m.path, to: "" });
    } catch (error) { result.failed.push({ path: m.path, why: watch.words(error) }); }
  }
  const n = gone.length;
  result.said = n ? `Moved ${n === made.length ? n === 1 ? "the copy" : `the ${n} copies` : `${n} of ${made.length} copies`} to Trash in ${where}.` : `The ${made.length === 1 ? "copy is" : "copies are"} still in ${where}.`;
  return { result, gone };
}
