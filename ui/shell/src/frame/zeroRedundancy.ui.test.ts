// @vitest-environment happy-dom
// The zero-redundancy frame: a view is named once. Alone on screen, the top band names it and carries its controls, its
// pane draws no header and fills the stage flush; with several views on screen, or in a window too narrow for a band
// title, panes keep their headers and their corners.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { recordCollabStatus, resetCollab } from "../state/collabScope";
import { BAND_TITLE_HIDDEN_AT, apps, contexts, layout, sidebarCollapsed, soloPane, titles, winW } from "../state/store";
import { resetMomentsForTest } from "../state/moments";
import { emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";
import { frameRadius } from "./layer/geometry";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const term: ViewItem = { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "pane" };
const notes: ViewItem = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" };

let root: HTMLElement;
const show = (l: ShellLayout) => act(() => { layout.value = l; });
const pane = (id: string) => root.querySelector<HTMLElement>(`[data-pane="${id}"]`)!;
/** Every header on screen: the band's breadcrumb and the panes' own. */
const headers = () => [...root.querySelectorAll<HTMLElement>(".topband .phead, .panes .phead")];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app(term.appId, "Terminal"), app(notes.appId, "Notes")];
  winW.value = 1400; sidebarCollapsed.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  // The frame starts it: its wait would end after the page of this test is gone.
  resetMomentsForTest();
  act(() => render(null, root)); root.remove();
  layout.value = emptyLayout(); titles.value = {}; apps.value = [];
  resetCollab(); contexts.value = null;
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

it("names a live editable workspace once and keeps the access dialog and exceptional states", () => {
  const report = { room: "main", status: "live" as const, readOnly: false, peers: [] };
  act(() => {
    contexts.value = {
      active: { account: "account", org: "org", workspace: "ws" }, local: [],
      accounts: [{ id: "account", portalUrl: "https://portal.example", user: { id: "me", name: "Asha", email: "asha@example.com" },
        orgs: [{ id: "org", name: "Team", role: "member", workspaces: [{ id: "ws", name: "Studio", role: "member", projects: [] }] }] }],
    };
    layout.value = { mode: 1, items: [notes] };
    recordCollabStatus(notes.id, report);
  });
  const pill = () => root.querySelector<HTMLButtonElement>(".tb-collab button");
  expect(root.querySelector(".sidebar .ctx-btn")?.textContent).toContain("Studio");
  expect(pill()?.dataset.compact).toBe("true");
  expect(pill()?.getAttribute("aria-label")).toContain("Studio, you can edit as member");
  act(() => { sidebarCollapsed.value = true; });
  expect(pill()?.dataset.compact).toBeUndefined();
  expect(pill()?.textContent).toBe("Studio");
  act(() => { sidebarCollapsed.value = false; recordCollabStatus(notes.id, { ...report, status: "offline" }); });
  expect(pill()?.textContent).toContain("Offline");
  expect(pill()?.dataset.compact).toBeUndefined();
  act(() => recordCollabStatus(notes.id, { ...report, readOnly: true }));
  expect(pill()?.textContent).toContain("View only");
  expect(pill()?.getAttribute("aria-label")).toContain("view only as member");
  act(() => pill()?.click());
  expect(document.querySelector(".collab-pop")?.textContent).toContain("can't edit shared items");
});

it("names a lone view once, in the band, and gives the band its controls", () => {
  show({ mode: 1, items: [term] });
  act(() => { titles.value = { t1: { title: "Session" } }; });
  expect(soloPane.value?.id).toBe("t1");

  const crumb = root.querySelector<HTMLElement>(".topband .tb-title.solo .phead.tb-crumb")!;
  expect(crumb.textContent).toBe("Terminal/Session");
  expect(headers()).toEqual([crumb]);
  expect(root.querySelector(".tb-title .a")).toBeNull();

  // The pane has no header of its own, and still says what it is to a screen reader.
  expect(pane("t1").hasAttribute("data-bare")).toBe(true);
  expect(pane("t1").querySelector(".phead")).toBeNull();
  expect(pane("t1").getAttribute("aria-label")).toBe("Terminal · Session");

  // The view's controls moved to the band with its name: the breadcrumb is the name alone, and its menu (the title ▾) sits
  // right after it on the left, before the band's drag space, so the right side keeps one ⋯.
  expect(crumb.querySelector("button")).toBeNull();
  const actions = root.querySelector<HTMLElement>(".topband .tb-view")!;
  // Simple first: the band shows View options alone; Open in new window is in that menu.
  expect(root.querySelectorAll('.topband [aria-label="Open in new window"]')).toHaveLength(0);
  expect(root.querySelectorAll('.topband [aria-label="View options"]')).toHaveLength(1);
  expect(crumb.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(actions.compareDocumentPosition(root.querySelector(".topband .window-drag-space")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(root.querySelector(".topband .tb-right .tb-view")).toBeNull();
  act(() => actions.querySelector<HTMLButtonElement>('[aria-label="View options"]')!.click());
  const menu = document.querySelector('[role="menu"][aria-label="View options"]')!;
  expect(menu.textContent).toContain("Open beside");
  expect(menu.textContent).toContain("Close view");
  expect(menu.textContent).toContain("Open in new window");
});

it("keeps a lone view movable: its band breadcrumb is the drag handle its missing pane header was", () => {
  const postMessage = vi.fn();
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage });
  // happy-dom has no hit testing: nothing is under the pointer unless a step says so.
  let under: Element[] = [];
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => under });
  show({ mode: 1, items: [term] });
  const crumb = () => root.querySelector<HTMLElement>(".topband .tb-crumb")!;
  const ptr = (type: string, x: number, y: number, target: EventTarget = crumb()) =>
    act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y })); });

  // A press on the breadcrumb is a move, not a window drag.
  act(() => { crumb().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); });
  expect(postMessage).not.toHaveBeenCalled();

  // Lift past the threshold: the pane follows the pointer and the drop zones appear; Escape puts it back.
  ptr("pointerdown", 100, 20);
  ptr("pointermove", 102, 21);
  expect(pane("t1").classList.contains("lifting")).toBe(false);
  ptr("pointermove", 160, 300);
  expect(pane("t1").classList.contains("lifting")).toBe(true);
  expect(root.querySelector('.panes [data-drop="dock"]')).not.toBeNull();
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(pane("t1").classList.contains("lifting")).toBe(false);
  expect(layout.value.items[0].slot).toBe("pane");

  // Dropped on the dock zone, the view moves there (and is no longer the solo view named by the band).
  ptr("pointerdown", 100, 20);
  ptr("pointermove", 160, 300);
  const zone = root.querySelector<HTMLElement>('.panes [data-drop="dock"]')!;
  under = [zone];
  ptr("pointermove", 170, 320);
  ptr("pointerup", 170, 320);
  expect(layout.value.items.find((i) => i.id === "t1")!.slot).toBe("dock");
  expect(soloPane.value).toBeNull();
});

it("keeps the continuous shell plane and rounded pane corners for both lone and split views", () => {
  const shell = () => root.querySelector<HTMLElement>(".shell")!;
  show({ mode: 1, items: [term] });
  expect(shell().classList.contains("solo-pane")).toBe(true);
  expect(frameRadius({ radius: "14px", bare: true })).toBe("14px");
  expect(frameRadius({ radius: "14px", bare: false })).toBe("0 0 14px 14px");
  expect(frameRadius(null)).toBe("0");

  show({ mode: 2, items: [term, notes] });
  expect(shell().classList.contains("solo-pane")).toBe(false);
  expect(root.querySelector(".topband .tb-view")).toBeNull();

  expect(shell().hasAttribute("data-tint")).toBe(true);

  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf8");
  const nativeCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native.css"), "utf8");
  expect(css).not.toMatch(/\.shell\.solo-pane \.topband/);
  expect(css).not.toMatch(/\.shell\.solo-pane \.pane/);
  expect(css).toMatch(/\.panes:not\(\[data-cols="1"\]\), \.panes\[data-dock\]\s*\{\s*background:\s*transparent/);
  expect(css).toMatch(/\.shell\[data-tint="green"\]/);
  expect(nativeCss).not.toMatch(/html\.mini-vibrant \.topband/);
  expect(nativeCss).toMatch(/--shell-vibrant-base:\s*color-mix\(in srgb, var\(--side\) var\(--vibrant-floor, 0%\), transparent\)/);
  expect(nativeCss).toMatch(/calc\(100% - var\(--sidebar-transparency\)\)/);
  expect(nativeCss).not.toContain("* 0.34");
  expect(css).toMatch(/\.kind-chip\s*\{[^}]*gap:\s*var\(--sp-15\)/);
});

it("gives each pane its header back when a second view is on screen", () => {
  show({ mode: 2, items: [term, notes] });
  expect(soloPane.value).toBeNull();
  expect(root.querySelector(".tb-title.solo")).toBeNull();
  expect(headers().map((e) => e.textContent)).toEqual(expect.arrayContaining(["Terminal", "Notes"]));
  expect(headers()).toHaveLength(2);
  for (const id of ["t1", "n1"]) {
    expect(pane(id).hasAttribute("data-bare")).toBe(false);
    expect(pane(id).querySelector(".phead")).not.toBeNull();
  }
  // The full sidebar already shows the workspace, so the band repeats nothing.
  expect(root.querySelector(".topband .tb-title")).toBeNull();

  // A dock under a single column is a second view too.
  show({ mode: 1, items: [term, { ...notes, slot: "dock" }] });
  expect(soloPane.value).toBeNull();
  expect(headers()).toHaveLength(2);

  // Back to one view: the band takes the name again.
  show({ mode: 1, items: [term] });
  expect(headers()).toHaveLength(1);
  expect(pane("t1").hasAttribute("data-bare")).toBe(true);
});

it("counts the columns shown, not the columns open", () => {
  // Two views open in single-column mode: only the first is on screen, so the band names it.
  show({ mode: 1, items: [term, notes] });
  expect(soloPane.value?.id).toBe("t1");
  expect(headers()).toHaveLength(1);
  expect(pane("t1").hasAttribute("data-bare")).toBe(true);
});

it("keeps the pane header where the band has no room for a title", () => {
  show({ mode: 1, items: [term] });
  act(() => { winW.value = BAND_TITLE_HIDDEN_AT; });
  expect(soloPane.value).toBeNull();
  expect(root.querySelector(".tb-title.solo")).toBeNull();
  expect(pane("t1").hasAttribute("data-bare")).toBe(false);
  expect(pane("t1").querySelector(".phead")!.textContent).toBe("Terminal");

  act(() => { winW.value = BAND_TITLE_HIDDEN_AT + 1; });
  expect(soloPane.value?.id).toBe("t1");
  expect(pane("t1").querySelector(".phead")).toBeNull();
});

it("hides the band title in CSS at the same width the store stops using it", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf8");
  expect(css).toMatch(new RegExp(`@media \\(max-width: ${BAND_TITLE_HIDDEN_AT}px\\)\\s*\\{\\s*\\.tb-title\\s*\\{\\s*display:\\s*none`));
});

it("names the product only while nothing is open", () => {
  expect(soloPane.value).toBeNull();
  expect(root.querySelector(".topband .tb-title .a")!.textContent).toBe("Mini");
  show({ mode: 1, items: [term] });
  // The band's title region now holds the view's name alone (the island's own idle label is not a title).
  expect(root.querySelector(".topband .tb-title .a")).toBeNull();
  expect(root.querySelector(".topband .tb-title")!.textContent).toBe("Terminal");
});

it("opens a lone view's options from the keyboard in the band", () => {
  show({ mode: 1, items: [term] });
  const ev = new KeyboardEvent("keydown", { code: "KeyA", key: "a", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
  // happy-dom reads Ctrl+Alt as AltGr; a keyboard without AltGr does not.
  Object.defineProperty(ev, "getModifierState", { value: () => false });
  act(() => { window.dispatchEvent(ev); });
  expect(document.querySelector('[role="menu"][aria-label="View options"]')).not.toBeNull();
});

it("names the project you are in, and the workspace it is in", () => {
  const at = (project?: string) => act(() => {
    contexts.value = {
      active: { account: "account", org: "org", workspace: "ws", ...(project ? { project } : {}) }, local: [],
      accounts: [{ id: "account", portalUrl: "https://portal.example", user: { id: "me", name: "Asha", email: "asha@example.com" },
        orgs: [{ id: "org", name: "Team", role: "member", workspaces: [{ id: "ws", name: "Studio", role: "member", projects: [{ id: "p", name: "Website" }] }] }] }],
    } as never;
  });
  const place = () => root.querySelector<HTMLElement>(".sidebar .ctx-btn");
  at("p");
  expect(place()?.querySelector(".t")?.textContent).toBe("Website");
  expect(place()?.querySelector(".ctx-in")?.textContent).toBe("Studio");
  expect(place()?.getAttribute("aria-label")).toBe("Project: Website in Studio. Switch workspace");
  at();
  expect(place()?.textContent).toBe("Studio");
  expect(place()?.getAttribute("aria-label")).toBe("Workspace: Studio. Switch workspace");
});
