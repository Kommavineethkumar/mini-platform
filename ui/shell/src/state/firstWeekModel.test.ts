import { describe, expect, it } from "vitest";
import {
  EMPTY_WEEK, WEEK_MS, WEEK_STEPS, markWeekDone, nextWeekStep, parseWeek, serializeWeek, skipWeekStep, stampWeek, weekOpen,
  type WeekContext, type WeekMemory,
} from "./firstWeekModel";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const ctx = (over: Partial<WeekContext> = {}): WeekContext => ({ tipsOff: false, importReady: true, modelConnected: false, ...over });
const open = (over: Partial<WeekMemory> = {}): WeekMemory => ({ ...EMPTY_WEEK, since: NOW, ...over });

describe("first week memory", () => {
  it("reads nothing, junk and hostile JSON as the empty week", () => {
    for (const raw of [null, undefined, "", "{", "[]", "7", "null", '"x"']) expect(parseWeek(raw)).toEqual(EMPTY_WEEK);
  });
  it("round-trips and drops unknown steps and bad numbers", () => {
    const m: WeekMemory = { since: NOW, retired: false, done: ["model"], skipped: ["import"] };
    expect(parseWeek(serializeWeek(m))).toEqual(m);
    expect(parseWeek(JSON.stringify({ since: "x", retired: 1, done: ["nope", "model", 4], skipped: "import" }))).toEqual({ since: null, retired: false, done: ["model"], skipped: [] });
    expect(parseWeek(JSON.stringify({ since: -5 })).since).toBeNull();
    expect(parseWeek(JSON.stringify({ since: Infinity })).since).toBeNull();
  });
});

describe("the clock", () => {
  it("starts the week on the first stamp, and retires it for someone already using Mini", () => {
    expect(stampWeek(EMPTY_WEEK, NOW, false)).toEqual({ ...EMPTY_WEEK, since: NOW });
    expect(stampWeek(EMPTY_WEEK, NOW, true)).toEqual({ ...EMPTY_WEEK, retired: true });
  });
  it("keeps the same object once stamped or retired", () => {
    const m = open();
    expect(stampWeek(m, NOW + DAY, false)).toBe(m);
    const r = { ...EMPTY_WEEK, retired: true };
    expect(stampWeek(r, NOW, false)).toBe(r);
  });
  it("restarts when the stamp lies more than a day in the future", () => {
    expect(stampWeek(open({ since: NOW + 3 * DAY }), NOW, false).since).toBe(NOW);
    const near = open({ since: NOW + DAY / 2 });
    expect(stampWeek(near, NOW, false)).toBe(near);
  });
  it("is open for seven days from the stamp, not before it, never when retired or unstamped", () => {
    expect(weekOpen(open(), NOW)).toBe(true);
    expect(weekOpen(open(), NOW + WEEK_MS - 1)).toBe(true);
    expect(weekOpen(open(), NOW + WEEK_MS)).toBe(false);
    expect(weekOpen(open({ since: NOW + DAY }), NOW)).toBe(false);
    expect(weekOpen(open({ retired: true }), NOW)).toBe(false);
    expect(weekOpen(EMPTY_WEEK, NOW)).toBe(false);
  });
});

describe("which step is next", () => {
  it("leads with the import, then the model", () => {
    expect(nextWeekStep(open(), NOW, ctx())).toBe("import");
    expect(nextWeekStep(open({ done: ["import"] }), NOW, ctx())).toBe("model");
    expect(nextWeekStep(open({ skipped: ["import"] }), NOW, ctx())).toBe("model");
  });
  it("shows nothing for a step that cannot be done or is not known to be needed", () => {
    expect(nextWeekStep(open(), NOW, ctx({ importReady: false }))).toBe("model");
    expect(nextWeekStep(open(), NOW, ctx({ modelConnected: true, importReady: false }))).toBeNull();
    expect(nextWeekStep(open(), NOW, ctx({ modelConnected: null, importReady: false }))).toBeNull();
  });
  it("shows nothing with tips off, outside the week, or when every step is done or put off", () => {
    expect(nextWeekStep(open(), NOW, ctx({ tipsOff: true }))).toBeNull();
    expect(nextWeekStep(open(), NOW + WEEK_MS, ctx())).toBeNull();
    expect(nextWeekStep(open({ done: ["import"], skipped: ["model"] }), NOW, ctx())).toBeNull();
  });
  it("marks done and skips idempotently", () => {
    const m = open();
    const d = markWeekDone(m, "import");
    expect(d.done).toEqual(["import"]);
    expect(markWeekDone(d, "import")).toBe(d);
    const s = skipWeekStep(m, "model");
    expect(s.skipped).toEqual(["model"]);
    expect(skipWeekStep(s, "model")).toBe(s);
  });
  it("names each step in plain words", () => {
    for (const id of Object.keys(WEEK_STEPS) as (keyof typeof WEEK_STEPS)[]) {
      const s = WEEK_STEPS[id];
      expect(s.title).toMatch(/^[A-Z][a-z]/);
      expect(`${s.title} ${s.sub}`).not.toMatch(/dev\.mini|moving day|lab|codename|\bid\b/i);
    }
  });
});
