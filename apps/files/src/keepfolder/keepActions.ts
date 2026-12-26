// The actions that keep a folder, list and compare what is kept, and delete it. Putting back is in putBack.ts.
// Copies go into `.mini-checkpoints/<id>/files`, never into the store of single-file checkpoints: a folder there would push out
// the person's other checkpoints, and that store holds text only. A row is written first and marked as unfinished, so what a
// stopped Mini leaves behind is found and cleared by the next keep.
import type { WorkerCtx } from "@mini/sdk/worker";
import { formatBytes } from "../core";
import { joinPath } from "../policy";
import { coded, codeOf, inTurns, keepDisk, why, type KeepHost, type StoredKept } from "./disk";
import { changeWords, copyOf, KEPT_DIR, KEPT_PREFIX, MOST_KEPT, MOST_KEPT_BYTES, NAME_LENGTH, placeWords, plural, type ChangedItem, type KeptFile, type KeptFolder, type KeptIndex } from "./keep";
import { putBackActions, type PutBackActions } from "./putBack";

export type KeepActions = PutBackActions & {
  "files.folder.checkpoint.create.v1": { input: { path: string; name?: string }; output: { kept: KeptFolder; /** Nothing changed since the last one, so no new one was made. */ already: boolean; text: string } };
  "files.folder.checkpoint.list.v1": { input: { path?: string } | undefined; output: { kept: KeptFolder[] } };
  "files.folder.checkpoint.compare.v1": { input: { id: string }; output: { kept: KeptFolder; items: ChangedItem[]; same: number; text: string } };
  "files.folder.checkpoint.delete.v1": { input: { id: string }; output: { deleted: true; id: string } };
};

const LISTED = 20, ABANDONED_MS = 60 * 60 * 1000;
const shown = (row: StoredKept): KeptFolder => ({ id: row.id, path: row.path, name: typeof row.name === "string" ? row.name : "", at: row.at, files: row.files, bytes: row.bytes, left: Array.isArray(row.left) ? row.left : [], leftCount: row.leftCount ?? 0 });

export function keepActions(host: KeepHost) {
  const disk = keepDisk(host);
  const drop = async (ctx: WorkerCtx, id: string) => {
    if ((await host.stat(ctx, `${KEPT_DIR}/${id}`)).exists) await disk.remove(ctx, `${KEPT_DIR}/${id}`, true);
    await host.kv.remove(ctx, KEPT_PREFIX + id);
  };
  /** Kept versions that are whole. Halves an hour old are what a stopped Mini left behind. */
  const whole = async (ctx: WorkerCtx, clear = false): Promise<StoredKept[]> => {
    const all = await disk.rows(ctx);
    if (clear) {
      for (const row of all) if (row.pending && Date.now() - row.at > ABANDONED_MS) await drop(ctx, row.id).catch(() => undefined);
      for (const entry of await host.list(ctx, KEPT_DIR).catch(() => [])) {
        if (/^put_[0-9a-f-]{36}$/.test(entry.name) && Date.now() - (entry.mtime ?? Date.now()) > ABANDONED_MS) await disk.remove(ctx, `${KEPT_DIR}/${entry.name}`, true).catch(() => undefined);
      }
    }
    return all.filter((row) => !row.pending);
  };

  return {
    ...putBackActions(host, disk),

    async "files.folder.checkpoint.create.v1"(input: { path: string; name?: string }, ctx: WorkerCtx): Promise<KeepActions["files.folder.checkpoint.create.v1"]["output"]> {
      const path = host.outsideTrash(input?.path);
      if (input.name !== undefined && typeof input.name !== "string") throw coded("invalid_input", '"name" must be text.');
      const name = (input.name ?? "").trim().slice(0, NAME_LENGTH);
      if (path) {
        const at = await host.stat(ctx, path);
        if (!at.exists) throw coded("not_found", `The folder ${path} does not exist.`);
        if (at.kind !== "dir") throw coded("invalid_input", `${path} is not a folder.`);
      }
      const now = await disk.scan(ctx, path, true);
      if (!now.files.size && !now.folders.size) throw coded("invalid_input", now.left.length ? "Files leaves out everything in this folder, so there is nothing to keep." : "This folder is empty, so there is nothing to keep.");
      const rows = await whole(ctx, true), last = rows.find((row) => row.path === path);
      if (last) {
        // One whose copies are gone cannot say that nothing changed: a new one is kept.
        const changed = await disk.compare(ctx, last, now).then((found) => found.items.length, () => 1);
        if (!changed) return { kept: shown(last), already: true, text: `Nothing in ${placeWords(path)} changed since ${last.name ? `“${last.name}”` : "it"} was kept, so it is already kept.` };
      }
      if (rows.length >= MOST_KEPT) throw coded("conflict", `This workspace already has ${MOST_KEPT} kept versions, the most Files holds. Delete one you no longer need, then keep this folder.`);
      if (rows.reduce((n, row) => n + row.bytes, now.bytes) > MOST_KEPT_BYTES) throw coded("conflict", `Kept versions may take up ${formatBytes(MOST_KEPT_BYTES)} in a workspace, and this one would go over that. Delete one you no longer need, then keep this folder.`);

      const id = `kf_${crypto.randomUUID()}`, files: KeptFile[] = [], left = [...now.left];
      const row = (): StoredKept => ({ id, path, name, at: Math.max(Date.now(), (rows[0]?.at ?? 0) + 1), files: files.length, bytes: files.reduce((n, file) => n + file[1], 0), left: left.slice(0, LISTED), leftCount: left.length });
      // Tell git to leave the copies alone. A convenience: keeping works without it.
      try { if (!(await host.stat(ctx, `${KEPT_DIR}/.gitignore`)).exists) await ctx.cap("host.fs", "create", { path: host.hostPath(`${KEPT_DIR}/.gitignore`), content: "*\n", createDirs: true }); } catch { /* optional */ }
      await host.kv.set(ctx, KEPT_PREFIX + id, { ...row(), pending: true });
      let done: StoredKept;
      try {
        await inTurns([...now.files], ([, file]) => file.size, async ([rel, file]) => {
          const from = joinPath(path, rel), to = copyOf(id, rel);
          for (let turn = 0, seen = file; ; turn++) {
            try { await disk.copy(ctx, from, to, seen.size); }
            catch (error) {
              // The host itself keeps some credential files closed. Those stay out, and the person is told.
              if (codeOf(error) === "not_found" && !(await host.stat(ctx, from)).exists) throw coded("conflict", `“${rel}” was moved or deleted at the same time. Try again in a moment.`);
              if (codeOf(error) !== "forbidden") throw error;
              left.push({ path: rel, why: "closed" });
              break;
            }
            const after = await host.stat(ctx, from), copied = await host.stat(ctx, to);
            if (after.exists && after.size === seen.size && copied.size === seen.size && (after.mtime ?? null) === seen.mtime) { files.push([rel, seen.size, seen.mtime]); break; }
            if (turn || !after.exists) throw coded("conflict", `“${rel}” was being changed at the same time. Try again in a moment.`);
            await disk.remove(ctx, to);
            seen = { size: after.size ?? 0, mtime: after.mtime ?? null };
          }
        });
        const index: KeptIndex = { v: 1, folders: [...now.folders], files, left: left.map((item) => item.path) };
        await ctx.cap("host.fs", "create", { path: host.hostPath(`${KEPT_DIR}/${id}/index.json`), content: JSON.stringify(index), createDirs: true });
        done = row();
        await host.kv.set(ctx, KEPT_PREFIX + id, done);
      } catch (error) {
        // Only this call's own copies: the folder itself was only read.
        await drop(ctx, id).catch(() => undefined);
        const code = codeOf(error);
        throw Object.assign(new Error(`Files could not keep this folder, and nothing in it changed. ${why(error, "")}`.trim()), code ? { code } : {});
      }
      const kept = shown(done);
      return { kept, already: false, text: `Kept ${placeWords(path)} as it is now: ${plural(kept.files, "file")}, ${formatBytes(kept.bytes)}.${left.length ? ` ${plural(left.length, "item")} ${left.length === 1 ? "is" : "are"} not in it.` : ""}` };
    },

    async "files.folder.checkpoint.list.v1"(input: { path?: string } | undefined, ctx: WorkerCtx): Promise<{ kept: KeptFolder[] }> {
      const path = input?.path === undefined ? undefined : host.outsideTrash(input.path);
      return { kept: (await whole(ctx)).filter((row) => path === undefined || row.path === path).map(shown) };
    },

    async "files.folder.checkpoint.compare.v1"(input: { id: string }, ctx: WorkerCtx): Promise<KeepActions["files.folder.checkpoint.compare.v1"]["output"]> {
      const kept = await disk.get(ctx, input?.id);
      const { items, same } = await disk.compare(ctx, kept, await disk.scanNow(ctx, kept.path));
      return { kept: shown(kept), items, same, text: `${changeWords(items)} in ${placeWords(kept.path)} since it was kept.` };
    },

    async "files.folder.checkpoint.delete.v1"(input: { id: string }, ctx: WorkerCtx): Promise<{ deleted: true; id: string }> {
      // Asked of a row alone, so a version whose folder or copies are gone can still be deleted.
      const { id } = await disk.get(ctx, input?.id);
      await drop(ctx, id);
      return { deleted: true, id };
    },
  };
}
