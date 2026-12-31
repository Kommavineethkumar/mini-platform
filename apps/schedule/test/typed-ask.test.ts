// The line typed in the Up next widget (schedule.event.type.v1): what becomes an event, what is refused and with which words, where it
// is written, and the notice with its Undo. Plain functions with a fake room: no screen, no Mini.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addTyped, bindCreator, createAsked, takeBackTyped, type AskDeps, type AskRoom, withWayBack } from "../src/askedEvent";
import type { Person, ScheduleEvent } from "../src/model";
import { TypedLine, addedWords, eventFromLine } from "../src/typedAsk";
import { undoOffered } from "../src/whoseUndo";
import { EXAMPLE } from "../src/typedLine";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const me: Person = { id: "u1", name: "Rico" };
/** Monday 5 February 2024, half past nine. */
const NOW = at(5, 9, 30);
const read = (line: string) => eventFromLine(new TypedLine(line), NOW, me);
const value = (line: string) => { const r = read(line); if ("message" in r) throw new Error(r.message); return r.value; };
const refused = (line: string) => { const r = read(line); return "message" in r ? r.message : null; };

describe("eventFromLine", () => {
  it("reads what and when, and keeps a name after with in the title: nobody is invited", () => {
    expect(value("Lunch with Sam tomorrow 1pm")).toEqual({ title: "Lunch with Sam", kind: "meeting", start: at(6, 13), end: at(6, 14), host: me, attendees: [] });
    expect(value("Design review Tue 3pm 45 min")).toMatchObject({ title: "Design review", start: at(6, 15), end: at(6, 15, 45) });
    // A time alone is the next time it comes round.
    expect(value("Call the bank 11am").start).toBe(at(5, 11));
    expect(value("Call the bank 8am").start).toBe(at(6, 8));
    expect(value("Standup every weekday 9:45 15 min")).toMatchObject({ title: "Standup", start: at(5, 9, 45), end: at(5, 10), repeat: "weekdays" });
  });

  it("says what is missing instead of guessing it", () => {
    expect(refused("   ")).toMatch(/Type what and when/);
    expect(refused("Lunch with Sam")).toMatch(/Add a time/);
    // Another day than today, in words that name none: it is not put on today.
    for (const line of ["Lunch next week 1pm", "Trip Mar 2-5 3pm", "Rent the 5th 9am"]) expect(refused(line), line).toMatch(/That day could not be read/);
    expect(value("Dentist in a fortnight 3pm").start).toBe(at(19, 15));
    expect(refused("Lunch tomorrow")).toMatch(/Add a time/);
    expect(refused("Dentist 5/3 10:00")).toBe("Write the day with its month in words, like 5 March.");
    // It would repeat for good, with the end only in its name.
    expect(refused("Football every tue 6pm until march")).toBe("Say which day it ends, like until 31 March, or until the end of March.");
    expect(value("Football every tue 6pm until the end of march")).toMatchObject({ title: "Football", until: "2024-03-31" });
    expect(refused("Wait until Sam calls 3pm")).toBeNull();
    expect(refused("tomorrow 1pm")).toMatch(/Say what it is too/);
    expect(refused("Workshop Mon-Wed 9am")).toMatch(/one day at a time/);
    expect(refused("Breakfast today 8am")).toBe("That time has already passed.");
    expect(refused("Call Ana 31 Feb 3pm")).toBe("That day could not be read. Write it like 5 March, or use New event in Schedule.");
    expect(refused("Call Ana 25/12 3pm")).toBe("Write the day with its month in words, like 5 March.");
    expect(value("Call Ana on the 30th 3pm").start).toBe(new Date(2024, 2, 30, 15).getTime());
    expect(refused("Reunion 2026-03-01 3pm")).toBe("Pick a day within the next year.");
    expect(refused(`${"x".repeat(121)} 3pm`)).toBe("Keep the title under 120 characters.");
  });
});

describe("addedWords", () => {
  it("says the day and time that were read, how it repeats, and never the title", () => {
    const words = addedWords(value(EXAMPLE), NOW, true);
    expect(words).toMatch(/^Added for .*6.*, 1 – 2 PM\. Only you see it\.$/);
    expect(words).not.toMatch(/lunch/i);
    expect(addedWords(value("Standup every weekday 9:45 15 min"), NOW, false)).toMatch(/09:45 – 10:00, every weekday\. Only you see it\.$/);
  });
});

describe("the widget's box", () => {
  let kept: Map<string, ScheduleEvent>;
  let seq = 1;
  const said: [string, boolean | undefined][] = [];
  const say = (text: string, undo?: boolean) => { said.push([text, undo]); };
  const room = (): AskRoom => ({
    entries: () => [...kept].map(([id, v]) => ({ id, value: v, seq, by: "u1", at: 0 })),
    update: async (id, v) => { kept.set(id, v); return { id, value: v, seq, by: "u1", at: 0 }; },
    remove: async (id, o) => { if (o?.ifSeq !== seq) throw new Error("conflict"); kept.delete(id); },
  });
  const deps = (o: Partial<AskDeps> = {}): AskDeps => ({
    me, now: NOW, remindersOn: true, inScope: () => true, newId: () => "new-1", roomFor: (isPrivate) => (isPrivate ? room() : null),
    plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false }, ...o,
  });
  const add = (line: string) => addTyped(new TypedLine(line), (e, others) => addedWords(e, NOW, true, others), say, 60, 5);
  beforeEach(() => {
    kept = new Map(); seq = 1; said.length = 0;
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    bindCreator((input) => createAsked(input, deps()));
  });
  afterEach(() => { bindCreator(null); vi.restoreAllMocks(); });

  it("adds it to the person's own events, says when it is with Undo, and Undo takes it off again, once", async () => {
    expect(await add(EXAMPLE)).toMatchObject({ created: true, title: "lunch", where: "Only me" });
    expect([...kept.values()].map((v) => v.start)).toEqual([at(6, 13)]);
    expect(said).toEqual([[expect.stringMatching(/^Added for /), true]]);
    await takeBackTyped(say);
    expect(kept.size).toBe(0);
    await takeBackTyped(say);
    expect(said.map(([t]) => t).slice(1)).toEqual(["Taken off your schedule"]);
  });

  it("adds an event on several weekdays on each of them, says so, and one Undo takes them all off", async () => {
    const made = await add("Class every Tue and Thu 5pm until 29 February");
    expect([...kept].map(([id, v]) => [id, v.title, v.start, v.repeat, v.until])).toEqual([["new-1", "Class", at(6, 17), "weekly", "2024-02-29"], ["new-1-th", "Class", at(8, 17), "weekly", "2024-02-29"]]);
    expect(said).toEqual([[expect.stringMatching(/, 5 – 6 PM, every Tue and Thu until .*29.*\. Only you see it\.$/), true]]);
    // The phone's Undo knows one event: it is not offered half of this one.
    expect(withWayBack(made, true)).not.toHaveProperty("version");
    await expect(add("Class every Mon and Thu 5pm until 29 February")).rejects.toThrow("One of those days is already on your schedule.");
    await takeBackTyped(say);
    expect(kept.size).toBe(0);
  });

  it("adds none of the days when one is refused, and Undo leaves them all when one was changed since", async () => {
    let n = 0;
    bindCreator((input) => createAsked(input, deps({ roomFor: () => ({ ...room(), update: async (id, v) => { if (++n === 2) throw new Error("full"); return room().update(id, v, { ifSeq: 0 }); } }) })));
    await expect(add("Class every Tue and Thu 5pm")).rejects.toThrow("Could not add that event. Try again.");
    expect(kept.size).toBe(0);
    await add("Class every Tue and Thu 5pm");
    seq = 2;
    await takeBackTyped(say);
    expect(kept.size).toBe(2);
    expect(said.at(-1)?.[0]).toMatch(/changed since/);
  });

  it("tells the person how to take it back: the version for a typed line, the whole undo for any other", async () => {
    const made = await add(EXAMPLE), undo = { action: "schedule.event.undo.v1", input: { id: made.id, version: 1 }, title: "Take it off your schedule" };
    expect(withWayBack(made, true)).toEqual({ ...made, version: 1 });
    expect(withWayBack(made)).toEqual({ ...made, version: 1, undo });
    expect(withWayBack({ created: true, id: "another" })).toEqual({ created: true, id: "another" });
  });

  it("takes back only what its own notice was about", async () => {
    await add(EXAMPLE);
    await createAsked({ title: "From Board", date: "2024-02-07", time: "15:00" }, deps({ newId: () => "new-2" }));
    expect(kept.size).toBe(2);
    undoOffered("screen");
    await takeBackTyped(say);
    expect(kept.size).toBe(2);
    undoOffered("typed");
    await takeBackTyped(say);
    expect([...kept.values()].map((v) => v.title)).toEqual(["From Board"]);
  });

  it("leaves an event that was changed since where it is", async () => {
    await add(EXAMPLE);
    seq = 2;
    await takeBackTyped(say);
    expect(kept.size).toBe(1);
    expect(said.at(-1)?.[0]).toMatch(/changed since/);
  });

  it("throws the plain sentence when nothing was added, so the words stay in the box, and says nothing twice", async () => {
    await expect(add("Lunch with Sam")).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/Add a time/) });
    await add(EXAMPLE);
    await expect(add(EXAMPLE)).rejects.toThrow("That is already on your schedule.");
    expect(said).toHaveLength(1);
  });

  it("an ask from Chat cannot pass for a typed line", async () => {
    expect(await createAsked({ line: EXAMPLE }, deps())).toMatchObject({ created: false });
    expect(kept.size).toBe(0);
  });
});
