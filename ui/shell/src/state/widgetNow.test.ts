import { describe, expect, it } from "vitest";
import type { WidgetData } from "@mini/types";
import { flipTo, minutesLeft, nextInStack, STACK_CHANGE_MS, STACK_HOLD_MS, STACK_START, whatMattersNow, type StackWidget } from "./widgetNow";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const w = (id: string, data?: Partial<WidgetData> | null): StackWidget => ({ id, data: data as WidgetData | undefined });
const quiet = w("quiet", { kind: "metric", value: 3, caption: "notes" });
const focus = (label = "12 min left", o: Partial<WidgetData> = {}) => w("focus", { kind: "progress", progress: { value: 13, max: 25, label }, subtitle: label, glance: { text: label }, ...o });
const agenda = (...at: number[]) => w("agenda", { kind: "timeline", items: at.map((t, i) => ({ title: `e${i}`, time: NOW + t * MIN })) });
const late = w("late", { kind: "list", items: [{ title: "Pay rent", tint: "danger", private: true }, { title: "Call", tint: "warn" }], glance: { text: "2 due, 5 open", tint: "warn" } });
const now = (...list: StackWidget[]) => whatMattersNow(list, NOW);

describe("what matters now", () => {
  it("reads the time left in a widget's own words", () => {
    expect(minutesLeft("12 min left")).toBe(12);
    expect(minutesLeft("1 h 5 min left")).toBe(65);
    expect(minutesLeft("Focus · 9m left")).toBe(9);
    expect(minutesLeft("2 hours left")).toBe(120);
    expect(minutesLeft("Paused, 12 min left")).toBeNull();
    expect(minutesLeft("5 minutes left to read")).toBeNull();
    expect(minutesLeft("3 days left")).toBeNull();
    expect(minutesLeft("4 left")).toBeNull();
    expect(minutesLeft(undefined)).toBeNull();
  });

  it("puts something running first, then an event about to start, then what is late, then the person's order", () => {
    expect(now(quiet, late, agenda(8), focus())).toEqual({ id: "focus", why: "12 min left" });
    expect(now(quiet, late, agenda(8))).toEqual({ id: "agenda", why: "Starts in 8 min" });
    expect(now(quiet, late)).toEqual({ id: "late", why: "2 due, 5 open" });
    expect(now(quiet, w("b", { kind: "list", items: [{ title: "x" }] }))).toEqual({ id: "quiet" });
    expect(now()).toBeNull();
  });

  it("does not take a paused or finished timer, a plain count or a long day for something running", () => {
    expect(now(quiet, focus("Paused, 12 min left"))).toEqual({ id: "quiet" });
    expect(now(quiet, focus("12 min left", { progress: { value: 25, max: 25 } }))).toEqual({ id: "quiet" });
    expect(now(quiet, w("done", { kind: "progress", progress: { value: 3, max: 5, label: "3 of 5 done" } }))).toEqual({ id: "quiet" });
    expect(now(quiet, w("day", { kind: "timeline", value: 6, subtitle: "hours left", items: [] }))).toEqual({ id: "quiet" });
  });

  it("counts down from when the widget was read, and drops it once the time is up", () => {
    expect(now(quiet, focus("12 min left", { updatedAt: NOW - 5 * MIN }))).toEqual({ id: "focus", why: "7 min left" });
    expect(now(quiet, focus("12 min left", { updatedAt: NOW - 13 * MIN }))).toEqual({ id: "quiet" });
    expect(now(quiet, w("hour", { kind: "list", value: 43, subtitle: "min left", items: [{ title: "Write" }] }))).toEqual({ id: "hour", why: "43 min left" });
  });

  it("goes by the end a widget gave, to the second in the last minute, and reads its words only without one", () => {
    const at = (min: number, o: Partial<WidgetData> = {}) => focus("12 min left", { endsAt: NOW + min * MIN, ...o });
    expect(now(quiet, at(7))).toEqual({ id: "focus", why: "7 min left" });
    expect(now(quiet, at(0.5))).toEqual({ id: "focus", why: "30 sec left" });
    expect(now(quiet, at(-1))).toEqual({ id: "quiet" });
    expect(now(quiet, at(6 * 60))).toEqual({ id: "quiet" });
    const next = (min: number) => w("next", { kind: "list", value: 40, subtitle: "min to go", endsAt: NOW + min * MIN, items: [{ title: "Write" }] });
    expect(now(quiet, late, next(9))).toEqual({ id: "next", why: "Starts in 9 min" });
    expect(now(quiet, next(40))).toEqual({ id: "quiet" });
    // On now, with what is next in its glance: the figure says which of the two the end is.
    expect(now(quiet, w("on", { kind: "timeline", value: 20, subtitle: "min left", items: [], endsAt: NOW + 18 * MIN, glance: { text: "Next in 40 min" } }))?.why).toBe("18 min left");
  });

  it("takes an event within 15 minutes, before or after it starts, and never a log of what is over", () => {
    expect(now(quiet, agenda(15))?.why).toBe("Starts in 15 min");
    expect(now(quiet, agenda(16))).toEqual({ id: "quiet" });
    expect(now(quiet, agenda(0.2, 60))?.why).toBe("Starting now");
    expect(now(quiet, agenda(-5, 60))?.why).toBe("Started 5 min ago");
    expect(now(quiet, agenda(-5, 10))?.why).toBe("Starts in 10 min");
    expect(now(quiet, agenda(-16, 60))).toEqual({ id: "quiet" });
    expect(now(quiet, agenda(-1, -4))).toEqual({ id: "quiet" });
  });

  it("puts late or failed before only due, says it without a name, and keeps the person's order when two matter the same", () => {
    const due = w("due", { kind: "list", items: [{ title: "Pay rent", tint: "warn" }] });
    expect(now(due, late)?.id).toBe("late");
    expect(now(due)).toEqual({ id: "due", why: "1 needs a look" });
    expect(now({ ...due, id: "a" }, { ...due, id: "b" })?.id).toBe("a");
  });

  it("says nothing of a widget the person may not see now", () => {
    expect(now(quiet, w("hidden", null), w("unread"))).toEqual({ id: "quiet" });
  });
});

describe("when the card changes", () => {
  const start = nextInStack(STACK_START, [quiet, late], NOW, false);

  it("starts on what matters, and settles once the first widgets are read", () => {
    expect(start.id).toBe("late");
    const unread = nextInStack(STACK_START, [w("quiet"), w("late")], NOW, false);
    expect(unread.id).toBe("quiet");
    expect(nextInStack(unread, [quiet, late], NOW + 1000, false).id).toBe("late");
  });

  it("changes by itself at most once a minute, and never while the person is on it", () => {
    const list = [quiet, late, focus()];
    expect(nextInStack(start, list, NOW + STACK_CHANGE_MS - 1, false)).toBe(start);
    expect(nextInStack(start, list, NOW + STACK_CHANGE_MS, true)).toBe(start);
    expect(nextInStack(start, list, NOW + STACK_CHANGE_MS, false)).toEqual({ id: "focus", changedAt: NOW + STACK_CHANGE_MS, heldUntil: 0 });
  });

  it("keeps a card flipped to by hand for a while", () => {
    const by = flipTo("quiet", NOW);
    expect(nextInStack(by, [quiet, late], NOW + STACK_HOLD_MS - 1, false)).toBe(by);
    expect(nextInStack(by, [quiet, late], NOW + STACK_HOLD_MS, false).id).toBe("late");
  });

  it("moves on at once when its card is taken off the sidebar, and forgets an empty block", () => {
    expect(nextInStack(flipTo("gone", NOW), [quiet], NOW, true).id).toBe("quiet");
    expect(nextInStack(start, [], NOW, false)).toBe(STACK_START);
  });
});
