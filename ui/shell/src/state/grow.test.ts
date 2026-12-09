import { describe, expect, it } from "vitest";
import {
  GROW, dayOf, duration, emptyGrow, growTile, noteDwell, noteInstalled, noteOpen, nudgeText, parseGrow, pruneGrow, resumeGrow, snoozeNudge,
  type GrowState,
} from "./grow";

const DAY = 86_400_000;
const T0 = new Date(2026, 10, 2, 10, 0).getTime();
const app = { id: "notes", opens: true };

function used(s: GrowState, id: string, at: number, opens: number, mins = 0): GrowState {
  let n = s;
  for (let i = 0; i < opens; i++) n = noteOpen(n, id, at);
  for (let m = 0; m < mins; m++) n = noteDwell(n, id, 60, at);
  return n;
}

describe("grow record", () => {
  it("counts opens and focused seconds per day, capping one tick of focus", () => {
    let s = noteOpen(emptyGrow(T0), "notes", T0);
    s = noteDwell(s, "notes", 45, T0 + 1000);
    s = noteDwell(s, "notes", 3600, T0 + 2000);
    s = noteOpen(s, "notes", T0 + DAY);
    expect(s.apps.notes.days).toEqual([[dayOf(T0), 1, 45 + GROW.maxDwellSec], [dayOf(T0 + DAY), 1, 0]]);
    expect(s.apps.notes.last).toBe(T0 + DAY);
    expect(noteDwell(s, "notes", 0, T0)).toBe(s);
  });

  it("reads back what it wrote and drops what is malformed", () => {
    const s = noteOpen(noteInstalled(emptyGrow(T0), ["notes"], T0), "notes", T0);
    expect(parseGrow(JSON.stringify(s), T0 + 1)).toEqual(s);
    expect(parseGrow("{nope", T0)).toEqual(emptyGrow(T0));
    expect(parseGrow(null, T0)).toEqual(emptyGrow(T0));
    const bad = parseGrow(JSON.stringify({ since: T0, apps: { x: { days: [[1, -2, 3], ["a", 1, 1], [dayOf(T0), 2, 30]], seen: "x" } }, known: [1, "x"] }), T0);
    expect(bad.apps.x).toEqual({ days: [[dayOf(T0), 2, 30]], seen: T0 });
    expect(bad.known).toEqual(["x"]);
  });

  it("an update keeps growth; a new install or a return starts the idle clock and keeps its size", () => {
    let s = noteInstalled(emptyGrow(T0), ["notes", "files"], T0);
    expect(s.apps.notes).toEqual({ days: [], seen: T0 });
    s = used(s, "notes", T0 + DAY, 3);
    const same = noteInstalled(s, ["files", "notes"], T0 + 2 * DAY);
    expect(same).toBe(s);
    s = noteInstalled(s, ["notes", "files", "paint"], T0 + 3 * DAY);
    expect(s.apps.paint).toEqual({ days: [], seen: T0 + 3 * DAY, fresh: true });
    s = noteInstalled(s, ["files", "paint"], T0 + 4 * DAY);
    s = noteInstalled(s, ["notes", "files", "paint"], T0 + 5 * DAY);
    expect(s.apps.notes.days).toHaveLength(1);
    expect(s.apps.notes.seen).toBe(T0 + 5 * DAY);
  });

  it("prunes old days and forgets long-gone apps but keeps installed ones", () => {
    let s = noteInstalled(emptyGrow(T0), ["notes"], T0);
    s = used(s, "notes", T0, 1);
    s = used(s, "gone", T0, 1);
    const later = pruneGrow(s, T0 + (GROW.keepDays + 1) * DAY);
    expect(later.apps.gone).toBeUndefined();
    expect(later.apps.notes.days).toEqual([]);
    expect(pruneGrow(later, T0 + (GROW.keepDays + 1) * DAY)).toBe(later);
  });
});

describe("grow tiles", () => {
  const base = () => noteInstalled(emptyGrow(T0), ["notes"], T0);

  it("grows with opens and focused time, and says so in one sentence", () => {
    const now = T0 + 10 * DAY;
    expect(growTile(app, base().apps.notes, T0, now).size).toBe(1);
    const some = used(base(), "notes", T0 + 9 * DAY, 3);
    expect(growTile(app, some.apps.notes, T0, now)).toMatchObject({ size: 2, stage: "growing", sentence: "Medium because you opened it 3 times in the last 30 days.", nudge: false });
    const lots = used(base(), "notes", T0 + 9 * DAY, 20, 120);
    const t = growTile(app, lots.apps.notes, T0, now);
    expect(t.size).toBe(4);
    expect(t.sentence).toBe("Very large because you opened it 20 times and used it for about 2 hours in the last 30 days.");
    const once = used(base(), "notes", T0 + 9 * DAY, 1, 10);
    expect(growTile(app, once.apps.notes, T0, now).sentence).toBe("Medium because you opened it once and used it for about 10 minutes in the last 30 days.");
  });

  it("a new tile says it is waiting to be used", () => {
    const s = noteInstalled(base(), ["notes", "paint"], T0 + 2 * DAY);
    expect(growTile({ id: "paint", opens: true }, s.apps.paint, T0, T0 + 5 * DAY).sentence)
      .toBe("Small because you haven't opened it since you installed it 3 days ago; it grows as you use it.");
    expect(growTile(app, s.apps.notes, T0, T0).sentence).toBe("Small because you haven't opened it since Mini started watching today; it grows as you use it.");
  });

  it("fades after two weeks unused and wilts after six, with a nudge", () => {
    const s = used(base(), "notes", T0, 4);
    const fading = growTile(app, s.apps.notes, T0, T0 + 20 * DAY);
    expect(fading).toMatchObject({ stage: "fading", weeks: 2, nudge: false });
    expect(fading.sentence).toBe("Medium because you opened it 4 times in the last 30 days, and fading because you haven't opened it in 2 weeks.");
    const wilted = growTile(app, s.apps.notes, T0, T0 + 43 * DAY);
    expect(wilted).toMatchObject({ size: 1, stage: "wilted", weeks: 6, nudge: true });
    expect(wilted.sentence).toBe("Small and wilted because you haven't opened it in 6 weeks.");
    expect(nudgeText(wilted.weeks)).toBe("You haven't opened this in 6 weeks. Remove it?");
    const never = growTile(app, base().apps.notes, T0, T0 + 50 * DAY);
    expect(never.sentence).toBe("Small and wilted because Mini hasn't seen you open it in the 7 weeks since Mini started watching.");
  });

  it("never nudges a required or developer app, an app without a window, or one put off with Not now", () => {
    const s = base();
    const now = T0 + 50 * DAY;
    expect(growTile({ ...app, required: true }, s.apps.notes, T0, now).nudge).toBe(false);
    expect(growTile({ ...app, dev: true }, s.apps.notes, T0, now).nudge).toBe(false);
    const still = growTile({ id: "notes", opens: false }, s.apps.notes, T0, now);
    expect(still).toMatchObject({ stage: "still", nudge: false, size: 2 });
    const snoozed = snoozeNudge(s, "notes", now);
    expect(growTile(app, snoozed.apps.notes, T0, now + DAY).nudge).toBe(false);
    expect(growTile(app, snoozed.apps.notes, T0, now + (GROW.snoozeDays + 1) * DAY).nudge).toBe(true);
    // Opening it again lifts the snooze and the wilt.
    const back = noteOpen(snoozed, "notes", now + DAY);
    expect(back.apps.notes.snooze).toBeUndefined();
    expect(growTile(app, back.apps.notes, T0, now + 2 * DAY).stage).toBe("growing");
  });

  it("time with the lab off never counts as unused", () => {
    const s = resumeGrow(base(), T0 + 60 * DAY);
    expect(growTile(app, s.apps.notes, s.since, T0 + 61 * DAY).stage).toBe("growing");
  });

  it("uses the host's recent counters when they say more, and they keep a tile from fading", () => {
    const s = used(base(), "notes", T0, 1);
    const now = T0 + 30 * DAY;
    const t = growTile(app, s.apps.notes, T0, now, { opens: 6, windowDays: 7 });
    expect(t).toMatchObject({ size: 2, stage: "growing", sentence: "Medium because you opened it 6 times in the last 7 days." });
  });

  it("says durations plainly", () => {
    expect(duration(20)).toBe("under a minute");
    expect(duration(60)).toBe("about 1 minute");
    expect(duration(3600)).toBe("about an hour");
    expect(duration(4 * 3600 + 600)).toBe("about 4 hours");
  });
});
