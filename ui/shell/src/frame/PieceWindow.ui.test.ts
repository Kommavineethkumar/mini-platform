// @vitest-environment happy-dom
// The window of a live piece and the sidebar's section (labs.pieces; docs/design/live-pieces.md): what the shell draws around the
// Browser's view, and when that view is not there at all.
import { act } from "preact/test-utils";
import { h, render, type ComponentChild } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ desktop: [] as unknown[], forwarded: [] as unknown[], closed: 0 }));
vi.mock("./AppFrame", async () => {
  const { h } = await import("preact");
  return { AppFrame: (p: { item: { id: string }; hidden?: boolean }) => h("iframe", { title: "view", "data-item": p.item.id, "data-hidden": p.hidden ? "" : undefined }) };
});
vi.mock("./FrameOverlays", () => ({ Overlays: () => null }));
vi.mock("../state/labs", () => ({ wireLabs: () => {} }));
vi.mock("../state/audience", async () => { const { signal } = await import("@preact/signals"); return { lockedNow: signal(false), presenting: signal(false) }; });
vi.mock("../state/glanceSafeStore", async () => { const { signal } = await import("@preact/signals"); return { screenShared: signal(false) }; });
vi.mock("../state/popWindows", () => ({ isDesktop: () => true, desktopWindowId: () => "win_3", popFrameId: (_a: string, v: string, w: string) => `${v}@${w}`, postDesktop: (m: unknown) => { sent.desktop.push(m); }, setNativeTitle: () => {}, showMainWindow: () => {} }));
vi.mock("./sidebar/rows", async () => {
  const { h } = await import("preact");
  return { SectionHead: ({ title, count }: { title: string; count: number }) => h("button", { type: "button" }, `${title} ${count}`), useOpen: () => true };
});
vi.mock("../state/store", async () => {
  const { signal } = await import("@preact/signals");
  return {
    activeWorkspaceId: signal("w1"), appById: signal(new Map([["dev.mini.browser", { id: "dev.mini.browser", enabled: true }]])), titles: signal({ "pieces@win_3": { title: "Search" } }), popParamsOverride: signal(null),
    popFrameHandoff: () => undefined, isRuntimeWindow: true, openView: () => {}, forwardOpen: (r: unknown) => { sent.forwarded.push(r); }, closeRuntimeWindow: () => { sent.closed++; },
  };
});
import { labPieces, labsKnown } from "../state/labSignals";
import { lockedNow as lockedRead } from "../state/audience";
import { setSidePieces } from "../state/pieces";
import { markReady, registerFrame } from "./bridge";
import { PieceWindow } from "./PieceWindow";
import { SidebarPieces } from "./sidebar/Pieces";

const lockedNow = lockedRead as unknown as { value: boolean };
let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); labPieces.value = true; labsKnown.value = true; lockedNow.value = false; sent.desktop.length = sent.forwarded.length = sent.closed = 0; });
afterEach(() => { act(() => render(null, root)); root.remove(); labPieces.value = false; setSidePieces("w1", { count: 0 }); });
const show = (el: ComponentChild) => { act(() => render(el, root)); };
const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

it("names the piece, follows its height, opens its page in the main window and closes", () => {
  show(h(PieceWindow, {}));
  expect(root.querySelector(".pw-name")!.textContent).toBe("Search");
  const got: unknown[] = [], win = { postMessage: (m: unknown) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId: "pieces@win_3", appId: "dev.mini.browser", win, hostOrigin: "http://h", handler: () => {} });
  markReady(r.ctx);
  const say = (m: object) => { const e = new Event("message"); Object.assign(e, { data: { mini: 1, type: "pieces", ...m }, source: win, origin: "null" }); act(() => { window.dispatchEvent(e); }); };
  say({ height: 459 });
  expect(sent.desktop).toContainEqual({ type: "window", op: "fit", h: 483 });
  act(() => button("Open its page").click()); act(() => button("Put in the sidebar").click());
  expect(got.filter((m) => (m as { name?: string }).name === "pieces.do").map((m) => (m as { args: unknown }).args)).toEqual([{ do: "open" }, { do: "side" }]);
  say({ open: { url: "https://search.example/?q=a" } });
  expect(sent.forwarded).toEqual([{ appId: "dev.mini.browser", viewId: "main", params: { url: "https://search.example/?q=a", historyProfile: null } }]);
  say({ close: true });
  expect(sent.closed).toBe(1);
  r.unregister();
});
it("opens no page while the switch is off, and none in sight while Mini is locked", () => {
  lockedNow.value = true; show(h(PieceWindow, {}));
  expect(root.querySelector("iframe")!.hasAttribute("data-hidden")).toBe(true);
  act(() => { labPieces.value = false; });
  expect(root.querySelector("iframe")).toBeNull();
  expect(root.textContent).toContain("off in Settings › Advanced › Labs");
});
it("has a sidebar section only when the switch is on and there is a piece", () => {
  show(h(SidebarPieces, {}));
  expect(root.innerHTML).toBe("");
  act(() => setSidePieces("w1", { count: 1, height: 90 }));
  expect(root.textContent).toContain("Pieces 1");
  expect(root.querySelector<HTMLElement>(".sp-frame")!.style.height).toBe("90px");
  act(() => { lockedNow.value = true; });
  expect(root.querySelector("iframe")!.hasAttribute("data-hidden")).toBe(true);
  act(() => { labPieces.value = false; });
  expect(root.innerHTML).toBe("");
});
