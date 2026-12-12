// @vitest-environment happy-dom
// The Themes page is a full-window desk over the shell: every piece of chrome behind it (the sidebar and band, and whatever a theme frame draws
// around the stage: rail, strip, ruler, dial, bar) is inert so Tab and screen readers cannot reach what the desk hides; the stage, the frame
// layer and the toasts are not, and everything is reachable again once the desk closes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { layout } from "../state/store";
import { emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";
import { must } from "../testSupport";

vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const themes: ViewItem = { id: "t1", appId: "core", viewId: "themes", slot: "pane" };
const withItems = (...items: ViewItem[]): ShellLayout => ({ ...emptyLayout(), items });
let root: HTMLElement;
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root)); });
afterEach(() => { act(() => render(null, root)); root.remove(); layout.value = emptyLayout(); document.querySelectorAll("#mini-overlay-root").forEach((n) => { n.remove(); }); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("makes every frame's chrome inert while Themes is open, and not the stage, frame layer or toasts", async () => {
  const shell = must(root.querySelector<HTMLElement>(".shell"));
  // A frame's own chrome: not in any list, and one that mounts after the page opened.
  const rail = document.createElement("nav"); rail.className = "x-rail"; rail.innerHTML = "<button>Notes</button>"; shell.appendChild(rail);
  expect(rail.hasAttribute("inert")).toBe(false);
  act(() => { layout.value = withItems(themes); });
  expect(shell.classList.contains("is-covered")).toBe(true);
  expect(rail.hasAttribute("inert")).toBe(true);
  const late = document.createElement("header"); late.className = "x-strip"; shell.appendChild(late);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(late.hasAttribute("inert")).toBe(true);
  expect(must(shell.querySelector(":scope > .topband")).hasAttribute("inert")).toBe(true);
  for (const keep of [".main", ".frame-layer", ".toasts"]) { const el = shell.querySelector(`:scope > ${keep}`); if (el) expect(el.hasAttribute("inert"), keep).toBe(false); }
  act(() => { layout.value = emptyLayout(); });
  expect(shell.classList.contains("is-covered")).toBe(false);
  expect(shell.querySelectorAll("[inert]").length).toBe(0);
});

it("leaves alone what a frame made inert itself: a closed drawer stays out of reach before, under and after the page", () => {
  const shell = must(root.querySelector<HTMLElement>(".shell"));
  const drawer = document.createElement("aside"); drawer.className = "x-drawer"; drawer.setAttribute("inert", ""); drawer.innerHTML = "<button>Account</button>"; shell.appendChild(drawer);
  const rail = document.createElement("nav"); rail.className = "x-rail"; shell.appendChild(rail);
  // Any change of layout runs the cover's rule; with no page over the shell it must take nothing away.
  act(() => { layout.value = withItems({ id: "n1", appId: "core", viewId: "library", slot: "pane" }); });
  expect(drawer.hasAttribute("inert")).toBe(true);
  act(() => { layout.value = withItems(themes); });
  expect(drawer.hasAttribute("inert")).toBe(true);
  expect(rail.hasAttribute("inert")).toBe(true);
  act(() => { layout.value = emptyLayout(); });
  expect(drawer.hasAttribute("inert")).toBe(true);
  expect(rail.hasAttribute("inert")).toBe(false);
});
