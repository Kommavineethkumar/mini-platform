// @vitest-environment happy-dom
// "To-dos from your notes" (Labs) in the whole app: Notes is asked only while the switch is on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const TODO = { id: "n1:4", noteId: "n1", note: "Team offsite", text: "Book the coach", due: "2024-02-07", open: "4:Book the coach 7 Feb" };
let todos = [TODO];
const asked = () => lab.call.mock.calls.filter(([a]) => a === "notes.todos.dated.v1");
const chips = () => [...root.querySelectorAll<HTMLElement>(".ov-chip.notes")];
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

beforeEach(() => {
  setUp(on(5, 7));
  todos = [TODO];
  lab.apps = [{ id: "dev.mini.notes" }];
  lab.call.mockImplementation(async (action) => (action === "notes.todos.dated.v1" ? { todos, more: false } : {}));
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11) })];
});
afterEach(tearDown);

it("asks Notes nothing, and offers and shows nothing, with the switch off", async () => {
  await start();
  expect(asked()).toEqual([]);
  expect(chips()).toEqual([]);
  await press("More");
  expect(document.body.textContent).not.toContain("To-dos from Notes");
});

it("shows a dated to-do on its day, and a press opens the note at its line", async () => {
  lab.settings = { labsNoteTodos: true };
  await start();
  expect(asked()[0]?.[1]).toEqual({ today: "2024-02-05", from: "2023-02-04", to: "2025-02-05" });
  await vi.waitFor(() => expect(chips()).toHaveLength(1));
  expect(chips()[0]?.getAttribute("aria-label")).toContain("Book the coach, from Notes, Team offsite");
  await click(chips()[0], "the to-do");
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "4:Book the coach 7 Feb" } });
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("follows the switch while the schedule is open, and reads again when it is back in view", async () => {
  await start();
  await setLabs({ labsNoteTodos: true });
  await vi.waitFor(() => expect(chips()).toHaveLength(1));
  todos = [];
  await act(async () => { lab.onVisibility?.(true); });
  await vi.waitFor(() => expect(chips()).toHaveLength(0));
  todos = [TODO];
  await act(async () => { lab.onVisibility?.(true); });
  await vi.waitFor(() => expect(chips()).toHaveLength(1));
  await setLabs({});
  expect(chips()).toHaveLength(0);
  const n = asked().length;
  await act(async () => { lab.onVisibility?.(true); });
  expect(asked()).toHaveLength(n);
});

it("can be hidden from the More menu, and stays hidden", async () => {
  lab.settings = { labsNoteTodos: true };
  await start();
  await vi.waitFor(() => expect(chips()).toHaveLength(1));
  await press("More");
  const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent?.includes("Show to-dos from Notes"));
  await click(item, "the row in More");
  expect(chips()).toHaveLength(0);
  expect(lab.kv.get("schedule:show")).toMatchObject({ notes: false, board: true });
  const n = asked().length;
  await act(async () => { lab.onVisibility?.(true); });
  expect(asked()).toHaveLength(n);
});
