import { describe, expect, it } from "vitest";
import type { PresentedActivity } from "@mini/sdk/island";
import { CARD_ROWS, DOCK, VOICE_KEY, cardRows, clampVisible, describe as describeActivity, dockSize, escapeAction, needsTick, percentOnly, pill, rowEnd, split, wantedMode } from "../src/model/present";

const a = (id: string, o: Partial<PresentedActivity> = {}): PresentedActivity => ({ key: `app/${id}`, appId: "app", appName: "App", id, kind: "progress", title: id, priority: "normal", stale: false, seq: 1, ...o } as PresentedActivity);

describe("which entries are visible", () => {
  const list = [a("a"), a("b"), a("c"), a("d"), a("e")];
  it("shows the first N and counts the rest", () => {
    expect(split(list, 3, false)).toMatchObject({ more: 2 });
    expect(split(list, 3, false).shown.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(split(list, 9, false).shown).toHaveLength(5); // at most five, whatever the setting
    expect(split(list, 0, false).shown).toHaveLength(1); // at least one
    expect(split([], 3, false)).toEqual({ shown: [], more: 0, all: [] });
  });
  it("leaves Voice's own entry out while Voice is connected (the surface shows it) and keeps it otherwise", () => {
    const withVoice = [{ ...a("voice.session"), key: VOICE_KEY, appId: "dev.mini.voice" } as PresentedActivity, a("x")];
    expect(split(withVoice, 3, true).all.map((x) => x.id)).toEqual(["x"]);
    expect(split(withVoice, 3, false).all.map((x) => x.id)).toEqual(["voice.session", "x"]);
  });
  it("clamps the setting", () => {
    expect([clampVisible(undefined), clampVisible(0), clampVisible(2.9), clampVisible(99), clampVisible("3")]).toEqual([3, 1, 2, 5, 3]);
  });
});

describe("what a pill says", () => {
  const now = 100_000;
  it("counts a timer down and an elapsed recording up", () => {
    expect(pill(a("t", { kind: "timer", endsAt: now + 65_000 }), now).trailing).toBe("1:05");
    expect(pill(a("r", { kind: "recording", startedAt: now - 9_000 }), now).trailing).toBe("0:09");
  });
  it("prefers the app's compact text, then shows the percentage", () => {
    expect(pill(a("c", { compact: { text: "3 of 9" }, progress: 0.3 }), now).trailing).toBe("3 of 9");
    expect(pill(a("p", { progress: 0.42 }), now)).toMatchObject({ trailing: "42%", progress: 0.42 });
  });
  it("is quiet once ended or stale", () => {
    expect(pill(a("e", { endedAt: 1, progress: 1, endsAt: now + 5000 }), now)).toMatchObject({ trailing: "", ended: true, live: false });
    expect(pill(a("s", { stale: true, progress: 0.5 }), now)).toMatchObject({ trailing: "", stale: true, live: false });
  });
  it("describes an entry for a screen reader", () => {
    expect(describeActivity(a("t", { kind: "timer", title: "Tea", subtitle: "Green", endsAt: now + 61_000 }), now)).toBe("App, Tea, Green, 1:01");
  });
  it("only ticks when something shows time", () => {
    expect(needsTick([a("p", { progress: 0.1 })])).toBe(false);
    expect(needsTick([a("t", { kind: "timer", endsAt: 5 })])).toBe(true);
    expect(needsTick([a("t", { kind: "timer", endsAt: 5, endedAt: 1 })])).toBe(false);
    expect(needsTick([a("r", { kind: "recording", startedAt: 1 })])).toBe(true);
  });
});

describe("the card at rest", () => {
  const now = 100_000;
  it("shows the first rows and counts the rest behind \"Show n more\"", () => {
    const eight = Array.from({ length: 8 }, (_, i) => a(`r${i}`));
    expect(CARD_ROWS).toBe(6);
    expect(cardRows(eight, false).rows.map((x) => x.id)).toEqual(["r0", "r1", "r2", "r3", "r4", "r5"]);
    expect(cardRows(eight, false).hidden).toBe(2);
    expect(cardRows(eight, true)).toMatchObject({ hidden: 0 });
    expect(cardRows(eight, true).rows).toHaveLength(8);
    expect(cardRows(eight.slice(0, 6), false)).toMatchObject({ hidden: 0 });
    expect(cardRows([], false)).toEqual({ rows: [], hidden: 0 });
  });
  it("says a bare percentage once (the bar), and keeps every other end text", () => {
    const pct = pill(a("p", { progress: 0.42 }), now);
    const count = pill(a("c", { compact: { text: "3 of 9" }, progress: 0.3 }), now);
    expect(percentOnly(pct)).toBe(true);
    expect(percentOnly(count)).toBe(false);
    expect(percentOnly(pill(a("t", { kind: "timer", endsAt: now + 65_000 }), now))).toBe(false);
    expect(rowEnd(pct)).toBe("");
    expect(rowEnd(count)).toBe("3 of 9");
    expect(rowEnd(pill(a("s", { stale: true, progress: 0.5 }), now))).toBe("Out of date");
    expect(rowEnd(pill(a("t", { kind: "timer", endsAt: now + 65_000 }), now))).toBe("1:05");
    expect(rowEnd(pill(a("e", { endedAt: 1, progress: 1 }), now))).toBe("");
  });
});

describe("the dock's size", () => {
  it("asks for what the content measures, within the limits the shell enforces", () => {
    expect(dockSize(200.2, 30)).toEqual({ w: 201, h: 30 });
    expect(dockSize(50, 30).w).toBe(DOCK.minW);
    expect(dockSize(9999, 9999)).toEqual({ w: DOCK.maxW, h: DOCK.maxH });
    expect(dockSize(0, 30)).toEqual({ w: 0, h: 0 });
    expect(dockSize(NaN, 30)).toEqual({ w: 0, h: 0 });
  });
});

describe("the view mode a voice session needs", () => {
  it("opens the bar for a session and returns to rest after it", () => {
    expect(wantedMode("rest", true, true)).toBe("bar");
    expect(wantedMode("bar", true, true)).toBeNull();
    expect(wantedMode("stage", true, true)).toBeNull(); // the person chose the stage: it stays
    expect(wantedMode("bar", false, true)).toBe("rest");
    expect(wantedMode("stage", false, true)).toBe("rest");
    expect(wantedMode("rest", false, true)).toBeNull();
  });
  it("never takes the bar without Voice", () => {
    expect(wantedMode("rest", true, false)).toBeNull();
    expect(wantedMode("bar", true, false)).toBe("rest");
  });
  it("Esc folds the stage back first, then ends the session", () => {
    expect(escapeAction("stage", true)).toBe("fold");
    expect(escapeAction("bar", true)).toBe("end");
    expect(escapeAction("bar", false)).toBeNull();
    expect(escapeAction("rest", false)).toBeNull();
  });
});
