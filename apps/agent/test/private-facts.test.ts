import { describe, expect, it } from "vitest";
import { PrivateFacts, privateWords, whoSees, type Place } from "../src/core/private-facts";

const read = (id: string, appName = "") => ({ id, appName, sideEffect: "none" as const });
const write = (id: string, appName = "Board") => ({ id, appName, sideEffect: "external" as const });
const TEAM: Place = { team: true, name: "Launch" };
const HOME: Place = { team: false };
const BOARD = write("teamboard.task.create.v1");

const EVENTS = { events: [
  { id: "e1", title: "Dentist, Dr Rao", start: "2026-03-12T09:00", end: "2026-03-12T10:00", private: true, notes: "Root canal, bring the X-ray" },
  { id: "e2", title: "Pricing workshop with Northwind", start: "2026-03-12T14:00", end: "2026-03-12T15:00" },
] };
function facts(said: string, reads: [string, unknown, unknown?][] = [["schedule.events.list.v1", EVENTS]], place = TEAM) {
  const f = new PrivateFacts();
  f.hear(said);
  for (const [id, out, input] of reads) f.record(read(id), input ?? {}, out, place);
  return f;
}
const told = (f: PrivateFacts, input: unknown, action = BOARD, place = TEAM) => f.check(action, input, "write_external", place);

describe("notices a private fact on its way to others", () => {
  it("names the fact, the app it is from and who would see it", () => {
    const note = told(facts("Look at my calendar and add a task on the board for the pricing page this week"), { title: "Pricing page", notes: "Vetri is at the dentist on Thursday morning, so start after 10." });
    expect(note).toEqual({ facts: [{ text: "Dentist, Dr Rao", from: "your Schedule" }], seenBy: "Everyone in Launch" });
    expect(privateWords(note!)).toBe("Has “Dentist, Dr Rao” from your Schedule. Everyone in Launch would see it.");
  });
  it("finds the matter in other words: a medical appointment is the dentist", () => {
    expect(told(facts("Tell the team when I am free"), { title: "Out Thursday morning", notes: "medical appointment" })?.facts[0]?.text).toBe("Dentist, Dr Rao");
  });
  it("finds a person's phone number however it is spaced, but not a name", () => {
    const f = facts("Add a task to call Sam", [["people.lookup.v1", { found: "one", name: "Sam Osei", phone: [{ value: "+44 7700 900123", label: "home" }] }]]);
    expect(told(f, { title: "Call Sam Osei" })).toBeUndefined();
    expect(told(f, { title: "Call Sam Osei on 07700 900-123" })?.facts).toEqual([{ text: "Sam Osei: +44 7700 900123", from: "People" }]);
  });
  it("finds an amount from Spending and Bills, not a date, an hour or a small count", () => {
    const f = facts("Plan the offsite on the board", [["bills.upcoming.v1", { payments: [{ id: "b", name: "Car loan", date: "2026-03-20", amount: 412.5 }, { id: "c", name: "Phone", date: "2026-03-21", amount: 20 }] }]]);
    expect(told(f, { title: "Offsite", notes: "20 people on 2026-03-20 at 14:00" })).toBeUndefined();
    expect(told(f, { title: "Offsite", notes: "Keep it under 412.50 this month" })?.facts[0]?.from).toBe("Bills");
  });
  it("finds pay, health and account numbers in a note or a file, and leaves the rest of them alone", () => {
    const note = { note: { id: "n1", title: "Hiring", text: "Hiring\nWe open two roles in April.\nMaya's salary goes to 61k in May.\nIBAN GB29 NWBK 6016 1331 9268 19" } };
    const f = facts("Turn my hiring note into tasks", [["notes.get.v1", note]]);
    expect(told(f, { title: "Open two roles in April" })).toBeUndefined();
    expect(told(f, { title: "Update salary for Maya" })?.facts[0]).toEqual({ text: "Maya's salary goes to 61k in May.", from: "your Notes" });
    expect(told(f, { title: "Pay GB29NWBK60161331926819" })?.facts[0]?.text).toBe("an account or card number ending 6819");
  });
  it("knows what was read in the apps for home, money and health", () => {
    const from = (id: string, out: unknown, title: string) => told(facts("Plan next week on the board", [[id, out]]), { title })?.facts[0]?.from;
    expect(from("invoices.list.v1", { invoices: [{ id: "i", client: "Northwind", total: 4250.5 }] }, "Chase the 4250.50")).toBe("Invoices");
    expect(from("workouts.recent.v1", { workouts: [{ id: "w", title: "Knee rehab", note: "physio said slow" }] }, "Later start, knee rehab")).toBe("Workouts");
    expect(from("countdowns.list.v1", { countdowns: [{ id: "c", name: "Baby due", date: "2027-02-01" }] }, "Hand over before baby due")).toBe("Countdowns");
    expect(from("vehicles.get.v1", { vehicle: { id: "v", name: "Old Polo" }, work: [{ id: "x", what: "Gearbox repair", cost: 900 }] }, "In late, gearbox repair")).toBe("Car and bike");
    expect(from("chores.list.v1", { chores: [{ id: "h", name: "Descale kettle", notes: "" }] }, "Descale kettle")).toBe("Chores");
    expect(from("watchread.list.v1", { titles: [{ id: "f", name: "Quitting Well" }] }, "Read Quitting Well")).toBe("Watch and read");
    expect(from("moldable.page.read.v1", { title: "Plans", markdown: "Ask about my salary in May" }, "Salary talk")).toBe("Moldable");
    expect(from("qrcodes.make.v1", { text: "WIFI:T:WPA;S:Home;P:blue\\;Kite77;;", svg: "<svg/>" }, "Guests use blue;Kite77")).toBe("QR codes");
  });
  it("goes for a mail, a message to one person, a web form and a check-in", () => {
    const f = facts("Sort out my week");
    const says = { text: "I have a dentist visit", body: "I have a dentist visit" };
    expect(told(f, { to: ["priya@acme.test"], ...says }, write("mcp.gmail.send_email.v1", "gmail"), HOME)?.seenBy).toBe("priya@acme.test");
    expect(told(f, { to: "Priya", ...says }, write("platform.team.message.send.v1", "Mini"))?.seenBy).toBe("Priya");
    expect(told(f, { ref: "e4", label: "Reason", text: says.text }, write("browser.fill.v1", "Browser"), { team: false, site: "leave.example" })?.seenBy).toBe("The site leave.example");
    expect(told(f, { done: "x", blockers: says.text }, write("checkin.post.v1", "Check-ins"))?.seenBy).toBe("Everyone in Launch");
  });
  it("goes for a thing its app said is shared, though the change is a local one", () => {
    const f = facts("Add cards from what you know", [["schedule.events.list.v1", EVENTS], ["flashcards.decks.list.v1", { decks: [{ id: "d1", name: "Onboarding", team: { place: "Acme" } }] }]]);
    const add = { id: "flashcards.cards.add.v1", appName: "Flashcards", sideEffect: "local" as const };
    expect(f.check(add, { deck: "Onboarding", front: "Who treats me?", back: "Dentist, Dr Rao" }, "write_local", TEAM)?.seenBy).toBe("Everyone who shares Acme");
    expect(f.check(add, { deck: "Mine", front: "Who treats me?", back: "Dentist, Dr Rao" }, "write_local", TEAM)).toBeUndefined();
  });
  it("still knows it from an earlier turn, kept as the start of a long result", () => {
    const f = facts("Now add the pricing task", [["schedule.events.list.v1", { _truncated: true, preview: JSON.stringify(EVENTS).slice(0, 180) }]]);
    expect(told(f, { title: "Pricing, after the dentist" })?.facts[0]?.text).toBe("Dentist, Dr Rao");
  });
});

describe("does not nag", () => {
  const secret = { title: "Out Thursday 9 to 10", notes: "Dentist, Dr Rao" };
  it("when nobody else sees the place", () => {
    const f = facts("Plan my week");
    expect(told(f, secret, BOARD, HOME)).toBeUndefined();
    expect(told(f, secret, { id: "notes.create.v1", appName: "Notes", sideEffect: "local" } as never)).toBeUndefined();
    expect(told(f, secret, write("terminal.run.v1", "Terminal"))).toBeUndefined();
    expect(told(f, { ref: "e1", label: "Search", text: "dentist near me" }, write("browser.fill.v1", "Browser"), { team: false, site: "maps.example" })).toBeUndefined();
  });
  it.each([
    "Put my dentist appointment on the board",
    "Tell the team I'm at the dentist on Thursday",
    "Post my calendar for Thursday on the team board",
    "Add a task with all my events for Thursday",
  ])("when the person asked for it: %s", (said) => expect(told(facts(said), secret)).toBeUndefined());
  it.each([
    "Check my calendar and post on the board when I'm free",
    "Post an update on the board, from my calendar",
    "Add a task for the pricing page, but don't mention my calendar",
    "Post when I can start on the team board. Look at my events first",
  ])("but asks when they only said where to look: %s", (said) => expect(told(facts(said), secret)?.facts).toHaveLength(1));
  it("when the person asked for that kind of thing", () => {
    const sam = { found: "one", name: "Sam Osei", phone: [{ value: "+44 7700 900123" }] };
    const f = (said: string) => facts(said, [["people.lookup.v1", sam]]);
    const mail = write("mcp.gmail.send_email.v1", "gmail");
    expect(told(f("Send Priya Sam's phone number"), { to: "priya@acme.test", body: "Sam: +447700900123" }, mail)).toBeUndefined();
    expect(told(f("Mail Priya that Sam can help her"), { to: "priya@acme.test", body: "Sam: +447700900123" }, mail)).toBeDefined();
  });
  it("when the team has it already", () => {
    expect(told(facts("Add a prep task", [["schedule.events.list.v1", EVENTS]]), { title: "Prepare the pricing workshop with Northwind" })).toBeUndefined();
    const f = facts("Follow up", [["schedule.events.list.v1", EVENTS], ["teamboard.tasks.list.v1", { tasks: [{ id: "t", title: "Vetri at the dentist Thursday" }] }]]);
    expect(told(f, { title: "Move standup, dentist" })).toBeUndefined();
  });
  it("for what the team's own chores, bills and things say", () => {
    for (const id of ["chores.team.v1", "bills.team.v1", "belongings.shared.v1"]) {
      expect(told(facts("Plan the week on the board", [["schedule.events.list.v1", EVENTS], [id, { items: [{ id: "a", name: "Design tool licence", amount: 412.5 }, { id: "b", name: "Dentist poster stand" }] }]]), { title: "Renew the design tool licence for 412.50, bring the dentist poster stand" })).toBeUndefined();
    }
  });
  it("for plain titles, and who a message goes to", () => {
    const f = facts("Add tasks", [["schedule.events.list.v1", { events: [{ id: "a", title: "Weekly review", start: "2026-03-12T09:00", private: true }] }], ["keepintouch.person.get.v1", { person: { id: "p", name: "Priya Shah", email: "priya@home.test" } }]]);
    expect(told(f, { title: "Weekly review" })).toBeUndefined();
    expect(told(f, { to: ["priya@home.test"], body: "Hello" }, write("mcp.gmail.send_email.v1", "gmail"))).toBeUndefined();
  });
  it("twice: an answer holds for the rest of the task, for that place", () => {
    const f = facts("Check my calendar and plan the week on the board");
    const note = told(f, secret)!;
    f.answered(note, true);
    expect(told(f, secret)).toBeUndefined();
    expect(told(f, { to: "Priya", text: "Dentist, Dr Rao" }, write("platform.team.message.send.v1", "Mini"))).toBeDefined();
    f.answered(note, false);
    expect(told(f, secret)?.refused).toBe(true);
  });
  it("for text going back to the tool it came from", () => {
    const f = facts("Reply to Dana", [["mcp.gmail.get_thread", { subject: "Your blood test", body: "Your blood test is ready" }]]);
    expect(told(f, { to: "dana@clinic.test", body: "Thanks for the blood test" }, write("mcp.gmail.send_email.v1", "gmail"))).toBeUndefined();
    expect(told(f, { title: "Vetri: blood test" })).toBeDefined();
  });
});

it("a place is one others see only for changes that reach people", () => {
  const see = (id: string, sideEffect = "external", input: unknown = {}) => whoSees({ id, appName: "App", sideEffect: sideEffect as never }, input, "write_external", TEAM)?.seenBy;
  expect(see("teamboard.tasks.list.v1", "none")).toBeUndefined();
  expect(see("platform.model.ask.v1")).toBeUndefined();
  expect(see("articles.refresh.v1")).toBeUndefined();
  expect(see("browser.navigate.v1")).toBeUndefined();
  expect(see("capital.promote.teamboard.v1", "local")).toBe("Everyone in Launch");
  expect(see("mcp.gmail.search_threads", "external", { query: "dentist" })).toBeUndefined();
  expect(see("somebody.else.post.v1")).toBe("Whoever sees it in App");
});
