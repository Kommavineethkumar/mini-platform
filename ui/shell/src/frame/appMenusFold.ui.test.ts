// @vitest-environment happy-dom
// App selection, kept calm (docs/dev/SIMPLE_FIRST.md): the All apps launcher shows each app once, names the app count in its
// field, and keeps three things in its footer; an app button's menu stays inside a menu's budget. Nothing is lost: every
// footer tip and every menu row is one press of More… away. (The frame menu's More… is checked in frames/FrameMenu.ui.test.ts.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";
import { Launcher } from "./Launcher";
import { AppSurfaceMenu } from "./AppSurfaceMenu";
import { MENU_BUDGET, MORE_LABEL } from "./menuFold";
import { apps, focusedId, layout, route, winH, winW } from "../state/store";
import { arrangeFor, launcher, launcherDrag } from "../state/launcher";
import { emptyLayout } from "../state/layout";

const rowsOf = vi.hoisted(() => ({ n: 0 }));
vi.mock("../state/surfaces", () => ({
  menuRows: () => Array.from({ length: rowsOf.n }, (_, i) => ({ id: `s${i}`, label: `Surface ${i + 1}`, on: i === 0 })),
  setSurface: vi.fn(() => Promise.resolve()), surfaces: { value: [] }, wireSurfaces: vi.fn(),
}));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } } }) as unknown as ShellApp;
let root: HTMLElement;
const click = (el: Element | undefined) => act(() => { (el as HTMLElement).click(); });

describe("the All apps launcher", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    winW.value = 1400; winH.value = 900;
    apps.value = [app("a", "Alpha"), app("b", "Beta"), app("c", "Gamma"), app("d", "Delta")];
    layout.value = { mode: 1, items: [] }; focusedId.value = null;
    launcher.replacePinned(["c"]); launcher.show();
    root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Launcher, {}), root));
  });
  afterEach(() => {
    act(() => render(null, root)); root.remove(); launcher.hide(); launcher.replacePinned(null);
    arrangeFor.value = null; launcherDrag.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; route.value = "";
    vi.unstubAllGlobals();
  });
  const field = () => root.querySelector<HTMLInputElement>('input[role="combobox"]') as HTMLInputElement;
  const foot = () => root.querySelector<HTMLElement>(".lc-foot") as HTMLElement;
  const footButtons = () => [...foot().querySelectorAll("button")].map((b) => b.textContent);
  const group = (id: string) => [...root.querySelectorAll<HTMLElement>(`.lc-grid[data-group="${id}"] .lc-row`)].map((r) => r.dataset.app);

  it("shows each app once: All apps leaves out the pinned ones, and search still finds them", async () => {
    expect(group("pinned")).toEqual(["c"]);
    expect(group("all")).toEqual(["a", "b", "d"]);
    act(() => { field().value = "gam"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(group("results")).toEqual(["c"]);
  });

  it("names the app count in the field, and counts only while searching", () => {
    expect(field().placeholder).toBe("Search 4 apps");
    expect(field().getAttribute("aria-label")).toBe("Search apps");
    expect(root.querySelector(".lc-count")).toBeNull();
    expect(root.textContent).not.toContain("installed");
    act(() => { field().value = "a"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".lc-count")?.textContent).toMatch(/^\d+ of 4$/);
  });

  it("keeps Library, Manage apps and More… in the footer, and More… shows every tip in place", () => {
    expect(footButtons()).toEqual(["Library", "Manage apps", MORE_LABEL]);
    expect(foot().textContent).not.toContain("move");
    click([...foot().querySelectorAll("button")].find((b) => b.textContent === MORE_LABEL));
    for (const tip of ["move", "open", "open by number", "open as…", "Drag a tile to arrange it", "close"]) expect(foot().textContent).toContain(tip);
    expect(footButtons()).toEqual(["Library", "Manage apps"]);
    expect(document.activeElement).toBe(field());
  });

  it("Manage apps opens the Library on the apps installed here", () => {
    click([...foot().querySelectorAll("button")].find((b) => b.textContent === "Manage apps"));
    expect(route.value).toBe("library/installed");
    expect(launcher.open.value).toBe(false);
  });
});

describe("an app button's menu", () => {
  const notes = app("dev.mini.notes", "Notes");
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); apps.value = [notes]; layout.value = emptyLayout(); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); apps.value = []; rowsOf.n = 0; });
  const open = () => act(() => { render(h(AppSurfaceMenu, { a: notes, x: 10, y: 10, onClose: () => {} }), root); });
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const names = () => items().map((m) => m.textContent ?? "");

  it("acts first, then its settings and where it appears, all shown while it fits", () => {
    rowsOf.n = 3;
    open();
    expect(names()).toEqual(["Open Notes", "Unpin from the sidebar", "Folders and spaces", "Settings and permissions", "Surface 1", "Surface 2", "Surface 3"]);
    expect(document.body.textContent).toContain("Where it appears");
  });

  it("past its budget, Where it appears waits behind More…, which shows every row in place", () => {
    rowsOf.n = 12;
    open();
    expect(items().length).toBeLessThanOrEqual(MENU_BUDGET);
    expect(names()).toEqual(["Open Notes", "Unpin from the sidebar", "Folders and spaces", "Settings and permissions", MORE_LABEL]);
    expect(document.body.textContent).not.toContain("Where it appears");
    click(items().find((m) => m.textContent === MORE_LABEL));
    expect(names()).toEqual(["Open Notes", "Unpin from the sidebar", "Folders and spaces", "Settings and permissions", ...Array.from({ length: 12 }, (_, i) => `Surface ${i + 1}`)]);
    expect(document.body.textContent).toContain("Where it appears");
    expect(document.activeElement?.textContent).toBe("Surface 1");
  });
});
