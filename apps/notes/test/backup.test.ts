// Notes as Markdown files, some at a time (`notes.backup.v1`), through the worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_BYTES, byteLength, type BackupFile } from "../src/backup";
import { readMarkdownFile } from "../src/portable";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });
type Ctx = ReturnType<typeof fakeCtx>["ctx"];
let at = 1_000_000;
const make = async (text: string, ctx: Ctx) => { vi.setSystemTime(++at); return (await worker["notes.create.v1"]({ text }, ctx)).id; };
async function every(ctx: Ctx, input: { limit?: number; sinceMs?: number } = {}): Promise<{ files: BackupFile[]; calls: number }> {
  const files: BackupFile[] = [];
  let calls = 0;
  for (let cursor: string | undefined; ;) {
    const got = await worker["notes.backup.v1"]({ ...input, ...(cursor ? { cursor } : {}) }, ctx);
    calls++; files.push(...got.files);
    expect(got.count).toBe(got.files.length);
    if (!got.cursor) return { files, calls };
    cursor = got.cursor;
  }
}

describe("notes.backup.v1", () => {
  it("gives each note as its export does, under a safe name of its own, without Trash", async () => {
    const { ctx, calls } = fakeCtx();
    const a = await make("# Plan: a/b?\n\nOne #work", ctx);
    await make("plan ab", ctx); await make("", ctx); await make("Plan ab", ctx);
    const gone = await make("Gone", ctx);
    await worker["notes.delete.v1"]({ id: gone }, ctx);
    const writes = calls.filter((c) => c.op === "set").length;
    const got = await worker["notes.backup.v1"](undefined, ctx);
    expect(got).toMatchObject({ count: 4, text: "4 notes as Markdown files." });
    expect(got).not.toHaveProperty("cursor");
    expect(got.files[0]).toEqual({ name: "Plan ab.md", content: (await worker["notes.export.v1"]({ id: a }, ctx)).text });
    // Named as the person named them: a number, never an id, tells two of one name apart.
    expect(got.files.map((f) => f.name.toLowerCase()).filter((n) => n.startsWith("plan ab"))).toEqual(["plan ab.md", "plan ab 2.md", "plan ab 3.md"]);
    expect(new Set(got.files.map((f) => f.name.toLowerCase())).size).toBe(4);
    for (const f of got.files) expect(f.name).toMatch(/^[^\\/:*?"<>|]+\.md$/);
    expect(readMarkdownFile({ name: got.files[0]?.name, text: got.files[0]?.content })).toMatchObject({ ok: true, text: "# Plan: a/b?\n\nOne #work" });
    expect(calls.filter((c) => c.op === "set")).toHaveLength(writes);
  });

  it("goes on from the cursor until every note was given once, also when one is edited in between", async () => {
    const { ctx } = fakeCtx();
    const ids: string[] = [];
    for (let i = 0; i < 70; i++) ids.push(await make(`Note ${i}`, ctx));
    const { files, calls } = await every(ctx, { limit: 30 });
    expect(calls).toBe(3);
    expect(files.map((f) => f.name).sort()).toEqual(ids.map((_, i) => `Note ${i}.md`).sort());
    const first = await worker["notes.backup.v1"]({ limit: 30 }, ctx);
    expect(first.text).toBe("30 notes as Markdown files. There are more: ask again with the cursor.");
    await worker["notes.update.v1"]({ id: ids[0] ?? "", text: "Note 0 changed" }, ctx);
    expect((await worker["notes.backup.v1"]({ limit: 200, cursor: first.cursor }, ctx)).count).toBe(40);
    // Exactly as many as fit leaves no cursor behind.
    expect(await worker["notes.backup.v1"]({ limit: 70 }, ctx)).not.toHaveProperty("cursor");
  });

  it("keeps an answer to about a megabyte, and always gives at least one note", async () => {
    const { ctx } = fakeCtx();
    for (let i = 0; i < 4; i++) await make(`N${i}\n${"字".repeat(150_000)}`, ctx);
    const got = await worker["notes.backup.v1"]({}, ctx);
    expect(got.count).toBe(2);
    expect(got.files.reduce((n, f) => n + byteLength(f.content), 0)).toBeLessThanOrEqual(BACKUP_BYTES);
    expect((await every(ctx)).files).toHaveLength(4);
    expect(byteLength("aé字😀")).toBe(new TextEncoder().encode("aé字😀").length);
  });

  it("gives only what changed since a time, and says so when nothing did", async () => {
    const { ctx } = fakeCtx();
    const old = await make("Old", ctx);
    await make("Older", ctx);
    vi.setSystemTime(5_000_000);
    await worker["notes.update.v1"]({ id: old, text: "Old, changed" }, ctx);
    expect((await worker["notes.backup.v1"]({ sinceMs: 4_000_000 }, ctx)).files.map((f) => f.name)).toEqual(["Old, changed.md"]);
    expect(await worker["notes.backup.v1"]({ sinceMs: 6_000_000 }, ctx)).toEqual({ files: [], count: 0, text: "No notes changed since then." });
    expect((await worker["notes.backup.v1"]({}, fakeCtx().ctx)).text).toBe("There are no notes to back up.");
  });

  it.each(["notes.backup.v1", "notes.export.all.v1"] as const)("%s counts the notes it could not read once each, and says so", async (action) => {
    const { ctx, store } = fakeCtx();
    for (let i = 0; i < 5; i++) await make(`Note ${i}`, ctx);
    expect(await worker[action]({}, ctx)).not.toHaveProperty("notRead");
    store.set("note:a0", "cut sh"); store.set("note:n_", { id: "n_", blocks: [], updatedAt: 1 }); store.set("note:zz", { id: "zz", text: { rich: 1 } });
    // In Trash, or changed before the time asked for: it was not to be here anyway.
    store.set("note:zy", { id: "zy", blocks: [], trashedAt: 5 });
    let sum = 0, files = 0, calls = 0;
    for (let cursor = ""; ;) {
      const got = await worker[action]({ limit: 2, cursor }, ctx);
      calls++; sum += got.notRead ?? 0; files += got.files.length;
      if (!got.cursor) break;
      cursor = got.cursor;
    }
    expect({ sum, files, calls }).toEqual({ sum: 3, files: 5, calls: 3 });
    expect(await worker[action]({}, ctx)).toMatchObject({ count: 5, notRead: 3, text: "5 notes as Markdown files. 3 notes could not be read, so they are not here. They stay in Mini." });
    expect((await worker[action]({ sinceMs: 500 }, ctx)).notRead).toBe(2);
    const only = fakeCtx();
    only.store.set("note:a0", null); only.store.set("note:a1", 7);
    expect(await worker[action]({}, only.ctx)).toEqual({ files: [], count: 0, notRead: 1, text: "1 note could not be read, so it is not here. It stays in Mini." });
  });

  it("puts what could not be read in the folder too, for a caller that asks once", async () => {
    const { ctx, store } = fakeCtx();
    await make("Plan", ctx); store.set("note:a0", "cut sh");
    const got = await worker["notes.backup.v1"]({ limit: 2000, sayWhatIsLeft: true }, ctx);
    expect(got).toMatchObject({ count: 1, notRead: 1 });
    expect(got.files.map((f) => f.name)).toEqual(["0 Not all notes are here.md", "Plan.md"]);
    expect(got.files[0]?.content).toBe("1 note could not be read, so it is not here. It stays in Mini.\n");
  });

  it("says what is wrong with bad input", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["notes.backup.v1"]({ cursor: "../x" }, ctx)).rejects.toThrow('"cursor" must be the cursor of the answer before');
    await expect(worker["notes.backup.v1"]({ sinceMs: -1 }, ctx)).rejects.toThrow(/"sinceMs" must be a time/);
    await expect(worker["notes.backup.v1"]({ limit: 0 }, ctx)).rejects.toThrow('"limit" must be a positive number');
    expect(await worker["notes.backup.v1"]({ cursor: "" }, ctx)).toMatchObject({ count: 0 });
  });
});
