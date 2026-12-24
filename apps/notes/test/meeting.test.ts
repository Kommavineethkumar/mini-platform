import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { extractActionItems, titleOf, type Note } from "../src/core";
import { readFollowUp } from "../src/followup/model";
import { agendaLines, meetingNote, noteTitle, type MeetingStartInput } from "../src/meeting/model";
import { MEETINGS_KEPT, MEETING_KEY, meetingBook, recordOf, remember } from "../src/meeting/record";
import { fakeCtx } from "./fake-ctx";

const at = (day: string, time = "10:00") => new Date(`${day}T${time}:00`).getTime();
/** One Thursday of a weekly event. */
const weekly = (day: string, o: Partial<MeetingStartInput> = {}): MeetingStartInput => ({
  key: `ev1@${day}`, series: "ev1", title: "Design review", start: at(day), end: at(day, "10:45"), people: ["Asha", "Ben"], dayText: `${Number(day.slice(8))} December 2026`, timeText: "10:00 – 10:45", ...o,
});
const start = "notes.meeting.start.v1", find = "notes.meeting.find.v1";
const textOf = (store: Map<string, unknown>, id: string) => (store.get(`note:${id}`) as Note).text;
const setText = async (ctx: Parameters<(typeof worker)[typeof start]>[1], id: string, text: string) => { await worker["notes.update.v1"]({ id, text }, ctx); };
const versions = async (ctx: Parameters<(typeof worker)[typeof start]>[1], id: string) => (await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions.map((r) => r.text);

describe("the words a meeting's note starts with", () => {
  const facts = { title: "Design review", day: "24 December 2026", time: "10:00 – 10:45", people: ["Asha", "Ben", "Lena"], agenda: ["- Colours", "- Launch date?"] };
  it("reads like a person's own note", () => {
    expect(meetingNote(facts, ["- [ ] Send the slides"])).toBe("Design review, 24 December 2026\n\n10:00 – 10:45 with Asha, Ben and Lena\n\n## To bring up\n\n- Colours\n- Launch date?\n\n## Still open from last time\n\n- [ ] Send the slides\n\n## Notes\n\n\n## Decisions\n\n\n## To-dos\n\n");
    expect(meetingNote({ ...facts, people: [], agenda: [] })).toBe("Design review, 24 December 2026\n\n10:00 – 10:45\n\n## Notes\n\n\n## Decisions\n\n\n## To-dos\n\n");
  });
  it("has headings a follow-up is read from: decisions as decided, to-dos as who does what", () => {
    const filled = meetingNote(facts, ["- [ ] Ben: send the slides"]).replace("## Decisions\n", "## Decisions\n\n- Blue it is").replace("## To-dos\n", "## To-dos\n\n- [ ] Asha: book the room");
    const { title, lines } = readFollowUp(filled);
    expect(title).toBe("Design review, 24 December 2026");
    expect(lines.decided.map((l) => l.text)).toEqual(["Blue it is"]);
    expect(lines.doing.map((l) => [l.person, l.text])).toEqual([["Ben", "Send the slides"], ["Asha", "Book the room"]]);
    expect(lines.open.map((l) => l.text)).toEqual(["Launch date?"]);
  });
  it("keeps the day in the title of a very long one, and the whole title below it", () => {
    const long = "Quarterly planning with everyone who works on the website, the shop and the two warehouses";
    const text = meetingNote({ ...facts, title: long });
    expect(titleOf(text)).toBe(noteTitle({ ...facts, title: long }));
    expect(titleOf(text)).toMatch(/…, 24 December 2026$/);
    expect(titleOf(text).length).toBeLessThanOrEqual(80);
    expect(text.split("\n")[2]).toBe(long);
  });
  it("turns the event's notes into plain lines: no boxes, headings, fences or rules", () => {
    expect(agendaLines("# Topics\r\n- [ ] Budget\n    - Travel\n---\n```\n3) Hiring\n\n> Quote\n  - ")).toEqual(["- Topics", "- Budget", "  - Travel", "- Hiring", "- Quote"]);
    expect(agendaLines("   first\n        deep")).toEqual(["- first", "  - deep"]);
    expect(agendaLines(undefined)).toEqual([]);
  });
});

describe("one note for one meeting", () => {
  it("makes it once, finds it after, and says so without a word of it", async () => {
    const { ctx, store, calls } = fakeCtx();
    const q = { key: "ev9", before: at("2026-12-24") };
    expect(await worker[find](q, ctx)).toEqual({});
    const input: MeetingStartInput = { key: "ev9", title: "Lunch with Ana", start: at("2026-12-24"), end: at("2026-12-24", "11:00"), agenda: "Gift for Tom" };
    const first = await worker[start](input, ctx);
    expect(first).toEqual({ noteId: expect.stringMatching(/^n_/), created: true, moved: 0 });
    expect(await worker[start](input, ctx)).toEqual({ noteId: first.noteId, created: false, moved: 0 });
    // Without the reader's own words the worker writes the day in English.
    expect(textOf(store, first.noteId)).toMatch(/^Lunch with Ana, 24 December 2026\n\n10:00 – 11:00\n\n## To bring up\n\n- Gift for Tom\n/);
    const said = await worker[find](q, ctx);
    expect(said).toEqual({ note: { noteId: first.noteId, openTodos: 0, decisions: 0 }, bring: 1 });
    expect(JSON.stringify(said)).not.toContain("Ana");
    expect(JSON.stringify(store.get(MEETING_KEY))).not.toContain("Ana");
    expect(calls.some((c) => c.capability === "shell.sidebar" && c.op === "set")).toBe(true);
    expect((await worker["notes.list.v1"](undefined, ctx)).notes).toMatchObject([{ id: first.noteId, kind: "note" }]);
  });
  it("makes one when asked twice at once", async () => {
    const { ctx, store } = fakeCtx();
    const [a, b] = await Promise.all([worker[start](weekly("2026-12-24"), ctx), worker[start](weekly("2026-12-24"), ctx)]);
    expect(a.noteId).toBe(b.noteId);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect([...store.keys()].filter((k) => k.startsWith("note:"))).toHaveLength(1);
  });
  it("makes a new one when the note it remembers is in Trash or gone", async () => {
    const { ctx } = fakeCtx();
    const one = await worker[start](weekly("2026-12-24"), ctx);
    await worker["notes.delete.v1"]({ id: one.noteId }, ctx);
    expect(await worker[find]({ key: "ev1@2026-12-24", series: "ev1", before: at("2026-12-24") }, ctx)).toEqual({});
    const two = await worker[start](weekly("2026-12-24"), ctx);
    expect(two).toMatchObject({ created: true });
    expect(two.noteId).not.toBe(one.noteId);
    await worker["notes.delete.v1"]({ id: two.noteId, permanent: true }, ctx);
    expect(await worker[start](weekly("2026-12-24"), ctx)).toMatchObject({ created: true });
  });
  it("keeps an Only me event and a shared one with the same id apart", async () => {
    const { ctx } = fakeCtx();
    const shared = await worker[start](weekly("2026-12-24"), ctx);
    const mine = await worker[start](weekly("2026-12-24", { key: "me:ev1@2026-12-24", series: "me:ev1" }), ctx);
    expect(mine).toMatchObject({ created: true, moved: 0 });
    expect(mine.noteId).not.toBe(shared.noteId);
    expect(await worker[find]({ key: "me:ev1@2026-12-31", series: "me:ev1", before: at("2026-12-31") }, ctx)).toEqual({ last: { noteId: mine.noteId, day: "2026-12-24", openTodos: 0 } });
  });
  it("still knows the note when an event starts to repeat, or stops", async () => {
    const { ctx } = fakeCtx();
    const once = await worker[start](weekly("2026-12-24", { key: "ev1", series: undefined }), ctx);
    expect(await worker[start](weekly("2026-12-24"), ctx)).toEqual({ noteId: once.noteId, created: false, moved: 0 });
    expect(await worker[find]({ key: "ev1@2026-12-31", series: "ev1", before: at("2026-12-31") }, ctx)).toMatchObject({ last: { noteId: once.noteId, day: "2026-12-24" } });
    const other = fakeCtx(), one = await worker[start](weekly("2026-12-31"), other.ctx);
    expect(await worker[find]({ key: "ev1", before: at("2026-12-31") }, other.ctx)).toEqual({ note: { noteId: one.noteId, openTodos: 0, decisions: 0 } });
    // Moved to another day, an event that happens once is still that event.
    expect(await worker[start](weekly("2027-01-05", { key: "ev1", series: undefined }), ctx)).toMatchObject({ noteId: once.noteId, created: false });
  });
});

describe("what a meeting left in its note", () => {
  it("counts open to-dos and decisions, and says none of their words", async () => {
    const f = fakeCtx(), q = { key: "ev1@2026-12-24", series: "ev1", before: at("2026-12-24") };
    const { noteId } = await worker[start](weekly("2026-12-24"), f.ctx);
    await setText(f.ctx, noteId, textOf(f.store, noteId).replace("## Decisions\n", "## Decisions\n\n- Blue it is\n- Ship on 12 January\n").replace("## To-dos\n", "## To-dos\n\n- [ ] Book the room\n- [x] Order lunch\n"));
    const said = await worker[find](q, f.ctx);
    expect(said).toEqual({ note: { noteId, openTodos: 1, decisions: 2 } });
    for (const word of ["Blue", "January", "room"]) expect(JSON.stringify(said)).not.toContain(word);
  });
});

describe("what last time left open", () => {
  const LAST = "Design review, 17 December 2026\n\n## To-dos\n\n- [ ] Ben: send the slides\n  - [ ] as a PDF\n- [x] Book the room\n";
  const lastWeek = async (f: ReturnType<typeof fakeCtx>) => {
    const last = await worker[start](weekly("2026-12-17"), f.ctx);
    await setText(f.ctx, last.noteId, LAST);
    return last.noteId;
  };
  it("comes along, and the old note says where it went and keeps an earlier version", async () => {
    const f = fakeCtx(), old = await lastWeek(f);
    const q = { key: "ev1@2026-12-24", series: "ev1", before: at("2026-12-24") };
    expect(await worker[find](q, f.ctx)).toEqual({ last: { noteId: old, day: "2026-12-17", openTodos: 2 } });
    const made = await worker[start](weekly("2026-12-24"), f.ctx);
    expect(made).toMatchObject({ created: true, moved: 2 });
    expect(textOf(f.store, made.noteId)).toContain("## Still open from last time\n\n- [ ] Ben: send the slides\n  - [ ] as a PDF\n\n## Notes");
    expect(textOf(f.store, old)).toBe(LAST.replace("- [ ] Ben: send the slides", "- Ben: send the slides (moved to [[Design review, 24 December 2026]])").replace("- [ ] as a PDF", "- as a PDF (moved to [[Design review, 24 December 2026]])"));
    expect(await versions(f.ctx, old)).toContain(LAST);
    // Asked again it moves nothing, whatever was added to the old note since.
    await setText(f.ctx, old, `${textOf(f.store, old)}\n- [ ] One more`);
    expect(await worker[start](weekly("2026-12-24"), f.ctx)).toEqual({ noteId: made.noteId, created: false, moved: 0 });
    expect(await worker[find](q, f.ctx)).toEqual({ note: { noteId: made.noteId, openTodos: 2, decisions: 0 }, last: { noteId: old, day: "2026-12-17", openTodos: 1 } });
  });
  it("comes from the newest earlier note, not from a later one or one in Trash", async () => {
    const f = fakeCtx(), old = await lastWeek(f);
    const later = await worker[start](weekly("2026-12-31", { carry: false }), f.ctx);
    await setText(f.ctx, later.noteId, "Later\n- [ ] not this");
    const binned = await worker[start](weekly("2026-12-22", { carry: false }), f.ctx);
    await setText(f.ctx, binned.noteId, "Binned\n- [ ] nor this");
    await worker["notes.delete.v1"]({ id: binned.noteId }, f.ctx);
    expect(await worker[find]({ key: "ev1@2026-12-24", series: "ev1", before: at("2026-12-24") }, f.ctx)).toEqual({ last: { noteId: old, day: "2026-12-17", openTodos: 2 } });
    expect(await worker[start](weekly("2026-12-24"), f.ctx)).toMatchObject({ moved: 2 });
  });
  it("stays where it is when asked to, when the event does not repeat, and in a note the person marked read only", async () => {
    const f = fakeCtx(), old = await lastWeek(f);
    expect(await worker[start](weekly("2026-12-24", { carry: false }), f.ctx)).toMatchObject({ created: true, moved: 0 });
    expect(await worker[start](weekly("2026-12-24", { key: "ev2", series: undefined }), f.ctx)).toMatchObject({ moved: 0 });
    await worker["notes.update.v1"]({ id: old, agentAccess: "read" }, f.ctx);
    const schedule = { ...f.ctx, actor: { kind: "app", appId: "dev.mini.schedule" } } as typeof f.ctx;
    expect(await worker[find]({ key: "ev1@2026-12-23", series: "ev1", before: at("2026-12-23") }, schedule)).toEqual({ last: { noteId: old, day: "2026-12-17", openTodos: 2, stays: true } });
    expect(await worker[start](weekly("2026-12-23"), schedule)).toMatchObject({ created: true, moved: 0 });
    expect(textOf(f.store, old)).toBe(LAST);
  });
  it("is moved from the note as it is now, when it changes while the new one is being made", async () => {
    const f = fakeCtx(), old = await lastWeek(f);
    const cap = f.ctx.cap;
    let first = true;
    f.ctx.cap = async (c, op, args) => {
      if (op === "compareExchangeMany" && first) { first = false; const n = f.store.get(`note:${old}`) as Note; f.store.set(`note:${old}`, { ...n, text: `${LAST}- [ ] Added just now\n`, updatedAt: n.updatedAt + 1 }); }
      return cap(c, op, args);
    };
    const made = await worker[start](weekly("2026-12-24"), f.ctx);
    expect(made.moved).toBe(3);
    expect(textOf(f.store, made.noteId)).toContain("- [ ] Added just now");
    expect(extractActionItems(textOf(f.store, old))).toEqual([]);
  });
  it("changes nothing when the write is refused", async () => {
    const f = fakeCtx(), old = await lastWeek(f);
    const cap = f.ctx.cap;
    f.ctx.cap = async (c, op, args) => { if (op === "compareExchangeMany") throw new Error("disk is full"); return cap(c, op, args); };
    const before = [...f.store.keys()].filter((k) => k.startsWith("note:"));
    await expect(worker[start](weekly("2026-12-24"), f.ctx)).rejects.toThrow("disk is full");
    expect([...f.store.keys()].filter((k) => k.startsWith("note:"))).toEqual(before);
    expect(textOf(f.store, old)).toBe(LAST);
  });
});

describe("what is asked is checked", () => {
  it("refuses a meeting it cannot tell, and a workspace that changed", async () => {
    const { ctx, store } = fakeCtx();
    for (const bad of [{ key: "" }, { key: 4 }, { key: "a\nb" }, { key: "x".repeat(400) }, { series: "" }, { title: undefined }, { start: "now" }, { end: at("2026-12-24") }]) {
      await expect(worker[start](weekly("2026-12-24", bad as Partial<MeetingStartInput>), ctx), JSON.stringify(bad)).rejects.toThrow();
    }
    await expect(worker[find]({ key: "" }, ctx)).rejects.toThrow(/"key"/);
    await expect(worker[start](weekly("2026-12-24", { expectedWorkspace: "local:other" }), ctx)).rejects.toThrow(/Workspace changed/);
    expect(store.size).toBe(0);
  });
  it("cuts and flattens what people wrote", async () => {
    const { ctx, store } = fakeCtx();
    const { noteId } = await worker[start](weekly("2026-12-24", { title: "- [ ] Sort\nthe shelves", people: ["Asha", "Asha", " Ben\n", 7, ""] as string[], dayText: undefined }), ctx);
    expect(textOf(store, noteId)).toMatch(/^Sort the shelves, 24 December 2026\n\n10:00 – 10:45 with Asha and Ben\n/);
    expect(extractActionItems(textOf(store, noteId))).toEqual([]);
  });
  it("keeps its record safe and small", () => {
    expect(meetingBook({ meetings: [null, { key: "a" }, { key: "a", start: 1, at: 1, noteId: "nope" }, { key: "a", start: 1, at: 1, noteId: "n_1", waiting: ["x"] }] })).toEqual([{ key: "a", start: 1, at: 1, noteId: "n_1", waiting: ["x"] }]);
    let book = meetingBook(undefined);
    for (let i = 0; i < MEETINGS_KEPT + 5; i++) book = remember(book, { key: `e${i}`, start: i, at: i, noteId: "n_1" });
    expect(book).toHaveLength(MEETINGS_KEPT);
    expect(recordOf(book, { key: "e0", start: 0 })).toBeUndefined();
    expect(recordOf(book, { key: "e504", start: 0 })?.key).toBe("e504");
  });
});
