// @vitest-environment happy-dom
// "Import backup": the preview before anything changes, one file at a time, one press, and the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ImportBackup } from "../src/ImportBackup";
import type { Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); });
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const button = (text: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.startsWith(text)); if (!b) throw new Error(`No button ${text}: ${document.body.textContent}`); return b; };
const text = () => document.body.textContent ?? "";
const backup = (...ids: string[]) => ({ version: 1, hours: ids.map((id) => ({ id, date: "2026-12-01", intention: `Hour ${id}` })), backlog: [], tasks: [] });

function open(here: Row[] = [], last: object | null = null) {
  const call = vi.fn(async (action: string) => (action === "backup.last" ? { last } : action === "backup.undo" ? { message: "Took back 2 records." } : { hours: here, backlog: [], tasks: [] }));
  const add = vi.fn(async (steps: object[], _note: string) => steps.length), onDone = vi.fn(async () => {}), onClose = vi.fn();
  act(() => render(<ImportBackup call={call as never} add={add} onDone={onDone} onClose={onClose} />, host));
  return { call, add, onDone, onClose };
}
/** Chooses a file whose words arrive when the test says so. */
function choose(name: string) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("No file input");
  let finish: (bytes: ArrayBuffer) => void = () => {};
  const file = new File([], name);
  Object.defineProperty(file, "arrayBuffer", { value: () => new Promise<ArrayBuffer>((r) => { finish = r; }) });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  return async (value: unknown) => { finish(new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)).buffer as ArrayBuffer); await flush(); };
}

it("shows what would be added and adds it on one press, with one note", async () => {
  const { add, onClose } = open([{ id: "a" }]);
  const said = document.querySelector('.cap-imp > [role="status"]');
  expect(said?.textContent).toBe("");
  await choose("old.json")(backup("a", "b", "c"));
  expect(said?.textContent).toBe("2 hours to add.");
  expect(text()).toContain("2 hours to add.");
  expect(text()).toContain("1 is here already and stays as it is.");
  expect(add).not.toHaveBeenCalled();
  await act(async () => { button("Add 2 records").click(); button("Add 2 records").click(); });
  await flush();
  expect(add).toHaveBeenCalledTimes(1);
  const [steps, note] = add.mock.calls[0] ?? [];
  expect(note).toBe("Added 2 hours");
  expect(steps).toMatchObject([{ action: "backup.import", input: { name: "old.json", backup: { hours: [{ id: "b" }, { id: "c" }] } } }]);
  expect(onClose).toHaveBeenCalled();
});

it("shows only the file chosen last, and forgets one that is still being read when it is closed", async () => {
  const { call } = open();
  const first = choose("older.json"), second = choose("newer.json");
  await second(backup("n"));
  await first(backup("o", "p"));
  expect(text()).toContain("1 hour to add.");
  const left = choose("left.json"), reads = call.mock.calls.length;
  render(null, host);
  await left(backup("z"));
  expect(call.mock.calls.length).toBeLessThanOrEqual(reads + 1);
});

it("says so when the file is something else, or when all of it is here", async () => {
  open([{ id: "a" }]);
  await choose("x.json")("hello");
  expect(text()).toContain("This is not a Capital backup.");
  await choose("same.json")(backup("a"));
  expect(text()).toContain("Everything in this backup is here already.");
  expect(() => button("Add")).toThrow();
});

it("offers to take the last import back", async () => {
  const { call, onDone } = open([], { id: "one", at: Date.UTC(2026, 11, 24, 12), name: "old.json", count: { hours: 2, backlog: 0, tasks: 0 } });
  await flush();
  expect(text()).toContain("Last import: 2 hours from old.json, Dec 24, 2026.");
  await act(async () => { button("Take them back").click(); });
  await flush();
  expect(call).toHaveBeenCalledWith("backup.undo", { id: "one" });
  expect(onDone).toHaveBeenCalledWith("Took back 2 records.");
});
