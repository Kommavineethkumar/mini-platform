// `editor.code.map.v1`: Canvas asks what a map that was drawn from the Editor (Labs, `labsCodeMap`) would hold now. Reads files, changes
// nothing, keeps nothing. It answers what `editor.code.look.v1` answers: the person and Mini's own apps acting for them, never an agent
// run or a guest, and files as they are saved.
import type { WorkerCtx } from "@mini/sdk/worker";
import { IGNORE_DIRS, looksBinary, toHostPath } from "../paths";
import { circles, said } from "./draw";
import { gather } from "./gather";
import { type Ask, MAX_CARDS } from "./model";

export interface MapFile { path: string; names: string; uses: string[] }
export interface MapNow { files: MapFile[]; /** Of the paths that were asked about, those that are no file any more. */ gone: string[]; circles: number; /** False: not every file was read, so what is missing may be there. */ whole: boolean }
const MOST = 8_000, DEEP = 10, AT_ONCE = 8, MAX_KNOWN = 200;
const refuse = (message: string, code: string) => Object.assign(new Error(message), { code });
const mine = (ctx: WorkerCtx): boolean => ctx.actor?.kind === "user" || (ctx.actor?.kind === "app" && ctx.actor.appId.startsWith("dev.mini.") && !ctx.task);
const isPath = (v: unknown): v is string => typeof v === "string" && v.length <= 1024 && !v.startsWith("/") && !v.split(/[\\/]/).includes("..");

async function listed(ctx: WorkerCtx): Promise<{ files: string[]; whole: boolean }> {
  const files: string[] = [], queue: [string, number][] = [["", 0]];
  while (queue.length) {
    const some = queue.splice(0, AT_ONCE);
    const read = await Promise.all(some.map(async ([dir]) => { try { return (await ctx.cap<{ entries?: { name: string; kind: string }[] }>("host.fs", "list", { path: toHostPath(dir) }))?.entries ?? []; } catch (e) { if (!dir) throw e; return []; } }));
    for (const [k, [dir, deep]] of some.entries()) for (const e of read[k] ?? []) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (files.length >= MOST) return { files: files.sort(), whole: false };
      if (e.kind === "dir") { if (!IGNORE_DIRS.has(e.name) && deep < DEEP) queue.push([path, deep + 1]); } else if (e.kind === "file") files.push(path);
    }
  }
  return { files: files.sort(), whole: true };
}

export async function mapNow(input: unknown, ctx: WorkerCtx): Promise<MapNow> {
  if (!mine(ctx)) throw refuse("Only you can ask how the code on your canvas stands now. An agent reads a file itself.", "forbidden");
  const { kind, path, known } = (input ?? {}) as Record<string, unknown>;
  if ((kind !== "file" && kind !== "folder") || !isPath(path) || (kind === "file" && !path) || !Array.isArray(known) || known.length > MAX_KNOWN || !known.every(isPath)) throw refuse('"kind" is file or folder, "path" and "known" name files of the workspace folder', "invalid_input");
  const ask: Ask = { kind, path }, { files, whole } = await listed(ctx), has = new Set(files);
  const read = async (p: string): Promise<string | null> => { try { const t = (await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(p) }))?.content; return typeof t === "string" && !looksBinary(t) ? t : null; } catch { return null; } };
  const got = await gather(ask, { files, read, now: () => Date.now(), wanted: () => true }), list = got?.files ?? [];
  // Past what one drawing holds there is no map to bring up to date: the Editor would draw folders.
  if (list.length > MAX_CARDS * 2) throw refuse("There are too many files for this map now. Draw it again from the Editor.", "conflict");
  const at = new Map(list.map((f, i) => [f.path, i])), edges = list.flatMap((f, i) => f.uses.flatMap((u): [number, number][] => { const j = at.get(u); return j === undefined ? [] : [[i, j]]; }));
  return { files: list.map((f) => ({ path: f.path, names: said(f.names), uses: f.uses.filter((u) => at.has(u)) })), gone: known.filter((p) => !has.has(p)), circles: circles(list.length, edges).length, whole: whole && !got?.note };
}
