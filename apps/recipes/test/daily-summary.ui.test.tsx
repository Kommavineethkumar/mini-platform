// @vitest-environment happy-dom
// "Daily summary" in Routines (src/ui/DailySummary.tsx) and the routine sheet's own choice (src/ui/WhenDone.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { DailySummary } from "../src/dailySummary";
import { type RoutineRow, api } from "../src/ui/api";
import { DailySummaryDialog, SummaryLine } from "../src/ui/DailySummary";
import { type Telling, WhenDone } from "../src/ui/WhenDone";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
const row = (id: string, o: Partial<RoutineRow> = {}): RoutineRow => ({ id, recipeId: "r", label: `Routine ${id}`, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o });
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); Object.defineProperty(mini, "ui", { configurable: true, value: { toast: vi.fn() } }); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); Object.defineProperty(mini, "ui", oldUi); });
const press = (el: Element | null | undefined) => act(async () => { (must(el) as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)); });
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const state = (on: DailySummary | null) => ({ on, reload: async () => {} });

it("is turned on with a time and the routines that still tell at once", async () => {
  const saved = vi.spyOn(api, "saveSummary").mockResolvedValue(undefined), at = vi.spyOn(api, "tellAtOnce").mockResolvedValue(undefined);
  const close = vi.fn();
  await act(() => render(<DailySummaryDialog s={state(null)} rows={[row("a"), row("b", { tell: "now" }), row("c"), row("q", { notify: "when-needed" })]} onClose={close} onChanged={vi.fn()} />, root));
  expect(root.querySelector('input[type="time"]')).toBeNull();
  await press(root.querySelector('[role="switch"]'));
  expect(root.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe("18:00");
  const boxes = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxes.map((b) => `${b.closest("label")?.textContent} ${b.checked}`)).toEqual(["Routine a false", "Routine b true", "Routine c false"]);
  await press(boxes[0]);
  await press(boxes[1]);
  await press(button("Save"));
  expect(at.mock.calls).toEqual([["a", true], ["b", false]]);
  expect(saved.mock.calls[0]?.[0]).toMatchObject({ at: "18:00" });
  expect(close).toHaveBeenCalled();
});

it("is turned off without touching any routine, and stays open when that fails", async () => {
  const saved = vi.spyOn(api, "saveSummary").mockRejectedValueOnce(new Error("No room")).mockResolvedValue(undefined), at = vi.spyOn(api, "tellAtOnce");
  const close = vi.fn();
  await act(() => render(<DailySummaryDialog s={state({ at: "07:30", tzOffsetMinutes: 0 })} rows={[row("a")]} onClose={close} onChanged={vi.fn()} />, root));
  await press(root.querySelector('[role="switch"]'));
  await press(button("Save"));
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("No room");
  expect(close).not.toHaveBeenCalled();
  await press(button("Save"));
  expect(saved).toHaveBeenLastCalledWith(null);
  expect(at).not.toHaveBeenCalled();
});

it("says over the list that it is on, and nothing when it is not", async () => {
  await act(() => render(<SummaryLine s={state(null)} onChange={vi.fn()} />, root));
  expect(root.textContent).toBe("");
  const change = vi.fn();
  await act(() => render(<SummaryLine s={state({ at: "18:00", tzOffsetMinutes: 0 })} onChange={change} />, root));
  expect(root.textContent).toContain("in one summary a day, at 18:00");
  await press(button("Change"));
  expect(change).toHaveBeenCalled();
});

it("offers the summary first in a routine's own choice while it is on, and as before while it is off", async () => {
  const seen: Telling[] = [];
  const show = async (value: Telling, at?: string) => {
    vi.spyOn(api, "summary").mockResolvedValue({ on: at ? { at, tzOffsetMinutes: 0 } : null });
    await act(() => render(null, root));
    await act(() => render(<WhenDone value={value} setting="toast" onChange={(v) => seen.push(v)} />, root));
    // The setting is read after the first draw.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const select = () => must(root.querySelector("select"));
  const pick = (v: string) => act(() => { select().value = v; select().dispatchEvent(new Event("change", { bubbles: true })); });
  await show({ notify: "toast" });
  expect([...select().options].map((o) => o.text)).toEqual(["Only when it needs me", "Notify me every time", "Notify me every time and add to the island"]);
  await show({ notify: "island" }, "18:00");
  expect(select().value).toBe("summary");
  expect(select().options[0]?.text).toBe("In the daily summary, at 18:00");
  await pick("toast");
  await show({ notify: "toast", tell: "now" }, "18:00");
  expect(select().value).toBe("toast");
  await pick("summary");
  await pick("when-needed");
  expect(seen).toEqual([{ notify: "toast", tell: "now" }, { notify: "toast" }, { notify: "when-needed" }]);
});
