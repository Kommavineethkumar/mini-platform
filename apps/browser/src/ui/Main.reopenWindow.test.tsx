// "Reopen closed window" in the Browser's own view (⌥⇧⌘T, the command bar and the app menu send the same command): what it
// says for each outcome, in plain words. The window itself is opened by tabActions.reopenClosedWindow (its own test).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const reopen = vi.hoisted(() => vi.fn());
vi.mock("../tabActions", async (orig) => ({ ...(await orig<typeof import("../tabActions")>()), reopenClosedWindow: reopen }));

const { Main } = await import("./Main");
const { ready: init } = await import("../mini");
const { boot } = await import("../state");
const { toasts } = await import("../live");

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const press = (init: KeyboardEventInit) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init })); await wait(); });
const last = () => toasts.value.at(-1)?.text;
let root: HTMLElement;

beforeEach(async () => {
  reopen.mockReset();
  await init(); await boot({ wipePrivate: false });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await wait(); });
});
afterEach(() => { render(null, root); root.remove(); toasts.value = []; });

it("the_command_shows_the_note_for_each_outcome", async () => {
  const cases: Array<[unknown, string]> = [
    [{ kind: "opened", others: 0 }, "Reopened your window."],
    [{ kind: "opened", others: 2 }, "Reopened your window. Its other tabs are in the tab list."],
    [{ kind: "none" }, "No closed window to reopen."],
    [{ kind: "elsewhere" }, "That window’s tabs are open in another window now."],
    [{ kind: "failed" }, "Could not reopen the window. Your tabs are still here."],
  ];
  for (const [result, text] of cases) {
    reopen.mockResolvedValueOnce(result);
    await press({ key: "T", code: "KeyT", shiftKey: true, altKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(last()).toBe(text));
  }
  expect(reopen).toHaveBeenCalledTimes(cases.length);
});

it("says it could not reopen when the command itself throws", async () => {
  reopen.mockRejectedValueOnce(new Error("boom"));
  await press({ key: "T", code: "KeyT", shiftKey: true, altKey: true, ctrlKey: true });
  await vi.waitFor(() => expect(last()).toBe("Could not reopen the window. Your tabs are still here."));
});

it("a held shortcut reopens one window", async () => {
  reopen.mockResolvedValue({ kind: "none" });
  await act(async () => {
    for (const repeat of [false, true, true]) window.dispatchEvent(new KeyboardEvent("keydown", { key: "T", code: "KeyT", shiftKey: true, altKey: true, metaKey: true, repeat, cancelable: true }));
    await wait();
  });
  expect(reopen).toHaveBeenCalledTimes(1);
});

it("Option on a Mac types another character, so the physical key counts", async () => {
  reopen.mockResolvedValue({ kind: "none" });
  await press({ key: "ˇ", code: "KeyT", shiftKey: true, altKey: true, metaKey: true });
  await vi.waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
});

it("Shift+Cmd+T still reopens a tab, not a window", async () => {
  await press({ key: "T", code: "KeyT", shiftKey: true, metaKey: true });
  expect(reopen).not.toHaveBeenCalled();
});
