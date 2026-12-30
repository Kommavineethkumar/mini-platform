import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { CURRENT_REVISION, MAX_REVISIONS, REVISION_GAP_MS, meaningfulChange, recordRevision, revisionSummary, revisionTimeline } from "../src/core";
import type { Revision } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const rev = (id: string, text: string, at: number, savedAt = at): Revision => ({ id, text, at, savedAt });

describe("revision rules", () => {
  it("only whitespace, or nothing before, is not a meaningful change", () => {
    expect(meaningfulChange("Plan\nmilk", "Plan\n\nmilk  ")).toBe(false);
    expect(meaningfulChange("   ", "Plan")).toBe(false);
    expect(meaningfulChange("Plan", "Plan for the week")).toBe(true);
  });

  it("keeps the text before an editing burst, once per burst, deduplicated", () => {
    const first = recordRevision([], { text: "v1", updatedAt: 10 }, "v2", 1_000)!;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ text: "v1", at: 10, savedAt: 1_000 });
    expect(first[0].id).toMatch(/^r_[a-z0-9]+$/);
    // the next save in the same burst sets nothing aside
    expect(recordRevision(first, { text: "v2", updatedAt: 1_000 }, "v3", 1_000 + REVISION_GAP_MS - 1)).toBeNull();
    // …unless forced (a restore)
    expect(recordRevision(first, { text: "v2", updatedAt: 1_000 }, "v3", 1_001, { force: true })).toHaveLength(2);
    // after a pause, the version that stood is kept
    expect(recordRevision(first, { text: "v2", updatedAt: 1_000 }, "v3", 1_000 + REVISION_GAP_MS)).toHaveLength(2);
    // the same text twice in a row is one revision
    expect(recordRevision(first, { text: "v1", updatedAt: 10 }, "v9", 9_999_999)).toBeNull();
    expect(recordRevision(first, { text: "v1", updatedAt: 10 }, " v1 ", 9_999_999)).toBeNull();
  });

  it("is bounded to the newest ten", () => {
    let list: Revision[] = [];
    for (let i = 0; i < 14; i++) list = recordRevision(list, { text: `v${i}`, updatedAt: i }, `v${i + 1}`, i * REVISION_GAP_MS * 2)!;
    expect(list).toHaveLength(MAX_REVISIONS);
    expect(list.map((r) => r.text)).toEqual(["v4", "v5", "v6", "v7", "v8", "v9", "v10", "v11", "v12", "v13"]);
  });

  it("summarises versions against the text now and ends the timeline at the current version", () => {
    expect(revisionSummary("one two three", "one")).toBe("3 words · 2 words more than now");
    expect(revisionSummary("one", "one two")).toBe("1 word · 1 word fewer than now");
    expect(revisionSummary("a b", "c d")).toBe("2 words · same length as now");
    const items = revisionTimeline([rev("r_b", "# Second\nmore", 200), rev("r_a", "First", 100)], { text: "Now text", updatedAt: 150 });
    expect(items.map((i) => i.id)).toEqual(["r_a", "r_b", CURRENT_REVISION]);
    expect(items[1].label).toBe("Second");
    expect(items[2].ts).toBe(201); // always the newest detent
  });
});

describe("notes.revisions.* actions", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => vi.useRealTimers());
  const later = (ms = REVISION_GAP_MS) => vi.setSystemTime(Date.now() + ms);

  it("goes on keeping versions of a very long note, as many as storage takes, and can put one back", async () => {
    const { ctx, logs } = fakeCtx();
    // About 190,000 characters, and the same in letters of three bytes.
    for (const words of ["word ".repeat(38_000), "\u0928\u094b\u091f ".repeat(45_000)]) {
      const { id } = await worker["notes.create.v1"]({ text: `v0\n${words}` }, ctx);
      for (let i = 1; i <= 12; i++) { later(); await worker["notes.update.v1"]({ id, text: `v${i}\n${words}` }, ctx); }
      const { revisions } = await worker["notes.revisions.list.v1"]({ id }, ctx);
      expect(revisions[0].title).toBe("v11");
      expect(revisions.length).toBeGreaterThan(1);
      const oldest = revisions[revisions.length - 1];
      expect(oldest.title).toBe(`v${12 - revisions.length}`);
      const back = await worker["notes.revisions.restore.v1"]({ id, revisionId: oldest.id }, ctx);
      expect(back.note.title).toBe(oldest.title);
      expect((await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions[0].title).toBe("v12");
    }
    expect(logs.filter(([what]) => what === "revision not kept")).toEqual([]);
  });

  it("are declared in the manifest", () => {
    const ids = manifest.actions.map((a) => a.id);
    expect(ids).toContain("notes.revisions.list.v1");
    expect(ids).toContain("notes.revisions.restore.v1");
  });

  it("captures meaningful saves, lists newest first, and never leaks into notes.list", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Groceries\nmilk" }, ctx);
    expect((await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions).toEqual([]);
    later(); await worker["notes.update.v1"]({ id, text: "Groceries\nmilk, eggs" }, ctx);
    later(1_000); await worker["notes.update.v1"]({ id, text: "Groceries\nmilk, eggs, bread" }, ctx); // same burst
    later(); await worker["notes.update.v1"]({ id, text: "Groceries\nmilk, eggs, bread  " }, ctx); // whitespace only
    later(); await worker["notes.update.v1"]({ id, pinned: true }, ctx); // pin only
    later(); await worker["notes.update.v1"]({ id, text: "Groceries\noat milk" }, ctx);
    const { revisions } = await worker["notes.revisions.list.v1"]({ id }, ctx);
    expect(revisions.map((r) => r.text)).toEqual(["Groceries\nmilk, eggs, bread  ", "Groceries\nmilk"]);
    expect(revisions[0]).toMatchObject({ title: "Groceries", words: 4 });
    expect([...store.keys()].sort()).toEqual([`note:${id}`, `rev:${id}`]);
    expect((await worker["notes.list.v1"]({}, ctx)).notes).toHaveLength(1);
  });

  it("restores a revision, keeping the replaced text so the restore can be undone", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Draft one" }, ctx);
    later(); await worker["notes.update.v1"]({ id, text: "Draft two" }, ctx);
    const [first] = (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions;
    later(5); // well inside the burst window: a restore still keeps "Draft two"
    const r = await worker["notes.revisions.restore.v1"]({ id, revisionId: first.id, expectedWorkspace: "local:ws_1" }, ctx);
    expect(r).toMatchObject({ restored: true, note: { text: "Draft one", title: "Draft one" } });
    const after = (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions;
    expect(after.map((x) => x.text)).toEqual(["Draft two", "Draft one"]);
    // restoring the text the note already has changes nothing
    const again = await worker["notes.revisions.restore.v1"]({ id, revisionId: after[1].id }, ctx);
    expect(again.restored).toBe(false);
  });

  it.each(["Plan\n\nmilk  ", ""])("can undo a restore over the exact text %j", async (text) => {
    const { ctx } = fakeCtx();
    const prior = "Plan\nmilk";
    const { id } = await worker["notes.create.v1"]({ text: prior }, ctx);
    later(); await worker["notes.update.v1"]({ id, text: "Alternate plan" }, ctx);
    later(); await worker["notes.update.v1"]({ id, text }, ctx);
    const before = (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions;
    const original = before.find((revision) => revision.text === prior);
    if (!original) throw new Error("The fixture needs the original plan in its history.");
    await worker["notes.revisions.restore.v1"]({ id, revisionId: original.id }, ctx);
    const [undo] = (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions;
    expect(undo?.text).toBe(text);
    if (!undo) throw new Error("The restore should have kept an undo version.");
    const restored = await worker["notes.revisions.restore.v1"]({ id, revisionId: undo.id }, ctx);
    expect(restored.note.text).toBe(text);
  });

  it("keeps the current text when the revision needed to undo a restore cannot be saved", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "First draft" }, ctx);
    later(); await worker["notes.update.v1"]({ id, text: "Current draft" }, ctx);
    const { revisions } = await worker["notes.revisions.list.v1"]({ id }, ctx);
    expect(revisions).toHaveLength(1);
    const revision = revisions[0];
    if (!revision) throw new Error("The fixture needs a revision to restore.");
    const cap = ctx.cap.bind(ctx);
    ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "setGuarded" && (args as { key?: string } | undefined)?.key === `rev:${id}`) {
        throw new Error("Revision value is too large");
      }
      return cap<T>(capability, op, args);
    };
    await expect(worker["notes.revisions.restore.v1"]({ id, revisionId: revision.id, expectedWorkspace: "local:ws_1" }, ctx)).rejects
      .toThrow("Could not keep the current text in version history.");
    expect(store.get(`note:${id}`)).toMatchObject({ text: "Current draft" });
    expect((await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions).toEqual(revisions);
  });

  it("guards restores by workspace, forwards the guard, and explains unknown ids", async () => {
    const { ctx, calls } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Original" }, ctx);
    later(); await worker["notes.update.v1"]({ id, text: "Changed", expectedWorkspace: "local:ws_1" }, ctx);
    expect(calls.filter((c) => c.args.key === `rev:${id}`).map((c) => [c.op, c.args.expectedWorkspace])).toEqual([["getGuarded", "local:ws_1"], ["setGuarded", "local:ws_1"]]);
    const [only] = (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions;
    calls.length = 0;
    await expect(worker["notes.revisions.restore.v1"]({ id, revisionId: only.id, expectedWorkspace: "local:ws_2" }, ctx)).rejects.toThrow(/Workspace changed/);
    expect(calls).toEqual([]);
    await expect(worker["notes.revisions.restore.v1"]({ id, revisionId: "r_nope" }, ctx)).rejects.toThrow(/no longer kept/);
    await expect(worker["notes.revisions.restore.v1"]({ id, revisionId: "bad id" }, ctx)).rejects.toThrow(/revisionId/);
    await expect(worker["notes.revisions.list.v1"]({ id: "n_missing" }, ctx)).rejects.toThrow(/No note/);
  });

  it("a failing history write never fails the save, and deleting a note drops its history", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Keep me" }, ctx);
    const cap = ctx.cap.bind(ctx);
    ctx.cap = (async (capability: string, op: string, args: any) => {
      if (args?.key?.startsWith("rev:") && op.startsWith("set")) throw new Error("disk full");
      return cap(capability, op, args);
    }) as typeof ctx.cap;
    later(); await worker["notes.update.v1"]({ id, text: "Still saved" }, ctx);
    expect((store.get(`note:${id}`) as { text: string }).text).toBe("Still saved");
    ctx.cap = cap;
    later(); await worker["notes.update.v1"]({ id, text: "Saved again" }, ctx);
    expect(store.has(`rev:${id}`)).toBe(true);
    // Trash keeps the note and its history so a restore brings both back…
    await worker["notes.delete.v1"]({ id }, ctx);
    expect([...store.keys()].sort()).toEqual([`note:${id}`, `rev:${id}`]);
    // …and deleting for good drops both.
    await worker["notes.delete.v1"]({ id, permanent: true }, ctx);
    expect([...store.keys()]).toEqual([]);
  });
});
