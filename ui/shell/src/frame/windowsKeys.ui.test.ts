// @vitest-environment happy-dom
// The key hints a person sees while they work: the command bar's footer, "Layouts I had" and "Open as…" show Enter, Tab,
// Ctrl and Alt on Windows, joined by a plus, and keep ⌘ ⌥ ⇧ ↵ on a Mac.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labReel } from "../state/labs";
import { FileDialog } from "../pages/library/FileDialog";
import { Palette } from "./Palette";
import { RecallNarrowHint } from "./RecallClue";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});

const on = (os: "windows" | "mac") => vi.stubGlobal("navigator", os === "mac"
  ? { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }
  : { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
let root: HTMLElement;
const show = async <P,>(node: VNode<P>) => { await act(async () => { render(node as VNode, root); }); for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const keys = (sel: string) => [...document.querySelectorAll(`${sel} .kbd`)].map((k) => k.textContent);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); labBar.value = true; labReel.value = true; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; labBar.value = false; labReel.value = false; vi.unstubAllGlobals(); });

it("the command bar's footer", async () => {
  on("windows");
  await show(h(Palette, {}));
  const win = keys(".pal-foot");
  expect(win).toEqual(expect.arrayContaining(["Enter", "Ctrl+1–9", "Tab", "Alt+↑↓"]));
  expect(win.join(" ")).not.toMatch(/[⌘⌥⇧↵⇥]|Ctrl\d|CtrlZ/);
  expect(document.querySelector(".pal-reel")?.getAttribute("title")).toBe("Where to look · Alt+↑ Alt+↓");
  act(() => render(null, root));
  on("mac");
  await show(h(Palette, {}));
  expect(keys(".pal-foot")).toEqual(expect.arrayContaining(["↵", "⌘1–9", "⇥", "⌥↑↓"]));
  expect(document.querySelector(".pal-reel")?.getAttribute("title")).toBe("Where to look · ⌥↑ ⌥↓");
});

it("Layouts I had", async () => {
  on("windows");
  await show(h(RecallNarrowHint, { onNarrow: () => {}, thing: true }));
  expect(keys(".rcl-hint")).toEqual(["Tab", "Enter", "Shift+Enter"]);
  on("mac");
  await show(h(RecallNarrowHint, { onNarrow: () => {}, thing: true, workspace: "Home" }));
  expect(keys(".rcl-hint")).toEqual(["⇥", "↵", "⇧↵"]);
});

it("Install from file shows a path this system has", async () => {
  const placeholder = () => document.querySelector<HTMLInputElement>('.pkg-drop input')?.placeholder;
  on("windows");
  await show(h(FileDialog, { onClose: () => {}, onPick: () => {} } as unknown as Parameters<typeof FileDialog>[0]));
  expect(placeholder()).toBe("C:\\Users\\you\\builds\\notes-1.0.0.minipkg");
  act(() => render(null, root));
  on("mac");
  await show(h(FileDialog, { onClose: () => {}, onPick: () => {} } as unknown as Parameters<typeof FileDialog>[0]));
  expect(placeholder()).toBe("/Users/you/builds/notes-1.0.0.minipkg");
});
