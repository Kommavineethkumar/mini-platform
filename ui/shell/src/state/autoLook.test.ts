// @vitest-environment happy-dom
// Auto rules, the model (state/autoLook.ts): the setting is validated on read (junk reads as off), evaluate() picks the first
// rule that holds (schedules across midnight and by day, widths, displays), the next schedule boundary follows the local wall
// clock, and the setting is saved and synced like `appearance.looks`.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APPEARANCE_GRACE_MS, BUILTIN_LOOKS, setAppearanceDepsForTests, syncAppearance } from "./appearance";
import {
  AUTO_KEY, AUTO_LS, AUTO_RULES_MAX, OFF, autoFromSettings, autoPref, conditionLabel, deleteRule, evaluate, moveRule, nextBoundary, parseAuto, parseRule, putRule, ruleSummary,
  scheduleHolds, setAutoEnabled, type AutoRule,
} from "./autoLook";

// Local wall-clock dates (2026-11-16 is a Monday).
const at = (d: number, h: number, m = 0, month = 10) => new Date(2026, month, d, h, m);
const night: AutoRule = { id: "night", when: { kind: "schedule", from: "19:00", to: "07:00" }, look: { theme: "dark" } };
const ctx = (now: Date, o: Partial<Parameters<typeof evaluate>[1]> = {}) => ({ now, width: 1200, ...o });

let t = 1_000_000;
const save = vi.fn(async (_k: string, _v: unknown) => ({}));
beforeEach(() => {
  t = 1_000_000; save.mockClear();
  setAppearanceDepsForTests({ save, now: () => t });
  autoPref.value = OFF;
  localStorage.removeItem(AUTO_LS);
});

describe("reading appearance.auto", () => {
  it("takes flat and nested keys and drops junk", () => {
    expect(autoFromSettings({ [AUTO_KEY]: { enabled: true, rules: [night] } })).toEqual({ enabled: true, rules: [night] });
    expect(autoFromSettings({ appearance: { auto: { enabled: true, rules: [night] } } })).toEqual({ enabled: true, rules: [night] });
    for (const junk of [null, 3, "x", [], { [AUTO_KEY]: "on" }, { [AUTO_KEY]: [night] }]) expect(autoFromSettings(junk)).toEqual(OFF);
    expect(parseAuto({ enabled: "yes", rules: [night] }).enabled).toBe(false);
    expect(parseAuto({ enabled: true, rules: "nope" })).toEqual({ enabled: true, rules: [] });
  });
  it("validates each rule", () => {
    const bad: unknown[] = [
      null, { ...night, id: "has space" }, { ...night, id: "" }, { ...night, name: "x".repeat(41) },
      { ...night, when: { kind: "schedule", from: "24:00", to: "07:00" } }, { ...night, when: { kind: "schedule", from: "7:00", to: "08:00" } },
      { ...night, when: { kind: "schedule", from: "19:00", to: "07:00", days: [] } }, { ...night, when: { kind: "schedule", from: "19:00", to: "07:00", days: [7] } },
      { ...night, when: { kind: "schedule", from: "19:00", to: "07:00", days: [1.5] } }, { ...night, when: { kind: "sunset" } },
      { ...night, when: { kind: "display", match: "projector" } }, { ...night, when: { kind: "width" } }, { ...night, when: { kind: "width", min: 900, max: 800 } },
      { ...night, when: { kind: "width", min: -1 } }, { ...night, when: { kind: "width", max: 1e9 } }, { ...night, when: { kind: "width", min: "800" } },
      { ...night, look: { theme: "system" } }, { ...night, look: { theme: "dark", accent: "red" } }, { ...night, look: "builtin:nope" }, { ...night, look: "has space" }, { ...night, look: 4 },
    ];
    for (const b of bad) expect(parseRule(b), JSON.stringify(b)).toBeNull();
    expect(parseRule({ ...night, when: { kind: "schedule", from: "19:00", to: "07:00", days: [5, 1, 5] } })?.when).toEqual({ kind: "schedule", from: "19:00", to: "07:00", days: [1, 5] });
    expect(parseRule({ ...night, name: "  Evening  " })?.name).toBe("Evening");
    expect(parseRule({ ...night, name: "  " })).not.toHaveProperty("name");
    expect(parseRule({ id: "p", when: { kind: "width", min: 1800 }, look: "builtin:presentation" })).toEqual({ id: "p", when: { kind: "width", min: 1800 }, look: "builtin:presentation" });
    expect(parseRule({ id: "o", when: { kind: "display", match: "count>=2" }, look: "look-abc" })?.look).toBe("look-abc");
  });
  it("drops duplicate ids and keeps at most the cap", () => {
    const many = Array.from({ length: AUTO_RULES_MAX + 3 }, (_, i) => ({ ...night, id: `r${i}` }));
    expect(parseAuto({ enabled: true, rules: [night, night, ...many] }).rules).toHaveLength(AUTO_RULES_MAX);
    expect(parseAuto({ enabled: true, rules: [night, { ...night, look: { theme: "light" } }] }).rules).toEqual([night]);
  });
});

describe("evaluate", () => {
  it("a schedule that crosses midnight holds in the evening and early morning, not by day", () => {
    expect(evaluate([night], ctx(at(16, 19, 0)))?.id).toBe("night");
    expect(evaluate([night], ctx(at(16, 23, 59)))?.id).toBe("night");
    expect(evaluate([night], ctx(at(17, 0, 0)))?.id).toBe("night");
    expect(evaluate([night], ctx(at(17, 6, 59)))?.id).toBe("night");
    expect(evaluate([night], ctx(at(17, 7, 0)))).toBeNull();
    expect(evaluate([night], ctx(at(17, 18, 59)))).toBeNull();
  });
  it("a same-day schedule: from inclusive, to exclusive; equal times mean all day", () => {
    const work = { kind: "schedule" as const, from: "09:00", to: "17:30" };
    expect(scheduleHolds(work, at(16, 8, 59))).toBe(false);
    expect(scheduleHolds(work, at(16, 9, 0))).toBe(true);
    expect(scheduleHolds(work, at(16, 17, 29))).toBe(true);
    expect(scheduleHolds(work, at(16, 17, 30))).toBe(false);
    expect(scheduleHolds({ kind: "schedule", from: "00:00", to: "00:00" }, at(16, 13))).toBe(true);
    expect(scheduleHolds({ kind: "schedule", from: "00:00", to: "00:00", days: [0] }, at(16, 13))).toBe(false);
  });
  it("days: the span belongs to the day it starts on", () => {
    const friNight = { kind: "schedule" as const, from: "22:00", to: "06:00", days: [5] };
    expect(scheduleHolds(friNight, at(20, 23))).toBe(true); // Friday 23:00
    expect(scheduleHolds(friNight, at(21, 5))).toBe(true); // Saturday 05:00, still Friday's night
    expect(scheduleHolds(friNight, at(21, 23))).toBe(false); // Saturday night
    expect(scheduleHolds(friNight, at(20, 5))).toBe(false); // Friday early morning is Thursday's night
    const weekdays = { kind: "schedule" as const, from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] };
    expect(scheduleHolds(weekdays, at(16, 10))).toBe(true);
    expect(scheduleHolds(weekdays, at(22, 10))).toBe(false); // Sunday
  });
  it("first match wins, in list order", () => {
    const wide: AutoRule = { id: "wide", when: { kind: "width", min: 1800 }, look: "builtin:presentation" };
    expect(evaluate([night, wide], ctx(at(16, 20), { width: 2000 }))?.id).toBe("night");
    expect(evaluate([wide, night], ctx(at(16, 20), { width: 2000 }))?.id).toBe("wide");
    expect(evaluate([wide, night], ctx(at(16, 20), { width: 1000 }))?.id).toBe("night");
  });
  it("width ranges are inclusive at both ends", () => {
    const small: AutoRule = { id: "s", when: { kind: "width", max: 800 }, look: "builtin:focus" };
    const mid: AutoRule = { id: "m", when: { kind: "width", min: 801, max: 1400 }, look: "builtin:default" };
    expect(evaluate([small, mid], ctx(at(16, 12), { width: 800 }))?.id).toBe("s");
    expect(evaluate([small, mid], ctx(at(16, 12), { width: 801 }))?.id).toBe("m");
    expect(evaluate([small, mid], ctx(at(16, 12), { width: 1400 }))?.id).toBe("m");
    expect(evaluate([small, mid], ctx(at(16, 12), { width: 1401 }))).toBeNull();
    expect(evaluate([small], ctx(at(16, 12), { width: NaN }))).toBeNull();
  });
  it("display rules match what is known and never when nothing is", () => {
    const ext: AutoRule = { id: "e", when: { kind: "display", match: "external" }, look: "builtin:presentation" };
    const two: AutoRule = { id: "2", when: { kind: "display", match: "count>=2" }, look: "builtin:presentation" };
    const own: AutoRule = { id: "b", when: { kind: "display", match: "builtin" }, look: "builtin:focus" };
    const at12 = at(16, 12);
    expect(evaluate([ext], ctx(at12))).toBeNull();
    expect(evaluate([own], ctx(at12))).toBeNull();
    expect(evaluate([ext], ctx(at12, { displays: { builtin: true, external: 1 } }))?.id).toBe("e");
    expect(evaluate([ext], ctx(at12, { displays: { builtin: true, external: 0 } }))).toBeNull();
    expect(evaluate([own], ctx(at12, { displays: { builtin: true, external: 0 } }))?.id).toBe("b");
    expect(evaluate([own], ctx(at12, { displays: { builtin: true, external: 1 } }))).toBeNull();
    expect(evaluate([two], ctx(at12, { displays: { builtin: false, external: 1 } }))).toBeNull();
    expect(evaluate([two], ctx(at12, { displays: { builtin: false, external: 2 } }))?.id).toBe("2");
    expect(evaluate([two], ctx(at12, { displays: { builtin: true, external: 1 } }))?.id).toBe("2");
  });
  it("skips junk and rules whose Look is gone", () => {
    const gone: AutoRule = { id: "g", when: { kind: "width", min: 0 }, look: "look-deleted" };
    expect(evaluate([null, { id: "x" }, "junk", gone, night], ctx(at(16, 20), { hasLook: (id) => id !== "look-deleted" }))?.id).toBe("night");
    expect(evaluate([gone], ctx(at(16, 12), { hasLook: (id) => BUILTIN_LOOKS.some((l) => l.id === id) }))).toBeNull();
    expect(evaluate([], ctx(at(16, 12)))).toBeNull();
  });
});

describe("nextBoundary", () => {
  it("is the next start or end of a schedule, by the local clock", () => {
    expect(nextBoundary([night], at(16, 12))).toEqual(at(16, 19));
    expect(nextBoundary([night], at(16, 19))).toEqual(at(17, 7)); // exactly at a boundary: the next one
    expect(nextBoundary([night], at(16, 23))).toEqual(at(17, 7));
    expect(nextBoundary([{ ...night, when: { kind: "width", min: 1 } }], at(16, 12))).toBeNull();
  });
  it("includes midnights when a rule is limited to days", () => {
    const sat = { ...night, when: { kind: "schedule" as const, from: "09:00", to: "17:00", days: [6] } };
    expect(nextBoundary([sat], at(16, 18))).toEqual(at(17, 0));
  });
  it("keeps wall-clock times across a daylight saving change", () => {
    // Around the March and November changes (US and EU dates both fall in these windows): whatever the zone, 07:00 is 07:00.
    for (const [month, day] of [[2, 7], [2, 28], [9, 24], [10, 0]] as const) {
      const from = new Date(2026, month, day, 23, 30);
      const n = nextBoundary([night], from)!;
      expect([n.getHours(), n.getMinutes(), n.getDate()]).toEqual([7, 0, new Date(2026, month, day + 1).getDate()]);
      expect(evaluate([night], ctx(new Date(n.getTime() - 60_000)))?.id).toBe("night");
      expect(evaluate([night], ctx(n))).toBeNull();
    }
  });
});

describe("words", () => {
  it("summarises rules", () => {
    expect(ruleSummary(night, BUILTIN_LOOKS)).toBe("Dark · 19:00–07:00");
    expect(conditionLabel({ kind: "schedule", from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] })).toBe("09:00–17:00, weekdays");
    expect(conditionLabel({ kind: "width", min: 1800 })).toBe("Window ≥ 1800 px");
    expect(ruleSummary({ id: "p", when: { kind: "display", match: "external" }, look: "builtin:presentation" }, BUILTIN_LOOKS)).toBe("Presentation · External display");
    expect(ruleSummary({ id: "p", when: { kind: "width", max: 700 }, look: "look-x" }, BUILTIN_LOOKS)).toBe("Missing Look · Window ≤ 700 px");
  });
});

describe("saving and syncing (same path as appearance.looks)", () => {
  it("saves rules and the switch to the host and the device", () => {
    expect(putRule(night)).toBe(true);
    setAutoEnabled(true);
    expect(autoPref.value).toEqual({ enabled: true, rules: [night] });
    expect(save).toHaveBeenLastCalledWith(AUTO_KEY, { enabled: true, rules: [night] });
    expect(JSON.parse(localStorage.getItem(AUTO_LS)!)).toEqual({ enabled: true, rules: [night] });
    expect(putRule({ ...night, when: { kind: "width" } } as never)).toBe(false);
    const other: AutoRule = { id: "o", when: { kind: "width", max: 700 }, look: "builtin:focus" };
    putRule(other);
    expect(moveRule("o", -1)).toBe(true);
    expect(autoPref.value.rules.map((r) => r.id)).toEqual(["o", "night"]);
    expect(moveRule("o", -1)).toBe(false);
    expect(putRule({ ...night, look: { theme: "light" } })).toBe(true);
    expect(autoPref.value.rules[1]!.look).toEqual({ theme: "light" });
    expect(deleteRule("night")).toBe(true);
    expect(deleteRule("night")).toBe(false);
  });
  it("refuses more than the cap", () => {
    for (let i = 0; i < AUTO_RULES_MAX; i++) expect(putRule({ ...night, id: `r${i}` })).toBe(true);
    expect(putRule({ ...night, id: "one-more" })).toBe(false);
  });
  it("takes the host's copy unless a choice was just made here; an absent key keeps this window's", () => {
    syncAppearance({ [AUTO_KEY]: { enabled: true, rules: [night] } });
    expect(autoPref.value.rules).toEqual([night]);
    syncAppearance({ "appearance.accent": "pink" });
    expect(autoPref.value.rules).toEqual([night]);
    setAutoEnabled(false);
    syncAppearance({ [AUTO_KEY]: { enabled: true, rules: [night] } });
    expect(autoPref.value.enabled).toBe(false);
    t += APPEARANCE_GRACE_MS + 1;
    syncAppearance({ appearance: { auto: "junk" } });
    expect(autoPref.value).toEqual(OFF);
  });
});
