// @vitest-environment happy-dom
// ⌘S in the code editor keeps the draft and rebuilds the preview at once; the preview says how long a reload took.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatShortcut } from "@mini/kit";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

/** ⌘S on a Mac, Ctrl+S elsewhere: the pill names the keys of the computer it is on. */
const SAVE = formatShortcut("Mod+S");

let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } vi.restoreAllMocks(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const el = () => root as HTMLElement;
const editor = () => el().querySelector("textarea.code") as HTMLTextAreaElement;
const frame = () => el().querySelector("iframe") as HTMLIFrameElement;
const type = (text: string) => act(async () => { editor().value = text; editor().dispatchEvent(new Event("input", { bubbles: true })); });
const key = (init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => { editor().dispatchEvent(e); });
  return e;
};

async function open(store = new Store(null)) {
  root = document.createElement("div");
  document.body.append(root);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), el()); });
  const code = [...el().querySelectorAll(".bd-side button")].find((b) => b.textContent?.trim() === "Code") as HTMLElement;
  await act(async () => { code.click(); });
  // The panes load on first use, which takes a while on a busy machine.
  await vi.waitFor(() => { expect(editor()).toBeTruthy(); expect(frame()).toBeTruthy(); }, { timeout: 10_000 });
  await wait(400);
  return store;
}
const pill = (word: string) => [...el().querySelectorAll(".chip")].find((c) => c.textContent?.includes(word));

describe("⌘S in the code editor", () => {
  it("keeps the draft at once, rebuilds the preview at once and says Saved until the next edit", async () => {
    const store = await open();
    const save = vi.spyOn(store, "save");
    await type(`${editor().value}\n// kept`);
    const before = frame().getAttribute("srcdoc");
    expect(pill("Saved")).toBeUndefined();
    const e = key({ key: "s", metaKey: true });
    expect(e.defaultPrevented).toBe(true); // the browser's own Save page stays shut
    await act(async () => { await Promise.resolve(); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(save.mock.calls[0]![0])).toContain("// kept");
    expect(frame().getAttribute("srcdoc")).not.toBe(before); // no 260 ms wait
    expect(frame().getAttribute("srcdoc")).toContain("// kept");
    expect(pill("Saved")?.textContent).toContain(SAVE);
    await type(`${editor().value}\n// more`);
    expect(pill("Saved")).toBeUndefined();
    await wait(450); // the pause passes: the usual save keeps the draft too, with one write
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("takes Ctrl+S too, and the Save button does the same", async () => {
    const store = await open();
    const save = vi.spyOn(store, "save");
    expect(key({ key: "S", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const button = [...el().querySelectorAll(".bd-act button")].find((b) => b.textContent === "Save") as HTMLElement;
    await act(async () => { button.click(); });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("leaves other chords to the browser", async () => {
    await open();
    expect(key({ key: "s" }).defaultPrevented).toBe(false);
    expect(key({ key: "s", metaKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(key({ key: "a", metaKey: true }).defaultPrevented).toBe(false);
  });

  it("is offered on Code only", async () => {
    await open();
    const bar = () => [...el().querySelectorAll(".bd-act button")].map((b) => b.textContent);
    expect(bar()).toContain("Save");
    const ship = [...el().querySelectorAll(".bd-side button")].find((b) => b.textContent?.trim() === "Export a copy") as HTMLElement;
    await act(async () => { ship.click(); });
    expect(bar()).not.toContain("Save");
  });
});

describe("the Saved pill", () => {
  it("says how long the preview took to rebuild for the save, once it has", async () => {
    await open();
    await type(`${editor().value}\n// kept`);
    key({ key: "s", metaKey: true });
    await act(async () => { await Promise.resolve(); });
    expect(pill("Saved")?.textContent).toBe(`Saved ${SAVE}`); // swapped, the frame has not loaded yet
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    expect(pill("Saved")?.textContent).toMatch(new RegExp(`^Saved · Reloaded in \\d+ ms ${SAVE.replace("+", "\\+")}$`));
    // A rebuild from typing does not count as the save's.
    await type(`${editor().value}\n// more`);
    expect(pill("Saved")).toBeUndefined();
  });

  it("reloads the preview on ⌘S even when nothing changed", async () => {
    await open();
    const before = frame().getAttribute("srcdoc");
    key({ key: "s", metaKey: true });
    await act(async () => { await Promise.resolve(); });
    expect(frame().getAttribute("srcdoc")).not.toBe(before);
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    expect(pill("Saved")?.textContent).toMatch(new RegExp(`^Saved · Reloaded in \\d+ ms ${SAVE.replace("+", "\\+")}$`));
  });
});

describe("the preview's reload time", () => {
  it("shows nothing until the preview has been rebuilt, then how long the rebuild took", async () => {
    await open();
    expect(pill("Reloaded")).toBeUndefined();
    await type(`${editor().value}\n// edit`);
    await wait(300);
    expect(pill("Reloaded")).toBeUndefined(); // swapped, but the frame has not loaded yet
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    const text = pill("Reloaded")?.textContent ?? "";
    expect(text).toMatch(/^Reloaded in \d+ ms$/);
    expect(Number(/\d+/.exec(text)![0])).toBeGreaterThanOrEqual(1);
    expect(pill("Reloaded")?.closest('[role="status"]')).toBeTruthy();
  });
});
