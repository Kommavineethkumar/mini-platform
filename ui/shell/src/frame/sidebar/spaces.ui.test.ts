// @vitest-environment happy-dom
// Spaces and folders as the sidebar draws them: the row of spaces, a folder opened under its line, what a drop does, the keys, and what is saved.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComponentType, h, render } from "preact";
import { act } from "preact/test-utils";
import { Sidebar } from "../Sidebar";
import { apps, badges, islands, layout, toasts, winH } from "../../state/store";
import { launcher, togglePin } from "../../state/launcher";
import { deleteSpace, goToSpace, homeOfTab, keepTabsIn, makeFolder, makeSpace, naming, putApp, resetSpaces, setFolderOpen, spaceHere, spaces, spacesNow, stepSpaces } from "../../state/spaces";
import { appsOf, type SpaceItem, type SpacesState } from "../../state/spacesModel";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { activeBindings } from "../../state/shortcuts";
import { NEXT_SPACE } from "../../state/shortcutsModel";
import { SPACES_COMMANDS, spacePaletteCommands } from "../spacesCommands";
import { stripPlan } from "./Spaces";
import { dropTile, sideOf, type TileCarry } from "./spacesDrag";

const app = (id: string, category = "other") => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id.toUpperCase(), category, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } } }) as never;
const shape = (items: readonly SpaceItem[] = spaceHere().items) => items.map((i) => (typeof i === "string" ? i : `[${i.apps.join(" ")}]`)).join(" ");
const state = (): SpacesState => ({ v: 1, active: "a", spaces: [
  { id: "a", name: "Work", icon: "org", color: "indigo", items: ["n", { id: "f", name: "Code", color: "green", apps: ["b", "c"] }, "t"] },
  { id: "b", name: "Home", icon: "sun", color: "orange", items: ["n"] },
] });
let root: HTMLElement;
const saved: Record<string, unknown>[] = [];
beforeEach(() => {
  saved.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, o?: RequestInit) => { if (o?.method === "PUT" || o?.method === "PATCH") saved.push(JSON.parse(String(o.body))); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }));
  winH.value = 900;
  apps.value = [app("n"), app("b", "developer"), app("c", "developer"), app("t"), app("x")];
  layout.value = { mode: 1, items: [] };
  launcher.replacePinned(["n", "b", "c", "t"]);
  resetSpaces();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetSpaces(); launcher.replacePinned(null); apps.value = []; toasts.value = []; localStorage.clear(); vi.unstubAllGlobals(); });
const draw = () => act(() => render(h(Sidebar as ComponentType, {}), root));
const start = () => { resetSpaces(state()); launcher.replacePinned(appsOf(state().spaces[0].items)); draw(); };
const tile = (id: string) => root.querySelector<HTMLElement>(`[data-tile="${id}"]`);
const chips = () => [...root.querySelectorAll<HTMLElement>(".sp-chip")];
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });

describe("what is drawn", () => {
  it("is the plain row of pins until the person makes a folder or a space", () => {
    draw();
    expect(spaces.value).toBeNull();
    expect(root.querySelector(".sp-row, .sp-folder")).toBeNull();
    expect([...root.querySelectorAll<HTMLElement>("[data-tile]")].map((e) => e.dataset.tile)).toEqual(["n", "b", "c", "t"]);
  });
  it("names the space in front and has the others by their icon", () => {
    start();
    expect(chips().map((c) => c.getAttribute("aria-label"))).toEqual(["Space: Work. Spaces menu", "Home space"]);
    act(() => chips()[1].click());
    expect(spaceHere().name).toBe("Home");
    expect([...root.querySelectorAll<HTMLElement>("[data-tile]")].map((e) => e.dataset.tile)).toEqual(["n"]);
    expect(launcher.pinned.value).toEqual(["n"]);
  });
  it("opens a folder under its line, and Escape closes it", () => {
    start();
    const button = tile("f")!.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("Code, folder, 2 apps");
    act(() => button.click());
    expect(root.querySelector(".sp-panel")?.getAttribute("aria-label")).toBe("Code");
    expect([...root.querySelectorAll<HTMLElement>('[data-tile-in="f"]')].map((e) => e.dataset.tile)).toEqual(["b", "c"]);
    key(root.querySelector('.sp-panel [data-tile="b"] button')!, "Escape");
    expect(root.querySelector(".sp-panel")).toBeNull();
  });
  it("walks an open folder's apps after the line it is in", () => {
    const f = { id: "f", name: "F", color: "blue", apps: ["x", "y"] };
    const plan = stripPlan(["p"], [f, "a", "b", "c", "d"], ["all"], () => true);
    expect(plan.tiles).toEqual(["p", "f", "a", "b", "c", "panel:f", "d", "all"]);
    expect(plan.order.map((o) => o.at)).toEqual([0, 1, 2, 3, 4, 5, 8, 9]);
    expect(plan.cells).toBe(10);
  });
});

describe("arranging", () => {
  const carry = (id: string, o: Partial<TileCarry> = {}): TileCarry => ({ kind: "app", id, title: id, from: "a", ...o });
  it("reads the sides and the middle of a tile", () => {
    const box = { left: 100, width: 40 };
    expect([sideOf(105, box, true), sideOf(120, box, true), sideOf(138, box, true), sideOf(119, box, false), sideOf(105, box, true, true)]).toEqual(["before", "middle", "after", "before", "after"]);
  });
  it("does what each drop says", () => {
    start();
    dropTile(carry("t"), { on: "tile", id: "n", side: "before" });
    expect(shape()).toBe("t n [b c]");
    dropTile(carry("t"), { on: "tile", id: "b", in: "f", side: "after" });
    expect(shape()).toBe("n [b t c]");
    dropTile(carry("t"), { on: "strip", id: "", side: "end" });
    expect(shape()).toBe("n [b c] t");
    dropTile(carry("f", { kind: "folder" }), { on: "tile", id: "t", side: "after" });
    expect(shape()).toBe("n t [b c]");
    dropTile(carry("t"), { on: "space", id: "b", side: "into" });
    expect(spacesNow().spaces.map((s) => shape(s.items))).toEqual(["n [b c]", "n t"]);
    dropTile(carry("b", { kind: "space" }), { on: "space", id: "a", side: "before" });
    expect(spacesNow().spaces.map((s) => s.name)).toEqual(["Home", "Work"]);
  });
  it("carries a folder by the pointer, also when the press takes the focus from another button", () => {
    start();
    const from = tile("f")!, to = tile("t")!;
    to.getBoundingClientRect = () => ({ left: 100, width: 40, right: 140, top: 0, bottom: 40, height: 40, x: 100, y: 0, toJSON: () => "" });
    document.elementFromPoint = () => to;
    const at = (type: string, x: number, on: EventTarget = window) => act(() => { on.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 10 }), { pointerId: 1, pointerType: "mouse" })); });
    at("pointerdown", 10, from.querySelector("button")!);
    act(() => { to.querySelector("button")!.dispatchEvent(new FocusEvent("blur")); });
    at("pointermove", 135);
    expect(to.dataset.over).toBe("after");
    at("pointerup", 135);
    expect(shape()).toBe("n t [b c]");
    expect(to.dataset.over).toBeUndefined();
  });
  it("takes an app out of the space it was picked up in when it is dropped in another", () => {
    start();
    goToSpace("b");
    dropTile(carry("t"), { on: "tile", id: "n", side: "with" });
    expect(spacesNow().spaces.map((s) => shape(s.items))).toEqual(["n [b c]", "[n t]"]);
    expect(naming.value).not.toBeNull();
  });
  it("makes the first folder from the plain row, and Undo takes it back", () => {
    draw();
    act(() => putApp("c", { kind: "make", with: "b" }));
    expect(shape()).toBe("n [b c] t");
    expect(root.querySelector<HTMLInputElement>(".sp-name")?.value).toBe("Coding");
    act(() => toasts.value.at(-1)!.onAction!());
    expect(shape()).toBe("n b c t");
    expect(root.querySelector(".sp-folder")).toBeNull();
  });
  it("moves a tile with Alt and an arrow, and a space by its button", () => {
    start();
    key(tile("n")!.querySelector("button")!, "ArrowRight", { altKey: true });
    expect(shape()).toBe("[b c] n t");
    key(chips()[0], "ArrowRight", { altKey: true });
    expect(spacesNow().spaces.map((s) => s.name)).toEqual(["Home", "Work"]);
  });
});

describe("with the rest of Mini", () => {
  it("saves the space and its pins in one write", () => {
    start();
    act(() => { makeFolder({ name: "Two", color: "red", apps: ["n", "t"] }); });
    const last = saved.at(-1) as { "sidebar.pinnedApps"?: string[]; "sidebar.spaces"?: SpacesState };
    expect(last["sidebar.pinnedApps"]).toEqual(["n", "t", "b", "c"]);
    expect(appsOf(last["sidebar.spaces"]!.spaces[0].items)).toEqual(["n", "t", "b", "c"]);
    expect(JSON.parse(localStorage.getItem("mini.sidebar.spaces")!).spaces).toHaveLength(2);
  });
  it("takes a pin made anywhere into the space in front, and keeps an app that is not installed here", () => {
    const s = state();
    s.spaces[0].items = ["n", "gone", "t"];
    resetSpaces(s);
    launcher.replacePinned(["n", "gone", "t"]);
    draw();
    act(() => togglePin(apps.value.find((a) => a.id === "x")!));
    expect(shape()).toBe("n gone t x");
    act(() => togglePin(apps.value.find((a) => a.id === "t")!));
    expect(shape()).toBe("n gone x");
  });
  it("has its keys and its rows in the command bar only while there are two spaces", () => {
    const has = () => activeBindings.value.some((b) => b.cmd === NEXT_SPACE);
    expect([has(), spacePaletteCommands().length]).toEqual([false, 0]);
    act(() => makeSpace({ name: "Home", icon: "sun", color: "red", apps: ["n"] }));
    expect(has()).toBe(true);
    expect(spacePaletteCommands().map((r) => r.title)).toEqual(["Go to space Main"]);
    SPACES_COMMANDS["spaces.go.1"]();
    expect(spaceHere().name).toBe("Main");
    expect(stepSpaces(-1)).toBe(true);
    expect(spaceHere().name).toBe("Home");
  });
  it("opens one folder of a space at a time", () => {
    const s = state();
    s.spaces[0].items = [{ id: "f", name: "A", color: "blue", apps: ["b"] }, { id: "g", name: "B", color: "red", apps: ["c"] }];
    resetSpaces(s);
    draw();
    act(() => setFolderOpen("f", true));
    act(() => setFolderOpen("g", true));
    expect([...root.querySelectorAll(".sp-panel")].map((e) => e.getAttribute("aria-label"))).toEqual(["B"]);
  });
});

describe("what waits in a folder or another space", () => {
  // A drop swallows the click that comes with it, until the next turn.
  beforeEach(() => new Promise((r) => setTimeout(r, 0)));
  const waiting = () => { badges.value = { b: 2 }; islands.value = { c: { appId: "c", kind: "needs", text: "May I push?", at: 1 } }; };
  afterEach(() => { badges.value = {}; islands.value = {}; });
  it("is on the closed folder, and on the apps once it is open", () => {
    start(); act(waiting);
    const f = () => tile("f")!.querySelector("button")!;
    expect(f().getAttribute("aria-label")).toBe("Code, folder, 2 apps, 1 needs you, 2 new");
    expect(f().querySelector(".sb-badge")?.textContent).toContain("2");
    expect(f().querySelector('[data-run="needs"]')).not.toBeNull();
    act(() => f().click());
    expect(f().getAttribute("aria-label")).toBe("Code, folder, 2 apps");
    expect(root.querySelector('[data-tile="c"] button')?.getAttribute("aria-label")).toBe("C, needs you");
  });
  it("is on a space that is not in front, and the card of it opens the app there", async () => {
    vi.useFakeTimers();
    try {
      start(); act(waiting);
      act(() => { goToSpace("b"); });
      const work = chips()[0];
      expect(work.getAttribute("aria-label")).toBe("Work space, 1 needs you, 2 new");
      await act(async () => { work.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); await vi.advanceTimersByTimeAsync(700); });
      const rows = [...document.querySelectorAll<HTMLElement>(".mini-hovercard .pk-app")];
      expect(rows.map((r) => r.textContent)).toEqual(["CMay I push?", "B2"]);
      act(() => rows[0].click());
      expect(spaceHere().name).toBe("Work");
      expect(document.querySelector(".mini-hovercard")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe("a pinned tab in one space", () => {
  const tab = (id: string, over = {}) => ({ appId: "dev.mini.browser", id, kind: "tab", title: id, url: `https://${id}.example`, pinned: true, actions: [{ id: "unpin", label: "Unpin" }], ...over }) as SbEntry;
  const pins = () => [...root.querySelectorAll<HTMLElement>("button.sb-pin:not(.app-btn)")].map((x) => x.getAttribute("aria-label"));
  afterEach(() => { sidebarEntries.value = []; });
  it("stands in every space until it is kept to one, and in every one again when that space goes", () => {
    apps.value = [...apps.value, app("dev.mini.browser")];
    sidebarEntries.value = [tab("mail"), tab("news")];
    start();
    expect(pins()).toHaveLength(2);
    act(() => keepTabsIn([tab("news")], "b"));
    expect(pins()).toHaveLength(1);
    expect(toasts.value.at(-1)?.text).toBe("news is only in Home now.");
    act(() => { goToSpace("b"); });
    expect(pins()).toHaveLength(2);
    act(() => { goToSpace("a"); deleteSpace("b"); });
    expect(pins()).toHaveLength(2);
    expect(spacesNow().tabs).toBeUndefined();
  });
  it("leaves its space when it is unpinned", () => {
    apps.value = [...apps.value, app("dev.mini.browser")];
    sidebarEntries.value = [tab("mail")];
    start();
    act(() => keepTabsIn([tab("mail")], "a"));
    expect(homeOfTab(tab("mail"))?.id).toBe("a");
    act(() => { sidebarEntries.value = [tab("mail", { pinned: false })]; });
    expect(homeOfTab(tab("mail"))).toBeUndefined();
  });
});
