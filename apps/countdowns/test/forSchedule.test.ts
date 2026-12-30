// The days Schedule may show (developer/dates-items.md), held to the parser it reads them with.
import { movedTo, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const ACTION = "countdowns.dates.list.v1", ASKS = { actor: { kind: "app", appId: "dev.mini.schedule" } } as never;
const YEAR = { from: "2026-12-20", to: "2027-12-31" };

it("gives the days that are still to come, once each time they come round, and nothing of the note", async () => {
  const host = createTestHost({ manifest, now: new Date(2026, 11, 30, 21) }), restore = host.clock.install();
  try {
    const add = (input: Record<string, unknown>) => host.run<{ countdown: { id: string } }>(worker, "countdowns.add.v1", input);
    const exam = (await add({ name: "Exam", date: "2027-01-02", time: "09:30", note: "Room 4, code 1234" })).countdown.id;
    await add({ name: "Meera", date: "1990-02-28", yearly: true });
    await add({ name: "Rent day", date: "2026-08-31", every: "month" });
    await add({ name: "Class", date: "2026-12-31", every: "week" });
    await add({ name: "Moved in", date: "2024-05-01", up: true });
    await add({ name: "Old fair", date: "2026-12-01" });
    const out = await host.run<{ dates: { id: string; title: string; day: string }[] }>(worker, ACTION, YEAR, ASKS);
    // Schedule would drop or cut nothing of it.
    expect(parseDatesList(out)).toEqual(out);
    const of = (title: string) => out.dates.filter((d) => d.title === title);
    expect(of("Exam")).toEqual([{ id: exam, title: "Exam", day: "2027-01-02", time: "09:30", open: { view: "main", params: { countdown: exam } }, move: { action: "countdowns.update.v1", input: { id: exam }, day: "date" } }]);
    expect(of("Meera").map((d) => d.day)).toEqual(["2027-02-28"]);
    expect(of("Rent day").map((d) => d.day).slice(0, 5)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(of("Class").map((d) => d.day)).toEqual(["2026-12-31", "2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28", "2027-02-04", "2027-02-11", "2027-02-18"]);
    expect([...of("Moved in"), ...of("Old fair")]).toEqual([]);
    expect(new Set(out.dates.map((d) => d.id)).size).toBe(out.dates.length);
    expect(JSON.stringify(out)).not.toMatch(/1234/);
    // Dragged to another day in Schedule: it keeps its time, and Schedule's id for it.
    await host.run(worker, "countdowns.update.v1", { id: exam, ...movedTo(of("Exam")[0] as never, { day: "2027-01-05" }) });
    const later = await host.run<typeof out>(worker, ACTION, YEAR, ASKS);
    expect(later.dates.find((d) => d.id === exam)).toMatchObject({ day: "2027-01-05", time: "09:30" });
  } finally { restore(); }
});

it("gives the steps with a day of their own, a late one on today, and ticks one off with a way back", async () => {
  const host = createTestHost({ manifest, now: new Date(2026, 11, 30, 9) }), restore = host.clock.install();
  try {
    await host.run(worker, "countdowns.add.v1", { name: "Wedding", date: "2027-06-06", steps: [{ text: "Book the hall", date: "2026-12-20" }, { text: "Send the invitations", date: "2027-01-10" }, { text: "Choose the music" }] });
    const ask = () => host.run<{ dates: { title: string; day: string; detail?: string; done?: { action: string; input: Record<string, unknown> } }[] }>(worker, ACTION, YEAR, ASKS);
    const said = async () => (await ask()).dates.map((d) => [d.title, d.day, d.detail]);
    expect(await said()).toEqual([["Book the hall", "2026-12-30", "Wedding"], ["Send the invitations", "2027-01-10", "Wedding"], ["Wedding", "2027-06-06", undefined]]);
    const done = (await ask()).dates[0]?.done, r = await host.run<{ undo: { action: string; input: Record<string, unknown> } }>(worker, done?.action ?? "", done?.input ?? {});
    expect((await said()).map((d) => d[0])).toEqual(["Send the invitations", "Wedding"]);
    await host.run(worker, r.undo.action, r.undo.input);
    expect(await said()).toHaveLength(3);
  } finally { restore(); }
});

it("answers Schedule and the person, no other app and no assistant", async () => {
  const host = createTestHost({ manifest });
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" }]) await expect(host.run(worker, ACTION, YEAR, who as never)).rejects.toThrow();
});
