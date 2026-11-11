import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { BOOKMARK_KEY, CHECKPOINT_PREFIX, MAX_CHECKPOINTS, MAX_CHECKPOINT_BYTES, MAX_CHECKPOINT_TOTAL, MAX_PREVIEW_BYTES, RECENT_KEY, SNAPSHOT_PREFIX, type Checkpoint, type FileEntry, formatBytes, isPdf, previewOf, contentHash, unifiedDiff } from "./core";
import { pathSafety, requireSafePath, WORKSPACE } from "./policy";

export type FilesActions = {
  "files.list.v1": { input: { path?: string; includeHidden?: boolean; includeGit?: boolean } | undefined; output: { path: string; entries: FileEntry[] } };
  "files.search.v1": { input: { query: string; path?: string; maxDepth?: number; byteBudget?: number; includeHidden?: boolean }; output: { results: { path: string; kind: string; size: number; snippet?: string; match: "name" | "text" }[]; bytesScanned: number; truncated: boolean } };
  "files.read.v1": { input: { path: string; maxBytes?: number }; output: { path: string; size: number; preview: ReturnType<typeof previewOf> } };
  "files.write.v1": { input: { path: string; content: string; checkpoint?: boolean; createDirs?: boolean }; output: { path: string; bytes: number; checkpointId?: string } };
  "files.checkpoint.create.v1": { input: { path: string; label?: string }; output: { checkpoint: Checkpoint; deduplicated: boolean } };
  "files.checkpoint.list.v1": { input: { path?: string; limit?: number } | undefined; output: { checkpoints: Checkpoint[] } };
  "files.checkpoint.diff.v1": { input: { id: string }; output: { checkpoint: Checkpoint; diff: string; currentExists: boolean } };
  "files.checkpoint.restore.v1": { input: { id: string }; output: { restored: boolean; path: string; checkpointId: string; safetyCheckpointId?: string } };
  "files.widget.recent.v1": { input: { limit?: number } | undefined; output: { kind: string; title: string; updatedAt: number; items?: unknown[]; empty?: { text: string } } };
  "files.widget.checkpoints.v1": { input: { limit?: number } | undefined; output: { kind: string; title: string; updatedAt: number; items?: unknown[]; empty?: { text: string } } };
  "files.bookmark.add.v1": { input: { path: string }; output: { bookmarks: string[] } };
  "files.bookmark.remove.v1": { input: { path: string }; output: { bookmarks: string[] } };
  "files.bookmark.list.v1": { input: undefined; output: { bookmarks: string[] } };
};

type EntryWire = { name: string; kind: string; size: number; mtime?: number | null };
const MAX_SEARCH_DEPTH = 8, MAX_SEARCH_FILES = 2000, MAX_FILE_SCAN = 100_000;

const kv = {
  get: async <T>(ctx: WorkerCtx, key: string): Promise<T | null> => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null,
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
  keys: async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [],
};
const hostPath = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
const stat = (ctx: WorkerCtx, path: string) => ctx.cap<{ exists?: boolean; kind?: string; size?: number; mtime?: number | null }>("host.fs", "stat", { path: hostPath(path) });
const listWire = async (ctx: WorkerCtx, path: string) => (await ctx.cap<{ entries?: EntryWire[] }>("host.fs", "list", { path: hostPath(path) })).entries ?? [];
const readWire = async (ctx: WorkerCtx, path: string) => ctx.cap<{ content: string; size?: number }>("host.fs", "read", { path: hostPath(path) });

async function allCheckpoints(ctx: WorkerCtx): Promise<Checkpoint[]> {
  const keys = await kv.keys(ctx, CHECKPOINT_PREFIX);
  const records = await Promise.all(keys.map((key) => kv.get<Checkpoint>(ctx, key)));
  return records.filter((value): value is Checkpoint => !!value).sort((a, b) => b.createdAt - a.createdAt);
}

async function makeCheckpoint(ctx: WorkerCtx, path: string, label = "Before edit") {
  const r = await stat(ctx, path);
  if (!r.exists || r.kind !== "file") throw new Error(`${path} is not an existing file to checkpoint.`);
  if ((r.size ?? 0) > MAX_CHECKPOINT_BYTES) throw new Error(`This file is ${formatBytes(r.size ?? 0)}; checkpoints are limited to ${formatBytes(MAX_CHECKPOINT_BYTES)}.`);
  const { content } = await readWire(ctx, path);
  const size = new TextEncoder().encode(content).byteLength;
  if (size > MAX_CHECKPOINT_BYTES) throw new Error(`This file is too large to checkpoint (limit ${formatBytes(MAX_CHECKPOINT_BYTES)}).`);
  const hash = contentHash(content);
  const records = await allCheckpoints(ctx);
  const contentKey = SNAPSHOT_PREFIX + hash;
  const existing = records.find((c) => c.path === path && c.hash === hash);
  const stored = await kv.get<string>(ctx, contentKey);
  if (stored !== null && stored !== content) throw new Error("A checkpoint hash collision was detected; the file was not snapshotted.");
  if (existing && stored === content) return { checkpoint: existing, deduplicated: true };
  if (stored === null) await kv.set(ctx, contentKey, content);
  const now = Math.max(Date.now(), (records[0]?.createdAt ?? 0) + 1);
  const checkpoint: Checkpoint = { id: `cp_${now.toString(36)}_${Math.floor(Math.random() * 0xffffff).toString(36)}`, path, hash, contentKey, size, createdAt: now, label: label.trim().slice(0, 100) || "Checkpoint" };
  await kv.set(ctx, CHECKPOINT_PREFIX + checkpoint.id, checkpoint);
  await prune(ctx);
  return { checkpoint, deduplicated: false };
}

async function prune(ctx: WorkerCtx) {
  const records = await allCheckpoints(ctx);
  let bytes = records.reduce((n, c) => n + c.size, 0);
  const removed: Checkpoint[] = [];
  while (records.length - removed.length > MAX_CHECKPOINTS || bytes > MAX_CHECKPOINT_TOTAL) {
    const oldest = records[records.length - removed.length - 1];
    if (!oldest) break;
    removed.push(oldest);
    bytes -= oldest.size;
  }
  for (const c of removed) await kv.remove(ctx, CHECKPOINT_PREFIX + c.id);
  const remaining = records.filter((c) => !removed.some((r) => r.id === c.id));
  const used = new Set(remaining.map((c) => c.contentKey));
  for (const key of await kv.keys(ctx, SNAPSHOT_PREFIX)) if (!used.has(key)) await kv.remove(ctx, key);
}

async function noteRecent(ctx: WorkerCtx, path: string, size: number, mtime = Date.now()) {
  const recent = await kv.get<{ path: string; size: number; mtime: number }[]>(ctx, RECENT_KEY) ?? [];
  const next = [{ path, size, mtime }, ...recent.filter((r) => r.path !== path)].slice(0, 50);
  await kv.set(ctx, RECENT_KEY, next);
}

function limitNumber(value: unknown, fallback: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : fallback;
}

export default defineWorker<FilesActions>({
  async "files.list.v1"(input, ctx) {
    const path = requireSafePath(input?.path ?? "");
    if (path) { const folder = await stat(ctx, path); if (!folder.exists || folder.kind !== "dir") throw new Error(`${path} is not an accessible folder.`); }
    const wire = await listWire(ctx, path);
    const entries = wire.filter((entry) => input?.includeHidden || !entry.name.startsWith("."))
      .filter((entry) => input?.includeGit || entry.name !== ".git")
      .map((entry) => {
        const rel = path ? `${path}/${entry.name}` : entry.name;
        const safety = pathSafety(rel);
        return { path: rel, name: entry.name, kind: entry.kind, size: entry.size, mtime: entry.mtime ?? null, hidden: entry.name.startsWith("."), blocked: safety.blocked, ...(safety.reason ? { blockReason: safety.reason } : {}) };
      });
    return { path, entries };
  },

  async "files.search.v1"(input, ctx) {
    if (typeof input?.query !== "string" || !input.query.trim()) throw new Error('Enter a file name or text to search for.');
    const query = input.query.trim().toLowerCase();
    const start = requireSafePath(input.path ?? "");
    const depthLimit = limitNumber(input.maxDepth, 5, MAX_SEARCH_DEPTH);
    const budget = limitNumber(input.byteBudget, 1_000_000, 5_000_000);
    const todo = [{ path: start, depth: 0 }];
    const results: { path: string; kind: string; size: number; snippet?: string; match: "name" | "text" }[] = [];
    let bytesScanned = 0, filesScanned = 0, truncated = false;
    while (todo.length && filesScanned < MAX_SEARCH_FILES && bytesScanned < budget) {
      const dir = todo.pop()!;
      let entries: EntryWire[];
      try { if (dir.path) { const folder = await stat(ctx, dir.path); if (!folder.exists || folder.kind !== "dir") continue; } entries = await listWire(ctx, dir.path); } catch { continue; }
      for (const entry of entries) {
        const rel = dir.path ? `${dir.path}/${entry.name}` : entry.name;
        if (pathSafety(rel).blocked || (!input.includeHidden && entry.name.startsWith(".")) || entry.name === ".git") continue;
        if (entry.kind === "dir") { if (dir.depth < depthLimit) todo.push({ path: rel, depth: dir.depth + 1 }); continue; }
        if (entry.kind !== "file") continue;
        filesScanned++;
        const nameHit = entry.name.toLowerCase().includes(query);
        let snippet: string | undefined;
        if (!nameHit && entry.size <= MAX_FILE_SCAN && bytesScanned + entry.size <= budget) {
          try {
            const meta = await stat(ctx, rel);
            if (!meta.exists || meta.kind !== "file") continue;
            const { content } = await readWire(ctx, rel);
            bytesScanned += new TextEncoder().encode(content).byteLength;
            if (!content.includes("\0")) { const at = content.toLowerCase().indexOf(query); if (at >= 0) snippet = content.slice(Math.max(0, at - 50), Math.min(content.length, at + query.length + 90)).replace(/\s+/g, " "); }
          } catch { /* Binary, oversized and unreadable files are skipped. */ }
        } else if (!nameHit) truncated = true;
        if (nameHit || snippet) results.push({ path: rel, kind: entry.kind, size: entry.size, ...(snippet ? { snippet } : {}), match: nameHit ? "name" : "text" });
        if (results.length >= 200) { truncated = true; break; }
      }
    }
    if (todo.length || filesScanned >= MAX_SEARCH_FILES || bytesScanned >= budget) truncated = true;
    return { results, bytesScanned, truncated };
  },

  async "files.read.v1"(input, ctx) {
    const path = requireSafePath(input?.path);
    const maxBytes = limitNumber(input.maxBytes, MAX_PREVIEW_BYTES, MAX_CHECKPOINT_BYTES);
    const meta = await stat(ctx, path);
    if (!meta.exists) throw new Error(`${path} no longer exists.`);
    if (meta.kind !== "file") throw new Error(`${path} is not a regular file.`);
    const size = meta.size ?? 0;
    if (isPdf(path)) { await noteRecent(ctx, path, size, meta.mtime ?? Date.now()); return { path, size, preview: previewOf(path, "", size) }; }
    if (size > maxBytes) return { path, size, preview: { kind: "oversize", size, summary: `Preview limited to ${formatBytes(maxBytes)}.` } };
    try {
      const { content } = await readWire(ctx, path);
      await noteRecent(ctx, path, size, meta.mtime ?? Date.now());
      return { path, size, preview: previewOf(path, content, size, maxBytes) };
    } catch {
      return { path, size, preview: { kind: "binary", size, summary: `Binary or unreadable file · ${formatBytes(size)}` } };
    }
  },

  async "files.write.v1"(input, ctx) {
    const path = requireSafePath(input?.path);
    if (typeof input?.content !== "string") throw new Error('"content" must be text.');
    if (new TextEncoder().encode(input.content).byteLength > MAX_CHECKPOINT_BYTES) throw new Error(`Writes are limited to ${formatBytes(MAX_CHECKPOINT_BYTES)}.`);
    const before = await stat(ctx, path);
    if (before.exists && before.kind !== "file") throw new Error(`${path} is not a regular file and cannot be written here.`);
    let checkpointId: string | undefined;
    if (input.checkpoint !== false && before.exists && before.kind === "file") checkpointId = (await makeCheckpoint(ctx, path, "Before write")).checkpoint.id;
    await ctx.cap("host.fs", "write", { path: hostPath(path), content: input.content, ...(input.createDirs ? { createDirs: true } : {}) });
    const bytes = new TextEncoder().encode(input.content).byteLength;
    await noteRecent(ctx, path, bytes);
    return { path, bytes, ...(checkpointId ? { checkpointId } : {}) };
  },

  async "files.checkpoint.create.v1"(input, ctx) {
    const path = requireSafePath(input?.path);
    return makeCheckpoint(ctx, path, input.label ?? "Checkpoint");
  },

  async "files.checkpoint.list.v1"(input, ctx) {
    const path = input?.path === undefined ? undefined : requireSafePath(input.path);
    const limit = limitNumber(input?.limit, 100, 100);
    return { checkpoints: (await allCheckpoints(ctx)).filter((c) => path === undefined || c.path === path).slice(0, limit) };
  },

  async "files.checkpoint.diff.v1"(input, ctx) {
    const checkpoint = await kv.get<Checkpoint>(ctx, CHECKPOINT_PREFIX + input.id);
    if (!checkpoint) throw new Error("That checkpoint has expired or was removed.");
    const path = requireSafePath(checkpoint.path);
    const original = await kv.get<string>(ctx, checkpoint.contentKey);
    if (original === null) throw new Error("The checkpoint content is no longer available.");
    const currentMeta = await stat(ctx, path);
    if (currentMeta.exists && currentMeta.kind !== "file") throw new Error(`${path} is no longer a regular file.`);
    let current = "";
    if (currentMeta.exists && currentMeta.kind === "file") current = (await readWire(ctx, path)).content;
    return { checkpoint, diff: unifiedDiff(original, current), currentExists: !!currentMeta.exists };
  },

  async "files.checkpoint.restore.v1"(input, ctx) {
    const checkpoint = await kv.get<Checkpoint>(ctx, CHECKPOINT_PREFIX + input.id);
    if (!checkpoint) throw new Error("That checkpoint has expired or was removed.");
    const path = requireSafePath(checkpoint.path);
    const content = await kv.get<string>(ctx, checkpoint.contentKey);
    if (content === null) throw new Error("The checkpoint content is no longer available.");
    const current = await stat(ctx, path);
    if (current.exists && current.kind !== "file") throw new Error(`${path} is no longer a regular file and cannot be restored safely.`);
    let safetyCheckpointId: string | undefined;
    if (current.exists && current.kind === "file") safetyCheckpointId = (await makeCheckpoint(ctx, path, "Before restore")).checkpoint.id;
    await ctx.cap("host.fs", "write", { path: hostPath(path), content, createDirs: true });
    await noteRecent(ctx, path, checkpoint.size);
    return { restored: true, path, checkpointId: checkpoint.id, ...(safetyCheckpointId ? { safetyCheckpointId } : {}) };
  },

  async "files.widget.recent.v1"(input, ctx) {
    const records = await kv.get<{ path: string; size: number; mtime: number }[]>(ctx, RECENT_KEY) ?? [];
    const items = records.slice(0, limitNumber(input?.limit, 5, 20)).map((r) => ({ id: r.path, title: r.path.split("/").at(-1) || r.path, subtitle: r.path, icon: "file", time: r.mtime, open: { app: "dev.mini.files", view: "main", params: { path: r.path } } }));
    return items.length ? { kind: "list", title: "Recent files", updatedAt: Date.now(), items } : { kind: "empty", title: "Recent files", updatedAt: Date.now(), empty: { text: "Open a workspace file and it will appear here." } };
  },

  async "files.widget.checkpoints.v1"(input, ctx) {
    const records = (await allCheckpoints(ctx)).slice(0, limitNumber(input?.limit, 5, 20));
    const items = records.map((c) => ({ id: c.id, title: c.path.split("/").at(-1) || c.path, subtitle: c.label, icon: "history", time: c.createdAt, open: { app: "dev.mini.files", view: "main", params: { checkpoints: true, path: c.path } } }));
    return items.length ? { kind: "list", title: "Checkpoints", updatedAt: Date.now(), items } : { kind: "empty", title: "Checkpoints", updatedAt: Date.now(), empty: { text: "Create a checkpoint before editing a file." } };
  },

  async "files.bookmark.add.v1"(input, ctx) {
    const path = requireSafePath(input.path);
    const bookmarks = await kv.get<string[]>(ctx, BOOKMARK_KEY) ?? [];
    const next = [...new Set([...bookmarks, path])].slice(0, 30);
    await kv.set(ctx, BOOKMARK_KEY, next);
    return { bookmarks: next };
  },
  async "files.bookmark.remove.v1"(input, ctx) {
    const path = requireSafePath(input.path);
    const next = (await kv.get<string[]>(ctx, BOOKMARK_KEY) ?? []).filter((p) => p !== path);
    await kv.set(ctx, BOOKMARK_KEY, next);
    return { bookmarks: next };
  },
  async "files.bookmark.list.v1"(_input, ctx) { return { bookmarks: await kv.get<string[]>(ctx, BOOKMARK_KEY) ?? [] }; },
});
