// @vitest-environment happy-dom
// A booking that comes back every week, in Rooms and in Shared machines: moved or ended as a whole, once the class changes or stops.
import { expect, it } from "vitest";
import machines from "../src/core/ready/pages/machines";
import rooms from "../src/core/ready/pages/rooms";
import { type Kept, type Row, use } from "./readyHands";

const two = (n: number) => String(n).padStart(2, "0");
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
type By = Parameters<Parameters<typeof use>[1]>[0];
/** A room with Yoga tomorrow and on the three weeks after. */
async function yoga(by: By, name = "rooms") {
  const uses = by.kept.uses as Kept, [a, b] = ["Hall", "Studio"].map((n) => by.kept[name]?.add({ name: n }) as Row) as [Row, Row], at = { what: "Yoga", [name.slice(0, -1)]: a.id, who: "Ana Costa" };
  const all = [0, 1, 2, 3].map((n) => uses.add({ ...at, starts: `${day(1 + 7 * n)}T18:00`, until: "19:00" }));
  // Neither of these is the same one: another day of the week, and another time.
  uses.add({ ...at, starts: `${day(2)}T18:00`, until: "19:00" });
  uses.add({ ...at, starts: `${day(8)}T08:00`, until: "09:00" });
  return { uses, b, all, when: () => uses.all().filter((u) => !u.demo).map((u) => String(u.starts)).sort() };
}

it.each([["Rooms", rooms, "rooms"], ["Shared machines", machines, "machines"]] as const)("%s: a repeat is ended from one week on, with Undo", (_, page, name) => use(page, async (by) => {
  const { uses, all, when } = await yoga(by, name);
  const before = when();
  await by.open("uses", all[1]?.id ?? "");
  expect(by.text("#one")).toContain("2 more like this, the last on ");
  await by.press("Remove the later ones");
  expect(when()).toEqual(before.filter((x) => x !== all[2]?.starts && x !== all[3]?.starts));
  expect(uses.get(all[1]?.id ?? "")).toBeTruthy();
  await by.press("Undo");
  expect(when()).toEqual(before);
}));

it("Rooms: the later weeks move along, but where the room is taken, and Undo puts all of them back", () => use(rooms, async (by) => {
  const { uses, b, all, when } = await yoga(by), before = when();
  // Somebody has the Studio in the third week.
  uses.add({ what: "Choir", room: b.id, who: "Tom Reed", starts: `${day(16)}T19:00`, until: "20:30" });
  await by.open("uses", all[0]?.id ?? "");
  await by.press("Change it and the later ones");
  await by.fill({ room: b.id, starts: `${day(2)}T19:00`, until: "20:15", note: "Mats" });
  const now = all.map((u) => uses.get(u.id));
  expect(now.map((u) => [u?.room === b.id, u?.starts, u?.until])).toEqual([
    [true, `${day(2)}T19:00`, "20:15"], [true, `${day(9)}T19:00`, "20:15"], [false, `${day(15)}T18:00`, "19:00"], [true, `${day(23)}T19:00`, "20:15"]]);
  expect(now.map((u) => u?.note)).toEqual(["Mats", "Mats", "", "Mats"]);
  expect(by.text("[data-mini-toast]")).toContain("Changed 3 bookings \u00b7 1 not: the room is taken then");
  await by.press("Undo");
  expect(when().filter((x) => x !== `${day(16)}T19:00`)).toEqual(before);
  expect(uses.get(all[0]?.id ?? "")?.room).toBe(all[0]?.room);
}));

it("Rooms: longer by an hour, or another name, changes each week in its own place", () => use(rooms, async (by) => {
  const { uses, all } = await yoga(by);
  await by.open("uses", all[1]?.id ?? "");
  await by.press("Change it and the later ones");
  await by.fill({ until: "20:00", who: "Mira Olsen" });
  expect(all.map((u) => uses.get(u.id)).map((u) => [u?.starts, u?.until, u?.who])).toEqual(all.map((u, n) => [u.starts, n ? "20:00" : "19:00", n ? "Mira Olsen" : "Ana Costa"]));
}));

it("Rooms: from one that is over, what was there meanwhile stays", () => use(rooms, async (by) => {
  const { uses, all } = await yoga(by), [first] = all as [Row], past = [-20, -13, -6].map((n) => uses.add({ what: "Yoga", room: first.room, who: "Ana Costa", starts: `${day(n)}T18:00`, until: "19:00" }));
  await by.open("uses", past[0]?.id ?? "");
  expect(by.text("#one")).toContain("4 more like this");
  await by.press("Remove the later ones");
  expect(past.every((u) => uses.get(u.id))).toBe(true);
  expect(all.some((u) => uses.get(u.id))).toBe(false);
}));

it("Rooms: a class that starts a week later moves along with all its weeks", () => use(rooms, async (by) => {
  const { uses, all, when } = await yoga(by), before = when(), starts = () => all.map((u) => uses.get(u.id)?.starts);
  await by.open("uses", all[0]?.id ?? "");
  await by.press("Change it and the later ones");
  await by.fill({ starts: `${day(8)}T18:00` });
  expect(starts()).toEqual([8, 15, 22, 29].map((n) => `${day(n)}T18:00`));
  await by.press("Undo");
  expect(when()).toEqual(before);
  // A later one that has to stay is in the way, and that is said before anything is changed.
  uses.add({ what: "Choir", room: all[0]?.room, who: "Tom Reed", starts: `${day(15)}T19:00`, until: "20:00" });
  await by.open("uses", all[0]?.id ?? "");
  await by.press("Change it and the later ones");
  await by.fill({ starts: `${day(8)}T18:00`, until: "19:30" });
  expect(by.text("#editor")).toContain("Yoga \u00b7 Ana Costa has Hall then");
  expect(starts()).toEqual(all.map((u) => u.starts));
  // One alone is refused as before.
  await by.press("Cancel");
  await by.open("uses", all[0]?.id ?? "");
  await by.press("Change");
  await by.fill({ starts: `${day(8)}T18:00` });
  expect(by.text("#editor")).toContain("Yoga \u00b7 Ana Costa has Hall then");
}));

it.each([["Rooms", rooms, "rooms"], ["Shared machines", machines, "machines"]] as const)("%s: out of use since today says nothing about the days before", (_, page, name) => use(page, async (by) => {
  const uses = by.kept.uses as Kept, one = name.slice(0, -1), a = by.kept[name]?.add({ name: "Hall" }) as Row, was = uses.add({ what: "Choir", [one]: a.id, who: "Tom Reed", starts: `${day(-1)}T10:00`, until: "11:00" });
  by.kept.marks?.add({ line: "Hall: Out of use", [one]: a.id, says: "Out of use", note: "A leak" });
  // What was there yesterday can still be written down, and that day does not say that nobody could be there.
  await by.open("uses", was.id);
  await by.press("Change");
  await by.fill({ note: "Somebody left a coat" });
  expect(uses.get(was.id)?.note).toBe("Somebody left a coat");
  expect(by.text("#plan")).not.toContain("Out of use");
  // Today and later it stays closed.
  const next = uses.add({ what: "Choir", [one]: a.id, who: "Tom Reed", starts: `${day(1)}T10:00`, until: "11:00" });
  await by.open("uses", next.id);
  expect(by.text("#one")).toContain("Hall is out of use");
}));

it("Rooms: a booking over midnight stands under the next day of the week as well, also into the new year", { timeout: 30_000 }, () => use(rooms, async (by) => {
  const hall = by.kept.rooms?.add({ name: "Hall" }) as Row, d = new Date(), monday = -((d.getDay() + 6) % 7);
  by.kept.uses?.add({ what: "Party", room: hall.id, starts: `${day(monday + 3)}T22:00`, until: "02:00" });
  by.kept.uses?.add({ what: "Dinner", room: hall.id, starts: `${day(monday + 5)}T21:00`, until: "00:00" });
  await by.press("Week");
  const cells = by.every("#sheet td").slice(1).map((el) => el.textContent ?? "");
  expect(cells.map((x) => /Party|Dinner/.exec(x)?.[0] ?? "")).toEqual(["", "", "", "Party", "Party", "Dinner", ""]);
  expect(cells[4]).toMatch(/^Until 2\s?AM/);
}));

it("Shared machines: takes a long run through the night, and still sees an end before the start", { timeout: 30_000 }, () => use(machines, async (by) => {
  const printer = by.kept.machines?.add({ name: "Printer" }) as Row;
  await by.press("Book a machine");
  await by.fill({ what: "Long print", machine: printer.id, starts: `${day(1)}T15:00`, until: "14:00" });
  expect(by.text("#editor-form")).toContain("It ends before it starts.");
  await by.fill({ until: "08:00" });
  expect(by.kept.uses?.all().filter((u) => !u.demo)).toMatchObject([{ starts: `${day(1)}T15:00`, until: "08:00" }]);
}));
