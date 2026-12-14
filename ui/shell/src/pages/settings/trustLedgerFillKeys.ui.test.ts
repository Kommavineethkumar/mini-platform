// @vitest-environment happy-dom
// Round two hundred and eighty-six: the Trust ledger's rows still to be drawn as it first fills are drawn at once when the keyboard
// or the browser's find would need them. Round two hundred and eighty-three drew the first `FIRST_ROWS` rows at once and the rest
// after the first paint, so for a few frames the browser's own find and Tab past the last row drawn met only the rows drawn so far.
// Now the keyboard entering the list, Tab in it, Ctrl or Cmd with F, F3 and printing draw every row first; the listeners are the
// ledger's own, there only while it is open and some rows are still to be drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { invalidateLoadCache } from "../common/hooks";
import { FIRST_ROWS, TrustLedger, isFindKey } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const APPS = ["notes", "mail", "files", "canvas", "photos", "calendar", "terminal", "editor", "browser", "music"];
let root: HTMLElement;
let below: HTMLButtonElement;
let lines: HostTrustLine[] = [];

/** Line `i`: a yes for one app's actions (every seventh a block), a task's every third, each ending a day after the one before. */
const line = (i: number): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: i % 3 ? "you" : "task", decision: i % 7 ? "allow" : "deny",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: `${APPS[i % APPS.length]}${i}.*`, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - (2 + (i % 40)) * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active",
});
const yesCount = () => lines.filter((l) => l.decision === "allow").length;

beforeEach(() => {
  forgetLedgerPicks();
  invalidateLoadCache();
  lines = Array.from({ length: 500 }, (_, i) => line(i));
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div");
  // Something to Tab to after the ledger, as the page has.
  below = document.createElement("button");
  below.textContent = "After the ledger";
  document.body.append(root, below);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); below.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); invalidateLoadCache(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const rowCount = () => root.querySelectorAll("li.tl-row:not(.static)").length;
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
/** Opens the ledger as a person meets it: the lines read and the first rows drawn, the rest still to come. */
const open = async () => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false }), root); });
  await flush(); await flush();
  expect(rowCount()).toBe(FIRST_ROWS);
};
/** Every row drawn, waited for with a bound (the chunks after each paint). */
const filled = async () => { for (let k = 0; k < 60 && rowCount() < yesCount(); k++) await flush(5); };
/** The stops sequential focus navigation makes, in document order (what Tab and Shift+Tab move between). */
const STOPS = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]';
const stops = () => [...document.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.tabIndex >= 0);
const stopAfter = (el: HTMLElement) => { const all = stops(); return all[all.indexOf(el) + 1]; };
const lastStopIn = (el: HTMLElement) => must(stops().filter((x) => el.contains(x)).at(-1));
const key = (target: EventTarget, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

describe("the Trust ledger's rows still to be drawn", () => {
  it("are drawn as the keyboard enters the list, before any next key, so Tab from the last row drawn reaches the next row", async () => {
    await open();
    const first = must(rows()[0]?.querySelector<HTMLElement>("button"));
    first.focus();
    // Drawn on Preact's next turn: no frame, no timer.
    await Promise.resolve();
    expect(rowCount()).toBe(yesCount());
    expect(document.activeElement).toBe(first);
    const last = lastStopIn(must(rows()[FIRST_ROWS - 1]));
    expect(rows()[FIRST_ROWS]?.contains(stopAfter(last))).toBe(true);
  });

  it("are drawn by a Tab in the list at once, before the browser moves the keyboard, and Tab goes on to the next row", async () => {
    await open();
    const last = lastStopIn(must(rows()[FIRST_ROWS - 1]));
    last.focus();
    // Before: the next stop after the last row drawn was outside the list, what round two hundred and eighty-three left.
    expect(rowCount()).toBe(FIRST_ROWS);
    expect(root.querySelector(".tl-groups")?.contains(stopAfter(last))).toBe(false);
    key(last, { key: "Tab" });
    // Drawn within the key's own listeners, so the browser's move that follows meets every row.
    expect(rowCount()).toBe(yesCount());
    const next = stopAfter(last);
    expect(rows()[FIRST_ROWS]?.contains(next)).toBe(true);
    expect(rows().map((r) => r.id)).toEqual(lines.filter((l) => l.decision === "allow").map((l) => `tl-line-${l.id.replace(":", "_")}`));
    expect(document.activeElement).toBe(last);
  });

  it("are drawn when Shift+Tab comes into the list from below, and the keyboard goes on to the list's last stop", async () => {
    await open();
    below.focus();
    key(below, { key: "Tab", shiftKey: true });
    // The browser's own move, onto the last row drawn so far.
    lastStopIn(must(rows()[FIRST_ROWS - 1])).focus();
    await act(async () => { await Promise.resolve(); });
    expect(rowCount()).toBe(yesCount());
    expect(document.activeElement).toBe(lastStopIn(must(rows().at(-1))));
  });

  it("are drawn, with the keyboard left where it went, when a press or a script puts it on a row from below", async () => {
    await open();
    below.focus();
    // No Shift+Tab went down: a press, not a step back.
    const pressed = lastStopIn(must(rows()[FIRST_ROWS - 1]));
    pressed.focus();
    await act(async () => { await Promise.resolve(); });
    expect(rowCount()).toBe(yesCount());
    expect(document.activeElement).toBe(pressed);
  });

  for (const [name, init] of [
    ["Ctrl+F", { key: "f", ctrlKey: true }],
    ["Cmd+F", { key: "f", metaKey: true }],
    ["F3", { key: "F3" }],
    ["Shift+F3", { key: "F3", shiftKey: true }],
  ] as const) {
    it(`are drawn at once by ${name}, wherever the keyboard is, before the browser's find opens`, async () => {
      await open();
      below.focus();
      const notTaken = key(below, init);
      expect(rowCount()).toBe(yesCount());
      // The find itself goes ahead: the key is not taken.
      expect(notTaken).toBe(true);
      expect(document.activeElement).toBe(below);
    });
  }

  it("are drawn at once before printing", async () => {
    await open();
    window.dispatchEvent(new Event("beforeprint"));
    expect(rowCount()).toBe(yesCount());
  });

  it("are not drawn early by other keys", async () => {
    await open();
    key(below, { key: "f" });
    key(below, { key: "f", ctrlKey: true, shiftKey: true });
    key(below, { key: "f", ctrlKey: true, altKey: true });
    key(below, { key: "Tab" });
    expect(rowCount()).toBe(FIRST_ROWS);
    await filled();
    expect(rowCount()).toBe(yesCount());
  });
});

describe("the ledger's listeners for drawing the rest", () => {
  const ours = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => type === "keydown" || type === "beforeprint");
  it("are removed once every row is drawn, while the ledger stays open", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    await open();
    expect(ours(add).map(([t]) => t).sort()).toEqual(["beforeprint", "keydown"]);
    await filled();
    expect(rowCount()).toBe(yesCount());
    for (let k = 0; k < 40 && ours(remove).length < 2; k++) await flush(5);
    expect(ours(remove)).toEqual(ours(add));
    // From then on the keys draw nothing new and add nothing.
    add.mockClear();
    key(below, { key: "f", ctrlKey: true });
    window.dispatchEvent(new Event("beforeprint"));
    await flush();
    expect(ours(add)).toEqual([]);
  });

  it("are removed when the ledger closes while rows are still to be drawn", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    await open();
    act(() => { render(null, root); });
    expect(ours(add)).toHaveLength(2);
    expect(ours(remove)).toEqual(ours(add));
    // A find key after it closed finds no ledger to draw.
    expect(() => key(below, { key: "f", ctrlKey: true })).not.toThrow();
    expect(rowCount()).toBe(0);
  });

  it("are removed after a find key draws every row", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    await open();
    key(below, { key: "F3" });
    expect(rowCount()).toBe(yesCount());
    // Removed once the ledger's effects run after that draw, waited for with a bound.
    for (let k = 0; k < 40 && ours(remove).length < 2; k++) await flush(5);
    expect(ours(remove)).toEqual(ours(add));
  });
});

describe("isFindKey", () => {
  const k = (init: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init });
  it("knows the browser's find keys and nothing else", () => {
    expect(isFindKey(k({ key: "f", ctrlKey: true }))).toBe(true);
    expect(isFindKey(k({ key: "F", metaKey: true }))).toBe(true);
    // Another keyboard layout writes another letter on the same key.
    expect(isFindKey(k({ key: "а", code: "KeyF", ctrlKey: true }))).toBe(true);
    expect(isFindKey(k({ key: "F3" }))).toBe(true);
    expect(isFindKey(k({ key: "F3", shiftKey: true }))).toBe(true);
    expect(isFindKey(k({ key: "f" }))).toBe(false);
    expect(isFindKey(k({ key: "f", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isFindKey(k({ key: "f", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isFindKey(k({ key: "g", ctrlKey: true }))).toBe(false);
  });
});
