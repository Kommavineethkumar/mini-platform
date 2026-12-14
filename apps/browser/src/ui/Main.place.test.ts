// Gravity (Labs), Pins as places from the Browser's own toolbar (design hub sidebar.html#places: "Pin this place" in the page's
// bar). With the switch on, the in-pane bar and the shell's band offer the page menu's first place step for the tab in front,
// and a press in either runs it through the same path as the page's menu (pagePlaceRun.ts), which has the Undo. Off: nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const posted: Record<string, unknown>[] = [];
vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
const press = vi.hoisted(() => vi.fn(async (_id: string, _action: string) => {}));
const loadPlace = vi.hoisted(() => vi.fn<() => Promise<void>>(async () => {}));
vi.mock("../pagePlaceRun", async (orig) => ({ ...(await orig<typeof import("../pagePlaceRun")>()), pagePlace: async () => {
  await loadPlace();
  return { press, undo: async () => false, pending: () => null };
} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { activeTab, boot, dispatch } from "../state";
import { gravityOn } from "../gravity";
import { toasts } from "../live";
import { PLACE_ITEM } from "../core/toolbar";
import { parseToolbarState } from "@mini/types/toolbar";
import type { UiHandlerCtx } from "@mini/sdk";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
type Handler = (input: unknown, ctx?: UiHandlerCtx) => unknown;
const handlers = new Map<string, Handler>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

beforeEach(async () => {
  posted.length = 0; handlers.clear(); press.mockClear(); loadPlace.mockReset().mockResolvedValue(undefined); toasts.value = []; gravityOn.value = false;
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: (input: never, ctx: UiHandlerCtx) => unknown) => { handlers.set(name, fn as Handler); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
  await act(async () => { await must(handlers.get("toolbar.commit"))({ text: "https://docs.example/bulk", row: null, alt: false, meta: false }); await new Promise((r) => setTimeout(r, 40)); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); gravityOn.value = false; document.body.innerHTML = ""; });

const pinButton = () => root.querySelector<HTMLButtonElement>('.br-bar button[aria-label^="Pin this place"], .br-bar button[aria-label^="Back to"], .br-bar button[aria-label="Move your spot here"]');
const lastItems = () => {
  // Read the way the shell reads it, so what is checked is what the band keeps.
  const m = posted.filter((p) => p.type === "toolbar.state" && p.state).at(-1);
  return (m ? parseToolbarState(m.state)?.items : undefined) ?? [];
};

it("shows no pin button and no band item while Gravity is off", async () => {
  expect(activeTab.value?.url).toContain("docs.example");
  expect(pinButton()).toBeNull();
  expect(lastItems().some((i) => i.id === PLACE_ITEM)).toBe(false);
});

it("with Gravity on, the bar offers Pin this place and a press runs the page menu's step", async () => {
  gravityOn.value = true; await settle();
  const b = pinButton();
  expect(b?.getAttribute("aria-label")).toBe("Pin this place");
  await act(async () => { b?.click(); await new Promise((r) => setTimeout(r, 20)); });
  expect(press).toHaveBeenCalledWith(must(activeTab.value).id, "pin");
});

it("the band gets the same item, and its press reaches the same step", async () => {
  gravityOn.value = true; await settle();
  expect(lastItems().find((i) => i.id === PLACE_ITEM)).toMatchObject({ title: "Pin this place" });
  await act(async () => { await must(handlers.get("toolbar.item"))({ id: PLACE_ITEM }); await new Promise((r) => setTimeout(r, 20)); });
  expect(press).toHaveBeenCalledWith(must(activeTab.value).id, "pin");
});

it.each(["in-pane toolbar", "top band"] as const)("does not pin a replacement document after loading the action from the %s", async surface => {
  gravityOn.value = true;
  await settle();
  const tabId = must(activeTab.peek()).id;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  loadPlace.mockReturnValueOnce(held);
  const pressPin = () => act(async () => {
    if (surface === "in-pane toolbar") must(pinButton()).click();
    else await must(handlers.get("toolbar.item"))({ id: PLACE_ITEM });
  });
  try {
    await pressPin();
    expect(loadPlace).toHaveBeenCalledTimes(1);
    expect(press).not.toHaveBeenCalled();
    await act(async () => { await dispatch({ type: "update", id: tabId, patch: { url: "https://other.example/new" } }); });
    expect(activeTab.peek()).toMatchObject({ id: tabId, url: "https://other.example/new" });
    await act(async () => { release(); await held; });
    expect(press).not.toHaveBeenCalled();
    expect(toasts.peek().at(-1)?.text).toContain("Try the place action again");

    await pressPin();
    expect(press).toHaveBeenCalledExactlyOnceWith(tabId, "pin");
  } finally { release(); }
});

it("a pinned page at its place: the button is drawn pressed and offers another place", async () => {
  gravityOn.value = true;
  const id = must(activeTab.value).id;
  await act(async () => { await dispatch({ type: "pin", id, pinned: true }); await new Promise((r) => setTimeout(r, 40)); });
  // Pinned with no spot read yet: the button keeps one.
  expect(pinButton()?.getAttribute("aria-label")).toBe("Pin this place");
  await act(async () => { await dispatch({ type: "placeSpot", id, spot: { x: 0, y: 1840, near: "Bulk request format", nearTop: 4, h: 6000, at: 4000 } }); await new Promise((r) => setTimeout(r, 40)); });
  const t = must(activeTab.value);
  expect(t.pinned).toBe(true);
  const items = lastItems().find((i) => i.id === PLACE_ITEM);
  expect(items?.active).toBe(true);
  expect(pinButton()?.getAttribute("aria-label")).toBe("Pin this place too");
  expect(pinButton()?.dataset.active).toBe("1");
  await act(async () => { pinButton()?.click(); await new Promise((r) => setTimeout(r, 20)); });
  expect(press).toHaveBeenCalledWith(t.id, "addPlace");
});

it("switched off with the band's item still drawn, a press does nothing", async () => {
  gravityOn.value = true; await settle();
  gravityOn.value = false; await settle();
  await act(async () => { await must(handlers.get("toolbar.item"))({ id: PLACE_ITEM }); await new Promise((r) => setTimeout(r, 20)); });
  expect(press).not.toHaveBeenCalled();
  expect(pinButton()).toBeNull();
});
