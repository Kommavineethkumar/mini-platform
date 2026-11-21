// The Browser's side of the top band's toolbar (docs/design/browser-chrome-in-topbar.md): its own bar and tab strip step aside when the
// shell says it carries them, the band's presses and address field reach the same code as the in-pane ones, and ⌘L goes to the band.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const posted: Record<string, unknown>[] = [];
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { boot, tabs } from "../state";

const handlers = new Map<string, (input: any) => any>();
let root: HTMLElement;
let spy: { mockRestore(): void };

beforeEach(async () => {
  posted.length = 0; handlers.clear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = ""; });

const call = async (name: string, args: unknown) => { let r: any; await act(async () => { r = await handlers.get(name)!(args); await new Promise((x) => setTimeout(x, 30)); }); return r; };

it("answers the band's commands", () => {
  for (const n of ["toolbar.hosted", "toolbar.item", "toolbar.suggest", "toolbar.commit"]) expect(handlers.has(n), n).toBe(true);
});

it("steps its own bar and tab strip aside while the shell carries them, and takes them back after", async () => {
  expect(root.querySelector(".br-bar")).not.toBeNull();
  await call("toolbar.hosted", { on: true, tabs: true });
  expect(root.querySelector(".br-bar")).toBeNull();
  expect(root.querySelector(".br-strip")).toBeNull();
  await call("toolbar.hosted", { on: false, tabs: false });
  expect(root.querySelector(".br-bar")).not.toBeNull();
});

it("a press from the band does what the same button in the pane does", async () => {
  const before = tabs.value.tabs.length;
  await call("toolbar.item", { id: "menu:newTab" });
  expect(tabs.value.tabs.length).toBe(before + 1);
  await call("toolbar.item", { id: "menu:newPrivate" });
  expect(tabs.value.tabs.some((t) => t.private)).toBe(true);
});

it("answers the address field with the same rows the in-pane field would show", async () => {
  expect(await call("toolbar.suggest", { text: "" })).toEqual({ rows: [] });
  const out = await call("toolbar.suggest", { text: "example.com" });
  expect(Array.isArray(out.rows)).toBe(true);
  expect(out.rows.some((r: any) => r.kind === "url" || r.kind === "search")).toBe(true);
  expect(out.rows.every((r: any) => !("score" in r))).toBe(true);
});

it("Return in the band's field opens what was typed in the current tab", async () => {
  await call("toolbar.commit", { text: "https://typed.example/", row: null, alt: false, meta: false });
  expect(tabs.value.tabs.some((t) => t.url.startsWith("https://typed.example"))).toBe(true);
});

it("⌘L opens the band's field while it carries the bar, the pane's own otherwise", async () => {
  const cmd = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true })); await new Promise((r) => setTimeout(r, 30)); });
  await cmd();
  expect(posted.some((m) => m.type === "toolbar.omnibox")).toBe(false);
  await call("toolbar.hosted", { on: true, tabs: false });
  await cmd();
  expect(posted.filter((m) => m.type === "toolbar.omnibox")).toEqual([{ type: "toolbar.omnibox", op: "focus" }]);
});

it("Ctrl/⌘+Shift+L is the shell's Look panel, not the address field", async () => {
  await call("toolbar.hosted", { on: true, tabs: false });
  for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...init })); await new Promise((r) => setTimeout(r, 30)); });
  }
  expect(posted.some((m) => m.type === "toolbar.omnibox")).toBe(false);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true })); await new Promise((r) => setTimeout(r, 30)); });
  expect(posted.filter((m) => m.type === "toolbar.omnibox")).toHaveLength(1); // plain Ctrl+L still focuses it
});

it("publishes its state for the band once it is ready, and takes it back when it goes", async () => {
  // (Outside the shell the app is standalone and publishes nothing; the message shape is covered by core/toolbar.test.ts.)
  render(null, root);
  expect(posted.some((m) => m.type === "toolbar.state" && m.state === null)).toBe(true);
});
