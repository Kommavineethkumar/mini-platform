// @vitest-environment happy-dom
// The strips above the board: one frame for all of them, and one way to put one away, its first line staying where it was.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Breakout } from "../src/breakout";
import { BreakoutBar } from "../src/BreakoutGroups";

const by = { id: "u1", name: "Rico" };
const start = Date.now();
const b = {
  t: "breakout", by, at: start, starts: start, ends: start + 600_000, question: "Where to?", note: { text: "Two minutes left", by, at: start },
  groups: [{ id: "g0", name: "Table 1", hue: 1, people: ["u1"] }, { id: "g1", name: "Table 2", hue: 2, people: [] }],
} as unknown as Breakout;
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const draw = (seated: boolean) => act(() => render(
  <BreakoutBar b={b} seat={seated ? b.groups[0] ?? null : null} people={new Map()} fills={new Map()} me={by} view="all" canRun={false} hueOf={() => 1}
    onView={vi.fn()} onJoin={vi.fn()} onAddTime={vi.fn()} onNote={vi.fn()} onBack={vi.fn()} />, root));
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

it("folds the breakout tables to their first line and opens them again, keeping the clock and the host's note in sight", async () => {
  await draw(true);
  expect(root.querySelector(".bo-tables")).not.toBeNull();
  await act(() => { button("Fold the tables")?.click(); });
  expect([root.querySelector(".bo-tables"), root.querySelector(".bo-topic")]).toEqual([null, null]);
  expect(root.querySelector(".bo-clock")).not.toBeNull();
  expect(root.querySelector(".bo-note")?.textContent).toContain("Two minutes left");
  expect(button("Show the tables")?.getAttribute("aria-expanded")).toBe("false");
  await act(() => { button("Show the tables")?.click(); });
  expect(root.querySelector(".bo-tables")).not.toBeNull();
});

it("does not fold while there is a table to pick", async () => {
  await draw(false);
  expect(button("Fold the tables")).toBeNull();
  expect(root.querySelector('.bo-tables[aria-label="Pick a table"]')).not.toBeNull();
});

it("lets the keyboard go from the note's field to Send while the clock ticks, and back to Note when it is put away", async () => {
  vi.useFakeTimers({ now: start });
  try {
    await act(() => render(
      <BreakoutBar b={b} seat={null} people={new Map()} fills={new Map()} me={by} view="all" canRun hueOf={() => 1}
        onView={vi.fn()} onJoin={vi.fn()} onAddTime={vi.fn()} onNote={vi.fn()} onBack={vi.fn()} />, root));
    const named = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === text);
    await act(() => { named("Note")?.click(); });
    const field = root.querySelector<HTMLInputElement>('[aria-label="Note to every table"]');
    expect(document.activeElement).toBe(field);
    await act(() => { if (field) { field.value = "One minute"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    named("Send to every table")?.focus();
    await act(() => { vi.advanceTimersByTime(3000); });
    expect(document.activeElement).toBe(named("Send to every table"));
    field?.focus();
    await act(() => { field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector('[aria-label="Note to every table"]')).toBeNull();
    expect(document.activeElement).toBe(named("Note"));
  } finally { vi.useRealTimers(); }
});

it("gives every strip the same place, room and corners", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toMatch(/:is\(\.round-bar, \.guide-line, \.bo-bar, \.calm-band, \.plan-path, \.days, section\.warm\) \{ margin: [^;]+; padding: [^;]+; border-radius: [^;]+; \}/);
});
