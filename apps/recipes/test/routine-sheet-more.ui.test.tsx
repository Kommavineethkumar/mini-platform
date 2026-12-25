// @vitest-environment happy-dom
// The routine sheet at rest: name, how often, when, inputs and the next runs, with the rest folded
// under "More options". Everything folded stays reachable, and the fold opens itself when it holds a choice.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, deviceTzOffset } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { RoutineSheet } from "../src/ui/RoutineSheet";

/** The value, or a failed test when it is missing. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipe = { ...must(BUILTIN[0]), inputs: [] };
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_a", recipeId: recipe.id, label: "Weekly digest", inputs: {}, schedule: { kind: "weekdays", at: "09:00" }, tzOffsetMinutes: deviceTzOffset(),
  notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);

afterEach(() => { vi.restoreAllMocks(); });

async function sheet(routine?: RoutineRow) {
  vi.spyOn(mini, "call").mockResolvedValue({ bots: [], items: [] } as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<RoutineSheet recipe={recipe} routine={routine} actions={[]} installed={new Set()} onSaved={vi.fn()} onClose={vi.fn()} />, root));
  const dialog = must(root.querySelector<HTMLElement>('[role="dialog"][aria-label="Routine"]'));
  const more = must(dialog.querySelector<HTMLDetailsElement>("details.rc-more"));
  const close = async () => { await act(() => render(null, root)); root.remove(); };
  return { dialog, more, close };
}
const segments = (dialog: HTMLElement) => [...dialog.querySelectorAll('[aria-label="How often"] [role="radio"], [aria-label="How often"] button')].map((b) => b.textContent?.trim());
const click = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("Nothing to click"); await act(async () => { el.click(); await new Promise((r) => setTimeout(r, 0)); }); };

it("folds everything but the schedule under a closed More options for a new routine", async () => {
  const { dialog, more, close } = await sheet();
  try {
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("More options");
    expect(dialog.textContent).not.toContain("Where it runs");
    const before = [...must(more.parentElement).children].slice(0, [...must(more.parentElement).children].indexOf(more));
    expect(before.length).toBeLessThanOrEqual(6);
    for (const text of ["Wait for Focus to end", "Choose an event", "When done", "Run missed check-in when Mini wakes", "Time zone:", "Routines run in the background, with no window, while Mini is open."]) {
      expect(more.textContent).toContain(text);
    }
    expect(before.some((el) => el.textContent?.includes("Wait for Focus to end"))).toBe(false);
    const focus = [...more.querySelectorAll("label")].find((l) => l.textContent?.includes("Wait for Focus to end"))?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    await click(focus);
    expect(must(focus).checked).toBe(true);
    expect(more.open).toBe(false);
  } finally { await close(); }
});

it("opens More options by itself when a routine already uses something inside it", async () => {
  for (const o of [{ respectFocus: true }, { triggerOnEvent: "files.added" }, { botTrigger: { botId: "bot_1", botTitle: "Scout", event: "routine.done" } }, { notify: "none" as const }]) {
    const { more, close } = await sheet(row(o));
    try { expect(more.open, JSON.stringify(o)).toBe(true); } finally { await close(); }
  }
  const { more, close } = await sheet(row());
  try { expect(more.open).toBe(false); } finally { await close(); }
});

it("shows Custom only for a custom schedule, and the link inside More options switches to it", async () => {
  const plain = await sheet(row());
  try {
    expect(segments(plain.dialog)).toEqual(["Weekdays", "Daily", "On days", "Every…"]);
    expect(plain.dialog.textContent).not.toContain("Custom schedule");
    await click([...plain.more.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Use a custom schedule"));
    expect(segments(plain.dialog)).toContain("Custom");
    expect(plain.dialog.textContent).toContain("Custom schedule");
  } finally { await plain.close(); }

  const custom = await sheet(row({ schedule: { kind: "cron", cron: "0 9 * * 1-5" } }));
  try {
    expect(segments(custom.dialog)).toEqual(["Weekdays", "Daily", "On days", "Every…", "Custom"]);
    expect(custom.dialog.querySelector('[aria-label="How often"] [aria-checked="true"]')?.textContent).toBe("Custom");
    expect(custom.dialog.textContent).toContain("Cron format: minute hour day month weekday");
    expect(custom.dialog.textContent).not.toContain("Cron (");
  } finally { await custom.close(); }
});

it("opens More options when a save fails on a folded field", async () => {
  vi.spyOn(api, "saveRoutine").mockRejectedValue(new Error("The event name is not one Mini knows."));
  const { dialog, more, close } = await sheet(row());
  try {
    expect(more.open).toBe(false);
    await click([...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save"));
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("event name");
    expect(more.open).toBe(true);
  } finally { await close(); }
});

it("reads out what is wrong with the times as soon as it is", async () => {
  const { dialog, close } = await sheet(row({ schedule: { kind: "days", at: "09:00", days: [1] } }));
  try {
    const line = must([...dialog.querySelectorAll('[role="status"]')].find((el) => el.textContent?.startsWith("Next runs: ")));
    await click(dialog.querySelector('[aria-label="Days"] [aria-label="Monday"]'));
    // The same element as before, so that the words are a change in it and not a new line nobody hears of.
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toMatch(/day/i);
    expect(line.classList.contains("rc-err")).toBe(true);
    await click(dialog.querySelector('[aria-label="Days"] [aria-label="Tuesday"]'));
    expect(line.textContent).toMatch(/^Next runs: /);
    expect(line.classList.contains("rc-err")).toBe(false);
  } finally { await close(); }
});
