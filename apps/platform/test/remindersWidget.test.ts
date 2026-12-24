import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import { MAX_ROWS, remindersWidget, type Row } from "../src/remindersWidget";

const NOW = Date.UTC(2026, 11, 24, 10);
const TEA: Row = { id: "tea", text: "5-minute timer is up", when: "Once", nextAt: NOW + 300_000 };
const WATER: Row = { id: "water", text: "Drink water", when: "every 2 hours", nextAt: NOW + 60_000, every: "2h" };

describe("the Reminders widget", () => {
  it("lists what comes next first, and only a one-time reminder can be ticked off, with a way back", () => {
    const w = remindersWidget([TEA, WATER], NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", value: 2, subtitle: "reminders", private: true });
    const [first, second] = "items" in w ? w.items : [];
    expect(first).toMatchObject({ title: "Drink water", subtitle: "every 2 hours", open: { app: "core", view: "reminders" }, private: true });
    expect(first).not.toHaveProperty("action");
    expect(remindersWidget([{ ...WATER, when: "Daily at 09:00" }], NOW)).toMatchObject({ items: [{ subtitle: "Every day" }] });
    const monthly = remindersWidget([{ id: "rent", text: "Pay rent", when: "Every month", nextAt: NOW + 60_000, repeats: "month" }], NOW), [rent] = "items" in monthly ? monthly.items : [];
    expect(rent).toMatchObject({ title: "Pay rent", subtitle: "Every month", icon: "sync" });
    expect(rent).not.toHaveProperty("action");
    expect(second).toMatchObject({ title: "5-minute timer", action: { id: "platform.reminder.remove.v1", icon: "check", undo: { id: "platform.reminder.set.v1", input: { id: "tea", text: "5-minute timer is up", at: "2026-12-24T10:05:00.000Z" } } } });
  });

  it("offers timers with nothing set, says no words at a glance, and holds back a long list", () => {
    const none = remindersWidget([], NOW);
    expect(checkWidgetData(none)).toBeNull();
    expect(none).toMatchObject({ kind: "empty", glance: { text: "None" } });
    expect(none.actions.map((a) => [a.label, a.input.inMinutes])).toEqual([["5 min", 5], ["15 min", 15], ["25 min", 25]]);
    const many = remindersWidget(Array.from({ length: 9 }, (_, i) => ({ ...TEA, id: `r${i}` })), NOW);
    expect(many).toMatchObject({ value: 9, glance: { text: "9 reminders" } });
    expect("items" in many && many.items).toHaveLength(MAX_ROWS);
  });

  it("asks for only what the manifest's actions take, and its preview is drawable", () => {
    const set = manifest.actions.find((a) => a.id === "platform.reminder.set.v1");
    for (const a of remindersWidget([], NOW).actions) for (const key of Object.keys(a.input)) expect(Object.keys(set?.input.properties ?? {})).toContain(key);
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
  });
});

describe("a reminder on days of the week", () => {
  it("says them in words, the week from Monday", () => {
    const said = (days?: number[]) => { const d = remindersWidget([{ id: "a", text: "A", when: "x at 09:00", nextAt: NOW + 1, daily: "09:00", ...(days ? { days } : {}) }], NOW); return "items" in d ? d.items[0]!.subtitle : ""; };
    expect([said(), said([1, 2, 3, 4, 5]), said([4]), said([0, 6]), said([5, 1, 3])]).toEqual(["Every day", "Every weekday", "Every Thursday", "Every Saturday and Sunday", "Every Mon, Wed and Fri"]);
  });
});
