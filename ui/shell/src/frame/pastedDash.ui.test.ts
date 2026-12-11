// @vitest-environment happy-dom
// Copy as call, a pasted line shown on the Dashboard's pinned tiles (labs.copycall, pastedDash.ts, frontier.html#copy-as-call:
// "paste a line into Mini and it performs it with its Visible hands on the real controls"). The Dashboard draws its tiles in its
// own frame, so the shell asks that frame which pinned tile runs a pasted line's action (`calls.find`), names it in the confirm
// step, and rings it or moves the hand to it by telling the frame which mark to draw (`calls.mark`). The run is always the
// palette's, from the confirm step's own press; the Dashboard is never asked to run anything. The real shell bridge; the
// Dashboard's frame is a recorder that answers as apps/dashboard/src/ui/pastedTile.ts does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../state/store";
import { labBar, labCopyCall } from "../state/labs";
import { storedSettings } from "../state/topbarActions";
import { parseAppMessage } from "../state/bridgeMsg";
import { api } from "../api/client";
import { markReady, registerFrame } from "./bridge";
import { TopbarActions } from "./TopbarActions";
import { Palette } from "./Palette";
import { setShownCheck } from "./callTerminal";
import { PastedHandMount, findControl, pastedHand, showPastedHand } from "./PastedHand";
import { PERFORM_MS, PastedPerformMount, canPerform, pastedPerform, performPasted } from "./PastedPerform";
import { DASHBOARD, FIND_COMMAND, MARK_COMMAND, clearDash, dashFound, probeDash, readFound, runKey, wirePastedDash } from "./pastedDash";
import { controlSentence } from "./palette/pastedControl";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const APP = "dev.mini.deploy";
const ENV = { type: "object", properties: { env: { type: "string" } }, required: ["env"] };
const ACTIONS = [{ id: "deploy.run.v1", title: "Deploy", sideEffect: "external", handler: "worker", input: ENV }];
const HOST_ACTIONS = ACTIONS.map((a) => ({ ...a, appId: APP, appName: "Deploy" }));
const HOST = "http://127.0.0.1:7410";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

let root: HTMLElement;
const invoke = () => api.invoke as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const regs: (() => void)[] = [];
const staging = { appId: APP, actionId: "deploy.run.v1", title: "Deploy", input: { env: "staging" } };
const TILE = { found: true, tile: "t1", title: "Deploy staging", exact: true, rect: { x: 40, y: 30, w: 120, h: 32 } };

/** The Dashboard's frame on screen at (100, 50), 800 by 600: answers `calls.find` with `answer` and records every command. */
function dashboard(answer: unknown = TILE, itemId = "dash-1") {
  const got: { name: string; args: unknown }[] = [];
  const el = document.createElement("iframe");
  el.dataset.item = itemId;
  el.getBoundingClientRect = () => new DOMRect(100, 50, 800, 600);
  document.body.appendChild(el);
  const win = {
    postMessage: (m: Record<string, unknown>) => {
      if (m.type !== "command") return;
      got.push({ name: String(m.name), args: m.args });
      if (m.id) queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: answer }, source: win as unknown as MessageEventSource, origin: "null" })));
    },
  } as unknown as Window;
  const r = registerFrame({ itemId, appId: DASHBOARD, win, hostOrigin: HOST, handler: () => {} });
  regs.push(() => { r.unregister(); el.remove(); });
  markReady(r.ctx);
  /** The frame says where the marked tile is now (null: it went). */
  const say = (tile: string, rect: unknown) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "calls.tile", tile, rect }, source: win as unknown as MessageEventSource, origin: "null" }));
  return {
    el, say,
    asked: () => got.filter((c) => c.name === FIND_COMMAND).map((c) => c.args),
    marks: () => got.filter((c) => c.name === MARK_COMMAND).map((c) => c.args),
    all: () => got.map((c) => c.name),
  };
}

const app = (topbar?: unknown[]) => ({ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Deploy", views: [{ id: "main", title: "Deploy" }], actions: ACTIONS, ...(topbar ? { topbar: { actions: topbar } } : {}) } });
const DASH_APP = { id: DASHBOARD, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Dashboard", views: [{ id: "main", title: "Dashboard" }], actions: [] } };
const mount = (...extra: unknown[]) => act(() => { render(h("div", {}, h(TopbarActions, {}), ...(extra as never[]), h(PastedHandMount, {}), h(PastedPerformMount, {})), root); });
const ring = () => document.querySelector<HTMLElement>("[data-testid='pasted-hand']");
const handNote = () => document.querySelector<HTMLElement>("[data-testid='pasted-perform']");
const lastToast = () => toasts.value[toasts.value.length - 1]?.text;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400;
  apps.value = [app(), DASH_APP] as never;
  layout.value = { mode: 1, items: [{ id: "view", appId: APP, viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "view";
  labBar.value = false;
  labCopyCall.value = true;
  setShownCheck((el) => el.isConnected && !el.closest("[hidden]"));
  wirePastedDash();
  clearDash();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  regs.splice(0).forEach((u) => { u(); });
  pastedHand.value = null; pastedPerform.value = null;
  clearDash();
  labCopyCall.value = false; paletteOpen.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  setShownCheck(null);
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the Dashboard's answer is checked", () => {
  const frame = { width: 800, height: 600 };
  it("keeps a tile with a label and a box inside the frame, and cuts a long label", () => {
    expect(readFound(TILE, frame)).toEqual({ tile: "t1", title: "Deploy staging", exact: true, rect: TILE.rect });
    expect(readFound({ ...TILE, title: `  ${"x".repeat(200)} ` }, frame)?.title).toHaveLength(80);
  });
  it("drops anything else", () => {
    for (const bad of [null, "t1", { found: false }, { ...TILE, tile: "" }, { ...TILE, tile: "t".repeat(101) }, { ...TILE, title: "  " }, { ...TILE, exact: "yes" },
      { ...TILE, rect: null }, { ...TILE, rect: { x: 900, y: 10, w: 20, h: 20 } }, { ...TILE, rect: { x: 10, y: 10, w: 0, h: 20 } }, { ...TILE, rect: { x: Number.NaN, y: 0, w: 1, h: 1 } }]) {
      expect(readFound(bad, frame), JSON.stringify(bad)).toBeNull();
    }
  });
  it("the shell reads the frame's word on where the tile is, and nothing else", () => {
    const src = {};
    const parseMessage = (data: unknown) => parseAppMessage({ data, source: src, origin: "null" }, src, HOST);
    expect(parseMessage({ mini: 1, type: "calls.tile", tile: "t1", rect: { x: 1, y: 2, w: 3, h: 4 } })).toEqual({ type: "calls.tile", tile: "t1", rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(parseMessage({ mini: 1, type: "calls.tile", tile: "t1", rect: null })).toEqual({ type: "calls.tile", tile: "t1", rect: null });
    expect(parseMessage({ mini: 1, type: "calls.tile", tile: "t1", rect: { x: 1, y: 2, w: -3, h: 4 } })).toBeNull();
    expect(parseMessage({ mini: 1, type: "calls.tile", tile: "", rect: null })).toBeNull();
  });
  it("one key per call, whatever the order of its keys", () => {
    expect(runKey({ appId: "a", actionId: "b", input: { x: 1, y: { q: 2, p: 1 } } })).toBe(runKey({ appId: "a", actionId: "b", input: { y: { p: 1, q: 2 }, x: 1 } }));
  });
});

describe("finding the tile", () => {
  it("asks the Dashboard on screen and names its tile, in the window's place", async () => {
    const d = dashboard();
    mount(); await flush();
    await act(async () => { await probeDash(staging); });
    expect(d.asked()).toEqual([{ app: APP, action: "deploy.run.v1", input: { env: "staging" } }]);
    const f = must(findControl(staging), "control");
    expect(f.match).toMatchObject({ where: "dashboard", tile: "t1", title: "Deploy staging", exact: true });
    expect(controlSentence(f.match)).toBe("The Deploy staging tile on the Dashboard sends this same call.");
    const b = f.box();
    expect([b.left, b.top, b.width, b.height]).toEqual([140, 80, 120, 32]);
    expect(canPerform(staging)).toBe(true);
    // Another line is not this tile.
    expect(findControl({ ...staging, input: { env: "prod" } })).toBeNull();
    expect(d.all()).toEqual([FIND_COMMAND]); // asked, never told to run anything
  });

  it("asks nothing with the lab off, the Dashboard off or not on screen", async () => {
    const d = dashboard();
    labCopyCall.value = false;
    await act(async () => { await probeDash(staging); });
    labCopyCall.value = true;
    apps.value = [app(), { ...DASH_APP, enabled: false }] as never;
    await act(async () => { await probeDash(staging); });
    apps.value = [app(), DASH_APP] as never;
    d.el.hidden = true;
    await act(async () => { await probeDash(staging); });
    expect(d.asked()).toEqual([]);
    expect(dashFound.value).toBeNull();
    expect(findControl(staging)).toBeNull();
  });

  it("a tile that runs the action with its own values is named, and gets no hand", async () => {
    dashboard({ ...TILE, exact: false });
    await act(async () => { await probeDash(staging); });
    const f = must(findControl(staging), "control");
    expect(controlSentence(f.match)).toBe("The Deploy staging tile on the Dashboard runs the same action with its own values.");
    expect(canPerform(staging)).toBe(false);
  });

  it("a top-bar button that sends this exact call comes first; the tile beats one that sends other values", async () => {
    dashboard();
    apps.value = [app([{ id: "stg", title: "Deploy staging", icon: "play", action: "deploy.run.v1", input: { env: "staging" } }]), DASH_APP] as never;
    mount(); await flush();
    await act(async () => { await probeDash(staging); });
    expect(findControl(staging)?.match.where).toBe("topbar");
    apps.value = [app([{ id: "prod", title: "Deploy prod", icon: "play", action: "deploy.run.v1", input: { env: "prod" } }]), DASH_APP] as never;
    mount(); await flush();
    expect(findControl(staging)?.match.where).toBe("dashboard");
  });

  it("the Dashboard says nothing matched: no tile", async () => {
    dashboard({ found: false });
    await act(async () => { await probeDash(staging); });
    expect(findControl(staging)).toBeNull();
  });
});

describe("the ring and the hand on the tile", () => {
  it("rings the tile once the line ran, and the note follows the tile when the Dashboard says it moved", async () => {
    const d = dashboard();
    mount(); await flush();
    await act(async () => { await probeDash(staging); });
    act(() => showPastedHand(staging)); await flush();
    expect(d.marks()).toEqual([{ tile: "t1", name: "hand", value: "same" }]);
    const note = must(ring(), "note");
    expect(note.textContent).toContain("Ran Deploy. The Deploy staging tile on the Dashboard sends this same call.");
    expect(note.style.top).toBe("118px"); // under the tile: 50 + 30 + 32 + 6
    act(() => { d.say("t1", { x: 40, y: 130, w: 120, h: 32 }); }); await flush();
    expect(must(ring(), "note").style.top).toBe("218px");
    act(() => { must(ring()?.querySelector("button"), "Got it").click(); }); await flush();
    expect(d.marks().at(-1)).toEqual({ tile: "t1", name: "hand", value: null });
  });

  it("the hand moves to the tile, waits, then the palette's run goes once; the Dashboard only draws the marks", async () => {
    const d = dashboard();
    mount(); await flush();
    await act(async () => { await probeDash(staging); });
    const go = vi.fn(async () => (await api.invoke({ action: "deploy.run.v1", input: { env: "staging" } }) as { status: string }).status);
    vi.useFakeTimers();
    act(() => { expect(performPasted(staging, go, new DOMRect(10, 10, 80, 24))).toBe(true); });
    await wait(0);
    expect(must(handNote(), "hand note").textContent).toContain("Mini's hand will press Deploy staging to run the line.");
    expect(d.marks()).toEqual([{ tile: "t1", name: "perform", value: "" }]);
    await wait(PERFORM_MS - 50);
    expect(go).not.toHaveBeenCalled();
    await wait(100);
    expect(go).toHaveBeenCalledTimes(1);
    expect(invoke()).toHaveBeenCalledWith({ action: "deploy.run.v1", input: { env: "staging" } });
    await wait(500);
    expect(d.marks()).toEqual([
      { tile: "t1", name: "perform", value: "" }, { tile: "t1", name: "press", value: "" },
      { tile: "t1", name: "perform", value: null }, { tile: "t1", name: "hand", value: "same" }, { tile: "t1", name: "press", value: null },
    ]);
    expect(d.all().filter((n) => n !== FIND_COMMAND && n !== MARK_COMMAND)).toEqual([]);
  });

  it("the tile going away stops the hand before its press, and nothing runs", async () => {
    const d = dashboard();
    mount(); await flush();
    await act(async () => { await probeDash(staging); });
    const go = vi.fn(async () => "ok");
    vi.useFakeTimers();
    act(() => { performPasted(staging, go); });
    await wait(100);
    act(() => { d.say("t1", null); });
    await wait(PERFORM_MS * 2);
    expect(go).not.toHaveBeenCalled();
    expect(handNote()).toBeNull();
    expect(lastToast()).toBe("The button went away, so the pasted line did not run.");
  });

  it("another frame cannot move or take away the tile", async () => {
    dashboard();
    const other = dashboard(TILE, "dash-2");
    await act(async () => { await probeDash(staging); });
    act(() => { other.say("t1", null); }); await flush();
    expect(dashFound.value?.rect).toEqual(TILE.rect);
  });
});

describe("from the palette", () => {
  const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

  it("the confirm step asks the Dashboard and names its tile, with Run it on the button; nothing runs before a press", async () => {
    const d = dashboard();
    paletteOpen.value = true;
    mount(h(Palette, {})); await flush();
    await type(`mini call deploy.run.v1 '{"env":"staging"}'`);
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    expect(d.asked()).toEqual([{ app: APP, action: "deploy.run.v1", input: { env: "staging" } }]);
    expect(must(root.querySelector("[data-testid='pal-pasted-control']"), "confirm sentence").textContent)
      .toBe("The Deploy staging tile on the Dashboard sends this same call. Mini points to it once the line has run.");
    expect(root.querySelector(".pal-perform")).not.toBeNull();
    expect(invoke()).not.toHaveBeenCalled();
    expect(d.marks()).toEqual([]);
  });
});
