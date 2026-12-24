// @vitest-environment happy-dom
// Undo after a delete, a move or a resize, in the whole app: from the message, and with Mod+Z.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type FakeRoom, click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const toast = vi.fn();
const said = () => toast.mock.calls.map((c) => c[0]);
const kept = (room: FakeRoom, id: string) => room.get(id)?.value as ScheduleEvent | undefined;
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const tellUndo = () => act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
const keys = (el: Element, init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  return act(async () => { el.dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); }).then(() => e.defaultPrevented);
};
/** As the real room does: a delete is confirmed once it is applied. */
const deletes = (room: FakeRoom) => {
  (room as unknown as { batch: unknown }).batch = vi.fn(async (ops: { id: string }[], o?: { onApplied?: (i: number, seq: number) => void }) => {
    room.rows = room.rows.filter((r) => !ops.some((op) => op.id === r.id));
    room.tell();
    o?.onApplied?.(0, ++room.seq);
  });
};
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(card("plan")).toBeTruthy());
};
const remove = async (id: string, ...choices: string[]) => {
  await click(card(id), id);
  await press("Delete");
  const foot = need(document.querySelector('[role="dialog"]'), "dialog");
  for (const c of choices) await click([...foot.querySelectorAll("button")].filter((b) => b.textContent?.trim() === c).pop(), c);
};

beforeEach(() => {
  setUp(on(5, 9, 30));
  toast.mockReset();
  lab.toast = toast;
  lab.shared.rows = [
    row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11), notes: "Bring the numbers" }),
    row("daily", { title: "Standup", start: on(5, 9), end: on(5, 9, 15), repeat: "daily" }),
  ];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
  deletes(lab.shared); deletes(lab.mine);
});
afterEach(tearDown);

it("puts a deleted event back whole, in the calendar it was in", async () => {
  await start();
  const was = kept(lab.shared, "plan");
  await remove("plan", "Delete");
  await vi.waitFor(() => expect(card("plan")).toBeNull());
  expect(toast).toHaveBeenLastCalledWith("Event deleted for everyone", "Undo");
  await tellUndo();
  expect(card("plan")).toBeTruthy();
  expect(kept(lab.shared, "plan")).toEqual(was);
  expect(lab.shared.update).toHaveBeenLastCalledWith("plan", was, { ifSeq: 0 });
  expect(said().at(-1)).toMatch(/^Put back on /);
  // Nothing is left to undo.
  await tellUndo();
  expect(lab.shared.update).toHaveBeenCalledTimes(1);
});

it("never puts an Only me event back where others see it", async () => {
  await start();
  await remove("dentist", "Delete");
  expect(said()).toEqual(["Event deleted"]);
  await tellUndo();
  expect(kept(lab.mine, "dentist")?.title).toBe("Dentist");
  expect(lab.shared.get("dentist")).toBeUndefined();
});

it("puts back the one date of a series that was deleted", async () => {
  await start();
  await remove("daily", "This one");
  expect(kept(lab.shared, "daily")?.skipped).toHaveLength(1);
  expect(said()[0]).toMatch(/^Deleted on .* for everyone$/);
  await tellUndo();
  expect(kept(lab.shared, "daily")?.skipped).toBeUndefined();
});

it("takes a nudge with the keys back with one Mod+Z, and leaves the search box its own", async () => {
  await start();
  for (let i = 0; i < 3; i++) await keys(need(card("plan"), "Planning"), { key: "ArrowDown", altKey: true });
  expect(kept(lab.shared, "plan")?.start).toBe(on(6, 10, 45));
  await vi.waitFor(() => expect(said()).toHaveLength(1), { timeout: 2000 });
  expect(said()[0]).toMatch(/^Moved to .*45/);
  const search = need(root.querySelector('input[aria-label="Search events"]'), "search");
  expect(await keys(search, { key: "z", ctrlKey: true })).toBe(false);
  expect(kept(lab.shared, "plan")?.start).toBe(on(6, 10, 45));
  expect(await keys(need(card("plan"), "Planning"), { key: "z", ctrlKey: true })).toBe(true);
  expect(kept(lab.shared, "plan")?.start).toBe(on(6, 10));
  // With nothing left to take back the keys are not Schedule's.
  expect(await keys(document.body, { key: "z", ctrlKey: true })).toBe(false);
});

it("leaves an event alone that someone changed since", async () => {
  await start();
  await keys(need(card("plan"), "Planning"), { key: "ArrowDown", altKey: true });
  await act(async () => { lab.shared.rows = lab.shared.rows.map((r) => (r.id === "plan" ? { ...r, seq: 900, value: { ...(r.value as object), title: "Renamed" } } : r)); lab.shared.tell(); });
  lab.shared.update.mockClear();
  await tellUndo();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(root.querySelector(".notice")?.textContent).toContain("That event has changed since, so it was left as it is.");
});

it("says so when the undo fails, and can try again", async () => {
  await start();
  await remove("plan", "Delete");
  lab.shared.update.mockRejectedValueOnce(new Error("The portal did not answer."));
  await tellUndo();
  expect(root.querySelector(".notice")?.textContent).toContain("The change could not be undone. The portal did not answer.");
  await keys(document.body, { key: "z", metaKey: true });
  expect(card("plan")).toBeTruthy();
  expect(root.querySelector(".notice")).toBeNull();
});
