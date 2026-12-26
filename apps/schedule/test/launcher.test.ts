// "Show what's next" in Mini's launcher: the manifest's commands, what a row can do, and who sees an Only me event in full.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherSection } from "@mini/types/launcher";
import worker from "../src/worker";
import { LAUNCHER_EVENTS, nextScreen } from "../src/launcherScreen";
import type { ScheduleEvent, Stored } from "../src/model";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(5, 9, 55);
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: at(5, 10), end: at(5, 10, 30), host: { id: "u1", name: "Rico" }, attendees: [{ id: "u2", name: "Mia" }], ...o });
const stored = (id: string, o: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, value: event(o), private: isPrivate, readOnly: true });
const checked = (answer: unknown) => {
  expect(checkLauncherScreen(answer)).toBeNull();
  const s = answer as { sections: LauncherSection[]; refreshEvery?: number; empty: { title: string; action: LauncherAction } };
  expect(launcherActionAllowed(manifest, s.empty.action)).toBe(true);
  for (const a of s.sections.flatMap((x) => x.items).flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};

describe("Schedule in the launcher", () => {
  it("declares what's next, join and a new event, and Running late, which only opens Schedule and starts hidden", () => {
    const commands = launcherCommandsOf(manifest);
    expect(commands.map((c) => [c.id, c.mode, c.action])).toEqual([
      ["next", "screen", "schedule.launcher.next.v1"], ["join", "run", "schedule.event.join.v1"], ["add", "run", "schedule.event.type.v1"], ["late", "open", undefined]]);
    expect(commands.find((c) => c.id === "late")).toMatchObject({ view: "main", input: { restOfDay: true }, default: false });
  });

  it("lists what is coming under its day, and offers Join only for what can be joined now", () => {
    const link = "https://meet.example.com/abc";
    const s = checked(nextScreen([stored("late", { start: at(8, 9), end: at(8, 10), title: "Review", link }), stored("soon", { link, notes: "Bring\tnumbers" }), stored("over", { start: at(5, 8), end: at(5, 9) }), stored("next", { start: at(6, 9), end: at(6, 10) })], true, NOW));
    expect(s.sections.map((x) => [x.title, x.items.length])).toEqual([["Today", 1], ["Tomorrow", 1], ["Thursday 8 Feb", 1]]);
    const [soon, , late] = s.sections.map((x) => x.items[0]);
    expect(soon).toMatchObject({ title: "Standup", subtitle: "10:00 to 10:30", tags: [{ text: "In 5 min" }], detail: { text: "Bring numbers" } });
    expect(soon?.actions?.map((a) => a.title)).toEqual(["Join meeting", "Open Schedule", "Copy meeting link", "Copy event"]);
    expect(late?.actions?.map((a) => a.title)).toEqual(["Open Schedule", "Copy meeting link", "Copy event"]);
    expect(s.refreshEvery).toBe(60);
    expect(checked(nextScreen([], true, NOW)).empty).toMatchObject({ title: "Nothing coming up", action: { do: "form", title: "Add an event", action: "schedule.event.type.v1" } });
  });

  it("shows an Only me event in full to the person, and as a busy block to anyone else unless they allowed it", async () => {
    const start = Date.now() + 3_600_000;
    const run = async (actor: unknown, settings = {}, task?: string) => {
      const key = "collab/v1/p/schedule/e/m1", value = { value: event({ title: "Therapy", notes: "Room 4", start, end: start + 60_000 * 30 }), seq: 1 };
      const cap = async (_c: string, op: string) => (op === "list" ? { keys: [key] } : { value });
      return checked(await worker["schedule.launcher.next.v1"](undefined, { actor, task, settings, context: { workspace: "local:home" }, cap, log() {} } as never));
    };
    const person = (await run({ kind: "user" })).sections[0]?.items[0];
    expect(person).toMatchObject({ title: "Therapy", tags: [{ text: "Only me" }] });
    for (const s of [await run({ kind: "agent" }), await run({ kind: "user" }, {}, "run_1")]) {
      expect(s.sections[0]?.items[0]?.title).toBe("A private event");
      expect(JSON.stringify(s)).not.toMatch(/Therapy|Room 4/);
    }
    expect((await run({ kind: "agent" }, { chatReadsPrivate: true })).sections[0]?.items[0]?.title).toBe("Therapy");
  });

  it("stays one screen with a full schedule in any script", () => {
    const many = Array.from({ length: LAUNCHER_EVENTS + 5 }, (_, i) => stored(`e${i}`, { start: at(6, 9) + i * 60_000, end: at(6, 10) + i * 60_000, title: "漢".repeat(120), notes: "字".repeat(2000), attendees: Array.from({ length: 30 }, (_, n) => ({ id: `u${n}`, name: "名".repeat(60) })) }));
    expect(checked(nextScreen(many, true, NOW)).sections.flatMap((x) => x.items)).toHaveLength(LAUNCHER_EVENTS);
  });
});
