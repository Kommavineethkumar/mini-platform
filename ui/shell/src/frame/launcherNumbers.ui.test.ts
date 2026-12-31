// @vitest-environment happy-dom
// Flow LIB-17 (portal.html#flow=LIB-17): the launcher's first nine apps carry a number key, shown on the tile; ⌘1 to ⌘9
// (Ctrl+1 to Ctrl+9 off macOS) opens that app, and the layout keys behind the launcher are left alone.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { formatShortcut, enterWord } from "@mini/kit";
import { Launcher } from "./Launcher";
import { apps, focusedId, layout, paletteOpen, paletteSeed, winH, winW } from "../state/store";
import { launcher, launcherDrag, arrangeFor } from "../state/launcher";
import { must } from "../testSupport";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } } }) as never;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (n: number): KeyboardEventInit => ({ key: String(n), code: `Digit${n}`, metaKey: isMac, ctrlKey: !isMac });
let root: HTMLElement;
let outside: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; winH.value = 900;
  apps.value = [app("a", "Alpha"), app("b", "Beta"), app("c", "Gamma"), app("d", "Delta")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  launcher.replacePinned(["c", "a"]); launcher.show();
  outside = vi.fn(); window.addEventListener("keydown", outside);
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Launcher, {}), root));
});
afterEach(() => { window.removeEventListener("keydown", outside); act(() => render(null, root)); root.remove(); launcher.hide(); launcher.replacePinned(null); arrangeFor.value = null; launcherDrag.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); });
const key = (target: Element, o: KeyboardEventInit) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o })); });
const input = (): HTMLInputElement => { const el = root.querySelector<HTMLInputElement>('input[role="combobox"]'); if (!el) throw new Error("no search field"); return el; };
const hints = () => [...root.querySelectorAll<HTMLElement>(".lc-row")].map((r) => [r.closest<HTMLElement>(".lc-grid")?.dataset.group, r.dataset.app, r.querySelector(".lc-num")?.textContent ?? null]);

it("numbers Pinned first, then the apps not shown yet, one number per app", () => {
  expect(hints()).toEqual([
    ["pinned", "c", formatShortcut("Mod+1")], ["pinned", "a", formatShortcut("Mod+2")],
    ["all", "b", formatShortcut("Mod+3")], ["all", "d", formatShortcut("Mod+4")],
  ]);
  expect(root.querySelector('.lc-row[data-app="c"] .lc-open')?.getAttribute("aria-keyshortcuts")).toContain(isMac ? "Meta+1" : "Control+1");
  // The keyboard tips wait behind the footer's More….
  const foot = root.querySelector(".lc-foot") as HTMLElement;
  expect(foot.textContent).not.toContain("open by number");
  const more = [...foot.querySelectorAll("button")].find((b) => b.textContent === "More…") as HTMLButtonElement;
  act(() => more.click());
  expect(foot.textContent).toContain("open by number");
});

it("the number key opens that app from the search field, and the window's own keys never see it", () => {
  key(input(), mod(3));
  expect(layout.value.items.map((i) => i.appId)).toEqual(["b"]);
  expect(layout.value.mode).toBe(1);
  expect(launcher.open.value).toBe(false);
  expect(outside).not.toHaveBeenCalled();
});

it("while searching, the numbers follow the results", () => {
  act(() => { input().value = "ta"; input().dispatchEvent(new Event("input", { bubbles: true })); });
  const shown = [...root.querySelectorAll<HTMLElement>('.lc-grid[data-group="results"] .lc-row')].map((r) => r.dataset.app);
  expect(shown.length).toBeGreaterThan(0);
  key(input(), mod(1));
  expect(layout.value.items.map((i) => i.appId)).toEqual([shown[0]]);
});

it("a number with no app does nothing, and Shift or Alt with it is not the number key", () => {
  key(input(), mod(9));
  expect(launcher.open.value).toBe(true); expect(layout.value.items).toEqual([]);
  key(input(), { ...mod(1), shiftKey: true });
  key(input(), { ...mod(1), altKey: true });
  expect(launcher.open.value).toBe(true); expect(layout.value.items).toEqual([]);
});

it("while searching, the result Return opens is marked and said once, and no match is said once", () => {
  const search = (q: string) => act(() => { input().value = q; input().dispatchEvent(new Event("input", { bubbles: true })); });
  const said = () => [...root.querySelectorAll('[role="status"], [aria-live]')].map((el) => el.textContent);
  expect(root.querySelector(".lc-row[data-default]")).toBeNull();
  search("zzqx");
  expect(root.querySelector(".lc-empty")?.textContent).toContain('No app matches "zzqx".');
  expect(said()).toEqual([`No app matches "zzqx". ${enterWord()} searches all of Mini.`]);
  search("gam");
  const marked = [...root.querySelectorAll<HTMLElement>(".lc-row[data-default]")];
  expect(marked.map((r) => r.dataset.app)).toEqual(["c"]);
  expect(must(marked[0], "first marked").querySelector(".lc-ret")?.textContent).toBe(formatShortcut("Enter"));
  expect(input().hasAttribute("aria-activedescendant")).toBe(false);
  expect(said()).toEqual([`1 app matches. ${enterWord()} opens Gamma.`]);
  key(input(), { key: "Enter" });
  expect(layout.value.items.map((i) => i.appId)).toEqual(["c"]);
});

it.each([{ isComposing: true }, { keyCode: 229 }])("leaves composing keys with the search (%o)", (flags) => {
  const field = input();
  act(() => { field.value = "alp"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  field.focus();
  key(field, { key: "ArrowDown", ...flags });
  expect(document.activeElement).toBe(field);
  key(field, { key: "Enter", altKey: true, ...flags });
  expect(arrangeFor.value).toBeNull();
  key(field, { key: "Enter", ...flags });
  expect(launcher.open.value).toBe(true);
  expect(layout.value.items).toEqual([]);
  expect(field.value).toBe("alp");

  key(field, { key: "Enter" });
  expect(layout.value.items.map((item) => item.appId)).toEqual(["a"]);
});

it("keeps Shift+Down in the launcher search without forwarding it to the app", () => {
  const field = input();
  act(() => { field.value = "alp"; field.dispatchEvent(new Event("input", { bubbles: true })); field.focus(); });
  const shifted = new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, cancelable: true });
  act(() => { field.dispatchEvent(shifted); });
  expect(document.activeElement).toBe(field);
  expect(shifted.defaultPrevented).toBe(false);
  expect(outside).not.toHaveBeenCalled();
  expect(field.value).toBe("alp");
  expect(launcher.open.value).toBe(true);
  expect(layout.value.items).toEqual([]);
  expect(arrangeFor.value).toBeNull();
  key(field, { key: "ArrowDown" });
  expect(document.activeElement).toBe(root.querySelector('.lc-grid[data-group="results"] .lc-row[data-app="a"] .lc-open'));
});

it("what is no app is looked for in all of Mini, with Return or its button", () => {
  const search = (q: string) => act(() => { input().value = q; input().dispatchEvent(new Event("input", { bubbles: true })); });
  search(" weather ");
  key(input(), { key: "Enter" });
  expect([launcher.open.value, paletteOpen.value, paletteSeed.value]).toEqual([false, true, "weather"]);
  paletteOpen.value = false; paletteSeed.value = "";
  act(() => { launcher.show(); });
  search("12 x 4");
  const all = [...root.querySelectorAll<HTMLButtonElement>(".lc-empty button")].find((b) => b.textContent?.startsWith("Search all of Mini"));
  act(() => must(all, "search all").click());
  expect([paletteOpen.value, paletteSeed.value]).toEqual([true, "12 x 4"]);
  paletteOpen.value = false; paletteSeed.value = "";
});

it("a letter typed on a tile goes on in the search field, and Space and the shortcuts stay with the tile", () => {
  const tile = must(root.querySelector<HTMLElement>('.lc-row[data-app="b"] .lc-open'), "tile");
  tile.focus();
  key(tile, { key: " " });
  key(tile, { key: "k", altKey: true });
  expect(document.activeElement).toBe(tile);
  key(tile, { key: "g" });
  expect(document.activeElement).toBe(input());
});
