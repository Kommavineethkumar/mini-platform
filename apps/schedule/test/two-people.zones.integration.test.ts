// @vitest-environment happy-dom
// Teammates in three time zones, each with a Mini of their own on that clock: what each one's Agent, widgets and reminders are told of
// the team's repeating events and whole days. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { ScheduleEvent } from "../src/model";

const APP = "dev.mini.schedule";

it.skipIf(!process.env.MINI_E2E_BINARY)("a repeating event is at one moment for all of them after clocks changed for one, and whole days are the same dates", async () => {
  const t = await team({ people: [{ name: "Asha", zone: "Asia/Kolkata" }, { name: "Ben", zone: "Europe/London" }, { name: "Cleo", zone: "America/New_York" }], apps: [APP], project: "Launch" });
  try {
    const [asha, ben, cleo] = ["Asha", "Ben", "Cleo"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const rooms = await Promise.all([asha, ben, cleo].map(async (p) => (await p.mini(APP)).collab.room<ScheduleEvent>("schedule")));
    const host = { id: asha.id, name: "Asha" }, attendees = [{ id: ben.id, name: "Ben" }, { id: cleo.id, name: "Cleo" }], zone = "Asia/Kolkata";
    // Weekdays at 10:00 in Kolkata since January, without 6 April, and the 7th off for everyone. Clocks change on 28 March in London and on 14 March in New York.
    await rooms[0]?.update("standup", { title: "Stand-up", kind: "meeting", start: Date.UTC(2027, 0, 4, 4, 30), end: Date.UTC(2027, 0, 4, 4, 45), host, attendees, repeat: "weekdays", skipped: ["2027-04-06"], zone });
    await rooms[0]?.update("off", { title: "Day off", kind: "meeting", start: Date.UTC(2027, 3, 6, 18, 30), end: Date.UTC(2027, 3, 7, 18, 30), host, attendees, zone });
    const told = async (p: typeof asha) => until(`${p.name}'s list`, async () => {
      const { events } = await p.action("schedule.events.list.v1", { from: "2027-04-04", to: "2027-04-08" });
      return events?.length === 4 ? events.map((e: { title: string; start: string; end: string }) => `${e.title}, ${e.start} to ${e.end}`) : null;
    });
    const onDays = (from: string, to: string) => ["05", "07", "08"].map((d) => `Stand-up, 2027-04-${d}T${from} to 2027-04-${d}T${to}`), off = "Day off, 2027-04-07T00:00 to 2027-04-08T00:00";
    const withOff = ([first, ...rest]: string[]) => [first, off, ...rest];
    expect(await told(asha)).toEqual(withOff(onDays("10:00", "10:15")));
    expect(await told(ben)).toEqual(withOff(onDays("05:30", "05:45")));
    expect(await told(cleo)).toEqual(withOff(onDays("00:30", "00:45")));
  } finally { await t.end(); }
}, 90_000);
