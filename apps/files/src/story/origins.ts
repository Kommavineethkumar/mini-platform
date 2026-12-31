// About this file (Labs): the records of where files came from (origin.ts), as Files' worker keeps them. New ones are written only
// while the switch is on. Those that are there go along with their files either way, so that they are still true when it is on again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { TRASH_DIR } from "../core";
import { followed, MOST_ORIGINS, ORIGIN_PREFIX, originKey, readOrigin, renamed, STORY_KEY, webAddress, plain, type Origin } from "./origin";

interface Kv {
  get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
  set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
  remove(ctx: WorkerCtx, key: string): Promise<unknown>;
  keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
}
const on = (ctx: WorkerCtx) => ctx.settings?.[STORY_KEY] === true;

/** Who asks, when it is not the person in Files itself. */
export function keeper(ctx: WorkerCtx): string | undefined {
  const actor = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (ctx.task || actor?.kind === "agent") return "agent";
  return actor?.kind === "app" && actor.appId !== "dev.mini.files" ? actor.appId : undefined;
}

export function originStore(kv: Kv) {
  const rows = async (ctx: WorkerCtx): Promise<Origin[]> => {
    try {
      const reply = await ctx.cap<{ entries?: { value?: unknown }[] }>("storage.kv", "getPrefix", { prefix: ORIGIN_PREFIX, limit: 2000 });
      if (Array.isArray(reply?.entries)) return reply.entries.flatMap((row) => readOrigin(row?.value) ?? []);
    } catch { /* An older host: one by one. */ }
    return (await Promise.all((await kv.keys(ctx, ORIGIN_PREFIX)).map((key) => kv.get(ctx, key)))).flatMap((value) => readOrigin(value) ?? []);
  };
  const put = (ctx: WorkerCtx, origin: Origin) => kv.set(ctx, originKey(origin.path), origin);
  /** Never in the way of what it is about: a record that cannot be kept is only not there. */
  const quietly = async (work: () => Promise<unknown>) => { try { await work(); } catch { /* The file itself is as it should be. */ } };
  const follow = async (ctx: WorkerCtx, moved: (path: string) => string, to?: string) => {
    for (const row of await rows(ctx)) {
      const next = followed(row, moved);
      // Nothing was at the new place: a record for it is of a file that went away outside Mini.
      if (to && next.path === row.path && inside(to, "")(row.path) !== row.path) { await kv.remove(ctx, originKey(row.path)); continue; }
      if (next === row) continue;
      await put(ctx, next);
      if (next.path !== row.path) await kv.remove(ctx, originKey(row.path));
    }
  };
  return {
    /** A new file, and where it came from. With nothing to tell, a record left by an earlier file of that name goes. */
    note: (ctx: WorkerCtx, origin: Omit<Origin, "at">) => quietly(async () => {
      if (!on(ctx)) return;
      if (!origin.url && !origin.by && !origin.how) { await kv.remove(ctx, originKey(origin.path)); return; }
      await put(ctx, { ...origin, at: Date.now() });
      if ((await kv.keys(ctx, ORIGIN_PREFIX)).length <= MOST_ORIGINS) return;
      for (const old of (await rows(ctx)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, 200)) await kv.remove(ctx, originKey(old.path));
    }),
    /** From a page: only a web address, and its title as plain words. */
    page(source: { url?: unknown; title?: unknown } | null | undefined): Pick<Origin, "url" | "title"> {
      const url = webAddress(source?.url), title = plain(source?.title);
      return url ? { url, ...(title ? { title } : {}) } : {};
    },
    /** `to`: where the one item that moved is now. */
    follow: (ctx: WorkerCtx, moved: (path: string) => string, to?: string) => quietly(() => follow(ctx, moved, to)),
    /** One file got another name or place by itself, so the old one is worth remembering. */
    renamed: (ctx: WorkerCtx, from: string, to: string) => quietly(async () => {
      if (!on(ctx)) return;
      const next = renamed(readOrigin(await kv.get(ctx, originKey(to))), from, to, Date.now());
      if (next) await put(ctx, next); else await kv.remove(ctx, originKey(to));
    }),
    /** Trash was emptied: the records of what was in it go too, but for the items (by id) that are `left` in it. */
    emptied: (ctx: WorkerCtx, left: ReadonlySet<string>) => quietly(async () => { for (const row of await rows(ctx)) if (row.path.startsWith(`${TRASH_DIR}/`) && !left.has(row.path.split("/")[1] ?? "")) await kv.remove(ctx, originKey(row.path)); }),
  };
}
export const inside = (from: string, to: string) => (path: string): string => (path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path);
