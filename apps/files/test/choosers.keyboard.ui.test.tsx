// @vitest-environment happy-dom
// The choosers of Files without a mouse: their rows are one Tab stop that the arrow keys walk, and a dialog whose work did not
// go through still has the keyboard.
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FolderPicker } from "../src/FolderPicker";
import { ComparePicker } from "../src/compare/ComparePicker";
import { AskDialog } from "../src/shelf/AskDialog";
import { ChooseFile } from "../src/shelf/ChooseFile";
import { ShareDialog } from "../src/shelf/ShareDialog";

const toastError = vi.hoisted(() => vi.fn());
const names = Array.from({ length: 14 }, (_, i) => `f${String(i).padStart(2, "0")}`);
vi.mock("../src/api", () => ({
  explain: (e: unknown) => String((e as Error).message),
  api: { list: async () => ({ entries: names.map((name) => ({ name, path: name, kind: name < "f07" ? "dir" : "file", size: 1, hidden: false })) }), search: async () => ({ results: [] }) },
}));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "fixture" }, ui: { toastError } } }));
vi.mock("../src/shelf/disk", () => ({ lookAt: async () => ({ size: 1, mtime: 1 }), readOwn: async () => ({ bytes: new Uint8Array(1), mtime: 1 }) }));

let root: HTMLElement;
let watch: MutationObserver;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  // As browsers do: a control that is turned off loses the keyboard (happy-dom keeps it there).
  watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
});
afterEach(async () => { watch.disconnect(); await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0)); });
const draw = async (node: ComponentChildren) => { await act(() => render(node, root)); await settle(); };
const focused = () => document.activeElement as HTMLElement;
const rows = () => [...document.querySelectorAll<HTMLElement>(".picker-list button")];
const stops = () => rows().filter((r) => r.tabIndex === 0 && !r.matches(":disabled")).map((r) => r.querySelector(".file-name")?.textContent);
const key = (name: string) => act(async () => { focused().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
const button = (text: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === text); if (!b) throw new Error(`no ${text}`); return b; };
const press = async (text: string) => { await act(async () => { button(text).focus(); button(text).click(); }); await settle(); };

it("walks the folders to move into with the arrow keys, past one that cannot be chosen", async () => {
  const picker = (pending: boolean) => <FolderPicker verb="Move" target="f07" many={{ title: "Move 2", paths: ["f01", "f07"] }} start="" pending={pending} error="" onPick={() => {}} onClose={() => {}} />;
  await draw(picker(false));
  expect(rows()).toHaveLength(7);
  expect(stops()).toEqual(["f00"]);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(focused()).toBe(rows()[2]);
  expect(stops()).toEqual(["f02"]);
  await key("End");
  expect(focused()).toBe(rows()[6]);
  await key("ArrowDown");
  expect(focused()).toBe(rows()[6]);
  await key("Home");
  expect(focused()).toBe(rows()[0]);
  // Waiting turns the chooser off; when it did not go through, the keyboard is where it was.
  await draw(picker(true));
  expect(focused()).toBe(document.body);
  await draw(picker(false));
  expect(focused()).toBe(rows()[0]);
});

it("walks the files to share from the filter and back to it", async () => {
  await draw(<ChooseFile name="Ben" what="The budget" start="" onPick={() => {}} onClose={() => {}} />);
  expect(stops()).toHaveLength(1);
  const field = document.querySelector<HTMLInputElement>(".shelf-find input");
  field?.focus();
  await key("ArrowDown");
  expect(focused()).toBe(rows()[0]);
  await key("ArrowDown");
  expect(focused()).toBe(rows()[1]);
  await key("Home"); await key("ArrowUp");
  expect(focused()).toBe(field);
});

it("makes the files to compare with one Tab stop", async () => {
  await draw(<ComparePicker path="f07" onPick={() => {}} onClose={() => {}} />);
  expect(rows()).toHaveLength(6);
  expect(stops()).toHaveLength(1);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(focused()).toBe(rows()[1]);
  await key("End");
  expect(focused()).toBe(rows()[5]);
  expect(rows()[5]?.tabIndex).toBe(0);
});

it("empties the search for a file to compare with before Escape closes the chooser", async () => {
  const onClose = vi.fn();
  await draw(<ComparePicker path="f07" onPick={() => {}} onClose={onClose} />);
  const field = document.querySelector<HTMLInputElement>('[aria-label="Search for the other file"]');
  if (!field) throw new Error("no field");
  await act(async () => { field.focus(); field.value = "f09"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rows()).toHaveLength(1);
  await key("Escape");
  expect([field.value, rows().length, onClose.mock.calls.length]).toEqual(["", 6, 0]);
  await key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("goes back to the button that was pressed when sharing or asking fails", async () => {
  let fail = () => {};
  const failing = () => new Promise<never>((_, no) => { fail = () => no(new Error("Offline")); });
  await draw(<ShareDialog path="f07" workspace="fixture" team="Studio" draft={false} share={failing} onClose={() => {}} />);
  await press("Share file");
  await vi.waitFor(() => expect(focused()).toBe(document.body));
  await act(async () => { fail(); });
  await vi.waitFor(() => expect(focused()).toBe(button("Share file")));

  await act(() => render(null, root));
  await draw(<AskDialog team="Studio" people={[]} online ask={failing} words={() => "Not sent"} onClose={() => {}} />);
  const what = document.querySelector<HTMLInputElement>(".shelf-share input");
  if (!what) throw new Error("no field");
  await act(async () => { what.value = "A budget"; what.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Ask");
  await vi.waitFor(() => expect(focused()).toBe(document.body));
  await act(async () => { fail(); });
  await vi.waitFor(() => expect(focused()).toBe(button("Ask")));

  // Closed meanwhile: that nobody was asked still has to be said.
  await press("Ask");
  await act(() => render(null, root));
  await act(async () => { fail(); });
  await vi.waitFor(() => expect(toastError.mock.calls).toEqual([["“A budget” was not asked: Not sent"]]));
});
