import { readIcs } from "@mini/bring/icsRead";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions, type Undo } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(1);
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: Undo | undefined) => host.run<{ message: string }>(worker, u?.action ?? "", u?.input);
const add = async (name = "Tuscany", x: Partial<Actions["trips.add.v1"]["input"]> = {}) => (await run("trips.add.v1", { name, from: "2027-05-14", to: "2027-05-21", ...x })).trip.id;
const look = (text: string, target?: string) => run("trips.import.preview.v1", { text, ...(target ? { target } : {}) });
const bring = (text: string, target?: string) => run("trips.import.v1", { text, name: "trip.ics", ...(target ? { target } : {}) });
interface Stored { plan: Record<string, unknown>[]; bookings: Record<string, unknown>[] }
const sorted = (x: object) => JSON.stringify(Object.entries(x).sort());
/** What is in a trip, without the ids a copy cannot share. */
const inside = (id: string) => {
  const c = host.kv.get(`in:${id}`) as Stored, bare = (all: Record<string, unknown>[]) => all.map(({ id: _id, ...rest }) => rest).sort((a, b) => (sorted(a) < sorted(b) ? -1 : 1));
  return { plan: bare(c.plan), bookings: bare(c.bookings) };
};
const trips = async () => (await run("trips.list.v1", {})).trips;

const cal = (...events: string[][]): string => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Made up//EN", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");

// Made-up files in the shapes these tools give, from memory of them.
const AIRLINE = cal(["UID:TP1234-20270514@fly.example", "DTSTART;TZID=Europe/Lisbon:20270514T101500", "DTEND;TZID=Europe/Rome:20270514T141000", "SUMMARY:Flight TP 1234 Lisbon to Pisa", "LOCATION:Lisbon Airport\\, Terminal 1", "DESCRIPTION:Booking reference: HX7K2P\\nSeat 12A", "BEGIN:VALARM", "TRIGGER:-PT3H", "DESCRIPTION:Leave home", "END:VALARM"]);
const TRIPIT = cal(
  ["UID:item-1@tripit.com", "DTSTART;VALUE=DATE:20270514", "DTEND;VALUE=DATE:20270522", "SUMMARY:Spring in Tuscany", "LOCATION:Florence\\, Italy", "DESCRIPTION:Sam is in Florence\\, Italy from May 14 to May 21\\, 2027\\nView and/or edit details in TripIt : https://www.tripit.com/trip/show/id/1"],
  ["UID:item-2@tripit.com", "DTSTART:20270514T091500Z", "DTEND:20270514T131000Z", "SUMMARY:TP1234 LIS to PSA", "DESCRIPTION:[Flight] 5/14/2027 Lisbon to Pisa\\nConfirmation # HX7K2P"],
  ["UID:item-3@tripit.com", "DTSTART:20270514T150000", "DTEND:20270514T160000", "SUMMARY:Check-in: Hotel Giotto", "LOCATION:Via Roma 12\\, Florence", "DESCRIPTION:[Lodging] Hotel Giotto\\nConfirmation # 445566"],
  ["UID:item-4@tripit.com", "DTSTART:20270517T110000", "DTEND:20270517T120000", "SUMMARY:Check-out: Hotel Giotto", "DESCRIPTION:[Lodging] Hotel Giotto"],
  ["UID:item-5@tripit.com", "DTSTART:20270515T093000", "DTEND:20270515T113000", "SUMMARY:Walk along the river", "DESCRIPTION:Bring water"],
  ["UID:item-9@tripit.com", "DTSTART;VALUE=DATE:20271001", "DTEND;VALUE=DATE:20271004", "SUMMARY:Lisbon weekend", "LOCATION:Lisbon", "DESCRIPTION:View and/or edit details in TripIt"],
  ["UID:item-10@tripit.com", "DTSTART:20271002T200000", "SUMMARY:Fado", "DESCRIPTION:"],
);

async function fill(id: string) {
  await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto, room 3", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "HX7K2P", place: "Via Roma 12, Florence", phone: "+39 055 123", note: "Late arrival\nis fine; ask" });
  await run("trips.booking.add.v1", { trip: id, type: "flight", title: "Flight west", from: "2027-05-14", fromTime: "10:15", toTime: "08:05" });
  await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Cabin", from: "2027-05-17", fromTime: "15:00", to: "2027-05-19" });
  await run("trips.booking.add.v1", { trip: id, type: "ticket", title: "Museum", from: "2027-05-15", fromTime: "09:00" });
  await run("trips.booking.add.v1", { trip: id, type: "car", title: "Small car", from: "2027-05-18", note: "Only a note" });
  await run("trips.plan.add.v1", { trip: id, day: "2027-05-15", text: "09:30 train to Pisa", note: "Platform 2" });
  await run("trips.plan.add.v1", { trip: id, day: "2027-05-16", text: "Market" });
}

describe("a trip as a calendar file", () => {
  it("reads back the same, in a new trip with its name", async () => {
    const id = await add("Tuscany; spring", { places: "Florence, Pisa" });
    await fill(id);
    const f = await run("trips.export.v1", { trip: id, bookings: true });
    expect(f).toMatchObject({ name: "Tuscany; spring", count: 7, ideas: 0 });
    expect(await look(f.text)).toMatchObject({ adds: 0, target: id, notes: ["7 are already here, so they are not added again."] });
    const before = inside(id);
    await run("trips.delete.v1", { trip: id });
    const r = await bring(f.text);
    expect(r).toMatchObject({ added: 7, message: "Added 5 bookings and 2 things on the plan to a new trip, “Tuscany; spring”." });
    expect(inside(r.trip?.id ?? "")).toEqual(before);
    expect((await trips())[0]).toMatchObject({ name: "Tuscany; spring", from: "2027-05-14", to: "2027-05-21", places: "Florence, Pisa" });
  });
  it("keeps a note that begins like a line of its own as the note it is", async () => {
    const id = await add();
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Flat", from: "2027-05-15", note: "Phone: ask Rui for it\nThe gate code is on the door" });
    await run("trips.booking.add.v1", { trip: id, type: "ticket", title: "Tower", from: "2027-05-16", code: "HX7K2P", note: "Phone: none\n\nBring the printout" });
    const f = await run("trips.export.v1", { trip: id, bookings: true }), before = inside(id);
    await run("trips.delete.v1", { trip: id });
    expect(inside((await bring(f.text)).trip?.id ?? "")).toEqual(before);
  });
  it("says what is not booked yet, and reads it back as still to book", async () => {
    const id = await add();
    await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel in Pisa", bookedBy: "", from: "2027-05-15", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", phone: "+39 050", note: "Near the station" });
    await run("trips.booking.add.v1", { trip: id, type: "ticket", title: "Tower", bookedBy: "", from: "2027-05-16" });
    const md = (await run("trips.export.v1", { trip: id, format: "md" })).text;
    expect(md).toContain("- 15:00 Hotel in Pisa (check in, not booked yet)");
    expect(md).toContain("- Tower (not booked yet)");
    expect(md).toContain("- **Tower** (ticket)  \n  Not booked yet  \n");
    // Also without the details, where it stands alone.
    expect(readIcs((await run("trips.export.v1", { trip: id })).text).events.find((e) => e.title === "Tower")).toMatchObject({ note: "Not booked yet" });
    const f = await run("trips.export.v1", { trip: id, bookings: true }), before = inside(id);
    await run("trips.delete.v1", { trip: id });
    const r = await bring(f.text);
    expect(inside(r.trip?.id ?? "")).toEqual(before);
    expect(JSON.stringify(before).match(/"open":true/g)).toHaveLength(2);
  });
  it("leaves out codes, phone numbers and notes of bookings unless they are asked for, and says what has no day", async () => {
    const id = await add();
    await fill(id);
    await run("trips.plan.add.v1", { trip: id, text: "Boat trip" });
    for (const format of ["ics", "md"] as const) {
      const f = await run("trips.export.v1", { trip: id, format });
      expect(f.ideas).toBe(1);
      for (const secret of ["HX7K2P", "055 123", "Late arrival", "Only a note"]) expect(f.text).not.toContain(secret);
      expect((await run("trips.export.v1", { trip: id, format, bookings: true })).text).toContain("HX7K2P");
    }
    const events = readIcs((await run("trips.export.v1", { trip: id })).text).events;
    expect(events.map((e) => e.title)).not.toContain("Boat trip");
    expect(events.find((e) => e.title === "Flight west")).toMatchObject({ start: { day: "2027-05-14", time: "10:15" }, note: "Ends at 08:05" });
  });
});

describe("a trip as text", () => {
  it("holds the days, ideas, bookings and the packing list, with nothing read as formatting", async () => {
    const id = await add("Tuscany *2027*", { places: "Florence", note: "<b>Hi</b>" });
    await fill(id);
    await run("trips.plan.add.v1", { trip: id, text: "Boat [trip](javascript:alert(1))" });
    await run("trips.packing.add.v1", { trip: id, items: ["3 socks", "passport"] });
    await run("trips.packing.tick.v1", { trip: id, item: "passport" });
    const { text } = await run("trips.export.v1", { trip: id, format: "md", bookings: true });
    expect(text).toContain("# Tuscany \\*2027\\*\n\n14 to 21 May 2027 · Florence\n\n\\<b\\>Hi\\</b\\>");
    expect(text).toContain("## Sat 15 May\n\n- 09:00 Museum\n- 09:30 Train to Pisa\n  Platform 2\n");
    expect(text).toContain("## Ideas\n\n- Boat \\[trip\\](javascript:alert(1))");
    expect(text).toContain("- **Hotel Giotto, room 3** (stay)  \n  Fri 14 May, 15:00 to Mon 17 May, 11:00  \n  Via Roma 12, Florence  \n  Code: HX7K2P");
    expect(text).toMatch(/- \[ \] 3 Socks[\s\S]*- \[x\] Passport|- \[x\] Passport[\s\S]*- \[ \] 3 Socks/);
  });
});

describe("calendar files from elsewhere", () => {
  it("puts an airline's file into the trip of those days, at the times on the ticket", async () => {
    const id = await add();
    expect(await look(AIRLINE)).toMatchObject({ adds: 1, message: "1 booking to add.", target: id, sample: [["Flight TP 1234 Lisbon to Pisa", "14 May, 10:15", "Flight"]], leftOut: 0, targets: [{ value: "new", label: "New trip" }, { value: id, label: "Tuscany (14 to 21 May)" }] });
    const r = await bring(AIRLINE);
    expect(r.message).toBe("Added 1 booking to “Tuscany”.");
    expect(inside(id).bookings).toEqual([{ type: "flight", title: "Flight TP 1234 Lisbon to Pisa", from: "2027-05-14", fromTime: "10:15", toTime: "14:10", code: "HX7K2P", place: "Lisbon Airport, Terminal 1", note: "Booking reference: HX7K2P\nSeat 12A" }]);
    expect(await bring(AIRLINE)).toMatchObject({ added: 0 });
    // The airline moved the flight: it is the same event, so nothing is doubled or replaced.
    expect(await look(AIRLINE.replace("T101500", "T111500"), id)).toMatchObject({ adds: 0 });
  });
  it("reads a travel planner's feed: its trips by name, a stay from both its ends, and only that trip's events", async () => {
    const p = await look(TRIPIT);
    expect(p.targets.map((t) => t.label)).toEqual(["New trip: Spring in Tuscany (14 to 21 May)", "New trip: Lisbon weekend (1 to 3 October)"]);
    expect(p).toMatchObject({ target: "new:0", adds: 3, message: "2 bookings and 1 thing on the plan to add.", leftOut: 1, leftRows: [{ text: "Fado", reason: "is not on the days of this trip" }] });
    expect(p.notes.join(" ")).toContain("1 has its time in world time (UTC)");
    const r = await bring(TRIPIT), c = inside(r.trip?.id ?? "");
    expect((await trips())[0]).toMatchObject({ name: "Spring in Tuscany", places: "Florence, Italy", from: "2027-05-14", to: "2027-05-21" });
    expect(c.bookings).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "445566", place: "Via Roma 12, Florence" }),
      expect.objectContaining({ type: "flight", title: "TP1234 LIS to PSA", code: "HX7K2P" }),
    ]));
    expect(c.plan).toEqual([{ text: "Walk along the river", day: "2027-05-15", time: "09:30", note: "Until 11:30\n\nBring water" }]);
    // Out again, it lasts as long as it did, and still reads back the same.
    const out = await run("trips.export.v1", { trip: r.trip?.id ?? "", bookings: true });
    expect(out.text).toContain("DTSTART:20270515T093000\r\nDTEND:20270515T113000\r\nSUMMARY:Walk along the river");
    await run("trips.delete.v1", { trip: r.trip?.id ?? "" });
    expect(inside((await bring(out.text)).trip?.id ?? "")).toEqual(c);
    expect(await look(TRIPIT, "new:1")).toMatchObject({ adds: 1, sample: [["Fado", "2 Oct, 20:00", "Plan"]] });
  });
  it("makes a trip from loose events, and says when they are too far apart", async () => {
    const text = cal(["UID:a", "DTSTART;VALUE=DATE:20270610", "SUMMARY:Museum day"], ["UID:b", "DTSTART;VALUE=DATE:20270612", "SUMMARY:Lunch", "STATUS:CANCELLED"], ["UID:c", "DTSTART:20270613T120000", "RRULE:FREQ=WEEKLY", "SUMMARY:Call"], ["UID:d", "DTSTART:20270613T120000"]);
    const p = await look(text);
    expect(p).toMatchObject({ target: "new", adds: 2, leftReasons: ["1 event is cancelled.", "1 event has no title."] });
    expect(p.notes).toEqual(["The new trip is called “Trip in June 2027”, 10 to 13 June. You can change that afterwards.", "1 event repeats. Only the first time is added.", "Guests, reminders and attached files do not come along."]);
    expect(await look(cal(["UID:a", "DTSTART;VALUE=DATE:20270610", "SUMMARY:One"], ["UID:b", "DTSTART;VALUE=DATE:20290610", "SUMMARY:Two"]))).toMatchObject({ adds: 0, message: "These events are more than a year apart, so they do not fit in one trip. Choose a trip to add to." });
  });
  it("takes several files in one go", async () => {
    await add();
    expect(await look(`${AIRLINE}\n${AIRLINE.replace("TP1234-20270514", "other").replaceAll("20270514", "20270521").replace("Lisbon to Pisa", "Pisa to Lisbon")}`)).toMatchObject({ adds: 2, message: "2 bookings to add." });
  });
});

describe("taking an import back", () => {
  it("removes the trip it made, which can still come back", async () => {
    const r = await bring(TRIPIT);
    expect((await run("trips.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "trip.ics", trip: "Spring in Tuscany", what: "2 bookings and 1 thing on the plan" });
    expect(await undo(r.undo)).toMatchObject({ removed: 3, deletedTrip: r.trip?.id, message: "Took back the trip “Spring in Tuscany”. It waits under Deleted trips for 30 days." });
    expect(await trips()).toEqual([]);
    expect((await run("trips.import.last.v1", {})).last).toBeNull();
    await run("trips.restore.v1", { id: r.trip?.id ?? "" });
    expect(await trips()).toHaveLength(1);
  });
  it("leaves what was changed since, and what was there before", async () => {
    const id = await add();
    await run("trips.plan.add.v1", { trip: id, text: "Mine", day: "2027-05-15" });
    const r = await bring(TRIPIT, id);
    expect(r.added).toBe(3);
    await run("trips.plan.update.v1", { trip: id, item: "Walk along the river", text: "Long walk" });
    expect((await undo(r.undo)).message).toBe("Took back 2 things from “Tuscany”. 1 you changed or deleted since was left as it is.");
    expect(inside(id)).toMatchObject({ plan: [{ text: "Long walk" }, { text: "Mine" }], bookings: [] });
    await expect(undo(r.undo)).rejects.toThrow("can no longer be taken back");
    expect(await look(TRIPIT, id)).toMatchObject({ adds: 2 });
  });
  it("keeps a new trip the person has added to", async () => {
    const r = await bring(TRIPIT);
    await run("trips.packing.add.v1", { trip: r.trip?.id, items: ["socks"] });
    expect((await undo(r.undo)).message).toBe("Took back 3 things from “Spring in Tuscany”.");
    expect(await trips()).toHaveLength(1);
  });
});

describe("a trip that Trips saved itself", () => {
  it("comes back with two rooms booked for one evening, and with what the plan says of checking in", async () => {
    const id = await add();
    for (const code of ["ROOM1", "ROOM2"]) await run("trips.booking.add.v1", { trip: id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", code });
    await run("trips.plan.add.v1", { trip: id, text: "Check in at Ana’s flat", day: "2027-05-17" });
    await run("trips.plan.add.v1", { trip: id, text: "Check out at Ana’s flat", day: "2027-05-19" });
    await run("trips.plan.add.v1", { trip: id, text: "Swim", day: "2027-05-18" });
    await run("trips.plan.add.v1", { trip: id, text: "Swim", day: "2027-05-18" });
    const { text } = await run("trips.export.v1", { trip: id, bookings: true });
    await run("trips.delete.v1", { trip: id });
    const back = inside((await bring(text)).trip?.id ?? "");
    expect(back.bookings.map((b) => b.code).sort()).toEqual(["ROOM1", "ROOM2"]);
    expect(back.plan.map((p) => `${p.day} ${p.text}`).sort()).toEqual(["2027-05-17 Check in at Ana’s flat", "2027-05-18 Swim", "2027-05-18 Swim", "2027-05-19 Check out at Ana’s flat"]);
    // A second time there is nothing new in it.
    expect(await look(text)).toMatchObject({ adds: 0 });
  });
});

describe("hostile files", () => {
  it("refuses what is not a calendar, too large or empty", async () => {
    await expect(look("name,amount\n")).rejects.toThrow("This is not a calendar file.");
    await expect(look("BEGIN:VCALENDAR\r\nEND:VCALENDAR")).rejects.toThrow("There are no events in this file.");
    await expect(look(`BEGIN:VCALENDAR${"x".repeat(1_000_000)}`)).rejects.toThrow();
    expect(await look(AIRLINE, "__proto__")).toMatchObject({ target: "new" });
    expect(await look(AIRLINE, "new:99")).toMatchObject({ target: "new" });
  });
  it("keeps words as words and holds a full trip to its limits", async () => {
    const id = await add();
    const evil = await bring(cal(["UID:plan.../../x@trips.mini", "DTSTART:20270515T100000", "SUMMARY:<script>alert(1)</script>", "URL:javascript:alert(1)", `DESCRIPTION:${"a ".repeat(5000)}`]), id);
    expect(evil.added).toBe(1);
    const [item] = inside(id).plan;
    expect(item?.text).toBe("<script>alert(1)</script>");
    expect(String(item?.note).length).toBeLessThanOrEqual(2000);
    expect(String(item?.note)).not.toContain("javascript");
    const many = cal(...Array.from({ length: 120 }, (_, i) => [`UID:f${i}`, "DTSTART:20270515T100000", `SUMMARY:Flight TP ${i} Lisbon to Pisa`]));
    expect(await look(many, id)).toMatchObject({ adds: 100, leftOut: 20, leftReasons: ["20 events do not fit in one trip."] });
  });
  it("cuts no emoji in half, here or on the way to Schedule", async () => {
    const id = await add(), long = `${"a".repeat(198)}🏖️ sun`;
    expect((await bring(cal(["UID:e1", "DTSTART:20270515T100000", `SUMMARY:${long}`, `DESCRIPTION:${"b".repeat(1998)}🏖️ sun`]), id)).added).toBe(1);
    await run("trips.plan.add.v1", { trip: id, day: "2027-05-16", text: `${"c".repeat(119)}🏖️ sun`, time: "10:00" });
    const { dates } = await run("trips.dates.list.v1", { from: "2027-05-14", to: "2027-05-21" }), whole = (v: unknown) => !/\\ud[89a-f]/.test(JSON.stringify(v));
    expect([whole(host.kv.get(`in:${id}`)), whole(dates)]).toEqual([true, true]);
  });
  it("reads a large file in good time", async () => {
    const text = cal(...Array.from({ length: 2100 }, (_, i) => [`UID:e${i}`, `DTSTART:202705${String(1 + (i % 28)).padStart(2, "0")}T100000`, `SUMMARY:Meeting ${i}`, `DESCRIPTION:${"Booking room 12 with Sam. ".repeat(12)}`])), began = performance.now();
    const p = await look(text);
    expect(p.adds).toBe(600);
    expect(p.notes.join(" ")).toContain("more events than the 2,000");
    expect(performance.now() - began).toBeLessThan(8000);
  });
});

describe("a trip that a team shares", () => {
  it("is not one that a file goes into, and an import stays in one that is shared since", async () => {
    const id = await add(), r = await bring(AIRLINE, id), before = inside(id);
    host.kv.set(`trip:${id}`, { ...(host.kv.get(`trip:${id}`) as object), team: { scope: "w:1", project: "", place: "Mini HQ", by: { id: "u1", name: "Asha" }, self: { id: "u1", name: "Asha" }, going: [] } });
    expect((await look(AIRLINE, id)).targets.map((t) => t.value)).toEqual(["new"]);
    await expect(undo(r.undo)).rejects.toThrow("“Tuscany” is shared with Mini HQ now, so what came from trip.ics stays.");
    expect(inside(id)).toEqual(before);
    expect((await run("trips.import.last.v1", {})).last).toMatchObject({ trip: "Tuscany" });
  });
});
