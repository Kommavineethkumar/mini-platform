// @vitest-environment happy-dom
// Which to-dos count as typed here: those of a note that had fewer when it was opened, also through its first save.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const tell = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk/firstDone", async (load) => ({ ...(await load<object>()), tellFirstDone: tell }));
import { useTodosTyped } from "./todosTyped";

type P = Parameters<typeof useTodosTyped>[0];
const View = (p: P) => { useTodosTyped(p); return null; };
let root: HTMLElement;
const see = (sel: P["sel"], todos: number, o: Partial<P> = {}) => { act(() => { render(h(View, { sel, todos, settled: true, fixed: false, ...o }), root); }); return tell.mock.lastCall?.[0] ?? null; };
const note = (id: string) => ({ kind: "note" as const, id });
beforeEach(() => { tell.mockClear(); root = document.createElement("div"); });
afterEach(() => act(() => { render(null, root); }));

it("tells a new note's third to-do, once the note is saved", () => {
  expect(see({ kind: "new" }, 0)).toBeNull();
  expect(see({ kind: "new" }, 3)).toBeNull();
  expect(see(note("a"), 3)).toEqual({ what: "todos.typed", id: "a" });
  expect(see(note("a"), 2)).toBeNull();
});
it("says nothing of to-dos that were there, of another note, or of one that is only looked at", () => {
  expect(see(note("a"), 4)).toBeNull();
  expect(see(note("a"), 5)).toBeNull();
  // The last note's count is not this one's.
  expect(see(note("b"), 5, { settled: false })).toBeNull();
  expect(see(note("b"), 1)).toBeNull();
  expect(see(note("b"), 3, { fixed: true })).toBeNull();
  expect(see(note("b"), 3)).toEqual({ what: "todos.typed", id: "b" });
});
