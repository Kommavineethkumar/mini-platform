// Put back what a person ticked from a kept folder, and the one Undo of it.
//
// Every copy is made first, in a folder of its own beside the kept ones, so a full disk or a stop does it no harm; then each
// one is renamed into place. The host refuses a rename onto anything that exists, so nothing is ever overwritten: the file that
// is there goes to Trash first, whole, whatever kind it is. What was done is stored before the first rename (names, sizes and
// times, never content), for 30 days and the newest 10, as a tidy keeps its moves. Undo deletes nothing either.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, TRASH_DIR, TRASH_PREFIX, type TrashItem } from "../core";
import { joinPath, parentPath } from "../policy";
import { type FilesUndo, undoPutBack } from "../undo";
import { coded, codeOf, inTurns, why, type KeepDisk, type KeepHost } from "./disk";
import { changesSince, copyOf, fileState, KEPT_DIR, keyOf, leaf, putBackWords, safeRel, withNames, type ChangedItem, type ChangeKind, type StayedAs } from "./keep";

export interface PutBackAsk { path: string; change: ChangeKind; /** From the comparison: an item that is different by now is left alone. */ state?: string }
export interface PutBack {
  path: string;
  /** Workspace paths that are as they were kept again, and new ones that went to Trash. */
  back: string[]; trashed: string[];
  /** At most 20 that were left as they are, and how many there are. */
  left: StayedAs[]; leftCount: number;
  text: string; undo?: FilesUndo;
}
export interface PutBackUndone { path: string; /** Paths that are as they were before, and ones that are gone again. */ back: string[]; gone: string[]; left: StayedAs[]; leftCount: number; text: string }
export type PutBackActions = {
  "files.folder.checkpoint.restore.v1": { input: { id: string; items: PutBackAsk[] }; output: PutBack };
  "files.folder.checkpoint.undo.v1": { input: { id: string }; output: PutBackUndone };
};

export const PUT_BACK_PREFIX = "files:put-back:";
export const PUT_BACK_KEPT = 10;
export const PUT_BACK_MS = 30 * 24 * 60 * 60 * 1000;
const PUT_BACK_ID = /^pb_[0-9a-f-]{36}$/, LISTED = 20, MOST_ASKED = 10_000;
interface Kept {
  id: string; at: number; path: string;
  /** Where in Trash the replaced files and the new ones went: the item's id and name. */
  trash?: { id: string; name: string };
  /** Files put back, what each is like, and whether one was there before. */
  back: [rel: string, state: string, replaced: boolean][];
  /** New items that went to Trash. */
  fresh: string[];
  /** Folders made on the way, from the workspace. */
  made: string[];
}
const isKept = (v: Kept | null): v is Kept => !!v && typeof v.path === "string" && typeof v.at === "number" && Array.isArray(v.fresh) && v.fresh.every(safeRel)
  && Array.isArray(v.back) && v.back.every((item) => Array.isArray(item) && safeRel(item[0]) && typeof item[1] === "string") && Array.isArray(v.made) && v.made.every(safeRel)
  && (v.trash === undefined || (/^t_[0-9a-z-]{1,64}$/i.test(v.trash?.id) && safeRel(v.trash.name) && !v.trash.name.includes("/")));
const CHANGED = "It changed since you compared", TAKEN = "Something else has its name now";

/** A folder's name with words after it, short enough for any disk. */
const named = (path: string, words: string) => `${[...(leaf(path) || "Workspace files")].slice(0, 60).join("")} (${words})`;

export function putBackActions(host: KeepHost, disk: KeepDisk) {
  const kindAt = async (ctx: WorkerCtx, path: string) => { const at = await host.stat(ctx, path); return at.exists ? at.kind ?? "file" : ""; };
  const stateAt = async (ctx: WorkerCtx, path: string) => { const at = await host.stat(ctx, path); return at.exists ? at.kind === "file" ? fileState(at.size ?? 0, at.mtime ?? null) : at.kind ?? "" : undefined; };
  const prune = async (ctx: WorkerCtx) => {
    const rows = await Promise.all((await host.kv.keys(ctx, PUT_BACK_PREFIX)).map(async (key) => ({ key, at: (await host.kv.get<Kept>(ctx, key))?.at ?? 0 })));
    const past = rows.sort((a, b) => b.at - a.at).filter((row, index) => index >= PUT_BACK_KEPT || Date.now() - row.at > PUT_BACK_MS);
    for (const row of past) await host.kv.remove(ctx, row.key);
  };
  /** Makes a folder and the ones above it. Each part must be a folder or missing: a link is never written through. */
  const folderMaker = async (ctx: WorkerCtx, folder: string, made: string[]) => {
    const ready = new Set<string>([""]);
    if (folder && await kindAt(ctx, folder) === "dir") ready.add(folder);
    const make = async (path: string): Promise<void> => {
      if (ready.has(path)) return;
      await make(parentPath(path));
      const kind = await kindAt(ctx, path);
      if (kind && kind !== "dir") throw new Error(`“${leaf(path)}” is no longer a folder`);
      if (!kind && (await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(path), recursive: false }))?.created !== false) made.push(path);
      ready.add(path);
    };
    return make;
  };
  /** One listed item of Trash that holds several files, each under its own path. Nothing is made until the first one goes. */
  const trashBag = async (ctx: WorkerCtx, folder: string, words: string) => {
    const { id, slot, at } = await host.slot(ctx), name = named(folder, words);
    let open = false;
    return {
      id, name,
      open: async () => {
        if (open) return;
        await ctx.cap("host.fs", "mkdir", { path: host.hostPath(`${slot}/${name}`), recursive: true });
        // Listed first, so what is moved can always be put back.
        await host.kv.set(ctx, TRASH_PREFIX + id, { id, name, from: joinPath(parentPath(folder), name), kind: "dir", size: 0, trashedAt: at } satisfies TrashItem);
        open = true;
      },
      take: async (path: string, rel: string) => {
        const inside = `${slot}/${name}/${rel}`;
        await ctx.cap("host.fs", "mkdir", { path: host.hostPath(parentPath(inside)), recursive: true });
        await disk.rename(ctx, path, inside);
      },
      close: async (used: boolean) => { if (open && !used) await clearBag(ctx, id); },
    };
  };
  /** An item of Trash that holds no file any more. */
  const clearBag = async (ctx: WorkerCtx, id: string) => {
    const slot = `${TRASH_DIR}/${id}`;
    const todo = [slot];
    for (let dir = todo.pop(); dir; dir = todo.pop()) for (const entry of await host.list(ctx, dir).catch(() => [])) { if (entry.kind !== "dir") return; todo.push(`${dir}/${entry.name}`); }
    if (await kindAt(ctx, slot)) await disk.remove(ctx, slot, true).catch(() => undefined);
    await host.kv.remove(ctx, TRASH_PREFIX + id);
  };

  return {
    async "files.folder.checkpoint.restore.v1"(input: { id: string; items: PutBackAsk[] }, ctx: WorkerCtx): Promise<PutBack> {
      const kept = await disk.get(ctx, input?.id), asks: unknown = input.items, folder = kept.path;
      if (!Array.isArray(asks) || !asks.length) throw coded("invalid_input", '"items" must be a list from files.folder.checkpoint.compare.v1: each with its path, its change and its state.');
      if (asks.length > MOST_ASKED) throw coded("invalid_input", "That is more than Files puts back at once.");
      const { index, items } = await disk.compare(ctx, kept, await disk.scanNow(ctx, folder));
      // Every path used from here on is one Files found itself.
      const found = new Map(items.map((item) => [keyOf(item), item])), left: StayedAs[] = [], plan = new Map<string, ChangedItem>();
      for (const ask of asks as Partial<PutBackAsk>[]) {
        if (typeof ask?.path !== "string" || !["changed", "gone", "new"].includes(ask.change ?? "")) throw coded("invalid_input", "Each item needs its path and its change: changed, gone or new.");
        const item = found.get(keyOf({ path: ask.path, change: ask.change ?? "new" }));
        if (!item || item.state !== (ask.state ?? "")) left.push({ name: ask.path.slice(0, 300), reason: CHANGED });
        else plan.set(keyOf(item), item);
      }
      const at = (rel: string) => joinPath(folder, rel), staging = `${KEPT_DIR}/put_${crypto.randomUUID()}`;
      const back: Kept["back"] = [], fresh: string[] = [], made: string[] = [], shelved: string[] = [], ready = new Map<string, { path: string; state: string }>();
      const stay = (item: ChangedItem, reason: string) => { plan.delete(keyOf(item)); left.push({ name: item.path, reason }); };
      let undo: FilesUndo | undefined;
      try {
        const sizes = new Map(index.files.map((file) => [file[0], file[1]])), sizeOf = (item: ChangedItem) => sizes.get(item.path) ?? 0;
        let copies = 0;
        await inTurns([...plan.values()].filter((item) => item.change !== "new" && item.kind === "file"), sizeOf, async (item) => {
          const size = sizeOf(item), to = `${staging}/${copies++}`;
          try {
            await disk.copy(ctx, copyOf(kept.id, item.path), to, size);
            const copy = await host.stat(ctx, to);
            if (copy.size !== size) throw new Error("Its kept copy is damaged");
            ready.set(keyOf(item), { path: to, state: fileState(size, copy.mtime ?? null) });
          } catch (error) { stay(item, codeOf(error) === "not_found" ? "Its kept copy is no longer on disk" : why(error, "It could not be copied")); }
        });
        // Copying can take a while: what changed in the meantime is left alone too.
        const still = new Map(changesSince(index, await disk.scanNow(ctx, folder), contentHash).items.map((item) => [keyOf(item), item]));
        for (const item of [...plan.values()]) {
          const now = still.get(keyOf(item));
          if (item.change === "changed" ? await stateAt(ctx, at(item.path)) !== item.state : now?.state !== item.state) stay(item, CHANGED);
        }
        if (plan.size) {
          const id = `pb_${crypto.randomUUID()}`, key = PUT_BACK_PREFIX + id, all = [...plan.values()];
          const bag = await trashBag(ctx, folder, "before putting back"), files = all.filter((item) => item.change !== "new" && item.kind === "file");
          const keep = (list: Kept["back"], gone: string[], folders: string[], used: boolean): Kept => ({ id, at: Date.now(), path: folder, back: list, fresh: gone, made: folders, ...(used ? { trash: { id: bag.id, name: bag.name } } : {}) });
          const away = all.filter((item) => item.change === "new"), uses = away.length > 0 || files.some((item) => item.change === "changed");
          // Stored before anything moves, so an Undo holds even when Mini stops part way. When it cannot be stored, nothing moves.
          await host.kv.set(ctx, key, keep(files.map((item) => [item.path, ready.get(keyOf(item))?.state ?? "", item.change === "changed"]), away.map((item) => item.path), [], uses));
          if (uses) await bag.open();
          const make = await folderMaker(ctx, folder, made);
          for (const item of away) {
            try { await bag.take(at(item.path), item.path); fresh.push(item.path); }
            catch (error) { stay(item, why(error, "It could not be moved to Trash")); }
          }
          for (const item of all.filter((one) => one.change !== "new")) {
            const path = at(item.path), copy = ready.get(keyOf(item));
            try {
              if (item.kind === "dir") { await make(path); shelved.push(item.path); continue; }
              if (!copy) continue;
              await make(parentPath(path));
              if (item.change === "changed") {
                if (await stateAt(ctx, path) !== item.state) throw new Error(CHANGED);
                await bag.take(path, item.path);
                try { await disk.rename(ctx, copy.path, path); }
                catch (error) { await disk.rename(ctx, `${TRASH_DIR}/${bag.id}/${bag.name}/${item.path}`, path); throw error; }
              } else await disk.rename(ctx, copy.path, path);
              back.push([item.path, copy.state, item.change === "changed"]);
            } catch (error) { stay(item, codeOf(error) === "conflict" ? TAKEN : why(error, "It could not be put back")); }
          }
          const did = back.length + fresh.length + made.length > 0;
          // The files are where they are now: what follows may fail without making that untrue. The list stored first still holds.
          try {
            if (did) await host.kv.set(ctx, key, keep(back, fresh, made, uses)); else await host.kv.remove(ctx, key);
            if (uses) await bag.close(fresh.length > 0 || back.some((item) => item[2]));
            await prune(ctx);
          } catch { /* The first list stands. */ }
          if (did) undo = undoPutBack(id, folder, back.length + shelved.length + fresh.length);
        }
      } finally {
        if (await kindAt(ctx, staging).catch(() => "")) await disk.remove(ctx, staging, true).catch(() => undefined);
      }
      const words = putBackWords(folder, back.length + shelved.length, fresh.length, left);
      return { path: folder, back: [...back.map((item) => at(item[0])), ...shelved.map(at)], trashed: fresh.map(at), left: left.slice(0, LISTED), leftCount: left.length, text: withNames(words, left), ...(undo ? { undo } : {}) };
    },

    async "files.folder.checkpoint.undo.v1"(input: { id: string }, ctx: WorkerCtx): Promise<PutBackUndone> {
      const over = () => coded("not_found", `This can no longer be undone. Files keeps the newest ${PUT_BACK_KEPT} for 30 days.`);
      if (typeof input?.id !== "string" || !PUT_BACK_ID.test(input.id)) throw over();
      const key = PUT_BACK_PREFIX + input.id, kept = await host.kv.get<Kept>(ctx, key);
      if (!isKept(kept)) throw over();
      if (Date.now() - kept.at > PUT_BACK_MS) { await host.kv.remove(ctx, key); throw over(); }
      const folder = host.outsideTrash(kept.path), at = (rel: string) => joinPath(folder, rel);
      const held = (rel: string) => `${TRASH_DIR}/${kept.trash?.id}/${kept.trash?.name}/${rel}`, inTrash = async (rel: string) => !!kept.trash && !!await kindAt(ctx, held(rel));
      const left: StayedAs[] = [], back: string[] = [], gone: string[] = [], still: Kept = { ...kept, back: [], fresh: [], made: [] };
      const make = await folderMaker(ctx, folder, []), bag = await trashBag(ctx, folder, "put back, then undone");
      for (const item of kept.back) {
        const [rel, state, replaced] = item, now = await stateAt(ctx, at(rel)), old = replaced && await inTrash(rel);
        // Mini stopped before it came to this one: it was never touched.
        if (replaced && !old && now !== state) continue;
        const stay = (reason: string) => { left.push({ name: rel, reason }); still.back.push(item); };
        if (replaced && !old) { stay("What it replaced is no longer in Trash"); continue; }
        if (now !== undefined && now !== state) { stay("It changed since it was put back"); continue; }
        try {
          if (now !== undefined) { await bag.open(); await bag.take(at(rel), rel); }
          if (!old) { if (now !== undefined) gone.push(at(rel)); continue; }
          try { await make(parentPath(at(rel))); await disk.rename(ctx, held(rel), at(rel)); }
          catch (error) { if (now !== undefined) await disk.rename(ctx, `${TRASH_DIR}/${bag.id}/${bag.name}/${rel}`, at(rel)); throw error; }
          back.push(at(rel));
        } catch (error) { stay(codeOf(error) === "conflict" ? TAKEN : why(error, "It could not be put back")); }
      }
      for (const rel of kept.fresh) {
        const stay = (reason: string) => { left.push({ name: rel, reason }); still.fresh.push(rel); };
        if (!await inTrash(rel)) { if (!await kindAt(ctx, at(rel))) stay("It is no longer in Trash"); continue; }
        try { await make(parentPath(at(rel))); await disk.rename(ctx, held(rel), at(rel)); back.push(at(rel)); }
        catch (error) { stay(codeOf(error) === "conflict" ? TAKEN : why(error, "It could not be put back")); }
      }
      // Only a folder that putting back made, and only an empty one: without `recursive` the host refuses any other.
      for (const path of [...kept.made].reverse()) {
        try { await disk.remove(ctx, host.outsideTrash(path)); gone.push(path); }
        catch { if (await kindAt(ctx, path).catch(() => "")) still.made.unshift(path); }
      }
      try {
        await bag.close(false);
        if (kept.trash) await clearBag(ctx, kept.trash.id);
        // What could not be undone can be tried again later; nothing else is stored.
        if (still.back.length || still.fresh.length) await host.kv.set(ctx, key, still); else await host.kv.remove(ctx, key);
      } catch { /* The files are back: only the list of them is out of date. */ }
      const words = putBackWords(folder, back.length + gone.length, 0, left, true);
      return { path: folder, back, gone, left: left.slice(0, LISTED), leftCount: left.length, text: withNames(words, left) };
    },
  };
}
