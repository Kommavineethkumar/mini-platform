// `editor.code.look.v1`: Notes asks how the code kept in a note reads now (Labs, `labsCodeNotes`). Reads files, changes nothing.
//
// What it answers is a file's own words, so it answers only the person and Mini's own apps acting for them: an agent run has
// `editor.read.v1`, under the person's rules. A file that may hold passwords is as if it were not there.
import type { WorkerCtx } from "@mini/sdk/worker";
import { maySecret } from "../gitchanges/secrets";
import { actionPath } from "../openPath";
import { MAX_OPEN_BYTES, looksBinary, toHostPath } from "../paths";
import { fileLines, findCode, type FileLines, type Found } from "./find";

export interface LookItem { path: string; line: number; to: number; text: string }
/** `nofile`: no such file. `unread`: it is there and could not be read as text just now, so nothing can be said of the code. */
export type Looked = Found | { state: "nofile" } | { state: "unread" };

export const MAX_ITEMS = 20;
const MAX_TEXT = 200_000, MAX_LINES_APART = 2_000;
export const ONLY_YOU = "Only you can ask how the code in your notes reads now. An agent reads a file itself.";

const refuse = (message: string, code: string) => Object.assign(new Error(message), { code });
const mine = (ctx: WorkerCtx): boolean => ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId.startsWith("dev.mini.") && !ctx.task);

/** The items as asked, or `invalid_input` naming what is wrong. */
function itemsOf(input: unknown): LookItem[] {
  const list = (input as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(list) || list.length > MAX_ITEMS) throw refuse(`"items" must be a list of at most ${MAX_ITEMS} pieces of code`, "invalid_input");
  return list.map((raw: unknown) => {
    const { path, line, to, text } = (raw ?? {}) as Record<string, unknown>;
    if (typeof path !== "string" || typeof text !== "string" || text.length > MAX_TEXT) throw refuse(`Each item needs its "path" and its "text", of at most ${MAX_TEXT} characters`, "invalid_input");
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(to) || (line as number) < 1 || (to as number) < (line as number) || (to as number) - (line as number) > MAX_LINES_APART) throw refuse('"line" and "to" must be whole numbers from 1, in order', "invalid_input");
    return { path, line: line as number, to: to as number, text };
  });
}

/** The file as it is on disk, or why there is nothing to look in. */
async function read(ctx: WorkerCtx, path: string): Promise<FileLines | { state: "nofile" | "unread" }> {
  let rel: string;
  // A path that leads out of the workspace folder names no file here.
  try { rel = await actionPath(path, (p) => ctx.cap("host.fs", "stat", { path: p })); } catch { return { state: "nofile" }; }
  if (!rel || maySecret(rel)) return { state: "nofile" };
  try {
    const st = await ctx.cap<{ exists?: boolean; kind?: string; size?: number } | null>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.exists === false || st?.kind === "dir") return { state: "nofile" };
    if (typeof st?.size === "number" && st.size > MAX_OPEN_BYTES) return { state: "unread" };
    const text = (await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(rel) }))?.content;
    return typeof text === "string" && !looksBinary(text) ? fileLines(rel, text) : { state: "unread" };
  } catch (e) { return { state: (e as { code?: unknown })?.code === "not_found" ? "nofile" : "unread" }; }
}

export async function lookAtCode(input: unknown, ctx: WorkerCtx): Promise<{ items: Looked[] }> {
  if (!mine(ctx)) throw refuse(ONLY_YOU, "forbidden");
  const items = itemsOf(input), out: Looked[] = [];
  // One file at a time, read once whatever is kept from it: twenty large ones are never held together.
  for (const path of new Set(items.map((i) => i.path))) {
    const file = await read(ctx, path);
    items.forEach((item, n) => { if (item.path === path) out[n] = "state" in file ? { ...file } : findCode(file, item); });
  }
  return { items: out };
}
