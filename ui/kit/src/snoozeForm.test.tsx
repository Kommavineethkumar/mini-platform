// @vitest-environment happy-dom
// The snooze picker (snoozeForm.tsx, snoozePick.ts): what "Repeat" offers, the choice said back, and what is handed over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { SnoozeForm, checkDraft, draftOf, draftRepeat, pickSaid, pickWords, repeatOptions, snoozeFormWidth } from "./index";

// Thursday, December 24 2026, 3:42 PM local time.
const NOW = new Date(2026, 11, 24, 15, 42).getTime();
const at = (mo: number, d: number, h: number, mi = 0, y = 2026) => new Date(y, mo - 1, d, h, mi).getTime();
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

describe("the picker's logic", () => {
  it("starts at tomorrow 9:00 once, or at the snooze the page has", () => {
    expect(draftOf(NOW)).toMatchObject({ date: "2026-12-25", time: "09:00", kind: "once" });
    expect(draftOf(NOW, { until: at(12, 30, 18, 5) })).toMatchObject({ date: "2026-12-30", time: "18:05", kind: "once" });
    expect(draftOf(NOW, { until: NOW - 1 })).toMatchObject({ date: "2026-12-25", kind: "once" }); // passed: not a start
    expect(draftOf(NOW, { until: at(12, 28, 9), repeat: { at: "09:00", days: [1, 2, 3, 4, 5] } })).toMatchObject({ date: "2026-12-28", time: "09:00", kind: "weekday" });
    // Open now, so it starts at its next time.
    expect(draftOf(NOW, { until: null, repeat: { at: "08:00" } })).toMatchObject({ date: "2026-12-25", time: "08:00", kind: "day" });
    expect(draftOf(NOW, { repeat: { at: "08:00", days: [4] } })).toMatchObject({ date: "2026-12-31", kind: "week" });
    expect(draftOf(NOW, { repeat: { at: "08:00", days: [0, 6] } })).toMatchObject({ date: "2026-12-26", kind: "days", days: [0, 6] });
  });
  it("opens and saves every rule unchanged", () => {
    for (const r of [{ at: "08:00" }, { at: "08:00", days: [1, 2, 3, 4, 5] }, { at: "08:00", days: [2] }, { at: "08:00", days: [1, 3] }, { at: "08:00", monthDay: 24 }, { at: "08:00", monthDay: 31 }]) {
      expect(draftRepeat(draftOf(at(2, 3, 12, 0, 2027), { repeat: r })), JSON.stringify(r)).toEqual(r); // from February, where the 31st is the 28th
    }
  });
  it("names the date's own day", () => {
    expect(repeatOptions("2026-12-24").map((o) => o.label)).toEqual(["Never", "Every day", "Every weekday (Mon to Fri)", "Every Thursday", "Every month on day 24", "On days you pick"]);
    expect(repeatOptions("").map((o) => o.label)).toContain("Every week");
  });
  it("starts a repeat at its first time on or after the date", () => {
    const base = { days: [1, 2, 3, 4, 5] };
    // A Saturday for "every weekday": the Monday.
    expect(checkDraft({ ...base, date: "2026-12-26", time: "09:00", kind: "weekday" }, NOW)).toEqual({ ok: true, until: at(12, 28, 9), repeat: { at: "09:00", days: [1, 2, 3, 4, 5] } });
    // Today at a time that has passed: tomorrow, not an error.
    expect(checkDraft({ ...base, date: "2026-12-24", time: "08:00", kind: "day" }, NOW)).toMatchObject({ ok: true, until: at(12, 25, 8) });
    expect(checkDraft({ ...base, date: "2026-12-24", time: "18:00", kind: "week" }, NOW)).toMatchObject({ ok: true, until: at(12, 24, 18), repeat: { at: "18:00", days: [4] } });
  });
  it("says what is missing", () => {
    expect(checkDraft({ date: "", time: "09:00", kind: "day", days: [] }, NOW)).toMatchObject({ ok: false, why: "empty" });
    expect(checkDraft({ date: "2026-12-25", time: "", kind: "week", days: [] }, NOW)).toMatchObject({ ok: false, why: "empty" });
    expect(checkDraft({ date: "2026-12-25", time: "09:00", kind: "days", days: [] }, NOW)).toMatchObject({ ok: false, why: "days", line: "Choose at least one day." });
    expect(checkDraft({ date: "2028-01-01", time: "09:00", kind: "day", days: [] }, NOW)).toMatchObject({ ok: false, why: "far" });
    expect(checkDraft({ date: "2026-12-24", time: "08:00", kind: "once", days: [] }, NOW)).toMatchObject({ ok: false, why: "past" });
  });
});

describe("the panel", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); root = document.createElement("div"); document.body.appendChild(root); onSnooze.mockClear(); onClose.mockClear(); });
  afterEach(() => { act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove(); vi.useRealTimers(); });
  const onSnooze = vi.fn(), onClose = vi.fn();
  const mount = (p: Partial<Parameters<typeof SnoozeForm>[0]> = {}) => act(() => render(<SnoozeForm canRepeat onSnooze={onSnooze} onClose={onClose} {...p} />, root));
  const labelled = <T extends HTMLElement>(label: string) => {
    const l = must([...root.querySelectorAll("label")].find((x) => x.textContent === label), `${label} label`);
    return must(root.querySelector<T>(`#${CSS.escape(l.htmlFor)}`), `${label} field`);
  };
  const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const repeat = (row: RegExp) => {
    act(() => labelled("Repeat").click());
    act(() => must([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => row.test(o.textContent ?? "")), `${row} row`).click());
  };
  const submit = () => act(() => { must(root.querySelector("form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  it("snoozes once until the picked time, said back in the person's own clock", () => {
    mount();
    type(labelled("Date"), "2026-12-30");
    type(labelled("Time"), "18:05");
    expect(root.querySelector(".snz-line")?.textContent).toBe(pickSaid(at(12, 30, 18, 5), Date.now()));
    submit();
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(at(12, 30, 18, 5), null);
  });

  it("offers a repeat, says it with its first time, and what closing the page does", () => {
    mount();
    type(labelled("Date"), "2026-12-26"); // a Saturday
    repeat(/^Every weekday/);
    expect(labelled<HTMLInputElement>("Starts").value).toBe("2026-12-26");
    // The rule and its time stand in the fields right above: only the first day is news, a Monday here.
    expect(root.querySelector(".snz-line")?.textContent).toBe(`First: ${pickSaid(at(12, 28, 9), Date.now())}`);
    expect(root.textContent).toContain("Close the page when you’re done. It comes back next time.");
    submit();
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(at(12, 28, 9), { at: "09:00", days: [1, 2, 3, 4, 5] });
  });

  it("shows seven days only for days the person picks, and asks for at least one", () => {
    mount();
    expect(root.querySelector('[role="group"][aria-label="Days"]')).toBeNull();
    repeat(/^On days/);
    const days = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Days"] button')];
    expect(days().map((b) => b.getAttribute("aria-label"))).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(days().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "true", "true", "false", "false"]);
    for (const i of [0, 1, 2, 3, 4]) act(() => must(days()[i], "day").click());
    expect(root.querySelector('[role="alert"]')).toBeNull(); // not before a press
    submit();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Choose at least one day.");
    // Said again with the days, for somebody who comes back to them.
    expect(root.querySelector('[role="group"][aria-label="Days"]')?.getAttribute("aria-describedby")).toBe(root.querySelector('[role="alert"]')?.id);
    expect(onSnooze).not.toHaveBeenCalled();
    act(() => must(days()[6], "Sunday").click());
    act(() => must(days()[5], "Saturday").click());
    submit();
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(at(12, 26, 9), { at: "09:00", days: [0, 6] });
  });

  it("opens on the repeat the page has, and Never ends it", () => {
    mount({ from: { until: at(12, 28, 9), repeat: { at: "09:00", days: [1, 2, 3, 4, 5] } } });
    expect(labelled("Repeat").textContent).toMatch(/^Every weekday/);
    repeat(/^Never/);
    submit();
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(at(12, 28, 9), null);
  });

  it("offers no repeat where there is none, and then says nothing of one", () => {
    mount({ canRepeat: false, from: { repeat: { at: "09:00" } } });
    expect(root.querySelector(".mini-listbox")).toBeNull();
    submit();
    expect(onSnooze).toHaveBeenCalledExactlyOnceWith(at(12, 25, 9), undefined);
  });

  describe("until the page changes", () => {
    const onChange = vi.fn();
    beforeEach(() => onChange.mockClear());
    const choose = (text: string) => act(() => must([...root.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === text), text).click());
    const box = () => must(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "checkbox");

    it("is a second way only where the page can wait, and has a latest day to begin with", () => {
      mount();
      expect(root.querySelector('[role="radiogroup"]')).toBeNull();
      mount({ onChange });
      expect(root.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Come back");
      choose("When it changes");
      expect(root.querySelector("select")).toBeNull();
      expect(labelled<HTMLInputElement>("Date").value).toBe("2027-01-23");
      expect(root.textContent).toContain(`Back when the page changes, or ${pickWords(at(1, 23, 9, 0, 2027))} at the latest.`);
      submit();
      expect(onChange).toHaveBeenCalledExactlyOnceWith(at(1, 23, 9, 0, 2027));
      expect(onSnooze).not.toHaveBeenCalled();
    });

    it("can go without a latest day, and refuses one that has passed", () => {
      mount({ onChange });
      choose("When it changes");
      type(labelled("Date"), "2026-12-01");
      submit();
      expect(root.querySelector('[role="alert"]')?.textContent).toBe("That time has already passed. Pick a later one.");
      for (const name of ["Date", "Time"]) expect(labelled(name).getAttribute("aria-describedby")).toBe(root.querySelector('[role="alert"]')?.id);
      act(() => box().click());
      expect(root.querySelector('input[type="date"]')).toBeNull();
      expect(root.textContent).toContain("Back when the page changes.");
      submit();
      expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
    });

    it("opens on the wait the page has", () => {
      mount({ onChange, from: { until: at(1, 5, 9, 0, 2027), change: { latest: true } } });
      expect(labelled<HTMLInputElement>("Date").value).toBe("2027-01-05");
      act(() => render(null, root));
      mount({ onChange, from: { until: at(12, 20, 9, 0, 2027), change: { latest: false } } });
      expect(box().checked).toBe(false);
      choose("At a time"); // a year on is no time the person picked
      expect(labelled<HTMLInputElement>("Date").value).toBe("2026-12-25");
    });
  });
});

it("the picker is wider with larger text, and never narrower than usual", () => {
  const root = document.documentElement.style;
  const at = (scale: string) => { root.setProperty("--text-scale", scale); return snoozeFormWidth(); };
  try {
    expect([at("1"), at("1.3"), at("0.9")]).toEqual([288, 374, 288]);
  } finally { root.removeProperty("--text-scale"); }
});
