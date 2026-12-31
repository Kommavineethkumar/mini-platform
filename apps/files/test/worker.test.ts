import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { BOOKMARK_KEY, CHECKPOINT_PREFIX, MAX_CHECKPOINTS, RECENT_KEY, SNAPSHOT_PREFIX, contentHash, DRAFT_PREFIX, draftKey, type Checkpoint } from "../src/core";
import { fakeCtx } from "./fake-ctx";

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function withUnavailableRecent(initial: Record<string, string>, refuse: "get" | "set") {
  const f = fakeCtx(initial);
  const base = f.ctx.cap.bind(f.ctx);
  const tried = vi.fn();
  f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
    if (capability === "storage.kv" && op === refuse && (args as { key?: string })?.key === RECENT_KEY) {
      tried(op);
      throw new Error("Recent history unavailable");
    }
    return base<T>(capability, op, args);
  };
  return { ...f, tried };
}

it("can reopen and continue editing a valid file with a literal replacement character", async () => {
  const { ctx, unreadable } = fakeCtx({ "draft.txt": "Before", "malformed.txt": "Fixture with invalid bytes\0" });
  unreadable.add("malformed.txt");
  const next = "A literal \uFFFD in the document";
  await expect(worker["files.write.v1"]({ path: "draft.txt", content: next, expectedRevision: contentHash("Before") }, ctx))
    .resolves.toMatchObject({ revision: contentHash(next) });
  await expect(worker["files.read.v1"]({ path: "draft.txt" }, ctx))
    .resolves.toMatchObject({ preview: { kind: "text", content: next }, revision: contentHash(next) });
  const updated = `${next} again`;
  await expect(worker["files.write.v1"]({ path: "draft.txt", content: updated, expectedRevision: contentHash(next) }, ctx))
    .resolves.toMatchObject({ revision: contentHash(updated) });
  const failure = await worker["files.read.v1"]({ path: "malformed.txt" }, ctx);
  expect(failure.preview.kind).toBe("binary");
  expect(failure).not.toHaveProperty("revision");
});

it.each(["older.txt", "older.pdf"])("does not record a comparison read as a recent preview (%s)", async path => {
  const { ctx, store, calls } = fakeCtx({ [path]:"Previous file", "newer.txt":"Latest opened file" });
  await worker["files.read.v1"]({ path }, ctx);
  await worker["files.read.v1"]({ path:"newer.txt" }, ctx);
  const original = structuredClone(store.get(RECENT_KEY));
  const before = calls.length;
  const comparison = { path, trackRecent:false };
  const result = await worker["files.read.v1"](comparison, ctx);
  expect(result.path).toBe(path);
  if (path.endsWith(".txt")) expect(result).toMatchObject({
    preview:{ kind:"text", content:"Previous file" }, revision:contentHash("Previous file"),
  });
  else expect(result.preview.kind).toBe("pdf");
  expect(store.get(RECENT_KEY)).toEqual(original);
  expect(calls.slice(before).every(call => call.capability === "host.fs" && ["stat", "read"].includes(call.op))).toBe(true);
  await worker["files.read.v1"]({ path }, ctx);
  expect((store.get(RECENT_KEY) as { path:string }[]).map(row => row.path)).toEqual([path, "newer.txt"]);
});

describe("Files when Recent history is unavailable", () => {
  it.each(["get", "set"] as const)("opens readable text and PDFs when the Recent %s fails", async op => {
    const { ctx, tried } = withUnavailableRecent({ "a.txt": "Fixture text", "b.pdf": "pdf" }, op);
    await expect(worker["files.read.v1"]({ path: "a.txt" }, ctx)).resolves.toMatchObject({
      preview: { kind: "text", content: "Fixture text" }, revision: contentHash("Fixture text"),
    });
    await expect(worker["files.read.v1"]({ path: "b.pdf" }, ctx)).resolves.toMatchObject({ preview: { kind: "pdf" } });
    expect(tried).toHaveBeenCalledTimes(2);
  });

  it("confirms the exact saved revision and its Undo, without replaying the write when Recent fails", async () => {
    const path = "notes.txt";
    const { ctx, files, calls, tried } = withUnavailableRecent({ [path]: "before" }, "set");
    const saved = await worker["files.write.v1"]({ path, content: "after", expectedRevision: contentHash("before") }, ctx);
    expect(saved).toMatchObject({
      revision: contentHash("after"),
      checkpointId: expect.any(String),
      undo: { action: "files.checkpoint.restore.v1", input: { review: { path, currentHash: contentHash("after") } } },
    });
    expect(files.get(path)?.content).toBe("after");
    expect(calls.filter(c => c.capability === "host.fs" && c.op === "write")).toHaveLength(1);
    expect(tried).toHaveBeenCalledOnce();
  });

  it("confirms a completed restore and the safety copy keeping the replaced text when Recent fails", async () => {
    const path = "notes.txt";
    const { ctx, files, calls, tried } = withUnavailableRecent({ [path]: "old checkpoint text" }, "get");
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path }, ctx);
    files.set(path, { content: "keep this edit", kind: "file", mtime: 102 });
    const diff = await worker["files.checkpoint.diff.v1"]({ id: checkpoint.id }, ctx);
    const restored = await worker["files.checkpoint.restore.v1"]({ id: checkpoint.id, review: diff.review }, ctx);
    expect(restored).toMatchObject({
      restored: true, path, safetyCheckpointId: expect.any(String),
      undo: { action: "files.checkpoint.restore.v1", input: { id: restored.safetyCheckpointId } },
    });
    expect((await worker["files.checkpoint.diff.v1"]({ id: restored.safetyCheckpointId ?? "missing" }, ctx)).diff).toContain("-keep this edit");
    expect(files.get(path)?.content).toBe("old checkpoint text");
    expect(calls.filter(c => c.capability === "host.fs" && c.op === "write")).toHaveLength(1);
    expect(tried).toHaveBeenCalledOnce();
  });
});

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
  it("answers a missing or non-folder path with a caller error code, not a worker fault", async () => {
    const { ctx } = fakeCtx({ "README.md": "hello" });
    await expect(worker["files.list.v1"]({ path: ".mini/commands" }, ctx)).rejects.toMatchObject({ code: "not_found", message: ".mini/commands is not an accessible folder." });
    await expect(worker["files.list.v1"]({ path: "README.md" }, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["files.read.v1"]({ path: "gone.md" }, ctx)).rejects.toMatchObject({ code: "not_found" });
  });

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
  it("says of a name with a space at its start or end that Files cannot open it, before anyone tries", async () => {
    const { ctx } = fakeCtx({ " first.txt": "a", "last.txt ": "b", "last.txt": "c", "docs/ inside.txt": "d" });
    const at = async (path: string) => Object.fromEntries((await worker["files.list.v1"]({ path }, ctx)).entries.map((e) => [e.name, e.blockReason]));
    const reason = "Files cannot open names that start or end with a space. Rename the item outside Mini.";
    expect(await at("")).toEqual({ " first.txt": reason, "last.txt ": reason, "last.txt": undefined, docs: undefined });
    expect(await at("docs")).toEqual({ " inside.txt": undefined });
    expect((await worker["files.read.v1"]({ path: "docs/ inside.txt" }, ctx)).preview.content).toBe("d");
    await expect(worker["files.read.v1"]({ path: "last.txt " }, ctx)).rejects.toThrow(reason);
  });
  it("does not offer a literal backslash filename that would open a different file", async () => {
    const literal = "reports\\annual.txt";
    const nested = "reports/annual.txt";
    const { ctx } = fakeCtx({ [literal]: "Top-level fixture", [nested]: "Different nested fixture" });
    const listed = await worker["files.list.v1"]({}, ctx);
    expect(listed.entries.find(e => e.path === literal)).toMatchObject({
      blocked: true, blockReason: expect.stringMatching(/backslash/),
    });
    expect((await worker["files.list.v1"]({ path: "reports" }, ctx)).entries).toMatchObject([{ path: nested, blocked: false }]);
    expect(await worker["files.read.v1"]({ path: nested }, ctx)).toMatchObject({ preview: { content: "Different nested fixture" } });
  });

  it("omits unopenable backslash filenames from name and content matches, without hiding normal nested matches", async () => {
    const { ctx } = fakeCtx({ "reports\\annual.txt": "Top-level fixture", "reports/annual.txt": "Nested fixture" });
    const byName = await worker["files.search.v1"]({ query: "annual.txt" }, ctx);
    const byText = await worker["files.search.v1"]({ query: "Top-level fixture" }, ctx);
    expect(byName).toMatchObject({ results: [{ path: "reports/annual.txt", match: "name" }], truncated: true });
    expect(byText).toMatchObject({ results: [], truncated: true });
  });

  it("finds a name and words whichever way their accents are written", async () => {
    // From an older Mac or its zip: é is an e and a mark after it.
    const { ctx } = fakeCtx({ ["R\u00e9sum\u00e9.pdf".normalize("NFD")]: "x", "mail.txt": `Gr\u00fc\u00dfe aus ${"M\u00fcnchen".normalize("NFD")}, bald`, ["B\u00fccher/notes.txt".normalize("NFD")]: "x", "In/scan.pdf": "x" });
    for (const query of ["r\u00e9sum\u00e9", "r\u00e9sum\u00e9".normalize("NFD")]) {
      expect((await worker["files.search.v1"]({ query }, ctx)).results.map((r) => r.match)).toEqual(["name"]);
      expect(JSON.stringify(await worker["files.launcher.search.v1"]({ query }, ctx)).normalize("NFC")).toContain("R\u00e9sum\u00e9.pdf");
    }
    const [text] = (await worker["files.search.v1"]({ query: "m\u00fcnchen" }, ctx)).results;
    expect(text).toMatchObject({ path: "mail.txt", match: "text" }); expect(text?.snippet?.normalize("NFC")).toContain("aus M\u00fcnchen, bald");
    // A folder asked for by the same name is the same folder.
    expect((await worker["files.move.v1"]({ path: "In/scan.pdf", to: "B\u00fccher", makeFolder: true }, ctx)).path).toBe("B\u00fccher/scan.pdf".normalize("NFD"));
  });

  it("searches file names and bounded text recursively", async () => {
    const { ctx } = fakeCtx({ "src/needle.ts": "text", "src/app.ts": "safe keyword appears", "other.txt": "unrelated" });
    const found = await worker["files.search.v1"]({ query: "needle" }, ctx);
    expect(found.results.map((r) => r.path)).toEqual(["src/needle.ts"]);
    const text = await worker["files.search.v1"]({ query: "keyword" }, ctx);
    expect(text.results[0]).toMatchObject({ path: "src/app.ts", match: "text", snippet: expect.stringContaining("keyword") });
  });
  it("finds a file by name in a folder of thousands, and past the text it may read", async () => {
    const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`Photos/IMG_${i}.jpg`, ""]));
    const { ctx } = fakeCtx({ ...many, "z/big1.txt": "x".repeat(600), "z/big2.txt": "x".repeat(600), "z/later/lease.txt": "x" });
    expect(await worker["files.search.v1"]({ query: "IMG_4711", path: "Photos" }, ctx)).toMatchObject({ results: [{ path: "Photos/IMG_4711.jpg" }], stopped: false });
    // The text to read is used up; the names are still looked at.
    expect(await worker["files.search.v1"]({ query: "lease", byteBudget: 700 }, ctx)).toMatchObject({ results: [{ path: "z/later/lease.txt", match: "name" }], stopped: true });
  });
  it("looks in the nearest folders first, and in installed packages last", async () => {
    const parts = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`node_modules/pkg/budget-${i}.txt`, "x"]));
    const { ctx } = fakeCtx({ ...parts, "a/budget.txt": "x", "z/deep/er/budget.txt": "x", "docs/plan.txt": "the budget" });
    const found = await worker["files.search.v1"]({ query: "budget" }, ctx);
    expect(found.results.slice(0, 4).map((r) => r.path)).toEqual(["a/budget.txt", "docs/plan.txt", "z/deep/er/budget.txt", "node_modules/pkg/budget-0.txt"]);
    expect(found).toMatchObject({ stopped: true }); expect(found.results).toHaveLength(200);
  });
  it("looks only at names when asked to, and opens no file", async () => {
    const { ctx } = fakeCtx({ "a/Invoices/x.txt": "Invoices", "b/list.txt": "Invoices" });
    const cap = vi.spyOn(ctx, "cap");
    const found = await worker["files.search.v1"]({ query: "Invoices", folders: true, namesOnly: true }, ctx);
    expect(found).toMatchObject({ results: [{ path: "a/Invoices", kind: "dir", match: "name" }], truncated: false, bytesScanned: 0 });
    expect(cap.mock.calls.some(([, op]) => op === "read")).toBe(false);
  });
  it("finds Greek sigma in both forms in Files names and text", async () => {
    const { ctx } = fakeCtx({
      "docs/ΟΣ-plan.md": "File name only.",
      "docs/other.txt": "An example: Ος-plan in the text.",
      "docs/lower.txt": "An example: οσ-plan in the text.",
    });
    const found = await worker["files.search.v1"]({ query: "Σ-plan", path: "docs" }, ctx);
    expect(found.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "docs/ΟΣ-plan.md", match: "name" }),
      expect.objectContaining({ path: "docs/other.txt", match: "text", snippet: expect.stringContaining("Ος-plan") }),
      expect.objectContaining({ path: "docs/lower.txt", match: "text", snippet: expect.stringContaining("οσ-plan") }),
    ]));
    expect(found.results).toHaveLength(3);
    expect(found.truncated).toBe(false);
  });

  it("returns known Files matches but flags an unchecked file or vanished folder", async () => {
    const { ctx, unreadable } = fakeCtx({ "docs/readable.txt": "A needle here.", "docs/unknown.txt": "\0 A second needle." });
    unreadable.add("docs/unknown.txt");
    const found = await worker["files.search.v1"]({ query: "needle", path: "docs" }, ctx);
    expect(found).toMatchObject({ results: [expect.objectContaining({ path: "docs/readable.txt" })], truncated: true });
    expect(await worker["files.search.v1"]({ query: "needle", path: "docs/vanished" }, ctx))
      .toMatchObject({ results: [], truncated: true });
    unreadable.clear();
    expect(await worker["files.search.v1"]({ query: "absent", path: "docs" }, ctx))
      .toMatchObject({ results: [], truncated: false });
  });

  it("marks a Files search incomplete when the folder depth limit leaves a subtree unchecked", async () => {
    const { ctx } = fakeCtx({ "one/two/found.txt": "contains the needle", "one/near.txt": "no match" });
    const shallow = await worker["files.search.v1"]({ query: "needle", maxDepth: 1 }, ctx);
    expect(shallow).toMatchObject({ results: [], truncated: true });
    const deep = await worker["files.search.v1"]({ query: "needle", maxDepth: 2 }, ctx);
    expect(deep).toMatchObject({ results: [expect.objectContaining({ path: "one/two/found.txt" })], truncated: false });
  });

  it("shows the actual Files text match after a long case-expanding prefix", async () => {
    const { ctx } = fakeCtx({ "source.txt": `${"İ".repeat(170)} Exact NEEDLE here. ${"x".repeat(210)}` });
    const found = await worker["files.search.v1"]({ query: "needle" }, ctx);
    expect(found.results).toEqual([expect.objectContaining({
      path: "source.txt", match: "text", snippet: expect.stringContaining("Exact NEEDLE here."),
    })]);
    expect(found.results[0]?.snippet?.length).toBeLessThanOrEqual(146);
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
  it("answers the text as it was read only when it is asked for, a table's too, with its revision and within the same limits", async () => {
    const csv = `\ufeffa;b\r\n${'"x\ny";1\r\n'.repeat(400)}no break`;
    const { ctx, files } = fakeCtx({ "rows.csv": csv, "data.json": '{"ok":true}', "guide.md": "# T", "odd.csv": "a\0b", "big.csv": "x".repeat(50) });
    const read = (path: string, more: object = {}) => worker["files.read.v1"]({ path, trackRecent: false, ...more }, ctx);
    const plain = await read("rows.csv"), asked = await read("rows.csv", { source: true });
    expect(plain.preview).not.toHaveProperty("source");
    expect(asked).toEqual({ ...plain, preview: { ...plain.preview, source: csv } });
    expect(asked.preview.rows?.length).toBeLessThan(400);
    expect((await read("guide.md")).preview).not.toHaveProperty("source");
    expect((await read("guide.md", { source: true })).preview).toMatchObject({ content: "# T", source: "# T" });
    expect((await read("data.json", { source: "yes" })).preview.source).toBe('{"ok":true}');
    expect((await read("rows.csv", { source: "yes" })).preview).not.toHaveProperty("source");
    expect((await read("odd.csv", { source: true })).preview).toMatchObject({ kind: "binary" });
    expect((await read("odd.csv", { source: true })).preview).not.toHaveProperty("source");
    expect((await read("big.csv", { source: true, maxBytes: 10 })).preview).toEqual(expect.not.objectContaining({ source: expect.anything() }));
    // The revision that came with the text is the one a change is guarded with.
    files.set("rows.csv", { content: `${csv}!`, kind: "file", mtime: 2 });
    await expect(worker["files.write.v1"]({ path: "rows.csv", content: "mine", expectedRevision: asked.revision }, ctx)).rejects.toMatchObject({ code: "conflict" });
  });
  it.each(["docs.v1/pdf", "png", "json", "csv"])("opens an extensionless text file named %s as editable text", async (path) => {
    const content = "My plain-text notes";
    const { ctx } = fakeCtx({ [path]: content });
    await expect(worker["files.read.v1"]({ path }, ctx)).resolves.toMatchObject({
      path, preview: { kind: "text", content }, revision: expect.any(String),
    });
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
  it("keeps both checkpoints restorable when pruning runs between snapshot write and publication", async () => {
    const written = deferred();
    const pause = deferred();
    const path = "notes.txt";
    const { ctx, files } = fakeCtx({ [path]: "first" }, async (_key, value) => {
      if (value !== "first") return;
      written.resolve();
      await pause.promise;
    });
    const first = worker["files.checkpoint.create.v1"]({ path }, ctx);
    await written.promise;
    files.set(path, { content: "second", kind: "file", mtime: 101 });
    const second = await Promise.resolve(worker["files.checkpoint.create.v1"]({ path }, ctx))
      .finally(pause.resolve);
    const { checkpoint } = await first;
    await worker["files.checkpoint.restore.v1"]({ id: checkpoint.id }, ctx);
    expect(files.get(path)?.content).toBe("first");
    await worker["files.checkpoint.restore.v1"]({ id: second.checkpoint.id }, ctx);
    expect(files.get(path)?.content).toBe("second");
  });
  it("reclaims an abandoned snapshot and prevents its delayed publisher from committing", async () => {
    const written = deferred();
    const pause = deferred();
    const { ctx, store } = fakeCtx({ "old.txt": "abandoned", "new.txt": "keep" }, async (_key, value) => {
      if (value !== "abandoned") return;
      written.resolve();
      await pause.promise;
    });
    const first = worker["files.checkpoint.create.v1"]({ path: "old.txt" }, ctx);
    await written.promise;
    const rejected = expect(first).rejects.toThrow(/expired before it could be saved/);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
    try {
      expect((await worker["files.checkpoint.list.v1"]({}, ctx)).checkpoints).toEqual([]);
      const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "new.txt" }, ctx);
      expect([...store.keys()].sort()).toEqual([CHECKPOINT_PREFIX + checkpoint.id, checkpoint.contentKey].sort());
    } finally {
      pause.resolve();
      clock.mockRestore();
    }
    await rejected;
  });
  it("reports the serialized size limit before replacing the pre-edit file", async () => {
    const path = "notes.txt";
    const before = '"'.repeat(512 * 1024);
    const { ctx, files, calls } = fakeCtx({ [path]: before });
    await expect(worker["files.checkpoint.create.v1"]({ path }, ctx)).rejects.toThrow(/too large to checkpoint.*up to about 1 MB/);
    await expect(worker["files.write.v1"]({ path, content: "new" }, ctx)).rejects.toThrow(/too large to checkpoint.*up to about 1 MB/);
    expect(files.get(path)?.content).toBe(before);
    expect(calls.some((call) => call.op === "set" || call.op === "write")).toBe(false);
  });
  it("accepts a snapshot at exactly 1 MiB of JSON-encoded UTF-8", async () => {
    const path = "notes.txt";
    const content = "é".repeat(512 * 1024 - 1);
    const { ctx, store } = fakeCtx({ [path]: content });
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path }, ctx);
    expect(checkpoint.size).toBe(1024 * 1024 - 2);
    expect(store.get(checkpoint.contentKey)).toBe(content);
  });
  it("keeps the current file when a restore safety checkpoint is too large", async () => {
    const path = "notes.txt";
    const before = "x".repeat(1024 * 1024 + 1);
    const { ctx, files } = fakeCtx({ [path]: "original" });
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path }, ctx);
    expect(await worker["files.write.v1"]({ path, content: before, checkpoint: false }, ctx))
      .toEqual({ path, bytes: before.length });
    await expect(worker["files.checkpoint.restore.v1"]({ id: checkpoint.id }, ctx)).rejects.toThrow(/too large to checkpoint.*up to about 1 MB/);
    expect(files.get(path)?.content).toBe(before);
    expect((await worker["files.checkpoint.list.v1"]({}, ctx)).checkpoints).toEqual([checkpoint]);
  });
  it("retains shared historical content until the last referencing checkpoint expires", async () => {
    const { ctx, files, store } = fakeCtx({ "keep.txt": "edited", "new.txt": "new" });
    function seed(id: string, path: string, content: string, createdAt: number) {
      const hash = contentHash(content);
      const checkpoint: Checkpoint = { id, path, hash, size: content.length, contentKey: SNAPSHOT_PREFIX + hash, createdAt, label: "Historical" };
      store.set(CHECKPOINT_PREFIX + id, checkpoint);
      store.set(checkpoint.contentKey, content);
      return checkpoint;
    }
    const evicted = seed("cp_oldest", "old.txt", "shared", 1);
    const historical = seed("cp_historical", "keep.txt", "shared", 2);
    for (let i = 2; i < MAX_CHECKPOINTS; i++) seed(`cp_${i}`, `f${i}.txt`, String(i), i + 1);

    await worker["files.checkpoint.create.v1"]({ path: "new.txt" }, ctx);
    expect(store.has(CHECKPOINT_PREFIX + evicted.id)).toBe(false);
    expect(store.get(historical.contentKey)).toBe("shared");
    expect((await worker["files.checkpoint.diff.v1"]({ id: historical.id }, ctx)).diff).toContain("-shared");
    const restored = await worker["files.checkpoint.restore.v1"]({ id: historical.id }, ctx);
    expect(restored.safetyCheckpointId).toBeTruthy();
    expect(files.get(historical.path)?.content).toBe("shared");
    expect(store.has(historical.contentKey)).toBe(false);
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
  it("refuses an additional bookmark at the limit without removing saved folders", async () => {
    const { ctx, store, calls } = fakeCtx();
    const initial = Array.from({ length: 30 }, (_, index) => `folder-${index}`);
    store.set(BOOKMARK_KEY, initial);
    await expect(worker["files.bookmark.add.v1"]({ path: "one-too-many" }, ctx)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringContaining("Remove a bookmark"),
    });
    expect(store.get(BOOKMARK_KEY)).toEqual(initial);
    expect(calls.filter(call => call.op === "set")).toHaveLength(0);

    const first = "folder-0";
    expect(await worker["files.bookmark.add.v1"]({ path: first }, ctx)).toEqual({ bookmarks: initial });
    expect(calls.filter(call => call.op === "set")).toHaveLength(0);
    await worker["files.bookmark.remove.v1"]({ path: first }, ctx);
    await expect(worker["files.bookmark.add.v1"]({ path: "one-too-many" }, ctx)).resolves.toMatchObject({
      bookmarks: [...initial.slice(1), "one-too-many"],
    });
  });

  it("stores and removes safe workspace bookmarks", async () => {
    const { ctx } = fakeCtx({ "src/a.ts": "x" });
    expect((await worker["files.bookmark.add.v1"]({ path: "src" }, ctx)).bookmarks).toEqual(["src"]);
    expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual(["src"]);
    expect((await worker["files.bookmark.remove.v1"]({ path: "src" }, ctx)).bookmarks).toEqual([]);
  });
  it.each([
    ["invalid_input", 'file is not valid UTF-8 text; read it with encoding "base64"', true],
    ["invalid_input", "that path is not a file", false],
    ["forbidden", "Permission denied", false],
    ["not_found", "file not found", false],
  ] as const)("distinguishes host decode refusals from other read failures (%s: %s)", async (code, message, binary) => {
    const { ctx } = fakeCtx({ "sample.dat": "fixture" });
    const cap = ctx.cap.bind(ctx);
    const failure = Object.assign(new Error(message), { code });
    ctx.cap = async (capability, op, args) => {
      if (capability === "host.fs" && op === "read") throw failure;
      return cap(capability, op, args);
    };
    const result = worker["files.read.v1"]({ path: "sample.dat" }, ctx);
    if (binary) await expect(result).resolves.toMatchObject({ preview: { kind: "binary" } });
    else await expect(result).rejects.toBe(failure);
  });

  it("shows an image whose bytes are not valid text as an image, and other unreadable files as binary", async () => {
    const { ctx, files, unreadable } = fakeCtx();
    files.set("pic.png", { content: "x", kind: "file", mtime: 1 }); unreadable.add("pic.png");
    files.set("blob.dat", { content: "\0x", kind: "file", mtime: 1 }); unreadable.add("blob.dat");
    expect((await worker["files.read.v1"]({ path: "pic.png" }, ctx)).preview.kind).toBe("image");
    expect((await worker["files.read.v1"]({ path: "blob.dat" }, ctx)).preview.kind).toBe("binary");
  });
  it("reads and searches text from Windows that is not UTF-8, and never calls a program or a picture text", async () => {
    const { ctx, files, unreadable } = fakeCtx();
    const put = (path: string, raw: Buffer) => { files.set(path, { content: "", raw, kind: "file", mtime: 1 }); unreadable.add(path); };
    put("kunden.csv", Buffer.from("Name;Stadt\r\nM\u00fcller;K\u00f6ln\r\n", "latin1"));
    put("export.txt", Buffer.from("\ufeffM\u00fcller, K\u00f6ln", "utf16le"));
    put("tool.bin", Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0xff, 0xfe]));
    put("old.doc", Buffer.from("M\u00fcller", "latin1"));
    const read = async (path: string) => worker["files.read.v1"]({ path }, ctx);
    const table = await read("kunden.csv");
    expect(table.preview).toMatchObject({ kind: "csv", older: true, rows: [["Name", "Stadt"], ["M\u00fcller", "K\u00f6ln"]] });
    // No mark of its text: a guarded write must not take it for a file it can write over.
    expect(table).not.toHaveProperty("revision");
    expect((await read("export.txt")).preview).toMatchObject({ kind: "text", older: true, content: "M\u00fcller, K\u00f6ln" });
    expect([(await read("tool.bin")).preview.kind, (await read("old.doc")).preview.kind]).toEqual(["binary", "binary"]);
    const found = await worker["files.search.v1"]({ query: "k\u00f6ln" }, ctx);
    expect(found.results.map((r) => [r.path, r.match])).toEqual([["kunden.csv", "text"], ["export.txt", "text"]]);
  });
  it("keeps the file's raw text next to the JSON and HTML renderings, so the editor never saves a rewrite", async () => {
    const raw = '{"a":1,\n"b":2}', html = "<h1>Hi</h1><script>x()</script>";
    const { ctx } = fakeCtx({ "d.json": raw, "p.html": html });
    expect((await worker["files.read.v1"]({ path: "d.json" }, ctx)).preview).toMatchObject({ kind: "json", source: raw });
    expect((await worker["files.read.v1"]({ path: "p.html" }, ctx)).preview).toMatchObject({ kind: "html", source: html, content: "Hi" });
  });
  describe("create and rename", () => {
    it("creates a file in an existing folder and refuses duplicates, missing folders and bad names", async () => {
      const { ctx, files } = fakeCtx({ "src/a.ts": "a" });
      await worker["files.create.v1"]({ path: "src/new.ts", content: "hi" }, ctx);
      expect(files.get("src/new.ts")?.content).toBe("hi");
      await expect(worker["files.create.v1"]({ path: "src/new.ts" }, ctx)).rejects.toThrow(/already exists/);
      await expect(worker["files.create.v1"]({ path: "nope/x.ts" }, ctx)).rejects.toThrow(/does not exist/);
      await expect(worker["files.create.v1"]({ path: ".env" }, ctx)).rejects.toThrow(/blocked/);
      await expect(worker["files.create.v1"]({ path: "../x" }, ctx)).rejects.toThrow(/blocked|workspace/);
    });
    it("renames in place, validates the new name, refuses to overwrite, and carries bookmarks along", async () => {
      const { ctx, files } = fakeCtx({ "docs/a.md": "a", "docs/b.md": "b" });
      await worker["files.bookmark.add.v1"]({ path: "docs" }, ctx);
      await expect(worker["files.rename.v1"]({ path: "docs/a.md", name: "b.md" }, ctx)).rejects.toThrow(/already exists/);
      await expect(worker["files.rename.v1"]({ path: "docs/a.md", name: "x/y.md" }, ctx)).rejects.toThrow(/cannot contain/);
      await expect(worker["files.rename.v1"]({ path: "docs/a.md", name: "  " }, ctx)).rejects.toThrow(/Enter a name/);
      await expect(worker["files.rename.v1"]({ path: "docs/a.md", name: ".env" }, ctx)).rejects.toThrow(/blocked/);
      expect(await worker["files.rename.v1"]({ path: "docs/a.md", name: "c.md" }, ctx)).toMatchObject({ path: "docs/c.md", from: "docs/a.md" });
      expect(files.has("docs/c.md")).toBe(true);
      await worker["files.rename.v1"]({ path: "docs", name: "guides" }, ctx);
      expect(files.has("guides/b.md")).toBe(true);
      expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual(["guides"]);
    });
    it.each(["get", "set"] as const)("returns the confirmed rename when refreshing Recent cannot %s", async op => {
      const { ctx, store, files, tried } = withUnavailableRecent({ "a.txt": "Keep these bytes" }, op);
      store.set(RECENT_KEY, [{ path: "a.txt", size: 16, mtime: 100 }]);
      const result = worker["files.rename.v1"]({ path: "a.txt", name: "b.txt" }, ctx);
      try {
        await expect(result).resolves.toEqual({ path: "b.txt", from: "a.txt", trackingIncomplete: true });
      } finally {
        expect(files.has("a.txt")).toBe(false);
        expect(files.get("b.txt")?.content).toBe("Keep these bytes");
        expect(tried).toHaveBeenCalledExactlyOnceWith(op);
      }
    });

    it("moves checkpoints and Recent with a renamed file or folder, so a restore lands on the current name", async () => {
      const { ctx, files } = fakeCtx({ "docs/a.md": "one", "docs/sub/b.md": "two", "top.md": "t" });
      const a = await worker["files.checkpoint.create.v1"]({ path: "docs/a.md" }, ctx);
      const b = await worker["files.checkpoint.create.v1"]({ path: "docs/sub/b.md" }, ctx);
      await worker["files.read.v1"]({ path: "docs/a.md" }, ctx);
      await worker["files.rename.v1"]({ path: "docs/a.md", name: "z.md" }, ctx);
      await worker["files.rename.v1"]({ path: "docs", name: "guides" }, ctx);
      const listed = (await worker["files.checkpoint.list.v1"]({}, ctx)).checkpoints.map((c) => c.path).sort();
      expect(listed).toEqual(["guides/sub/b.md", "guides/z.md"]);
      expect((await worker["files.widget.recent.v1"]({}, ctx)).items?.some((i) => String((i as { subtitle?: string }).subtitle ?? "").includes("docs"))).toBeFalsy();
      files.set("guides/z.md", { content: "edited", kind: "file", mtime: 5 });
      const restored = await worker["files.checkpoint.restore.v1"]({ id: a.checkpoint.id }, ctx);
      expect(restored.path).toBe("guides/z.md");
      expect(files.get("guides/z.md")?.content).toBe("one");
      expect(files.has("docs/a.md")).toBe(false);
      expect((await worker["files.checkpoint.restore.v1"]({ id: b.checkpoint.id }, ctx)).path).toBe("guides/sub/b.md");
    });
    it("takes edits that were not saved along with a renamed or moved file, so they come back with it", async () => {
      const { ctx, store } = fakeCtx({ "docs/a.md": "a", "docs/b.md": "b", "other/x.md": "x" });
      for (const path of ["docs/a.md", "docs/b.md"]) store.set(draftKey(path), { path, text: `${path} typed`, base: "a", revision: "r" });
      await worker["files.rename.v1"]({ path: "docs/a.md", name: "z.md" }, ctx);
      await worker["files.move.v1"]({ path: "docs", to: "other" }, ctx);
      const kept = [...store].filter(([key]) => key.startsWith(DRAFT_PREFIX));
      expect(new Map(kept)).toEqual(new Map([
        [draftKey("other/docs/z.md"), { path: "other/docs/z.md", text: "docs/a.md typed", base: "a", revision: "r" }],
        [draftKey("other/docs/b.md"), { path: "other/docs/b.md", text: "docs/b.md typed", base: "a", revision: "r" }],
      ]));
    });

    it("handles rename edge cases: same name is a no-op, case-only works on a case-insensitive disk, clashes are refused", async () => {
      const { ctx, files, flags } = fakeCtx({ "a.txt": "a", "b.txt": "b", "Dir/x.txt": "x" });
      flags.caseInsensitive = true;
      expect(await worker["files.rename.v1"]({ path: "a.txt", name: "a.txt" }, ctx)).toEqual({ path: "a.txt", from: "a.txt" });
      await expect(worker["files.rename.v1"]({ path: "a.txt", name: "b.txt" }, ctx)).rejects.toThrow(/already exists/);
      await expect(worker["files.rename.v1"]({ path: "a.txt", name: "B.TXT" }, ctx)).rejects.toThrow(/already exists/);
      expect(files.get("b.txt")?.content).toBe("b");
      await worker["files.rename.v1"]({ path: "a.txt", name: "A.txt" }, ctx);
      expect([...files.keys()].filter((k) => k.toLowerCase() === "a.txt")).toEqual(["A.txt"]);
      await worker["files.rename.v1"]({ path: "Dir", name: "dir" }, ctx);
      expect(files.has("dir/x.txt")).toBe(true);
      expect([...files.keys()].some((k) => k.startsWith(".rename-"))).toBe(false);
    });
    it("renames a name whose accents are written the other way, on a disk that takes both ways for one name", async () => {
      const apart = "Re\u0301sume\u0301.txt", whole = "R\u00e9sum\u00e9.txt";
      const { ctx, files } = fakeCtx({ [`docs/${apart}`]: "mine", "docs/caf\u00e9.txt": "another" });
      const cap = ctx.cap.bind(ctx), fold = (path: string) => path.normalize("NFC").toLowerCase();
      // As a Mac's disk has it: any way to write the name finds the file.
      ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
        const { path, to } = (args ?? {}) as { path: string; to?: string };
        const on = (asked: string) => [...files.keys()].find((k) => fold(asked).endsWith(`/${fold(k)}`));
        if (capability === "host.fs" && op === "stat" && on(path)) return cap<T>(capability, op, { path: on(path) });
        if (capability === "host.fs" && op === "rename" && to && on(to)) throw Object.assign(new Error("something already exists at the destination"), { code: "conflict" });
        return cap<T>(capability, op, args);
      };
      await expect(worker["files.rename.v1"]({ path: `docs/${apart}`, name: whole.toLowerCase() }, ctx)).resolves.toMatchObject({ path: `docs/${whole.toLowerCase()}` });
      expect([...files.keys()].sort()).toEqual(["docs/caf\u00e9.txt", `docs/${whole.toLowerCase()}`].sort());
      await expect(worker["files.rename.v1"]({ path: `docs/${whole.toLowerCase()}`, name: "CAFE\u0301.txt" }, ctx)).rejects.toThrow(/already exists/);
    });
    it.each([false, true])("reports the recovery name only if rollback also fails (destination taken: %s)", async occupied => {
      const { ctx, files, flags, calls } = fakeCtx({ "docs/a.txt": "Original content" });
      flags.caseInsensitive = true;
      const cap = ctx.cap.bind(ctx);
      ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
        const to = (args as { to?: string })?.to;
        if (capability === "host.fs" && op === "rename" && to?.endsWith("/A.txt")) {
          if (occupied) files.set("docs/a.txt", { content: "Added while renaming", kind: "file", mtime: 102 });
          throw new Error("Destination refused the rename");
        }
        return cap<T>(capability, op, args);
      };
      const rename = worker["files.rename.v1"]({ path: "docs/a.txt", name: "A.txt" }, ctx);
      if (occupied) {
        const error = await Promise.resolve(rename).catch((failure: unknown) => failure);
        const temporary = [...files.keys()].find(path => path.startsWith("docs/.rename-"));
        if (!(error instanceof Error) || !temporary) throw new Error("Expected a refused rename and a retained temporary file");
        expect(error.message).toContain(temporary);
        expect(files.get(temporary)?.content).toBe("Original content");
        expect(files.get("docs/a.txt")?.content).toBe("Added while renaming");
        expect(calls.filter(call => call.op === "rename")).toHaveLength(2); // first move and one rollback; no retries
      } else {
        await expect(rename).rejects.toThrow("Destination refused the rename");
        expect([...files]).toMatchObject([["docs/a.txt", { content: "Original content" }]]);
      }
    });

    it.each([false, true])("gives a file its name back when Mini stopped halfway through a rename of its capitals (name taken since: %s)", async (taken) => {
      const { ctx, files, store, flags } = fakeCtx({ "docs/a.txt": "Original content" });
      flags.caseInsensitive = true;
      const cap = ctx.cap.bind(ctx);
      let stopped = false;
      ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
        if (stopped) throw new Error("Mini stopped");
        const out = await cap<T>(capability, op, args);
        if (op === "rename") stopped = true; // right after the first of the two steps
        return out;
      };
      await expect(worker["files.rename.v1"]({ path: "docs/a.txt", name: "A.txt" }, ctx)).rejects.toThrow();
      stopped = false; ctx.cap = cap as typeof ctx.cap;
      const hidden = [...files.keys()].find((path) => path.startsWith("docs/.rename-"));
      expect(files.get(hidden ?? "")?.content).toBe("Original content");
      if (taken) files.set("docs/a.txt", { content: "Another one", kind: "file", mtime: 5 });
      // It may still be under way.
      await worker["files.list.v1"]({ path: "docs", includeHidden: true }, ctx);
      expect(files.has(hidden ?? "")).toBe(true);
      const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
      const listed = await worker["files.list.v1"]({ path: "docs", includeHidden: true }, ctx);
      now.mockRestore();
      expect(listed.entries.map((e) => e.name).sort()).toEqual(taken ? ["a 2.txt", "a.txt"] : ["a.txt"]);
      expect(files.get(taken ? "docs/a 2.txt" : "docs/a.txt")?.content).toBe("Original content");
      if (taken) expect(files.get("docs/a.txt")?.content).toBe("Another one");
      expect([...store.keys()].filter((key) => key.startsWith("files:half-done:"))).toEqual([]);
    });

    it("refuses to create inside a blocked folder with a plain message", async () => {
      const { ctx, files } = fakeCtx({ ".ssh/id": "k" });
      await expect(worker["files.create.v1"]({ path: ".ssh/new.txt" }, ctx)).rejects.toThrow(/blocked|credential|private/i);
      expect(files.has(".ssh/new.txt")).toBe(false);
      await expect(worker["files.create.v1"]({ path: "a.txt", content: "x" }, ctx)).resolves.toBeTruthy();
      await expect(worker["files.create.v1"]({ path: "a.txt", content: "y" }, ctx)).rejects.toThrow(/already exists/);
      expect(files.get("a.txt")?.content).toBe("x");
    });
  });
});

it("does not restore over a file that appeared after reviewing it as missing", async () => {
  const path = "fixture.txt";
  const { ctx, files, calls } = fakeCtx({ [path]: "original checkpoint" });
  const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path }, ctx);
  files.delete(path);
  const comparison = await worker["files.checkpoint.diff.v1"]({ id: checkpoint.id }, ctx);
  expect(comparison.review).toEqual({ path, currentHash: null });

  files.set(path, { kind: "file", content: "created by another writer", mtime: 5 });
  await expect(worker["files.checkpoint.restore.v1"]({ id: checkpoint.id, review: comparison.review }, ctx)).rejects.toThrow("changed since you reviewed");
  expect(files.get(path)?.content).toBe("created by another writer");
  expect(calls.filter(call => call.capability === "host.fs" && ["create", "write"].includes(call.op))).toEqual([]);

  files.delete(path);
  const fresh = await worker["files.checkpoint.diff.v1"]({ id: checkpoint.id }, ctx);
  await worker["files.checkpoint.restore.v1"]({ id: checkpoint.id, review: fresh.review }, ctx);
  expect(files.get(path)?.content).toBe("original checkpoint");
  expect(calls.filter(call => call.capability === "host.fs" && ["create", "write"].includes(call.op)).map(call => call.op)).toEqual(["create"]);
});

it("refuses a reviewed Files save if the text has changed or the file is missing", async () => {
  const path = "notes.txt";
  const { ctx, files, calls } = fakeCtx({ [path]: "version A" });
  const read = await worker["files.read.v1"]({ path }, ctx);
  expect(read.revision).toBe(contentHash("version A"));
  calls.length = 0;

  files.set(path, { kind: "file", mtime: 100, content: "version B" });
  const input = { path, content: "new draft", expectedRevision: read.revision };
  await expect(worker["files.write.v1"](input, ctx)).rejects.toThrow("changed since you opened it");
  expect(files.get(path)?.content).toBe("version B");
  expect(calls.some(c => c.op === "write" || c.op === "set")).toBe(false);

  files.delete(path);
  await expect(worker["files.write.v1"](input, ctx)).rejects.toThrow("changed since you opened it");
  expect(files.has(path)).toBe(false);

  files.set(path, { kind: "file", mtime: 100, content: "version A" });
  const saved = await worker["files.write.v1"](input, ctx);
  expect(saved.revision).toBe(contentHash("new draft"));
  expect(files.get(path)?.content).toBe("new draft");
  expect(calls.filter(c => c.op === "write")).toHaveLength(1);
});

it("refuses a guarded save with the code conflict, and answers the new revision with no checkpoint when asked (Stain)", async () => {
  const path = "notes.txt";
  const { ctx, files, calls } = fakeCtx({ [path]: "version A" });
  const read = await worker["files.read.v1"]({ path }, ctx);
  files.set(path, { kind: "file", mtime: 100, content: "version B" });
  await expect(worker["files.write.v1"]({ path, content: "swapped", expectedRevision: read.revision, checkpoint: false }, ctx))
    .rejects.toMatchObject({ code: "conflict", message: "The file changed since you opened it. Review the current file before saving again." });
  expect(files.get(path)?.content).toBe("version B");
  await expect(worker["files.write.v1"]({ path: "gone.txt", content: "x", expectedRevision: read.revision }, ctx)).rejects.toMatchObject({ code: "conflict" });
  expect(files.has("gone.txt")).toBe(false);

  calls.length = 0;
  const now = await worker["files.read.v1"]({ path }, ctx);
  const saved = await worker["files.write.v1"]({ path, content: "swapped", expectedRevision: now.revision, checkpoint: false }, ctx);
  expect(saved).toEqual({ path, bytes: 7, revision: contentHash("swapped") });
  expect(files.get(path)?.content).toBe("swapped");
  expect(calls.some(c => c.capability === "storage.kv" && c.op === "set" && String(c.args?.key ?? "").startsWith(SNAPSHOT_PREFIX))).toBe(false);
  // Its Undo: the earlier text back, guarded by the revision the write answered.
  const back = await worker["files.write.v1"]({ path, content: "version B", expectedRevision: saved.revision, checkpoint: false }, ctx);
  expect(back.revision).toBe(contentHash("version B"));
  expect(files.get(path)?.content).toBe("version B");
});

it("keeps an unguarded save's failures as they were, with no conflict code", async () => {
  const { ctx } = fakeCtx({ "dir/a.txt": "x" });
  await expect(worker["files.write.v1"]({ path: "dir", content: "x" }, ctx)).rejects.not.toMatchObject({ code: "conflict" });
});

it("rechecks a reviewed Files save after the safety checkpoint", async () => {
  const path = "notes.txt";
  const checkpointing = deferred(), release = deferred();
  const { ctx, files, calls } = fakeCtx({ [path]: "version A" }, async (key) => {
    if (!key.startsWith(SNAPSHOT_PREFIX)) return;
    checkpointing.resolve();
    await release.promise;
  });
  const read = await worker["files.read.v1"]({ path }, ctx);
  const pending = worker["files.write.v1"]({ path, content: "own draft", expectedRevision: read.revision }, ctx);
  try {
    await checkpointing.promise;
    files.set(path, { kind: "file", mtime: 100, content: "version C" });
  } finally { release.resolve(); }
  await expect(pending).rejects.toThrow("changed since you opened it");
  expect(files.get(path)?.content).toBe("version C");
  expect(calls.some(c => c.op === "write")).toBe(false);
});

describe("searching by when a file was changed", () => {
  const tree = async () => {
    const f = fakeCtx({ "old.txt": "budget", "docs/plan.md": "the budget", "docs/deck.pdf": "x", ".hidden": "x" });
    const base = f.ctx.cap.bind(f.ctx), times: Record<string, number> = { "old.txt": 100, "plan.md": 2_000, "deck.pdf": 3_000, ".hidden": 2_500 };
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const out = await base<T>(capability, op, args);
      if (op !== "list") return out;
      const stamp = (e: { name: string }) => ({ ...e, mtime: times[e.name] ?? 100 });
      return (Array.isArray(out) ? out.map(stamp) : { ...out, entries: (out as { entries: { name: string }[] }).entries.map(stamp) }) as T;
    };
    return f.ctx;
  };
  it("lists what was changed in that time, newest first, with no words needed", async () => {
    const found = await worker["files.search.v1"]({ query: "", since: 1_000, until: 3_000 }, await tree());
    expect(found.results.map(r => [r.path, r.mtime])).toEqual([["docs/deck.pdf", 3_000], ["docs/plan.md", 2_000]]);
  });
  it("keeps to the words as well, and to the edges of the time", async () => {
    const ctx = await tree();
    expect((await worker["files.search.v1"]({ query: "budget", since: 1_000 }, ctx)).results.map(r => [r.path, r.match, r.mtime])).toEqual([["docs/plan.md", "text", 2_000]]);
    expect((await worker["files.search.v1"]({ query: "", until: 1_999 }, ctx)).results.map(r => r.path)).toEqual(["old.txt"]);
  });
  it("still needs words without a time, says when each was changed, and refuses a time that is none", async () => {
    const ctx = await tree();
    await expect(worker["files.search.v1"]({ query: " " }, ctx)).rejects.toThrow(/Enter a file name/);
    expect((await worker["files.search.v1"]({ query: "plan" }, ctx)).results[0]).toHaveProperty("mtime", 2_000);
    await expect(worker["files.search.v1"]({ query: "", since: "monday" as never }, ctx)).rejects.toThrow(/"since" must be a time/);
  });
});

describe("Files search and what it could not read", () => {
  it("skips what holds no words, counts what it knows by name only, and leaves folders out unless asked", async () => {
    const { ctx, unreadable } = fakeCtx({ "plans/a.txt": "x", "plan.png": "p", "b.zip": "z", "c.pdf": "p", "d.dat": "\0?", "big.txt": "y".repeat(100_001) });
    unreadable.add("d.dat");
    const found = await worker["files.search.v1"]({ query: "plan" }, ctx);
    expect(found).toMatchObject({ results: [{ path: "plan.png", mtime: 100 }], nameOnly: 3, stopped: false, truncated: true });
    expect((await worker["files.search.v1"]({ query: "plan", folders: true }, ctx)).results.map((r) => [r.path, r.kind])).toEqual(expect.arrayContaining([["plans", "dir"], ["plan.png", "file"]]));
  });
});

it("looks at an item in Trash by its id only, and changes nothing", async () => {
  const { ctx, files, unreadable } = fakeCtx({ "long.txt": "a".repeat(3000), "odd.dat": "?", "d/one.txt": "1", "keep.txt": "secret" });
  const { item } = await worker["files.trash.v1"]({ path: "long.txt" }, ctx);
  const before = [...files.keys()];
  expect(await worker["files.trash.look.v1"]({ id: item.id }, ctx)).toMatchObject({ kind: "file", text: "a".repeat(1200), more: true });
  expect([...files.keys()]).toEqual(before);
  for (const id of ["../keep.txt", "t_none", `${item.id}/../../keep.txt`]) await expect(worker["files.trash.look.v1"]({ id }, ctx)).rejects.toThrow("no longer in Trash");
  const odd = (await worker["files.trash.v1"]({ path: "odd.dat" }, ctx)).item;
  unreadable.add(`.mini-trash/${odd.id}/odd.dat`);
  expect(await worker["files.trash.look.v1"]({ id: odd.id }, ctx)).toEqual({ id: odd.id, kind: "file" });
});

describe("bookmarks that cannot be read", () => {
  it("a change leaves the list as it is and says so; a bad row stays beside the others", async () => {
    const { ctx, store } = fakeCtx({ "Trip/a.txt": "a" });
    const cut = { v: 2, folders: ["Money", "Trip"] };
    store.set(BOOKMARK_KEY, cut);
    for (const action of ["files.bookmark.add.v1", "files.bookmark.remove.v1"] as const)
      await expect(worker[action]({ path: "Trip" }, ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Nothing was changed") });
    expect(store.get(BOOKMARK_KEY)).toEqual(cut);
    expect(await worker["files.bookmark.list.v1"](undefined, ctx)).toEqual({ bookmarks: [] });
    store.set(BOOKMARK_KEY, ["Money", { path: "Home" }, null]);
    expect(await worker["files.bookmark.add.v1"]({ path: "Trip" }, ctx)).toMatchObject({ bookmarks: ["Money", "Trip"] });
    expect(store.get(BOOKMARK_KEY)).toEqual(["Money", "Trip", { path: "Home" }]);
  });
});
