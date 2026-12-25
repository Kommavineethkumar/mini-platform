import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import type { Came } from "../src/reminderKeep";
import { MAX_ROWS, remindersWidget, untilSaid, type Row } from "../src/remindersWidget";
import { timersWidget } from "../src/timersWidget";

const NOW = Date.UTC(2026, 11, 24, 10), MIN = 60_000;
const TEA: Row = { id: "tea", text: "5-minute timer is up", when: "Once", nextAt: NOW + 5 * MIN, timer: 5 };
const MUM: Row = { id: "mum", text: "Call mum", when: "Once", nextAt: NOW + 190 * MIN };
const WATER: Row = { id: "water", text: "Drink water", when: "every 2 hours", nextAt: NOW + MIN, every: "2h" };
type Drawn = { title: string; subtitle?: string; badge?: string; action?: { id: string; label: string; input: object }; more: { id: string; label: string; hint?: string; input: object }[] };
const items = (w: ReturnType<typeof remindersWidget> | ReturnType<typeof timersWidget>): Drawn[] => ("items" in w ? w.items : []);

describe("the Reminders widget", () => {
  it("lists what comes next first, each with how long until then and a box to tick", () => {
    const w = remindersWidget([MUM, TEA, WATER], [], NOW), [water, tea, mum] = items(w);
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", value: 3, subtitle: "reminders", private: true, endsAt: NOW + MIN, glance: { text: "Next in 1 min" }, add: { id: "platform.reminder.add.v1", field: "text", when: "when" } });
    expect(water).toMatchObject({ title: "Drink water", subtitle: "Every 2 hours", badge: "1 min", endsAt: NOW + MIN, open: { app: "core", view: "reminders" }, private: true, action: { id: "platform.reminder.done.v1", icon: "check", input: { id: "water" } } });
    expect(tea).toMatchObject({ title: "5-minute timer", badge: "5 min", more: [{ label: "Add a minute" }, { label: "Pause" }] });
    expect(mum).toMatchObject({ title: "Call mum", badge: "3 h 10 min" });
    expect(mum).not.toHaveProperty("subtitle");
  });

  it("puts one off, and lets one time of a repeating one go by; this evening only while it is ahead", () => {
    const labels = (r: Row, evening?: boolean) => items(remindersWidget([r], [], NOW, evening))[0]?.more.map((a) => a.label);
    expect(labels(MUM)).toEqual(["In an hour", "This evening", "Tomorrow morning"]);
    expect(labels(WATER)).toEqual(["In an hour", "This evening", "Tomorrow morning", "Skip this one"]);
    // Set before Mini kept how it repeats: nothing here could bring it back.
    expect(items(remindersWidget([{ id: "old", text: "Old", when: "Daily at 09:00", nextAt: NOW + MIN }], [], NOW))[0]).toMatchObject({ subtitle: "Every day", more: [] });
    expect(labels(WATER, false)).toEqual(["In an hour", "Tomorrow morning", "Skip this one"]);
    const hints = (...times: { evening: number; morning: number }[]) => items(remindersWidget([MUM], [], NOW, true, ...times))[0]?.more.map((a) => a.hint);
    expect([hints(), hints({ evening: 1230, morning: 435 })]).toEqual([[undefined, "18:00", "09:00"], [undefined, "20:30", "07:15"]]);
  });

  it("keeps one that has come on top until it is answered, and says one that repeats once", () => {
    const came: Came[] = [{ id: "water", text: "Drink water", at: NOW - 10 * MIN }, { id: "gone", text: "Bins out", at: NOW - 2 * MIN }];
    const w = remindersWidget([MUM, WATER], came, NOW), rows = items(w);
    expect(checkWidgetData(w)).toBeNull();
    expect(rows.map((r) => [r.title, r.subtitle])).toEqual([["Bins out", "Waits for you"], ["Drink water", "Every 2 hours"], ["Call mum", undefined]]);
    expect(w).toMatchObject({ value: 3, glance: { text: "2 waiting" } });
    expect(w).not.toHaveProperty("endsAt");
  });

  it("says days for the far ones, no words at a glance, and holds back a long list", () => {
    expect([30_000, 12 * MIN, 125 * MIN, 24 * 60 * MIN, 8 * 1440 * MIN, 0].map(untilSaid)).toEqual(["30 sec", "12 min", "2 h 5 min", "1 day", "8 days", "Now"]);
    const none = remindersWidget([], [], NOW);
    expect(checkWidgetData(none)).toBeNull();
    expect(none).toMatchObject({ kind: "empty", glance: { text: "None" }, add: { label: "Add a reminder" } });
    const many = remindersWidget(Array.from({ length: 9 }, (_, i) => ({ ...MUM, id: `r${i}`, nextAt: NOW + 3 * 1440 * MIN })), [], NOW);
    expect(many).toMatchObject({ value: 9, glance: { text: "9 reminders" } });
    expect(items(many)).toHaveLength(MAX_ROWS);
  });

  it("asks for only what the manifest's actions take, and its previews are drawable", () => {
    const all = [remindersWidget([MUM, TEA, WATER], [{ id: "x", text: "X", at: NOW }, { id: "y", text: "Y", at: NOW, timer: 5 * MIN }], NOW), timersWidget([], [], null, NOW), timersWidget([TEA], [], null, NOW),
      timersWidget([TEA, { ...TEA, id: "b", nextAt: null, leftMs: MIN }], [{ id: "y", text: "Y", at: NOW, timer: 5 * MIN }], { on: true, from: NOW, kept: 0, laps: [], set: NOW }, NOW)];
    for (const w of all) {
      expect(checkWidgetData(w)).toBeNull();
      const own = [w.add, ...("actions" in w ? w.actions ?? [] : []), ...("empty" in w && "action" in w.empty ? [w.empty.action] : []), ...items(w).flatMap((r) => [...(r.action ? [r.action] : []), ...r.more])];
      for (const a of own) {
        const props = Object.keys(manifest.actions.find((x) => x.id === a.id)?.input.properties ?? {});
        for (const key of Object.keys("input" in a ? a.input : {})) expect(props, a.id).toContain(key);
      }
    }
    for (const w of manifest.widgets) expect(checkWidgetData(w.preview)).toBeNull();
  });
});

describe("a reminder on days of the week", () => {
  it("says them in words, the week from Monday", () => {
    const said = (days?: number[]) => items(remindersWidget([{ id: "a", text: "A", when: "x at 09:00", nextAt: NOW + 1, daily: "09:00", ...(days ? { days } : {}) }], [], NOW))[0]?.subtitle;
    expect([said(), said([1, 2, 3, 4, 5]), said([4]), said([0, 6]), said([5, 1, 3])]).toEqual(["Every day", "Every weekday", "Every Thursday", "Every Saturday and Sunday", "Every Mon, Wed and Fri"]);
  });
});

describe("the Timers widget", () => {
  const PASTA: Row = { id: "pasta", text: "Pasta", when: "Once", nextAt: NOW + 4 * MIN, timer: 9 }, EGGS: Row = { id: "eggs", text: "Eggs", when: "Once", nextAt: null, timer: 6, leftMs: 2 * MIN };
  it("with nothing running offers three lengths, a name and the stopwatch", () => {
    const w = timersWidget([MUM, WATER], [], null, NOW);
    expect(w).toMatchObject({ kind: "empty", empty: { action: { label: "Start the stopwatch" } }, add: { field: "name", minutes: "minutes" } });
    expect(("actions" in w && w.actions ? w.actions : []).map((a) => [a.label, "minutes" in a.input ? a.input.minutes : 0])).toEqual([["5 min", 5], ["10 min", 10], ["25 min", 25]]);
  });
  it("draws one alone as a ring that counts down, with what can be done with it", () => {
    const w = timersWidget([PASTA], [], null, NOW);
    expect(w).toMatchObject({ kind: "progress", subtitle: "4 min left", caption: "Pasta", progress: { value: 5, max: 9 }, endsAt: NOW + 4 * MIN, glance: { text: "4 min left" } });
    expect("actions" in w && w.actions?.map((a) => a.label)).toEqual(["Pause", "Add a minute", "Stop"]);
    const held = timersWidget([EGGS], [], null, NOW);
    expect(held).toMatchObject({ subtitle: "Paused, 2 min left", glance: { text: "Paused" } });
    expect(held).not.toHaveProperty("endsAt");
    expect("actions" in held && held.actions?.[0]?.label).toBe("Resume");
  });
  it("lists several by name, what rang first, the paused last, and the stopwatch counting up", () => {
    const w = timersWidget([EGGS, PASTA], [{ id: "tea", text: "Tea", at: NOW - 5_000, timer: 3 * MIN }, { id: "x", text: "Not a timer", at: NOW }], { on: true, from: NOW - 5_000, kept: 60_000, laps: [1], set: NOW }, NOW);
    expect(items(w).map((r) => [r.title, r.badge ?? r.subtitle, r.action?.label])).toEqual([["Tea", "Time is up", "Done"], ["Pasta", "4 min", "Pause"], ["Eggs", "2 min left", "Resume"], ["Stopwatch", "1:05", "Pause"]]);
    expect(items(w)[3]).toMatchObject({ since: NOW - 65_000, subtitle: "1 lap" });
    expect(w).toMatchObject({ value: 4, endsAt: NOW + 4 * MIN, glance: { text: "4 min left" } });
  });
});
