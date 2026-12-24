// @vitest-environment happy-dom
// Ctrl+I and "Show details" on Tasks, Bots or another page bring the chat back with its details, never switch them unseen.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { installShortcuts } from "../src/ui/shortcuts";
import { answered, chat, chatView, labelled, run, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const thread = () => root.querySelector("#ag-input");
const details = () => root.querySelector('[aria-label="Close inspector"]');
const chord = () => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "i", ctrlKey: true, bubbles: true, cancelable: true })); });
const label = (c: Parameters<typeof paletteCommands>[0]) => paletteCommands(c, c.state).find((x) => x.id === "inspector")?.label;
const start = async () => {
  const v = await chatView();
  const off = installShortcuts(v.c);
  end = () => { off(); v.c.dispose(); };
  await v.seed(chat([said("m1", "Hello"), answered("r1", "run_1")]), [run("run_1")]);
  await act(() => render(<Chat c={v.c} />, root));
  await v.open("conv_1");
  return v;
};
const toBots = async () => {
  await act(() => labelled("More", root).click());
  await act(() => { [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")].find((b) => b.textContent?.trim() === "Bots")?.click(); });
  await vi.waitFor(() => expect(thread()).toBeNull());
};

it("brings the chat back with its details open, also when they were open before", async () => {
  const v = await start();
  await toBots();
  await chord();
  await vi.waitFor(() => expect(details()).not.toBeNull());
  expect(thread()).not.toBeNull();
  await toBots();
  expect(details()).toBeNull();
  expect(label(v.c)).toBe("Show details");
  await chord();
  await vi.waitFor(() => expect(details()).not.toBeNull());
  expect(label(v.c)).toBe("Hide details");
  await chord();
  expect(v.c.state.inspectorOpen).toBe(false);
  expect(thread()).not.toBeNull();
});
