// files.arrive.v1: the receiving side of "Copy to another workspace…" (Labs; docs/design/copy-to-workspace.md). Files' own view, in the
// workspace the files come from, calls this in the workspace they go to, after the person pressed "Copy here" in Mini's window.
//
// One copy is several calls under one id. A call carries many small files or a piece of a large one, so a folder of notes is one line in
// Activity and not a hundred. It only ever makes new things: a taken name gets a number, and what is made is answered at the end with how
// each looked, so the Undo takes away only what nobody changed since. The place a copy came from is said on the first call, and held to
// the same rule as the shell's (`mayCopyTo`): an organisation's files stay in its workspaces.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Context } from "@mini/types";
import { mayCopyTo } from "@mini/types/placeCopy";
import { nextFreeName } from "../core";
import { bytesOf, firstBytes } from "../pictures/keep";
import { joinPath, parentPath, requireLeafName } from "../policy";
import { MOST } from "./plan";

export const ARRIVE_PREFIX = "files:arrive:";
/** What one call carries at most, before base64. */
export const PIECE_BYTES = 3 * 1024 * 1024;
export const MOST_PARTS = 60;
const FORGET_MS = 24 * 60 * 60 * 1000;
const FILES = "dev.mini.files";
const ID = /^arrive_[0-9a-f-]{36}$/;

/** A folder to make, a whole file, or a piece of one. `item`: which picked thing it is of; `path` starts with that thing's own name. */
export interface ArrivePart { item: number; path: string; dir?: boolean; data?: string; /** More of this file follows. */ more?: boolean; /** Forget the file begun. */ drop?: boolean }
export interface ArriveInput { id?: string; from?: Context; parts?: ArrivePart[]; /** That was all. */ end?: boolean }
export interface Arrived { item: number; path: string; kind: "file" | "dir"; state?: string }
export interface ArriveOutput { id: string; missed: { item: number; path: string; why: string }[]; made?: Arrived[] }
export type ArriveActions = { "files.arrive.v1": { input: ArriveInput; output: ArriveOutput } };

interface Record_ { id: string; at: number; files: number; folders: number; bytes: number; tops: { item: number; name: string; path: string; kind: "file" | "dir" }[]; open?: { item: number; path: string; part: string; bytes: number } }

export interface ArriveHost {
  stat(ctx: WorkerCtx, path: string): Promise<{ exists?: boolean; kind?: string }>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string }[]>;
  state(ctx: WorkerCtx, path: string): Promise<string | undefined>;
  hostPath(path: string): string;
  outsideTrash(input: unknown): string;
  kv: {
    get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
    set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
    remove(ctx: WorkerCtx, key: string): Promise<unknown>;
    keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
  };
}

const coded = (code: "not_found" | "invalid_input" | "conflict" | "forbidden", message: string) => Object.assign(new Error(message), { code });
const words = (e: unknown) => { const m = (e as { message?: unknown } | null)?.message; return typeof m === "string" && m ? m : "It could not be written."; };

export function arriveActions(host: ArriveHost) {
  const remove = (ctx: WorkerCtx, path: string) => ctx.cap("host.fs", "remove", { path: host.hostPath(path) }).catch(() => undefined);
  const begin = async (ctx: WorkerCtx, from: Context | undefined): Promise<Record_> => {
    const may = mayCopyTo(from, ctx.context);
    if (may === "same") throw coded("invalid_input", "This is the workspace the files are in already.");
    if (may !== "yes") throw coded("forbidden", "The files of an organisation stay in its workspaces.");
    await host.list(ctx, ""); // a workspace with no folder says so before anything is kept
    // A copy that broke off a day ago or more: its unfinished file goes.
    for (const key of await host.kv.keys(ctx, ARRIVE_PREFIX)) {
      const old = await host.kv.get<Record_>(ctx, key);
      if (old && Date.now() - old.at < FORGET_MS) continue;
      if (old?.open) await remove(ctx, old.open.part);
      await host.kv.remove(ctx, key);
    }
    return { id: `arrive_${crypto.randomUUID()}`, at: Date.now(), files: 0, folders: 0, bytes: 0, tops: [] };
  };
  /** Make something under a free name beside what is there: `make` never replaces, so a lost race means the next name. */
  const free = async (ctx: WorkerCtx, folder: string, name: string, kind: "file" | "dir", make: (path: string) => Promise<unknown>): Promise<string> => {
    for (let attempt = 0; ; attempt++) {
      const path = host.outsideTrash(joinPath(folder, nextFreeName(name, (await host.list(ctx, folder)).map((e) => e.name), kind)));
      try { await make(path); return path; }
      catch (error) { if (attempt >= 4 || !(await host.stat(ctx, path)).exists) throw error; }
    }
  };
  const put = async (ctx: WorkerCtx, r: Record_, p: ArrivePart): Promise<void> => {
    if (!Number.isInteger(p?.item) || p.item < 0 || p.item >= MOST.files + MOST.folders || typeof p.path !== "string") throw coded("invalid_input", "This file is not known.");
    const segments = p.path.split("/").map(requireLeafName);
    if (segments.join("/") !== p.path) throw coded("invalid_input", "Files cannot use a name that starts or ends with a space.");
    host.outsideTrash(p.path); // a password or key stays closed here too, whatever the other side said
    const top = r.tops.find((t) => t.item === p.item), inside = segments.length > 1;
    const going = r.open && r.open.item === p.item && r.open.path === p.path ? r.open : undefined;
    if (r.open && !going) { await remove(ctx, r.open.part); r.open = undefined; }
    if (p.drop) { if (going) { await remove(ctx, going.part); r.open = undefined; } return; }
    if (inside ? top?.kind !== "dir" || top.name !== segments[0] : !!top) throw coded("invalid_input", "This file is not known.");
    const here = inside && top ? `${top.path}/${segments.slice(1).join("/")}` : p.path;
    if (p.dir) {
      if (r.folders >= MOST.folders) throw coded("invalid_input", `One copy holds at most ${MOST.folders} folders.`);
      if (inside) await ctx.cap("host.fs", "mkdir", { path: host.hostPath(host.outsideTrash(here)), recursive: true });
      else r.tops.push({ item: p.item, name: p.path, kind: "dir", path: await free(ctx, "", p.path, "dir", async (path) => {
        if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(path), recursive: false }))?.created === false) throw coded("conflict", "That name was taken a moment ago. Try again.");
      }) });
      r.folders++;
      return;
    }
    const data = p.data;
    if (typeof data !== "string" || (data && (data.length % 4 || !firstBytes(data, 3)))) throw coded("invalid_input", "It arrived damaged, so it was not copied.");
    const bytes = bytesOf(data), whole = (going?.bytes ?? 0) + bytes;
    if (whole > MOST.fileBytes || r.bytes + bytes > MOST.bytes || (!going && r.files >= MOST.files)) throw coded("invalid_input", "That is more than Files copies to another workspace at once.");
    r.bytes += bytes;
    const folder = inside ? parentPath(here) : "", name = segments.at(-1) ?? "";
    const write = (path: string) => ctx.cap("host.fs", "create", { path: host.hostPath(path), content: data, encoding: "base64" });
    if (p.more || going) {
      const part = going?.part ?? joinPath(folder, `.arriving-${crypto.randomUUID()}`);
      if (!going) { await write(part); r.open = { item: p.item, path: p.path, part, bytes: whole }; }
      else { if (data) await ctx.cap("host.fs", "write", { path: host.hostPath(part), content: data, encoding: "base64", append: true }); going.bytes = whole; }
      if (p.more) return;
      const path = await free(ctx, folder, name, "file", (to) => ctx.cap("host.fs", "rename", { path: host.hostPath(part), to: host.hostPath(to) }));
      r.open = undefined;
      if (!inside) r.tops.push({ item: p.item, name, path, kind: "file" });
    } else {
      const path = await free(ctx, folder, name, "file", write);
      if (!inside) r.tops.push({ item: p.item, name, path, kind: "file" });
    }
    r.files++;
  };

  return {
    async "files.arrive.v1"(input: ArriveInput, ctx: WorkerCtx): Promise<ArriveOutput> {
      const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
      if (actor?.kind !== "app" || actor.appId !== FILES || ctx.task) throw coded("forbidden", "Only Files can do this, when a person copies files to another workspace.");
      const parts: unknown = input?.parts ?? [];
      if (!Array.isArray(parts) || parts.length > MOST_PARTS) throw coded("invalid_input", `One call carries at most ${MOST_PARTS} files.`);
      if ((parts as ArrivePart[]).reduce((n, p) => n + (typeof p?.data === "string" ? bytesOf(p.data) : 0), 0) > PIECE_BYTES) throw coded("invalid_input", "That is more than fits in one call.");
      if (input?.id !== undefined && (typeof input.id !== "string" || !ID.test(input.id))) throw coded("invalid_input", "This copy is not known.");
      const r = input?.id ? await host.kv.get<Record_>(ctx, ARRIVE_PREFIX + input.id) : await begin(ctx, input?.from);
      if (!r) throw coded("not_found", "This copy is over.");
      const key = ARRIVE_PREFIX + r.id, missed: ArriveOutput["missed"] = [];
      for (const p of parts as ArrivePart[]) {
        try { await put(ctx, r, p); }
        catch (error) {
          if (r.open?.item === p?.item && r.open?.path === p?.path) { await remove(ctx, r.open.part); r.open = undefined; }
          missed.push({ item: p?.item, path: p?.path, why: words(error) });
        }
      }
      if (!input?.end) { await host.kv.set(ctx, key, r); return { id: r.id, missed }; }
      if (r.open) await remove(ctx, r.open.part);
      const made: Arrived[] = [];
      for (const { item, path, kind } of r.tops) {
        const state = await host.state(ctx, path).catch(() => undefined);
        made.push({ item, path, kind, ...(state ? { state } : {}) });
      }
      await host.kv.remove(ctx, key);
      return { id: r.id, missed, made };
    },
  };
}
