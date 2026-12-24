// What an event leads to: how long a focus block for it is, and the event that follows one that is over.
import { describe, expect, it } from "vitest";
import { blockFor, blockHint, followUpDraft, followUpOf, followsSaid, nextOn, notStarted, standsSaid, startedSaid } from "../src/doing";
import { draftOf } from "../src/form";
import type { ScheduleEvent, Stored } from "../src/model";

const at = (h: number, m = 0, d = 24) => new Date(2026, 11, d, h, m).getTime();
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const event = (title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title, kind: "meeting", start, end, host: me, attendees: [], ...more });
const stored = (id: string, value: ScheduleEvent, isPrivate = false): Stored => ({ id, value, private: isPrivate, readOnly: false, seq: 1 }) as unknown as Stored;

describe("a block for an event", () => {
  const now = at(13);
  const block = (v: ScheduleEvent, others: Stored[] = []) => blockFor(v, v, nextOn(others, me, now), now);

  it("is as long as time of one's own, or what is left of it", () => {
    expect(block(event("Write", at(15), at(16, 30)))).toEqual({ minutes: 90, before: null });
    expect(block(event("Write", at(12, 30), at(13, 40)))).toEqual({ minutes: 40, before: null });
    expect(block(event("Write", at(8), at(19)))).toEqual({ minutes: 180, before: null });
    expect(block(event("Write", at(12), at(13, 4)))).toEqual({ minutes: 10, before: null });
  });
  it("is a usual one for something held with others", () => {
    expect(block(event("Review", at(16), at(18), { attendees: [asha] }))).toEqual({ minutes: 25, before: null });
    expect(block(event("Review", at(16), at(18), { link: "https://meet.example.com/x" })).minutes).toBe(25);
  });
  it("ends when the next event begins, and is not offered when that is too soon", () => {
    const write = event("Write", at(12, 30), at(15)), standup = stored("s", event("Standup", at(13, 45), at(14), { attendees: [asha] }));
    const b = block(write, [standup]);
    expect(b).toEqual({ minutes: 40, before: { title: "Standup", start: at(13, 45) } });
    expect(blockHint(b, now)).toBe("40 min");
    expect(startedSaid(b, now, true)).toMatch(/^Focus started, until 1:40\sPM\. “Standup” is at 1:45\sPM\.$/);
    const none = block(write, [stored("s", event("Standup", at(13, 12), at(14)))]);
    expect(none.minutes).toBeNull();
    expect(blockHint(none, now)).toBe("Standup starts in 12 min");
  });
  it("goes by what the person is on, repeating events included", () => {
    const theirs = stored("x", event("Theirs", at(13, 30), at(14), { host: asha }));
    expect(nextOn([theirs], me, now)).toBeUndefined();
    expect(nextOn([theirs], null, now)?.value.title).toBe("Theirs");
    expect(nextOn([stored("d", event("Daily", at(14, 0, 1), at(14, 15, 1), { repeat: "daily" }))], me, now)?.value.start).toBe(at(14));
  });
  it("says why nothing started", () => {
    expect(notStarted({ status: "error", error: { code: "conflict" } })).toBe("A focus block is already running. End it first.");
    expect(notStarted(null)).toMatch(/did not confirm/);
  });
});

describe("where it stands", () => {
  it("is said while it is on and once it is over", () => {
    const e = { start: at(10), end: at(11) };
    expect(standsSaid(e, at(9))).toBe("");
    expect(standsSaid(e, at(10, 25))).toBe("On now, 35 min left.");
    expect(standsSaid(e, at(11, 40))).toBe("Ended 40 min ago.");
    expect(standsSaid(e, at(11, 0, 26))).toBe("This has ended.");
  });
});

describe("a follow-up", () => {
  const review = event("Design review", at(10), at(11), { host: asha, attendees: [me], notes: "Bring the board", link: "https://meet.example.com/x" });
  const draft = (now: number, title = "Design review") => followUpDraft({ ...draftOf(review), title }, { id: "e1", from: review, day: review.start, now, me, visibility: "everyone" });

  it("is a week on, with the same people, length and link, no notes, and the way back", () => {
    expect(draft(at(11, 40))).toMatchObject({ title: "Follow-up: Design review", date: "2026-12-31", start: "10:00", end: "11:00", people: "Asha, Rico", link: review.link, notes: "", repeat: "none" });
    const from = draft(at(11, 40)).from;
    expect(from).toEqual({ app: "dev.mini.schedule", title: "Design review", back: { view: "main", params: { eventId: "e1", day: "2026-12-24" } } });
    expect(from && followsSaid(from)).toBe("Follow-up to Design review, Thu, Dec 24");
    expect(followsSaid({ app: "dev.mini.notes", title: "x" })).toBeNull();
  });
  it("is still to come for one that ended weeks ago, and a follow-up of a follow-up is not named twice", () => {
    expect(draft(at(9, 0, 24) + 30 * 86_400_000).date).toBe("2027-01-28");
    expect(draft(at(12), "Follow-up: Design review").title).toBe("Follow-up: Design review");
  });
  it("is found again from the first event", () => {
    const next = stored("e2", event("Follow-up: Design review", at(10, 0, 31), at(11, 0, 31), { from: draft(at(12)).from as never }));
    const originOf = (s: Stored) => s.value.from;
    expect(followUpOf([stored("e1", review), next], "e1", originOf)?.id).toBe("e2");
    expect(followUpOf([stored("e1", review), next], "e2", originOf)).toBeUndefined();
  });
});
