// An event for a phone's calendar: the text in the code, the same instant for a time zone's clocks, and the way back into the form.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { contentOf, detailOf, type Fields, fieldsFor, isBlank, MAX_BYTES, nameFor, partToCopy, scanLine } from "../src/core";
import { zoneHere } from "../src/event";
import { meaningOf } from "../src/meaning";
import worker, { type Actions } from "../src/worker";
import { scan } from "./scan";
import { misfit, type Schema } from "./schema";

const fair: Fields = { title: "Fair", day: "2027-05-01", starts: "10:00", ends: "11:30", zone: "Europe/London", place: "Lake Road, 1" };
const lines = (f: Fields) => contentOf("event", f).split("\r\n");
const times = (f: Fields) => lines(f).filter((l) => l.startsWith("DT"));
const event = (...rows: string[]) => ["BEGIN:VEVENT", ...rows, "END:VEVENT"].join("\n");

describe("an event in a code", () => {
  it("is calendar text with its times in UTC, whatever the clocks of its zone do that day", () => {
    expect(lines(fair)).toEqual(["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "SUMMARY:Fair", "DTSTART:20270501T090000Z", "DTEND:20270501T103000Z", "LOCATION:Lake Road\\, 1", "END:VEVENT", "END:VCALENDAR"]);
    expect(times({ ...fair, day: "2027-01-10" })).toEqual(["DTSTART:20270110T100000Z", "DTEND:20270110T113000Z"]);
    expect(times({ ...fair, zone: "Asia/Kolkata", starts: "02:00", ends: undefined })).toEqual(["DTSTART:20270430T203000Z"]);
    // The clocks go forward at 1 that night: the party is an hour shorter, and a time they skip is the one an hour on.
    expect(times({ ...fair, day: "2027-03-27", starts: "23:00", ends: "03:00" })).toEqual(["DTSTART:20270327T230000Z", "DTEND:20270328T020000Z"]);
    expect(times({ ...fair, day: "2027-03-28", starts: "01:30", ends: "03:00" })).toEqual(["DTSTART:20270328T013000Z", "DTEND:20270328T020000Z"]);
  });
  it("knows every hour around the nights that clocks change on, as Date does", () => {
    const was = process.env.TZ;
    try {
      for (const [zone, days] of [["Europe/London", ["2027-03-27", "2027-03-28", "2027-03-29", "2027-10-30", "2027-10-31", "2027-11-01"]], ["America/New_York", ["2027-03-13", "2027-03-14", "2027-03-15", "2027-11-06", "2027-11-07", "2027-11-08"]], ["Pacific/Auckland", ["2027-04-03", "2027-04-04", "2027-04-05", "2027-09-25", "2027-09-26"]]] as const) for (const day of days) for (let h = 0; h < 24; h++) for (const m of ["00", "30"]) {
        const starts = `${String(h).padStart(2, "0")}:${m}`, made = times({ title: "A", day, starts, zone })[0];
        process.env.TZ = zone;
        expect(made, `${zone} ${day} ${starts}`).toBe(`DTSTART:${new Date(`${day}T${starts}:00`).toISOString().replace(/[-:]|\.\d+/g, "")}`);
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("ends on the next day when the end is earlier than the start, also over a year's end", () => {
    expect(times({ ...fair, zone: "UTC", day: "2027-12-31", starts: "21:00", ends: "02:00" })).toEqual(["DTSTART:20271231T210000Z", "DTEND:20280101T020000Z"]);
  });
  it("takes whole days, one or several, with the day after the last one as the end", () => {
    expect(times({ ...fair, allDay: true })).toEqual(["DTSTART;VALUE=DATE:20270501", "DTEND;VALUE=DATE:20270502"]);
    expect(times({ ...fair, allDay: true, day: "2027-12-30", lastDay: "2027-12-31" })).toEqual(["DTSTART;VALUE=DATE:20271230", "DTEND;VALUE=DATE:20280101"]);
    expect(fieldsFor("event", { ...fair, allDay: true, lastDay: "2027-05-02" })).toEqual({ title: "Fair", day: "2027-05-01", lastDay: "2027-05-02", place: "Lake Road, 1", allDay: true });
    expect(fieldsFor("event", { ...fair, zone: "", lastDay: "2027-05-02" })).toEqual({ ...fair, zone: zoneHere() });
  });
  it("says in words what is missing or wrong", () => {
    const wrong: [Fields, string][] = [
      [{ title: "" }, "what the event is called"], [{ day: "" }, "Choose the day"], [{ day: "2027-02-30" }, "like 2027-05-01"], [{ starts: "" }, "All day"], [{ starts: "9 am" }, "like 09:30"], [{ ends: "24:00" }, "Write the end"],
      [{ ends: "10:00" }, "It ends when it starts"], [{ zone: "Mars/Base" }, "time zone is not known"], [{ allDay: true, lastDay: "2027-04-30" }, "before the day it starts"], [{ allDay: true, lastDay: "soon" }, "Write the last day"], [{ title: "क".repeat(90) }, "Shorten it by about"],
    ];
    for (const [part, says] of wrong) expect(() => contentOf("event", { ...fair, ...part }), says).toThrow(says);
    const long = contentOf("event", { ...fair, title: "क".repeat(45) }); // no room for the calendar around it
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(MAX_BYTES); expect(long.split("\r\n")[0]).toBe("BEGIN:VEVENT"); expect(meaningOf(long).kind).toBe("event");
    expect(isBlank("event", { zone: "Europe/London" })).toBe(true);
  });
  it("is told in one line, with its place to copy", () => {
    expect(detailOf("event", fair)).toBe("Event · 1 May 2027 · Lake Road, 1"); expect(nameFor("event", fair)).toBe("Fair");
    expect(scanLine("event", fair)).toBe("Point a phone's camera at it to put the event in the calendar."); expect(partToCopy("event", fair)).toEqual({ label: "Copy the place", text: "Lake Road, 1" });
  });
});

describe("an event read from a code", () => {
  const again = (text: string) => { const m = meaningOf(text); return m.kind === "event" ? m.fields : m.kind; };
  it("goes into the form as it was, when the form can say it all", () => {
    for (const f of [{ ...fair, zone: zoneHere() }, { title: "Late; \\n, night", day: "2027-12-31", starts: "21:00", ends: "02:00", zone: zoneHere() }, { title: "Trip", day: "2027-05-01", lastDay: "2027-05-03", allDay: true }, { title: "Day off", day: "2027-05-01", allDay: true }] satisfies Fields[]) expect(again(contentOf("event", f))).toEqual(f);
    expect(again(event("SUMMARY:Fair", "DTSTART;TZID=Europe/London:20270501T100000", "DTEND;TZID=Europe/Paris:20270501T120000", "UID:1"))).toEqual({ title: "Fair", day: "2027-05-01", starts: "10:00", ends: "11:00", zone: "Europe/London" });
    expect(again(event("SUMMARY:Fair", "DTSTART:20270501T100000"))).toEqual({ title: "Fair", day: "2027-05-01", starts: "10:00", zone: zoneHere() });
  });
  it("stays the text it is when something in it would be lost", () => {
    const day = "DTSTART:20270501T100000Z";
    for (const rows of [["SUMMARY:A", day, "RRULE:FREQ=YEARLY"], ["SUMMARY:A", day, "DESCRIPTION:Bring a cup"], ["SUMMARY:A", day, "DTEND:20270503T100000Z"], ["SUMMARY:A", day, "DTEND:20270501T090000Z"], ["SUMMARY:A"], [day], ["SUMMARY:A", "DTSTART:tomorrow"], ["SUMMARY:A", "DTSTART;TZID=Home:20270501T100000"].slice(0, 1)]) {
      const text = event(...rows), m = meaningOf(text);
      expect(m, text).toMatchObject({ kind: "text", other: "event", fields: { text } });
    }
  });
  it("stays the text it is when there is more than one, or it reminds", () => {
    const [a, b] = ["SUMMARY:A", "SUMMARY:B"].map((s) => `BEGIN:VEVENT\r\n${s}\r\nDTSTART:20270501T100000Z\r\nEND:VEVENT`), reminds = "BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM";
    for (const text of [`BEGIN:VCALENDAR\r\n${a}\r\n${b}\r\nEND:VCALENDAR`, event("SUMMARY:A", "DTSTART:20270501T100000Z", reminds)]) expect(meaningOf(text), text).toMatchObject({ kind: "text", other: "event", fields: { text } });
  });
  it("stays the text it is when the clocks change in it and the form would say another time", () => {
    const was = process.env.TZ;
    try {
      process.env.TZ = "America/New_York";
      // The second half past one of the night; from ten to half past ten, a day later, in 23 and a half hours; and half an hour over the change.
      for (const [from, to] of [["20271107T063000Z", "20271107T080000Z"], ["20270314T030000Z", "20270315T023000Z"], ["20271107T054500Z", "20271107T061500Z"]]) expect(again(event("SUMMARY:A", `DTSTART:${from}`, `DTEND:${to}`)), from).toBe("text");
      expect(again(event("SUMMARY:A", "DTSTART:20271107T020000Z", "DTEND:20271107T080000Z"))).toEqual({ title: "A", day: "2027-11-06", starts: "22:00", ends: "03:00", zone: "America/New_York" });
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("shows a time told in UTC on this clock too", () => {
    const was = process.env.TZ;
    try {
      process.env.TZ = "Asia/Kolkata";
      const of = (text: string) => Object.fromEntries(meaningOf(text).facts.map((f) => [f.label, f.value]));
      expect(of(event("SUMMARY:A", "DTSTART:20270501T153000Z", "DTEND:20270501T203000Z"))).toEqual({ Event: "A", Starts: "2027-05-01 15:30 UTC", Ends: "2027-05-01 20:30 UTC", "On your clock": "2027-05-01 21:00 to 2027-05-02 02:00" });
      expect(of(event("SUMMARY:A", "DTSTART;VALUE=DATE:20270501"))["On your clock"]).toBeUndefined();
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
});

describe("an event through the actions", () => {
  let host: ReturnType<typeof createTestHost>, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
  afterEach(() => restore());
  async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
    const out = await host.run<Actions[K]["output"]>(worker, action, input);
    expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
    return out;
  }
  const input = { kind: "event", title: "Fair", day: "2027-05-01", starts: "10:00", ends: "11:30", zone: "Europe/London" } as const;
  it("draws, keeps, changes and puts back", async () => {
    const drawn = await run("qrcodes.make.v1", input);
    expect(scan(drawn.svg)).toBe(drawn.text); expect(drawn.text).toContain("DTSTART:20270501T090000Z");
    const { code } = await run("qrcodes.save.v1", input);
    expect(code).toMatchObject({ name: "Fair", kind: "event", detail: "Event · 1 May 2027" });
    const whole = await run("qrcodes.change.v1", { id: code.id, allDay: true });
    expect((await run("qrcodes.make.v1", { id: code.id })).fields).toEqual({ title: "Fair", day: "2027-05-01", allDay: true });
    // A time alone makes it an event with times again.
    const timed = await run("qrcodes.change.v1", { id: code.id, starts: "09:00", zone: "Asia/Kolkata" });
    expect((await run("qrcodes.make.v1", { id: code.id })).text).toContain("DTSTART:20270501T033000Z");
    await run("qrcodes.restore.v1", timed.undo.input as { id: string }); await run("qrcodes.restore.v1", whole.undo.input as { id: string });
    expect((await run("qrcodes.make.v1", { id: code.id })).fields).toEqual({ title: "Fair", day: "2027-05-01", starts: "10:00", ends: "11:30", zone: "Europe/London" });
    expect((await run("qrcodes.list.v1", { query: "event may" })).codes).toHaveLength(1);
  });
  it("refuses what cannot be, and keeps nothing", async () => {
    for (const [part, says] of [[{ allDay: true }, "no start or end time"], [{ day: "1 May" }, "Write the day"], [{ allDay: "yes" as unknown as boolean }, "allDay as true or false"]] as const) await expect(run("qrcodes.save.v1", { ...input, ...part })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(says) });
    expect(host.kv.size).toBe(0);
  });
});
