// What another app may send to Schedule, read as untrusted, and the form it opens (sentIn.ts, origin.ts).
import { describe, expect, it } from "vitest";
import { draftOf, eventOf, newDraft } from "../src/form";
import { parseIcs, planImport, toIcs } from "../src/ics";
import { eventProblem, shiftSeries, skipDay, type ScheduleEvent } from "../src/model";
import { ORIGINS_MAX, appName, appsHere, opensWith, readOrigin, readOrigins, withOrigin } from "../src/origin";
import { DONE_MAX, findWhen, handoffKey, readDone, readSent, sentDraft, whenSaid, withDone } from "../src/sentIn";

// Thursday 24 December 2026, 10:07.
const now = new Date(2026, 11, 24, 10, 7).getTime();
const host = { id: "u1", name: "Rico" };
const send = (intent: string, data: unknown, from: unknown = "dev.mini.notes") => {
  const s = readSent({ intent, data, from });
  if (!s) throw new Error("not read");
  return { ...sentDraft(s, { base: newDraft(now), now, weekStart: 1 }), sent: s };
};
const when = (text: string) => {
  const f = findWhen(text, now, 1);
  if (!f) return null;
  const { day, start, length } = f.typed;
  const d = day === null ? "" : new Date(day).toLocaleDateString("en-CA");
  return `${d}${start === null ? "" : ` ${Math.floor(start / 60)}:${String(start % 60).padStart(2, "0")}`}${length === null ? "" : `+${length}`}`;
};

describe("a day and a time in words", () => {
  it.each([
    ["Kick-off on Monday 28 December at 10:00", "2026-12-28 10:00"],
    ["Launch review\n\nMon 28 Dec, 10:00-11:30, room 4", "2026-12-28 10:00+90"],
    ["Date: 28 December\nTime: 14:00", "2026-12-28 14:00"],
    ["When\nWed 6 Jan 2027 3pm", "2027-01-06 15:00"],
    ["Starts 2026-12-28T10:00", "2026-12-28 10:00"],
    // The first piece with both beats an earlier one with only a day.
    ["We ship on 4 January.\nDry run tomorrow at 9:30", "2026-12-25 9:30"],
    ["Long talk about the plan. Let us meet tomorrow at 3pm. Bring the list.", "2026-12-25 15:00"],
    ["Due 4 January", "2027-01-04"],
    ["Call at 16:30", "2026-12-24 16:30"],
  ])("%j is %s", (text, said) => { expect(when(text)).toBe(said); });

  it.each([
    "", "Launch plan", "Nothing to read here, only words.",
    // Over already, or no more than "today".
    "Minutes of 3 March 2024 at 10:00", "Met today", "Today I learned about sourdough",
    // Words that only look like a day or a time.
    "We sat down in the sun", "Look at 5 options", "Version 3.10 is out", "Weekly report",
  ])("%j says nothing about when", (text) => { expect(when(text)).toBeNull(); });

  it("reads a machine time on the person's own clock", () => {
    const at = new Date(Date.UTC(2026, 11, 28, 9, 30));
    expect(when("start: 2026-12-28T09:30:00Z")).toBe(`${at.toLocaleDateString("en-CA")} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`);
  });

  it("says what was understood, and what is still to be checked", () => {
    const said = (text: string) => { const f = findWhen(text, now, 1); return f ? whenSaid(f, now) : ""; };
    expect(said("Mon 28 Dec, 10:00")).toMatch(/^Mon, .*28.*, read from “Mon 28 Dec, 10:00”\.$/);
    expect(said("Mon 28 Dec")).toMatch(/28.*\. No time was found, so it takes the whole day\.$/);
    expect(said("Mon 28 Dec, 3pm PST")).toMatch(/3pm PST”\. It names a time zone \(PST\), so check the hours\.$/);
  });

  it("stays quick on a very long or awkward text", () => {
    const t0 = performance.now();
    for (const text of ["a ".repeat(500_000), "**".repeat(200_000), "1".repeat(400_000), "mon ".repeat(100_000), "- ".repeat(200_000), "at 1:".repeat(50_000)]) send("share.text", { text });
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("the form that opens", () => {
  it("shared words: the first line is the title, the rest the notes, the time from the words", () => {
    const { draft, said } = send("share.text", { text: "# Launch plan\n\nMon 28 Dec, 10:00-11:00\n- [ ] Book the room", back: { view: "main", params: { noteId: "n_1" } } });
    expect(draft).toMatchObject({ title: "Launch plan", notes: "Mon 28 Dec, 10:00-11:00\n- Book the room", date: "2026-12-28", start: "10:00", end: "11:00", link: "", repeat: "none", people: "", live: false, visibility: "everyone" });
    expect(said).toContain("read from “Mon 28 Dec, 10:00-11:00”");
    expect(draft.from).toEqual({ app: "dev.mini.notes", title: "Launch plan", back: { view: "main", params: { noteId: "n_1" } } });
  });

  it("a title is kept as it was sent, and all the words stay in the notes", () => {
    expect(send("share.text", { title: "Launch plan", text: "Ship it.\nThen rest." }).draft).toMatchObject({ title: "Launch plan", notes: "Ship it.\nThen rest." });
  });

  it("a note's title gives way to the line that says what happens then, and the notes are plain and do not repeat it", () => {
    const hall = send("share.text", { title: "Village hall", text: "# Village hall\nCall with **Priya** Tue 10am about the hall\n- [ ] Ask about the deposit\n  - [x] Projector" });
    expect(hall.draft).toMatchObject({ title: "Call with Priya about the hall", date: "2026-12-29", start: "10:00", notes: "Call with Priya Tue 10am about the hall\n- Ask about the deposit\n  - Projector", from: { title: "Village hall" } });
    expect(hall.said).toBe("Tue, Dec 29, read from “Call with Priya Tue 10am about the hall”.");
    const titled = (text: string) => send("share.text", { title: "Launch plan", text }).draft.title;
    for (const text of ["Mon 28 Dec, 10:00-11:00", "When: Mon 28 Dec 10:00", "The review is Monday at 10am", "We moved it to Mon 28 Dec 10:00", "Launch Mon 28 Dec 10:00", "Standup with Asha every Monday at 10am"]) expect(titled(text)).toBe("Launch plan");
    // A day alone names the event when the line is all that was sent, and not when it is one line of a note.
    expect(titled("Dinner with Sam Mon 28 Dec")).toBe("Dinner with Sam");
    expect(titled("Dinner with Sam Mon 28 Dec\nAsk about the hall")).toBe("Launch plan");
    // A page and an event are called what their sender calls them.
    expect(send("share.url", { url: "https://example.com/a", title: "Launch week", excerpt: "Doors with Priya Tue 10am" }).draft.title).toBe("Launch week");
    expect(send("create.event", { title: "Launch review", notes: "Call with Priya Tue 10am" }).draft.title).toBe("Launch review");
  });

  it("one card of a session is named by what it says, not by the session", () => {
    const card = (text: string) => send("share.text", { title: "Offsite ideas · Decided", text, back: { view: "main", params: { session: "s1", card: "c1" } } }).draft;
    expect(card("Book the boat")).toMatchObject({ title: "Book the boat", notes: "", from: { title: "Offsite ideas · Decided" } });
    expect(card("Lunch with Sam tomorrow at 1pm\nSomewhere new")).toMatchObject({ title: "Lunch with Sam", notes: "Somewhere new", date: "2026-12-25", start: "13:00" });
  });

  it("one line with a time in it gives a title without the time", () => {
    const { draft } = send("share.text", { text: "Lunch with Sam tomorrow at 1pm" });
    expect(draft).toMatchObject({ title: "Lunch with Sam", notes: "", date: "2026-12-25", start: "13:00", end: "14:00" });
  });

  it("a day without a time is the whole day, and several days are one event over them", () => {
    expect(send("share.text", { text: "Report due Dec 29" }).draft).toMatchObject({ title: "Report due", date: "2026-12-29", lastDay: "2026-12-29", notes: "" });
    const trip = send("share.text", { title: "Travel", text: "Lisbon, Jan 5 to 9" });
    expect(trip.draft).toMatchObject({ title: "Lisbon", date: "2027-01-05", lastDay: "2027-01-09" });
    expect(trip.said).toBe("Tue, Jan 5, 2027 to Sat, Jan 9, 2027, read from “Lisbon, Jan 5 to 9”.");
    expect(send("share.text", { text: "Off site Mon to Wed" }).draft).toMatchObject({ title: "Off site", date: "2026-12-28", lastDay: "2026-12-30" });
    expect(send("share.text", { text: "Lunch Dec 29 1pm" }).draft.lastDay).toBeUndefined();
    expect(send("share.text", { text: "Lunch" }).draft.lastDay).toBeUndefined();
  });

  it("a long first line stays whole in the notes, and a line that only labels something is not the title", () => {
    const long = `${"word ".repeat(60).trim()}.`;
    const a = send("share.text", { text: long }).draft;
    expect(a.title.length).toBeLessThanOrEqual(120);
    expect(a.title).toMatch(/…$/);
    expect(a.notes).toBe(long);
    expect(send("share.text", { text: "When: Mon 28 Dec 10:00\nBudget review" }).draft).toMatchObject({ title: "Budget review", notes: "When: Mon 28 Dec 10:00", date: "2026-12-28" });
  });

  it("with no time in the words it opens as a plain new event does", () => {
    const { draft, said } = send("share.text", { text: "Launch plan" });
    const plain = newDraft(now);
    expect([draft.date, draft.start, draft.end, said]).toEqual([plain.date, plain.start, plain.end, ""]);
  });

  it("a page: its title, its address with the notes, and its words", () => {
    const { draft } = send("share.url", { url: "https://example.com/launch", title: "Launch week", excerpt: "Doors open on 28 December at 18:30." }, "dev.mini.browser");
    expect(draft).toMatchObject({ title: "Launch week", link: "", notes: "Doors open on 28 December at 18:30.\n\nhttps://example.com/launch", date: "2026-12-28", start: "18:30" });
    expect(draft.from).toEqual({ app: "dev.mini.browser", title: "Launch week", url: "https://example.com/launch" });
    expect(send("share.url", { url: "https://www.example.com/x" }).draft.title).toBe("example.com");
  });

  it("only the address of a call becomes the join link", () => {
    expect(send("share.text", { text: "Sync\nhttps://meet.google.com/abc-defg-hij." }).draft.link).toBe("https://meet.google.com/abc-defg-hij");
    expect(send("create.event", { title: "Sync", url: "https://acme.zoom.us/j/123" }).draft).toMatchObject({ link: "https://acme.zoom.us/j/123", notes: "" });
    expect(send("share.text", { text: "Sync\nhttps://notzoom.us.example/j/1 and http://meet.google.com/x" }).draft.link).toBe("");
  });

  it("an event with its own time takes it and reads nothing from the words", () => {
    const start = new Date(2026, 11, 30, 9).getTime();
    expect(send("create.event", { title: "Dentist", notes: "Mon 28 Dec 10:00", start, end: start + 45 * 60_000 })).toMatchObject({ draft: { title: "Dentist", date: "2026-12-30", start: "09:00", end: "09:45" }, said: "", exact: true });
    expect(send("create.event", { title: "Dentist", start: "2026-12-28T10:00", end: "2026-12-28T10:30" }).draft).toMatchObject({ date: "2026-12-28", start: "10:00", end: "10:30" });
    expect(send("create.event", { title: "Holiday", start: "2026-12-28" })).toMatchObject({ draft: { date: "2026-12-28", lastDay: "2026-12-28", start: newDraft(now).start }, said: "", exact: true });
    expect(send("create.event", { title: "Holiday", start: "2026-12-28", end: "2026-12-30" }).draft).toMatchObject({ date: "2026-12-28", lastDay: "2026-12-30" });
    expect(send("create.event", { title: "Holiday", start: "2026-12-28", end: "2026-12-20" }).draft).toMatchObject({ date: "2026-12-28", lastDay: "2026-12-28" });
    // An end before the start, or days later, is not one the form can hold.
    expect(send("create.event", { title: "Trip", start: "2026-12-28T10:00", end: "2026-12-31T10:00" }).draft).toMatchObject({ start: "10:00", end: "11:00" });
    expect(send("create.event", { title: "Trip", start: "2026-12-28T10:00", end: "2026-12-28T09:00" }).draft).toMatchObject({ start: "10:00", end: "11:00" });
    // Without one, the words are read.
    expect(send("create.event", { title: "Review Mon 28 Dec 10:00", start: "soon" }).draft).toMatchObject({ date: "2026-12-28", start: "10:00" });
  });

  it("whatever it holds can be saved", () => {
    for (const [intent, data] of [
      ["share.text", { text: "x".repeat(50_000) }], ["share.text", { text: "é😀".repeat(5000), title: "😀".repeat(400) }],
      ["share.url", { url: `https://example.com/${"a".repeat(1900)}`, excerpt: "word ".repeat(4000) }], ["share.text", { text: "\u0000\u202eabc\ue000\n\n" }],
    ] as const) {
      const { draft } = send(intent, data);
      const event = eventOf(draft, host, []);
      expect(eventProblem(event)).toBeNull();
      for (const c of ["\u0000", "\u202e", "\ue000"]) expect(`${draft.title}${draft.notes}`).not.toContain(c);
      expect(draft.title).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
});

describe("hostile or odd input", () => {
  it.each([
    null, undefined, 3, "share.text", [], {}, { intent: "share.text" }, { intent: "open.url", data: { url: "https://a.example" } },
    { intent: "share.text", data: { text: 4 } }, { intent: "share.text", data: { text: "  \n " } }, { intent: "share.url", data: { url: "javascript:alert(1)" } },
    { intent: "share.url", data: { url: "file:///etc/passwd" } }, { intent: "create.event", data: [] }, { intent: "create.event", data: { title: { a: 1 }, start: 5 } },
  ])("%j is not read", (params) => { expect(readSent(params)).toBeNull(); });

  it("the app is the one Mini named, never one in the data", () => {
    expect(readSent({ intent: "share.text", from: "dev.mini.notes", data: { text: "a plan", from: "dev.mini.vault", app: "dev.mini.vault", back: { app: "dev.mini.vault", view: "main", params: {} } } })?.origin)
      .toEqual({ app: "dev.mini.notes", title: "a plan", back: { view: "main", params: {} } });
    expect(readSent({ intent: "share.text", data: { text: "a plan" } })?.origin).toBeNull();
    expect(readSent({ intent: "share.text", from: "../../x", data: { text: "a plan" } })?.origin).toBeNull();
  });

  it("a way back that is not one is left out", () => {
    const origin = (back: unknown) => readSent({ intent: "share.text", from: "dev.mini.notes", data: { text: "a plan", back } })?.origin;
    expect(origin({ view: "main", params: { id: "n_1" }, extra: 1 })).toEqual({ app: "dev.mini.notes", title: "a plan", back: { view: "main", params: { id: "n_1" } } });
    for (const bad of [null, "main", { view: "" }, { view: "main" }, { view: "main", params: [] }, { view: "main", params: { x: "é".repeat(2100) } }]) expect(origin(bad)).toEqual({ app: "dev.mini.notes", title: "a plan" });
  });

  it("an address with a name and password in it is left out", () => {
    expect(readSent({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://a:b@example.com", title: "x" } })).toMatchObject({ url: null, title: "x" });
  });
});

describe("where an event came from, on the event", () => {
  const base: ScheduleEvent = { title: "Launch review", kind: "meeting", start: now, end: now + 3_600_000, host, attendees: [] };
  const from = { app: "dev.mini.notes", title: "Launch plan", back: { view: "main", params: { noteId: "n_1" } } };

  it("an event without one reads and edits as before, key for key", () => {
    expect(eventOf(draftOf(base), host, [], base)).toEqual({ ...base, start: new Date(now).setSeconds(0, 0), end: new Date(now + 3_600_000).setSeconds(0, 0) });
    expect("from" in draftOf(base)).toBe(false);
  });

  it("it is kept through an edit, a move, and a day taken out, and goes when it is taken off", () => {
    const e = { ...base, from };
    expect(eventProblem(e)).toBeNull();
    expect(eventOf({ ...draftOf(e), title: "Other" }, host, [], e)?.from).toEqual(from);
    expect(shiftSeries(e, e, { start: e.start + 60_000, end: e.end + 60_000 }).from).toEqual(from);
    expect(skipDay({ ...e, repeat: "daily" }, "2026-12-25")?.from).toEqual(from);
    expect(eventOf({ ...draftOf(e), from: undefined }, host, [], e)).not.toHaveProperty("from");
  });

  it("one that makes no sense never hides the event: it is only not shown", () => {
    for (const bad of [5, "x", [], {}, { app: "a b", title: "x" }, { app: "dev.mini.notes" }, { app: "dev.mini.notes", title: "  " }]) {
      expect(eventProblem({ ...base, from: bad })).toBeNull();
      expect(readOrigin(bad)).toBeNull();
      expect("from" in draftOf({ ...base, from: bad as never })).toBe(false);
    }
    expect(readOrigin({ ...from, back: { view: "main", params: 3 }, url: "javascript:1", more: "x" })).toEqual({ app: from.app, title: from.title });
  });

  it("nothing of it goes into a calendar file, and a file read back is still the same event", () => {
    const e = { ...base, start: new Date(2026, 11, 28, 10).getTime(), end: new Date(2026, 11, 28, 11).getTime(), from: { ...from, url: "https://example.com/plan" } };
    const text = toIcs([{ id: "e1", value: e }], { now });
    expect(text).not.toMatch(/Launch plan|n_1|dev\.mini\.notes|example\.com|FROM/);
    const read = parseIcs(text, { host });
    if ("problem" in read) throw new Error(read.problem);
    expect(read.events[0]?.value).not.toHaveProperty("from");
    expect(planImport(read.events.map((x) => ({ ...x, id: "e1" })), () => e)).toMatchObject({ same: 1, changed: [], add: [] });
  });

  it("names the app, and opens only what can be opened", () => {
    const apps = appsHere([{ id: "dev.mini.notes", name: "Notes", enabled: true }, { id: "dev.mini.browser", name: "Browser", enabled: false }, 4, { name: "x" }]);
    expect(appName("dev.mini.notes", apps)).toBe("Notes");
    expect(appName("com.acme.planner", apps)).toBe("Planner");
    expect(opensWith(from, apps)).toBe("back");
    expect(opensWith(from, null)).toBe("back");
    expect(opensWith({ ...from, app: "com.acme.planner" }, apps)).toBeNull();
    expect(opensWith({ ...from, app: "dev.mini.browser", url: "https://example.com" }, apps)).toBe("url");
    expect(opensWith({ app: "dev.mini.notes", title: "x" }, apps)).toBeNull();
  });
});

describe("hand-offs already dealt with", () => {
  it("knows a hand-off by its pane and what it held", () => {
    const a = handoffKey("i1", { intent: "share.text", data: { text: "a" } });
    expect(a).toBe(handoffKey("i1", { intent: "share.text", data: { text: "a" } }));
    expect(a).not.toBe(handoffKey("i2", { intent: "share.text", data: { text: "a" } }));
    expect(a).not.toBe(handoffKey("i1", { intent: "share.text", data: { text: "b" } }));
    expect(readDone([a, 3, null])).toEqual([a]);
    expect(readDone("x")).toEqual([]);
    expect(withDone(Array.from({ length: DONE_MAX }, (_, i) => `k${i}`), "new")).toHaveLength(DONE_MAX);
    expect(withDone(["a", "b"], "a")).toEqual(["b", "a"]);
  });
});

describe("what this device remembers of a team's events", () => {
  it("reads only what it can use, and keeps the last ones", () => {
    const from = { app: "dev.mini.notes", title: "Launch plan" };
    expect(readOrigins([["e1", from], ["e2", { app: 3 }], ["", from], 4, null, [5, from]])).toEqual([["e1", from]]);
    expect(readOrigins("x")).toEqual([]);
    expect(withOrigin([["e1", from]], "e1", undefined)).toEqual([]);
    expect(withOrigin(Array.from({ length: ORIGINS_MAX }, (_, i) => [`e${i}`, from] as [string, typeof from]), "new", from)).toHaveLength(ORIGINS_MAX);
  });
});

describe("a day that has only just gone by, over New Year", () => {
  // Thursday 31 December 2026.
  const now = new Date(2026, 11, 31, 14, 23).getTime();
  const when = (text: string) => { const f = findWhen(text, now, 1); return f && [new Date(f.typed.day ?? 0).toDateString(), f.typed.start]; };
  it("does not come a year ahead of the next one that the words name", () => {
    expect(when("The kickoff was Dec 29 at 10am. Review on Jan 5 at 11am")).toEqual(["Tue Jan 05 2027", 660]);
    expect(when("Kickoff Dec 29\nReview Jan 5")).toEqual(["Tue Jan 05 2027", null]);
    expect(when("Date: 28 Dec\nTime: 10:00\nNext time: 11 Jan, 9:00")).toEqual(["Mon Jan 11 2027", 540]);
  });
  it("is read as before when it is the only one, or has its year", () => {
    expect(when("Birthday 30 Dec")).toEqual(["Thu Dec 30 2027", null]);
    expect(when("Date: 28 Dec\nTime: 10:00")).toEqual(["Tue Dec 28 2027", 600]);
    expect(when("Summit 7 Dec 2027 at 10am. Review Jan 5 at 11am")).toEqual(["Tue Dec 07 2027", 600]);
  });
});
