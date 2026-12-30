// "To bring up" at a meeting: lines other apps add at the person's press, waiting for the note or in it, and their Undo.
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import type { Note } from "../src/core";
import { BRING_KEY, KEEP_DAYS, KEPT, PER_MEETING, bringCount, bringFrom, bringList, bringOf, hasLine, keptLines, putLines, takeLine, type MeetingAddInput } from "../src/meeting/bring";
import { caretAfter, changedElsewhere } from "../src/meeting/openNote";
import { MEETING_KEY } from "../src/meeting/record";
import { fakeCtx } from "./fake-ctx";

const at = (day: string, time = "15:00") => new Date(`${day}T${time}:00`).getTime();
const find = "notes.meeting.find.v1", start = "notes.meeting.start.v1", add = "notes.meeting.add.v1", undo = "notes.meeting.undo.v1";
const NOW = at("2026-12-03", "09:30");
const meeting = { key: "me:ev1", title: "Design review", start: at("2026-12-03"), end: at("2026-12-03", "15:45") };
const board = (task: string) => ({ app: "dev.mini.teamboard", params: { task }, label: "Board" });
const line = (text: string, o: Partial<MeetingAddInput> = {}): MeetingAddInput => ({ ...meeting, text, from: board(text), ...o });
type F = ReturnType<typeof fakeCtx>;
const from = (f: F, appId: string) => { f.ctx.actor = { kind: "app", appId }; return f; };
const fake = () => from(fakeCtx(), "dev.mini.teamboard");
const notes = (f: F) => [...f.store].filter(([k]) => k.startsWith("note:")).map(([, n]) => n as Note);
const text = (f: F) => notes(f)[0]?.text ?? "";
const count = async (f: F) => (await worker[find]({ key: meeting.key, before: meeting.start }, f.ctx)).bring;
const take = (f: F, o = {}) => worker[start]({ ...meeting, dayText: "3 December 2026", timeText: "3:00 – 3:45 PM", ...o }, f.ctx);

vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
afterEach(() => { vi.setSystemTime(NOW); });

describe("a line for a meeting without a note", () => {
  it("waits, without making a note, and goes in when the notes are taken", async () => {
    const f = fake();
    const one = await worker[add](line("Launch post"), f.ctx);
    expect(one).toEqual({ id: expect.stringMatching(/^b_/), added: true, waiting: true });
    await worker[add](line("Colours of the site", { from: undefined }), f.ctx);
    expect(notes(f)).toEqual([]);
    expect(f.store.has(MEETING_KEY)).toBe(false);
    expect(await count(f)).toBe(2);
    expect(await take(f, { agenda: "Budget" })).toEqual({ noteId: expect.any(String), created: true, moved: 0, brought: 2 });
    expect(text(f)).toBe("Design review, 3 December 2026\n\n3:00 – 3:45 PM\n\n## To bring up\n\n- Budget\n- Launch post (from Board)\n- Colours of the site\n\n## Notes\n\n\n## Decisions\n\n\n## To-dos\n\n");
    // The event's own notes count too once they are on the list, and nothing goes in twice.
    expect(await count(f)).toBe(3);
    expect(await take(f)).toMatchObject({ created: false });
    expect(await worker[add](line("Launch post"), f.ctx)).toEqual({ id: one.id, added: false, waiting: false, noteId: notes(f)[0]?.id });
    expect(text(f).match(/Launch post/g)).toHaveLength(1);
  });
  it("is added once however often it is pressed, and even twice at once", async () => {
    const f = fake();
    const [a, b] = await Promise.all([worker[add](line("Launch post"), f.ctx), worker[add](line("Launch post"), f.ctx)]);
    expect(a.id).toBe(b.id);
    expect([a.added, b.added].sort()).toEqual([false, true]);
    expect(await worker[add](line("Launch post"), f.ctx)).toMatchObject({ added: false });
    // Another task of the same name is another thing.
    expect(await worker[add](line("Launch post", { from: board("t2") }), f.ctx)).toMatchObject({ added: true });
    expect(await count(f)).toBe(2);
  });
  it("is for one meeting: not another time of the series, and still this one when the event starts to repeat", async () => {
    const f = fake();
    await worker[add](line("Launch post", { key: "ev1@2026-12-03", series: "ev1" }), f.ctx);
    expect(await worker[find]({ key: "ev1@2026-12-10", series: "ev1", before: at("2026-12-10") }, f.ctx)).toEqual({});
    expect(await worker[find]({ key: "ev1", before: meeting.start }, f.ctx)).toEqual({ bring: 1 });
  });
  it("is dropped a while after the meeting, not before", async () => {
    const f = fake();
    await worker[add](line("Launch post"), f.ctx);
    const other = { key: "ev2", start: at("2027-02-01"), end: at("2027-02-01", "16:00") };
    vi.setSystemTime(meeting.end + (KEEP_DAYS - 1) * 86_400_000);
    await worker[add](line("Rent", other), f.ctx);
    expect(await count(f)).toBe(1);
    vi.setSystemTime(meeting.end + (KEEP_DAYS + 1) * 86_400_000);
    await worker[add](line("Heating", other), f.ctx);
    expect(await count(f)).toBeUndefined();
    expect(bringList(f.store.get(BRING_KEY)).map((b) => b.key)).toEqual(["ev2", "ev2"]);
  });
  it("comes off with Undo, for the app that added it and nobody else", async () => {
    const f = fake();
    const { id } = await worker[add](line("Launch post"), f.ctx);
    expect(await worker[undo]({ id }, from(f, "dev.mini.other").ctx)).toEqual({ removed: false, message: "It is not on the list any more." });
    expect(await worker[undo]({ id }, from(f, "dev.mini.teamboard").ctx)).toEqual({ removed: true });
    expect(await count(f)).toBeUndefined();
    expect(await worker[undo]({ id }, f.ctx)).toMatchObject({ removed: false });
    expect(await worker[add](line("Launch post"), f.ctx)).toMatchObject({ id, added: true });
  });
});

describe("a line for a meeting that has its note", () => {
  const begun = async () => { const f = fake(); await take(f); return f; };
  it("goes under a heading made for it, and Undo leaves the note as it was", async () => {
    const f = await begun(), before = text(f);
    const one = await worker[add](line("Launch post"), f.ctx);
    expect(one).toEqual({ id: one.id, added: true, waiting: false, noteId: notes(f)[0]?.id });
    expect(text(f)).toContain("3:00 – 3:45 PM\n\n## To bring up\n\n- Launch post (from Board)\n\n## Notes\n");
    const two = await worker[add](line("Colours"), f.ctx);
    expect(text(f)).toContain("- Launch post (from Board)\n- Colours (from Board)\n\n## Notes\n");
    expect(await count(f)).toBe(2);
    expect(await worker[undo]({ id: one.id }, f.ctx)).toEqual({ removed: true });
    expect(text(f)).toContain("## To bring up\n\n- Colours (from Board)\n\n## Notes\n");
    expect(await worker[undo]({ id: two.id }, f.ctx)).toEqual({ removed: true });
    expect(text(f)).toBe(before);
    const kept = (await worker["notes.revisions.list.v1"]({ id: notes(f)[0]?.id ?? "" }, f.ctx)).revisions.map((r) => r.text);
    expect(kept).toContain(before);
  });
  it("stays when the person changed it, and everything else they wrote stays too", async () => {
    const f = await begun(), { id, noteId = "" } = await worker[add](line("Launch post"), f.ctx);
    const theirs = text(f).replace("Launch post (from Board)", "Launch post: ask Ben");
    await worker["notes.update.v1"]({ id: noteId, text: theirs }, f.ctx);
    expect(await worker[undo]({ id }, f.ctx)).toEqual({ removed: false, message: "The line was changed in the notes since, so it stays there." });
    expect(text(f)).toBe(theirs);
  });
  it("is not written into a note the person marked read only", async () => {
    const f = await begun(), id = notes(f)[0]?.id ?? "", before = text(f);
    await worker["notes.update.v1"]({ id, agentAccess: "read" }, from(f, "dev.mini.notes").ctx);
    await expect(worker[add](line("Launch post"), from(f, "dev.mini.teamboard").ctx)).rejects.toThrow(/read only/);
    expect(text(f)).toBe(before);
    expect(f.store.get(BRING_KEY)).toBeUndefined();
  });
  it("waits for the next note while this one is in Trash", async () => {
    const f = await begun(), id = notes(f)[0]?.id ?? "";
    await worker["notes.delete.v1"]({ id }, f.ctx);
    expect(await worker[add](line("Launch post"), f.ctx)).toMatchObject({ added: true, waiting: true });
    await worker["notes.restore.v1"]({ id }, f.ctx);
    await worker[add](line("Colours"), f.ctx);
    expect(text(f)).toContain("- Launch post (from Board)\n- Colours (from Board)\n");
    expect(await count(f)).toBe(2);
  });
});

it("refuses what is not a line for a meeting, a full list, and another workspace", async () => {
  const f = fake();
  await expect(worker[add](line("  \n "), f.ctx)).rejects.toThrow(/what to bring up/);
  await expect(worker[add](line("x", { key: "" }), f.ctx)).rejects.toThrow(/name the event/);
  await expect(worker[add](line("x", { end: meeting.start }), f.ctx)).rejects.toThrow(/after/);
  await expect(worker[add](line("x", { expectedWorkspace: "local:ws_2" }), f.ctx)).rejects.toThrow(/Workspace changed/);
  for (let i = 0; i < PER_MEETING; i++) await worker[add](line(`Thing ${i}`), f.ctx);
  await expect(worker[add](line("One more"), f.ctx)).rejects.toThrow(/40 things/);
});

it("keeps one plain line and only what says where it came from", () => {
  const b = bringOf(line("## - [ ] Ask about\n\tthe `budget`", { from: { app: "dev.mini.teamboard", label: "Board\n", params: { task: "t1", bad: "a b", n: 3 }, title: "secret" } as never }), "dev.mini.teamboard", NOW);
  expect(b).toMatchObject({ line: "- Ask about the `budget` (from Board)", by: "dev.mini.teamboard", from: { app: "dev.mini.teamboard", label: "Board", params: { task: "t1" } } });
  expect(JSON.stringify(b)).not.toMatch(/secret|Design review/);
  expect(bringFrom({ app: "Board", label: "Board" })).toBeUndefined();
  expect(bringList({ lines: [b, { ...b, line: "no dash" }, null, { ...b, noteId: 4 }] })).toEqual([b]);
  const many = Array.from({ length: KEPT + 5 }, (_, i) => ({ ...b, id: `b_${i}`, at: NOW + i, ...(i > 300 ? { noteId: "n_1" } : {}) }));
  const kept = keptLines(many, NOW);
  expect(kept).toHaveLength(KEPT);
  expect(kept[0]?.id).toBe("b_1");
  expect(kept.some((x) => x.noteId)).toBe(false);
});

it("finds its place in notes people write themselves", () => {
  const put = (md: string) => putLines(md, ["- New"]).text;
  expect(put("Weekly\n\n# to bring up #\n- One\n  - more\n\n\n## Notes")).toBe("Weekly\n\n# to bring up #\n- One\n  - more\n- New\n\n\n## Notes");
  expect(put("Weekly\n\n## To bring up\nPlease be short.\n## Notes")).toBe("Weekly\n\n## To bring up\nPlease be short.\n\n- New\n\n## Notes");
  expect(put("# Weekly\n\nHello\n")).toBe("# Weekly\n\nHello\n\n## To bring up\n\n- New\n");
  expect(put("Weekly\r\n\r\n## Notes\r\n")).toBe("Weekly\r\n\r\n## To bring up\r\n\r\n- New\r\n\r\n## Notes\r\n");
  // A heading in a code block is not one.
  expect(put("Weekly\n\n```\n## To bring up\n```\n\n## Notes\n")).toBe("Weekly\n\n```\n## To bring up\n```\n\n## To bring up\n\n- New\n\n## Notes\n");
  expect(bringCount("## To bring up\n\n- One\n  - more\n- [x] Done\n- [ ] Open\n1. Two\nwords\n\n## Notes\n- not this")).toBe(3);
  expect(hasLine("## To bring up\n\n## Notes\n- New", "- New")).toBe(false);
  expect(takeLine("## To bring up\n\n- New\n  - said yes\n", "- New", true)).toBeNull();
  expect(takeLine("## To bring up\n\n- New\n\nKeep me\n\n## Notes", "- New", true)).toBe("## To bring up\n\n\nKeep me\n\n## Notes");
});

it("the open note follows a change made elsewhere, with the caret where the person left it", () => {
  const was = "Weekly\n\n## To bring up\n\n- One\n\n## Notes\n\nHello", now = "Weekly\n\n## To bring up\n\n- One\n- Two\n\n## Notes\n\nHello";
  expect(changedElsewhere([{ id: "n_1", text: now }], "n_1", was)).toBe(now);
  expect([changedElsewhere([{ id: "n_1", text: was }], "n_1", was), changedElsewhere([], "n_1", was)]).toEqual([null, null]);
  expect(caretAfter(was, now, 3)).toBe(3);
  expect(now.slice(caretAfter(was, now, was.indexOf("Hello") + 2))).toBe("llo");
  expect(caretAfter(now, was, now.length)).toBe(was.length);
  // The places are the text box's, where a Windows line end is one character.
  const crlf = (t: string) => t.replace(/\n/g, "\r\n");
  expect(now.slice(caretAfter(crlf(was), crlf(now), was.indexOf("Hello") + 2))).toBe("llo");
});

describe("what was kept to bring up and cannot be read here", () => {
  const odd = { id: "b_odd", key: "evt_9", blocks: ["Ask Asha about the lease"] };
  it("one line stays when another is added, taken back or goes into a note", async () => {
    const { ctx, store } = fakeCtx();
    store.set("meeting.bring", { lines: [odd] });
    store.set("meeting.notes", { meetings: [{ key: "evt_9", note: ["n_1"] }] });
    const input = { key: "evt_1", title: "Weekly", start: Date.now() + 3_600_000, text: "Write the launch post" };
    const { id } = await worker[add](input, ctx);
    expect(store.get("meeting.bring")).toMatchObject({ lines: [{ id }, odd] });
    await worker[undo]({ id }, ctx);
    expect(store.get("meeting.bring")).toEqual({ lines: [odd] });
    await worker[add](input, ctx);
    await worker[start]({ key: "evt_1", title: "Weekly", start: input.start, end: input.start + 1_800_000 }, ctx);
    expect(store.get("meeting.bring")).toMatchObject({ lines: [{ id }, odd] });
    expect(store.get("meeting.notes")).toMatchObject({ meetings: [{ key: "evt_1" }, { key: "evt_9", note: ["n_1"] }] });
  });
  it("a list that cannot be read at all is not written over, and says so", async () => {
    const { ctx, store } = fakeCtx(), newer = { v: 2, byMeeting: { evt_9: ["Ask Asha about the lease"] } };
    store.set("meeting.bring", newer);
    await expect(worker[add]({ key: "evt_1", title: "Weekly", start: Date.now() + 3_600_000, text: "Write" }, ctx)).rejects.toThrow("could not be read. Nothing was changed");
    expect(store.get("meeting.bring")).toEqual(newer);
  });
});
