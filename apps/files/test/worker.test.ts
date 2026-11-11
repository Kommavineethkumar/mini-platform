import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { CHECKPOINT_PREFIX } from "../src/core";
import { fakeCtx } from "./fake-ctx";

describe("worker and manifest", () => {
  it("implements all and only the declared worker actions with accurate side effects", () => {
    const ids = manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort();
    expect(Object.keys(worker).sort()).toEqual(ids);
    const effects = Object.fromEntries(manifest.actions.filter((a) => a.handler === "worker").map((a) => [a.id, a.sideEffect]));
    expect(effects["files.list.v1"]).toBe("none");
    expect(effects["files.write.v1"]).toBe("local");
    expect(effects["files.checkpoint.restore.v1"]).toBe("local");
  });
});

describe("Files actions", () => {
  it("lists, filters, and marks restricted paths without opening them", async () => {
    const { ctx } = fakeCtx({ "README.md": "hello", ".env.local": "SECRET", ".ssh/id": "SECRET", ".git/config": "git", ".hidden": "quiet", "src/app.ts": "needle" });
    const defaultList = await worker["files.list.v1"]({}, ctx);
    expect(defaultList.entries.map((e) => e.name)).not.toContain(".env.local");
    const all = await worker["files.list.v1"]({ includeHidden: true }, ctx);
    expect(all.entries.find((e) => e.name === ".env.local")).toMatchObject({ blocked: true, hidden: true });
    expect(all.entries.find((e) => e.name === ".ssh")?.blocked).toBe(true);
    await expect(worker["files.read.v1"]({ path: ".env.local" }, ctx)).rejects.toThrow(/blocked/);
    await expect(worker["files.write.v1"]({ path: "keys/id.key", content: "x" }, ctx)).rejects.toThrow(/blocked/);
  });
  it("searches file names and bounded text recursively", async () => {
    const { ctx } = fakeCtx({ "src/needle.ts": "text", "src/app.ts": "safe keyword appears", "other.txt": "unrelated" });
    const found = await worker["files.search.v1"]({ query: "needle" }, ctx);
    expect(found.results.map((r) => r.path)).toEqual(["src/needle.ts"]);
    const text = await worker["files.search.v1"]({ query: "keyword" }, ctx);
    expect(text.results[0]).toMatchObject({ path: "src/app.ts", match: "text", snippet: expect.stringContaining("keyword") });
  });
  it("does not follow workspace symlinks for reads or writes", async () => {
    const { ctx, files } = fakeCtx();
    files.set("private-link", { content: "linked secret", kind: "symlink", mtime: 1 });
    await expect(worker["files.read.v1"]({ path: "private-link" }, ctx)).rejects.toThrow(/regular file/);
    await expect(worker["files.write.v1"]({ path: "private-link", content: "replace" }, ctx)).rejects.toThrow(/regular file/);
  });
  it("rechecks the path policy before reading a checkpoint diff", async () => {
    const { ctx, store } = fakeCtx({ "notes.txt": "safe" });
    const created = await worker["files.checkpoint.create.v1"]({ path: "notes.txt" }, ctx);
    const key = CHECKPOINT_PREFIX + created.checkpoint.id;
    store.set(key, { ...created.checkpoint, path: ".env.local" });
    await expect(worker["files.checkpoint.diff.v1"]({ id: created.checkpoint.id }, ctx)).rejects.toThrow(/blocked/);
  });
  it("routes Markdown, JSON and CSV through safe structured previews", async () => {
    const { ctx } = fakeCtx({ "guide.md": "# Title\nText", "data.json": '{"ok":true}', "rows.csv": "a,b\n1,2", "large.txt": "long content" });
    expect((await worker["files.read.v1"]({ path: "guide.md" }, ctx)).preview).toMatchObject({ kind: "markdown", outline: ["Title"] });
    expect((await worker["files.read.v1"]({ path: "data.json" }, ctx)).preview).toMatchObject({ kind: "json", tree: { ok: true } });
    expect((await worker["files.read.v1"]({ path: "rows.csv" }, ctx)).preview).toMatchObject({ kind: "csv", rows: [["a", "b"], ["1", "2"]] });
    expect((await worker["files.read.v1"]({ path: "large.txt", maxBytes: 2 }, ctx)).preview.kind).toBe("oversize");
  });
  it("reports a PDF without reading its bytes as text, and still lists it as recent", async () => {
    const { ctx, calls } = fakeCtx({ "papers/a.pdf": "%PDF-1.7 not really text" });
    const r = await worker["files.read.v1"]({ path: "papers/a.pdf" }, ctx);
    expect(r.preview).toMatchObject({ kind: "pdf", summary: expect.stringContaining("PDF document") });
    expect(calls.some((c) => c.capability === "host.fs" && c.op === "read")).toBe(false);
    expect((await worker["files.widget.recent.v1"]({}, ctx)).items).toHaveLength(1);
    expect((await worker["files.read.v1"]({ path: "papers/a.pdf", maxBytes: 4 }, ctx)).preview.kind).toBe("pdf");
  });
  it("creates deduplicated snapshots, diffs, checkpoints writes, and restores safely", async () => {
    const { ctx, files, store } = fakeCtx({ "src/a.txt": "before\nline" });
    const first = await worker["files.checkpoint.create.v1"]({ path: "src/a.txt", label: "Start" }, ctx);
    const duplicate = await worker["files.checkpoint.create.v1"]({ path: "src/a.txt", label: "Again" }, ctx);
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.checkpoint.id).toBe(first.checkpoint.id);
    const written = await worker["files.write.v1"]({ path: "src/a.txt", content: "after\nline" }, ctx);
    expect(written.checkpointId).toBe(first.checkpoint.id);
    expect([...store.keys()].filter((k) => k.startsWith("files:checkpoint:")).length).toBe(1);
    const diff = await worker["files.checkpoint.diff.v1"]({ id: first.checkpoint.id }, ctx);
    expect(diff.diff).toContain("-before");
    expect(diff.diff).toContain("+after");
    const restored = await worker["files.checkpoint.restore.v1"]({ id: first.checkpoint.id }, ctx);
    expect(restored.safetyCheckpointId).toBeTruthy();
    expect(files.get("src/a.txt")?.content).toBe("before\nline");
  });
  it("checks stored content before treating a checkpoint hash as a duplicate", async () => {
    const { ctx, store } = fakeCtx({ "notes.txt": "original" });
    const first = await worker["files.checkpoint.create.v1"]({ path: "notes.txt" }, ctx);
    store.set(first.checkpoint.contentKey, "different content");
    await expect(worker["files.checkpoint.create.v1"]({ path: "notes.txt" }, ctx)).rejects.toThrow(/hash collision/);
  });
  it("prunes least-recent checkpoints and their unreferenced snapshots at the count cap", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 101; i++) files[`f${i}.txt`] = `value ${i}`;
    const { ctx, store } = fakeCtx(files);
    const first = await worker["files.checkpoint.create.v1"]({ path: "f0.txt" }, ctx);
    for (let i = 1; i < 101; i++) await worker["files.checkpoint.create.v1"]({ path: `f${i}.txt` }, ctx);
    const listed = await worker["files.checkpoint.list.v1"]({}, ctx);
    expect(listed.checkpoints).toHaveLength(100);
    expect(listed.checkpoints.some((c) => c.id === first.checkpoint.id)).toBe(false);
    expect(store.has(first.checkpoint.contentKey)).toBe(false);
  });
  it("stores and removes safe workspace bookmarks", async () => {
    const { ctx } = fakeCtx({ "src/a.ts": "x" });
    expect((await worker["files.bookmark.add.v1"]({ path: "src" }, ctx)).bookmarks).toEqual(["src"]);
    expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual(["src"]);
    expect((await worker["files.bookmark.remove.v1"]({ path: "src" }, ctx)).bookmarks).toEqual([]);
  });
});
