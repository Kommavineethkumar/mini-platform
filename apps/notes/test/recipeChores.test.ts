// What Mini's ready-made recipes ask of Notes: a part of a note written again each time, a note copied for another round, the
// notes left alone for a while, and a whole library backed up in one answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendAsk, appendText } from "../src/append";
import { copiedText, copyAsk } from "../src/copyNote";
import type { UndoHint } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 24, 12);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });
type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const make = async (text: string, ctx: Ctx, more: { at?: number; pinned?: boolean } = {}) => { vi.setSystemTime(more.at ?? Date.now() + 1); const { id } = await worker["notes.create.v1"]({ text, pinned: more.pinned }, ctx); return id; };
const textOf = async (id: string, ctx: Ctx) => (await worker["notes.get.v1"]({ id }, ctx)).note.text;
const undo = (u: UndoHint | undefined, ctx: Ctx) => (worker as unknown as Record<string, (i: unknown, c: Ctx) => Promise<unknown>>)[u?.action ?? ""]?.(u?.input, ctx);

describe("replace", () => {
  const put = (note: string, text: string, heading = "In my notes") => appendText(note, appendAsk({ id: "n_1", text, heading, replace: true }));
  it("puts the text in place of all under the heading, its smaller headings too, and leaves the rest", () => {
    const first = put("# Open to-dos\n\nMine: call Ann", "### Plan\n\n- a\n\n### Trip\n\n- b");
    expect(first).toBe("# Open to-dos\n\nMine: call Ann\n\n## In my notes\n\n### Plan\n\n- a\n\n### Trip\n\n- b");
    const second = put(`${first}\n\n## Later\n\n- keep me`, "### Trip\n\n- c");
    expect(second).toBe("# Open to-dos\n\nMine: call Ann\n\n## In my notes\n\n### Trip\n\n- c\n\n## Later\n\n- keep me");
    expect(put(second, "### Trip\n\n- c")).toBe(second);
  });
  it("finds its own part again whatever level the heading was on, and never takes the title for it", () => {
    let note = put("# T\n\n### In my notes\n\nold", "### Plan\n\n- a");
    expect(note).toBe("# T\n\n## In my notes\n\n### Plan\n\n- a");
    note = put(note, "### Trip\n\n- b");
    expect(note).toBe("# T\n\n## In my notes\n\n### Trip\n\n- b");
    expect(put("# In my notes\n\nWords", "x")).toBe("# In my notes\n\nWords\n\n## In my notes\n\nx");
    expect(put("# T\n\n### One\n\nx", "### Plan\n\n- a")).toBe("# T\n\n### One\n\nx\n\n## In my notes\n\n### Plan\n\n- a");
  });
  it("needs a heading, so it never takes a whole note", () => {
    expect(() => appendAsk({ id: "n_1", text: "x", replace: true })).toThrow(/needs a "heading"/);
    expect(() => appendAsk({ id: "n_1", text: "x", heading: "H", replace: "yes" })).toThrow(/true or false/);
  });
  it("keeps the note as it was, also twice in one minute, so each time can be undone", async () => {
    const { ctx } = fakeCtx();
    const say = (text: string) => worker["notes.append.v1"]({ title: "Open to-dos", heading: "In my notes", text, replace: true }, ctx);
    const { id, created } = await say("- one");
    expect(created).toBe(true);
    for (const text of ["- two", "- three"]) {
      vi.setSystemTime(Date.now() + 1000);
      const before = await textOf(id, ctx), out = await say(text);
      expect(out).toMatchObject({ id, created: false, undo: { action: "notes.revisions.restore.v1" } });
      await undo(out.undo, ctx);
      expect(await textOf(id, ctx)).toBe(before);
      vi.setSystemTime(Date.now() + 1000);
      await say(text);
    }
    expect((await say("- three")).undo).toBeUndefined(); // nothing changed
  });
});

describe("notes.copy.v1", () => {
  const LIST = "# Packing 2026-11-01 \r\n\r\n- [x] Socks\r\n  the warm ones\r\n  - [ ] Wash them\r\n- [ ] Tent\r\n```\r\n- [x] code\r\n```\r\nEnd";
  it("adds words to the title, a date in place of the last one", () => {
    const add = (text: string, addToTitle: string) => copiedText(text, copyAsk({ addToTitle }));
    expect(add("# Packing", "2026-12-24")).toBe("# Packing 2026-12-24");
    expect(add(LIST, "2026-12-24").split("\r\n")[0]).toBe("# Packing 2026-12-24");
    expect(add("\nPlan 2026-11-01\nx", "again")).toBe("\nPlan 2026-11-01 again\nx");
    expect(add("", "Copy")).toBe("Copy");
  });
  it("unticks every to-do, or takes only the open ones along; code stays", () => {
    expect(copiedText(LIST, copyAsk({ todos: "unticked" }))).toBe(LIST.replace("[x] Socks", "[ ] Socks"));
    expect(copiedText(LIST, copyAsk({ todos: "openOnly" }))).toBe(LIST.replace("- [x] Socks\r\n  the warm ones\r\n", ""));
    expect(copiedText("- [x] a\n  - [x] b\n    more\n\n- [ ] c", copyAsk({ todos: "openOnly" }))).toBe("\n- [ ] c");
    expect(() => copyAsk({ todos: "some" as never })).toThrow(/"todos"/);
    expect(() => copyAsk({ addToTitle: "a\nb" })).toThrow(/one line/);
  });
  it("makes a new note, leaves the first as it is, and its undo takes the new one away", async () => {
    const { ctx } = fakeCtx();
    const id = await make("# Review\n\n- [x] Inbox", ctx);
    const out = await worker["notes.copy.v1"]({ id, addToTitle: "2026-12-24", todos: "unticked" }, ctx);
    expect(out.note).toMatchObject({ title: "Review 2026-12-24", text: "# Review 2026-12-24\n\n- [ ] Inbox" });
    expect(await textOf(id, ctx)).toBe("# Review\n\n- [x] Inbox");
    await undo(out.undo, ctx);
    expect((await worker["notes.list.v1"]({}, ctx)).notes.map((n) => n.id)).toEqual([id]);
    await worker["notes.delete.v1"]({ id }, ctx);
    await expect(worker["notes.copy.v1"]({ id }, ctx)).rejects.toThrow(/in Trash/);
  });
});

it("lists the notes left alone longest first, with links, without pinned ones", async () => {
  const { ctx } = fakeCtx();
  await make("# New", ctx);
  await make("# Old [a]", ctx, { at: NOW - 200 * DAY });
  await make("# Oldest", ctx, { at: NOW - 400 * DAY });
  await make("# Kept", ctx, { at: NOW - 300 * DAY, pinned: true });
  vi.setSystemTime(NOW);
  const got = await worker["notes.unchanged.v1"]({ olderThanDays: 90 }, ctx);
  expect(got).toMatchObject({ count: 2, notes: [{ title: "Oldest" }, { title: "Old [a]" }] });
  expect(got.text).toBe("- [[Oldest]], last changed 19 Nov 2025\n- Old [a], last changed 7 Jun 2026");
  expect((await worker["notes.unchanged.v1"]({ limit: 1 }, ctx)).text).toMatch(/And 1 more\.$/);
  expect(await worker["notes.unchanged.v1"]({ olderThanDays: 900 }, ctx)).toEqual({ notes: [], count: 0, text: "No notes have been left alone for 900 days." });
  await expect(worker["notes.unchanged.v1"]({ olderThanDays: 0 }, ctx)).rejects.toThrow(/olderThanDays/);
});

it("a backup takes a whole library in one answer when asked, or what changed lately", async () => {
  const { ctx } = fakeCtx();
  for (let i = 0; i < 230; i++) await make(`Note ${i}`, ctx, { at: NOW - (i < 5 ? 1 : 20) * DAY + i });
  vi.setSystemTime(NOW);
  expect(await worker["notes.backup.v1"]({ limit: 2000 }, ctx)).toMatchObject({ count: 230, text: "230 notes as Markdown files." });
  expect((await worker["notes.backup.v1"]({}, ctx)).count).toBe(200);
  const count = async (changed: "anyTime" | "last7Days" | "last30Days") => (await worker["notes.backup.v1"]({ changed, limit: 2000 }, ctx)).count;
  expect([await count("last7Days"), await count("last30Days"), await count("anyTime")]).toEqual([5, 230, 230]);
  const some = await worker["notes.backup.v1"]({ limit: 210, sayWhatIsLeft: true }, ctx);
  expect(some).toMatchObject({ count: 210, files: { length: 211, 0: { name: "0 Not all notes are here.md", content: expect.stringContaining("holds 210 notes") } } });
  expect((await worker["notes.backup.v1"]({ limit: 2000, sayWhatIsLeft: true }, ctx)).files).toHaveLength(230);
  await expect(worker["notes.backup.v1"]({ changed: "ever" as never }, ctx)).rejects.toThrow(/"changed"/);
});

it("the open to-dos of one note, and a box in a to-do's own words stays words", async () => {
  const { ctx } = fakeCtx();
  const id = await make("# A\n- [ ] [ ] twice\n- [ ] once", ctx);
  await make("# B\n- [ ] other", ctx);
  const got = await worker["notes.todos.open.v1"]({ noteId: id }, ctx);
  expect(got).toMatchObject({ count: 2, notes: 1, text: "### A\n\n- \\[ ] twice\n- once" });
  await worker["notes.append.v1"]({ title: "Open to-dos", heading: "In my notes", replace: true, text: got.text }, ctx);
  expect((await worker["notes.todos.open.v1"]({}, ctx)).count).toBe(3);
});

it("to-dos are told with their date in words, and stay as written in `text`, which ticks them", async () => {
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  const { ctx } = fakeCtx();
  await worker["notes.create.v1"]({ text: "Bank\n\n- [ ] Pay the *deposit* 2026-12-25\n- [ ] Renew the passport by 2027-01-25\n- [ ] Book it for 2026-12-30\n- [ ] Call" }, ctx);
  const got = await worker["notes.todos.open.v1"]({}, ctx);
  expect(got.todos.map((t) => t.said)).toEqual(["Pay the deposit, due 25 Dec", "Renew the passport, due 25 Jan 2027", "Book it for 2026-12-30", "Call"]);
  expect(got.todos[0]?.text).toBe("Pay the deposit 2026-12-25");
  expect(got.text).toContain("- Pay the deposit, due 25 Dec\n- Renew the passport, due 25 Jan 2027");
});
it("a copy's date in words takes the place of the one before it, in words or not", () => {
  const next = copyAsk({ addToTitle: "24 December 2026" });
  for (const before of ["Packing", "Packing 2026-12-17", "Packing 17 December 2026"]) expect(copiedText(`${before}\n- [ ] a`, next)).toBe("Packing 24 December 2026\n- [ ] a");
  expect(copiedText("Trip in 2026", next)).toBe("Trip in 2026 24 December 2026");
});
