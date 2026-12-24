// @vitest-environment happy-dom
// A pane an app asked to arrive with the light (glowOpen.ts), in the stage itself: once, for the pane that is new, and
// gone with it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { Panes } from "./Panes";
import { apps, closeView, focusedId, layout, openView, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { resetGlowOpen } from "../state/glowOpen";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const CANVAS = "dev.mini.canvas";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const AGENT = { id: "i-agent", appId: "dev.mini.agent", viewId: "main", slot: "pane" } as const;
let root: HTMLElement;
const lights = () => root.querySelectorAll("canvas.glow-open").length;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  // The layout two columns side by side would have: happy-dom measures nothing.
  const at = (el: HTMLElement) => (el.matches(".pane[data-pos=last], .slot-empty") ? { x: 401, w: 799 } : el.matches(".pane") ? { x: 0, w: 400 } : { x: 0, w: 1200 });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return at(this).x; });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return at(this).w; });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  resetGlowOpen();
  applyMotion("full");
  winW.value = 1400; layoutMode.value = "shell";
  apps.value = [app("dev.mini.agent", "Agent"), app(CANVAS, "Canvas")];
  layout.value = { mode: 2, items: [AGENT] };
  focusedId.value = AGENT.id;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Panes, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); layout.value = { mode: 1, items: [] }; apps.value = []; applyMotion("system"); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const open = (arrive?: "glow") => { let id: string | null = null; act(() => { id = openView({ appId: CANVAS, viewId: "main", slot: "pane", ...(arrive ? { arrive } : {}) }); }); return id as string | null; };

it("plays for the new pane, settles it as well, and goes when the pane closes", () => {
  const id = open("glow");
  expect(lights()).toBe(1);
  // Nobody has touched this window: the pane still settles, because its app asked for a visible arrival.
  expect(root.querySelector<HTMLElement>(`[data-pane="${id}"]`)?.style.transform).toBe("translate(0px, 0px)");
  act(() => closeView(id ?? ""));
  expect(lights()).toBe(0);
});

it("plays nothing for an ordinary open, for a view already on the stage, or when the stage is drawn again", () => {
  open();
  expect(lights()).toBe(0);
  open("glow");
  expect(lights()).toBe(0);
  act(() => render(null, root));
  act(() => render(h(Panes, {}), root));
  expect(lights()).toBe(0);
});
