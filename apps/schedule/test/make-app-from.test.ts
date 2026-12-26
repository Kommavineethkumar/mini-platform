// What Builder is handed for an event: its times in words, its notes and agenda, and never what lets somebody in or who is asked.
import { describe, expect, it } from "vitest";
import { makeAppRequest, readAppSeed, type AppSeedInput } from "@mini/sdk";
import { eventSeed, withoutTheWayIn } from "../src/makeAppFrom";
import { readEventAt } from "../src/openAt";
import type { ScheduleEvent } from "../src/model";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha Rao" }, ben = { id: "u3", name: "Ben" };
// Tuesday 6 February 2024.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const day = (d: number, m = 1) => new Date(2024, m, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Workshop", kind: "meeting", start: on(6, 9), end: on(6, 11), host: me, attendees: [], ...o });
const seed = (o: Partial<ScheduleEvent> = {}, at = "2024-02-06", hour12 = true) => eventSeed("e1", event(o), at, me, hour12);

describe("eventSeed", () => {
  it("says when in words, how many are invited, and the notes, with the way back", () => {
    expect(seed({ attendees: [asha, ben], notes: "Bring the plan" })).toEqual({
      kind: "event", title: "Workshop", text: `${day(6)}, 9 – 11 AM\n2 people invited\n\nBring the plan`,
      back: { view: "main", params: { eventId: "e1", day: "2024-02-06" } },
    });
    expect(seed({ attendees: [ben] }, "2024-02-06", false)?.text).toBe(`${day(6)}, 09:00 – 11:00\n1 person invited`);
  });
  it("says a whole day, several days, and a night", () => {
    expect(seed({ start: on(6), end: on(7) })?.text).toBe(`${day(6)}, all day`);
    expect(seed({ start: on(6), end: on(9) })?.text).toBe(`${day(6)} to ${day(8)}, all day`);
    expect(seed({ end: on(8, 17, 30) })?.text).toBe(`${day(6)}, 9 AM to ${day(8)}, 5:30 PM`);
    expect(seed({ start: on(6, 22), end: on(7, 1) })?.text).toBe(`${day(6)}, 10 PM – 1 AM`);
  });
  it("takes the time of a series that was opened, says how it repeats, and leads back to that time", () => {
    const s = seed({ repeat: "weekly", every: 2, until: "2024-04-30", count: 5 }, "2024-02-20");
    expect(s?.text).toBe(`${day(20)}, 9 – 11 AM\nRepeats every 2 weeks, until ${day(30, 3)}, 5 times in all`);
    expect(readEventAt(s?.back?.params)).toEqual({ eventId: "e1", day: "2024-02-20" });
    expect(seed({ repeat: "weekly", skipped: ["2024-02-13"] }, "2024-02-13")).toBeNull();
  });
  it("leads to the day a single event is on now, when it was moved while it was open", () => {
    expect(seed({ start: on(8, 9), end: on(8, 10) })?.back?.params).toEqual({ eventId: "e1", day: "2024-02-08" });
  });
  it("sends an agenda that is a list as its items too", () => {
    expect(seed({ notes: "Agenda:\n- Welcome\n- [x] Old points\n• Budget\n\nSee you there" })?.list).toEqual([{ text: "Welcome" }, { text: "Old points", done: true }, { text: "Budget" }]);
    expect(seed({ notes: "1. Welcome\n2) Budget" })?.list).toHaveLength(2);
    for (const notes of ["- One thing", "We talk.\nThen we eat.\n- a\n- b", "Welcome\nBudget"]) expect(seed({ notes })).not.toHaveProperty("list");
  });
  it("never holds the link, the people, their ids, or what the time was set aside for", () => {
    const whole = JSON.stringify(seed({
      title: "Call https://zoom.us/j/99 with ann@corp.example", host: asha, attendees: [ben, me], link: "https://meet.example/secret", live: true,
      about: { app: "dev.mini.teamboard", task: "t_9", title: "Quiet task" }, notes: "Asha Rao opens. Ben closes, Benedict too.\nMail ben@corp.example first\nJoin: https://meet.example/secret",
    }));
    for (const not of ["zoom", "corp.example", "meet.example", "Asha", "Rao", "u2", "u3", "t_9", "Quiet", "Join"]) expect(whole).not.toContain(not);
    expect(whole).toContain("Someone opens. someone closes, Benedict too.\\nMail first");
    expect(whole).toContain("2 people invited");
  });
  it("is something Builder reads", () => {
    const now = on(6), { data } = makeAppRequest(seed({ notes: "- a\n- b" }) as AppSeedInput, now);
    expect(readAppSeed(data, now)).toMatchObject({ kind: "event", title: "Workshop", list: [{ text: "a" }, { text: "b" }], back: { params: { eventId: "e1" } } });
  });
});

describe("withoutTheWayIn", () => {
  const clean = (s: string) => withoutTheWayIn(s, []);
  it("leaves what a call service wrote behind", () => {
    expect(clean([
      "Talk about spring.", "", "Rico is inviting you to a scheduled Zoom meeting.", "Join Zoom Meeting", "https://us02web.zoom.us/j/82134567890?pwd=abc", "",
      "Meeting ID: 821 3456 7890", "Passcode: 445566", "---", "One tap mobile", "+16465588656,,82134567890#,,,,*445566# US (New York)", "Dial by your location", "        +1 646 558 8656 US (New York)",
      "Find your local number: https://us02web.zoom.us/u/kd",
    ].join("\n"))).toBe("Talk about spring.");
    expect(clean("Microsoft Teams meeting\nJoin the meeting now<https://teams.microsoft.com/l/x>\nMeeting ID: 212 333 444 55\nPasscode: aB3xYz\nDial in by phone\n+44 20 7946 0958,,123# United Kingdom")).toBe("");
    expect(clean("Join with Google Meet: meet.google.com/abc-defg-hij\nOr dial: (US) +1 234-567-8900 PIN: 123 456 789#")).toBe("");
  });
  it("leaves codes behind however they are given", () => {
    for (const s of ["Password: hunter", "The wifi password is hunter", "Passcode 445566", "Zoom password swordfish", "PIN = 12", "Door code - 4411", "Password for the call: hunter", "Conference ID 12 34", "Bring cake. Access code: 99", "Phone: 555 1234", "Passcode:\nhunter", "Meeting password\n\nhunter", "Call 020 7946 0958", "(020) 7946 0958"])
      expect(clean(s), s).toBe("");
  });
  it("keeps the rest as it was written", () => {
    for (const s of ["Pass the budget", "Pin the map to the wall by noon", "How people reset a password today, and what to change", "Meeting notes", "Join forces with sales", "Due 2024-02-06, about 12,000 rows", "Guests: 40 for dinner", "  - a set in item"])
      expect(clean(s), s).toBe(s.trim());
  });
  it("keeps the words of a link and of its line, without the address", () => {
    expect(clean("Read [the plan](https://docs.example/d/1) first\nRead first: https://docs.example/d/1\nSee www.example.com, then talk\n[Join the call](https://a.example/x)")).toBe("Read the plan first\nRead first\nSee then talk");
  });
  it("leaves a list of who is asked behind", () => {
    expect(clean("Attendees: Carol, Dan\nTalk")).toBe("Talk");
  });
});
