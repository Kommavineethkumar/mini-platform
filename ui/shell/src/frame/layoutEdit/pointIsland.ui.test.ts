// @vitest-environment happy-dom
// "Change it by pointing" at the island in the top bar (round forty-seven): the Island app draws the island in the top bar's middle,
// not in a pane, so pointing there used to reach only the shell's own rows. While the Island app draws it, the top bar's middle now
// holds that app's frame the way a pane's body holds its app's: the pointer over it asks the frame what is there, Tab steps into its
// named parts, ⌘, forwarded from the frame opens the named part, and the panel lists the Island's own rows (Entries shown, Voice
// button) in its own words, opening Library › Island on a press. While the shell's own island (or Voice, or the Pointer tail) shows
// instead, the frame is hidden and nothing is asked. With `labs.pointlive` on, the Voice button switch changes in place, with Undo;
// Entries shown, a number, only opens its row. Nothing changes from pointing alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { markReady, registerFrame, type FrameCtx } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { pointPhase, pointTarget, resetPointForTests, startPointing } from "./point";
import { frameItemOf, framePart, heldFramePart, pointStops, resetPointFrameForTests } from "./pointFrame";
import { pointGestureClock, resetPointGestureForTests, settingsKeyFromFrame } from "./pointGesture";
import { resetPointAppControlsForTests } from "./pointAppControls";
import { ISLAND_ITEM_ID } from "../voice/hostState";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: {
      ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})),
      settings: vi.fn(async () => ({ maxVisible: 3, voiceButton: true })), saveSettings: vi.fn(async (_id: string, v: Record<string, unknown>) => ({ maxVisible: 3, ...v })),
    },
  };
});

const ISLAND = "dev.mini.island";
const PILL = { id: "pill", label: "Activity pill", section: "settings", row: "maxVisible", rows: ["voiceButton"], rect: { x: 10, y: 4, w: 180, h: 28 } };
const VOICE = { id: "voice-button", label: "Voice button", section: "settings", row: "voiceButton", rect: { x: 160, y: 8, w: 24, h: 20 } };
type Posted = { type: string; [k: string]: unknown };
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const layer = () => must(q<HTMLElement>(".pt"));
const pointerAt = (type: string, x: number, y: number) => act(() => { layer().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
const key = (k: string, shift = false) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true })); });
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let centre: HTMLElement;
let host: HTMLElement;
let win: { postMessage: ReturnType<typeof vi.fn> };
let ctx: FrameCtx;
const sent = () => win.postMessage.mock.calls.map(([m]) => m as Posted);
const say = (data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [{
    id: ISLAND, enabled: true, manifest: {
      name: "Island", views: [], settings: [
        { key: "maxVisible", type: "number", title: "Entries shown", description: "How many activities the island shows at once (1 to 5). The rest sit behind +n.", default: 3 },
        { key: "voiceButton", type: "boolean", title: "Voice button", description: "Show a Voice button next to the island when Voice is installed.", default: true },
      ],
    },
  } as never];
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  // The top bar, its middle at (500, 0), 200 by 36, and the Island app's frame over it (IslandHost's `.vi-host`).
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = `<div class="topband" data-mini-region="shell.topband" data-mini-region-label="Top bar">
      <div class="tb-center" data-mini-region="shell.topband.centre" data-mini-region-label="Island"></div>
    </div>
    <div class="vi-host" role="region" aria-label="Island"><iframe data-item="${ISLAND_ITEM_ID}"></iframe></div>`;
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.topband"]')), 0, 0, 1200, 40);
  centre = must(q<HTMLElement>('[data-mini-region="shell.topband.centre"]'));
  box(centre, 500, 0, 200, 36);
  box(must(q("iframe")), 500, 0, 200, 36);
  host = must(q<HTMLElement>(".vi-host"));
  win = { postMessage: vi.fn() };
  const r = registerFrame({ itemId: ISLAND_ITEM_ID, appId: ISLAND, win: win as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  ctx = r.ctx;
  regs.push(r);
  labPoint.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  resetPointGestureForTests();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

async function pointing() {
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  await flush();
}
/** Point at (x, y) over the island and have the frame answer with `part`. */
function pointAt(x: number, y: number, part: Record<string, unknown> | null) {
  pointerAt("pointermove", x, y);
  const ask = must(sent().filter((m) => m.type === "point.at").at(-1));
  say({ type: "point.part", seq: ask.seq, part });
  return ask;
}

describe("the top bar's middle holds the Island's frame", () => {
  it("while the Island app draws the island, and not while the shell hides that frame", () => {
    expect(frameItemOf(centre)).toBe(ISLAND_ITEM_ID);
    expect(frameItemOf(must(q('[data-mini-region="shell.topband"]')))).toBeUndefined();
    expect(frameItemOf(null)).toBeUndefined();
    // The shell's own island, Voice's or the Pointer tail shows instead: the frame is hidden from people and the keyboard.
    host.setAttribute("aria-hidden", "true");
    expect(frameItemOf(centre)).toBeUndefined();
    host.removeAttribute("aria-hidden");
    host.setAttribute("inert", "");
    expect(frameItemOf(centre)).toBeUndefined();
    host.removeAttribute("inert");
    // No Island app (its frame is not drawn): the middle is the shell's alone.
    must(q("iframe")).remove();
    expect(frameItemOf(centre)).toBeUndefined();
  });
});

describe("pointing at the island", () => {
  it("asks the Island's frame in its own coordinates and names its part, and the panel lists the Island's own rows", async () => {
    await pointing();
    const ask = pointAt(540, 20, PILL);
    expect(ask).toMatchObject({ x: 40, y: 20 });
    expect(pointTarget.value).toBe(centre);
    expect(q(".pt-tag")?.textContent).toContain("Activity pill · Island");
    expect(q(".pt-tag")?.textContent).toContain("Island settings");
    // Placed over the frame: (500 + 10, 0 + 4), 180 by 28.
    expect(q<HTMLElement>(".pt-box")?.style.left).toBe("510px");
    expect(q<HTMLElement>(".pt-box")?.style.width).toBe("180px");

    pointerAt("pointerdown", 540, 20);
    expect(pointPhase.value).toBe("open");
    await flush();
    const p = must(panel());
    expect(p.getAttribute("data-point-app")).toBe(ISLAND);
    expect(panelName()).toBe("Activity pill settings");
    expect([...p.querySelectorAll("[data-point-setting]")].map((e) => e.getAttribute("data-point-setting"))).toEqual(["maxVisible", "voiceButton"]);
    expect(p.textContent).toContain("Entries shown");
    expect(p.textContent).toContain("The rest sit behind +n.");
    // With in-place changes off, every row is a link: nothing was read, saved or opened by pointing and opening the panel.
    expect(p.querySelector('[role="switch"]')).toBeNull();
    expect(api.settings).not.toHaveBeenCalled();
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(route.value).toBe("");
    act(() => { must(p.querySelector<HTMLButtonElement>('[data-point-setting="maxVisible"]')).click(); });
    expect(route.value).toBe(`library/app/${ISLAND}`);
    expect(pointPhase.value).toBe("off");
    expect(sent().at(-1)).toEqual({ mini: 1, type: "point.end" });
  });

  it("with nothing named under the pointer, the middle is the shell's island part with its own rows", async () => {
    await pointing();
    pointAt(690, 30, null);
    expect(q(".pt-tag")?.textContent).toContain("Island");
    expect(q(".pt-tag")?.textContent).not.toContain("·");
    pointerAt("pointerdown", 690, 30);
    await flush();
    expect(must(panel()).hasAttribute("data-point-app")).toBe(false);
    expect(must(panel()).textContent).toContain("Live activity in the top bar");
  });

  it("while the shell hides the Island's frame, nothing is asked and the shell's rows open", async () => {
    host.setAttribute("aria-hidden", "true");
    await pointing();
    pointerAt("pointermove", 540, 20);
    expect(sent().filter((m) => m.type === "point.at" || m.type === "point.list")).toEqual([]);
    expect(pointTarget.value).toBe(centre);
    pointerAt("pointerdown", 540, 20);
    await flush();
    expect(must(panel()).hasAttribute("data-point-app")).toBe(false);
    expect(heldFramePart.value).toBeNull();
  });

  it("Tab steps from the island into its named parts and back out", async () => {
    await pointing();
    const ask = must(sent().filter((m) => m.type === "point.list").at(-1));
    say({ type: "point.parts", seq: ask.seq, parts: [VOICE, PILL] });
    expect(pointStops([centre]).map((s) => s.fp?.part.id ?? "island")).toEqual(["island", "pill", "voice-button"]);
    // The top bar, then its middle, then the pill and the Voice button inside it.
    key("Tab");
    key("Tab");
    expect(pointTarget.value).toBe(centre);
    expect(framePart.value).toBeNull();
    key("Tab");
    expect(q(".pt-tag")?.textContent).toContain("Activity pill · Island");
    key("Tab");
    expect(q(".pt-tag")?.textContent).toContain("Voice button · Island");
    key("Enter");
    await flush();
    expect(panelName()).toBe("Voice button settings");
    expect(route.value).toBe("");
  });

  it("⌘, forwarded from the Island's frame opens the named part under its pointer at once", async () => {
    pointGestureClock.now = () => 10_000_000;
    let did = "";
    act(() => { did = settingsKeyFromFrame(ctx, { here: true, part: VOICE as never }); render(h(PointOverlay, {}), root); });
    await flush();
    expect(did).toBe("part");
    expect(panelName()).toBe("Voice button settings");
    expect(route.value).toBe("");
    // One Esc closes a gesture's panel and leaves pointing.
    key("Escape");
    expect(pointPhase.value).toBe("off");
  });
});

describe("changing the Voice button in place (labs.pointlive)", () => {
  it("is a switch saved through the Island's own settings, with Undo; Entries shown steps within 1 to 5", async () => {
    labPointLive.value = true;
    await pointing();
    pointAt(540, 20, PILL);
    pointerAt("pointerdown", 540, 20);
    await flush();
    await flush();
    const p = must(panel());
    const sw = must(p.querySelector<HTMLElement>('[data-point-setting="voiceButton"] [role="switch"]'));
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(p.querySelector('[data-point-setting="maxVisible"]')?.tagName).toBe("DIV");
    expect(p.querySelector<HTMLInputElement>('[data-point-setting="maxVisible"] .pt-num-v')?.value).toBe("3");
    expect(api.saveSettings).not.toHaveBeenCalled();
    await act(async () => { sw.click(); });
    await flush();
    expect(api.saveSettings).toHaveBeenLastCalledWith(ISLAND, { voiceButton: false });
    const undo = must([...p.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo"));
    expect(undo.getAttribute("aria-label")).toBe("Undo Voice button");
    vi.mocked(api.settings).mockResolvedValueOnce({ maxVisible: 3, voiceButton: false });
    await act(async () => { undo.click(); });
    await flush();
    expect(api.saveSettings).toHaveBeenLastCalledWith(ISLAND, { voiceButton: true });
    expect(route.value).toBe("");
  });
});
