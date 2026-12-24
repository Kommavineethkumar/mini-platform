// @vitest-environment happy-dom
// Ambient rim (Labs), in the shell: with the switch off no pane lights. On, the pane where something happens gets a light in its own
// chrome (working, waiting on you, listening, each with its glyph and its word in the pane's name), the focused pane of several is
// dimmed, the one view alone on the stage lights the top bar's edge instead, Presenting and Glance-safe put it out or quieten it, and
// the palette switches between Whisper and Clear on this device.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import type { ToolbarState } from "@mini/types/toolbar";
import { Panes } from "./Panes";
import { BandRim } from "./Rim";
import { RIM_COMMANDS, RIM_PALETTE_COMMANDS, rimCommandName } from "./rimCommands";
import { columns, weights, type ShellLayout } from "../state/layout";
import { apps, focusedId, islands, layout, pendingRequests, winH, winW } from "../state/store";
import { labGlance, labRim, resetLabsForTest } from "../state/labs";
import { presenting } from "../state/audience";
import { receiveScreenShared, resetGlanceForTest, setGlanceAudience } from "../state/glanceSafeStore";
import { toolbarStates } from "../state/toolbar";
import { activityState } from "../state/islandActivities";
import { emptyActivities } from "@mini/sdk/activities";
import { RIM_PREFS_KEY } from "../state/rim";
import { rimPanes, rimPrefs, rimStrength } from "../state/rimStore";
import { resetTalkPointForTests, voiceLive } from "../state/talkPointLive";

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (importOriginal) => {
  const m = await importOriginal<typeof import("../api/client")>();
  m.api.saveCoreSettings = vi.fn(() => Promise.resolve()) as never;
  return m;
});

const A = "dev.mini.agent", B = "dev.mini.browser", N = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], entry: {}, actions: [] } }) as never;
const ROW = 1200;
let root: HTMLElement;

const tb = (agent: boolean): ToolbarState => ({ v: 1, url: "https://fixture.invalid/", text: "fixture.invalid", security: "secure", web: true, private: false, agent, canBack: false, canForward: false, loading: false, tabs: 1, items: [], menu: [] }) as never;
const ask: ApprovalRequest = {
  id: "req_1", kind: "action", appId: B, action: "browser.submit", actor: { kind: "agent", runId: "run_1", appId: A }, summary: "Submit the form",
  risk: "low", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", detail: {},
} as ApprovalRequest;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = (width: number, height: number) => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }) as DOMRect;
    const id = this.dataset?.pane;
    if (id) {
      const cols = columns(layout.value), w = weights(cols), sum = w.reduce((a, b) => a + b, 0) || 1;
      const k = cols.findIndex((c) => c.id === id);
      return box(k < 0 ? ROW : (w[k]! / sum) * ROW, 600);
    }
    return this.classList?.contains("panes") ? box(ROW, 800) : box(0, 0);
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(performance.now()); return 0; });
  localStorage.clear();
  rimPrefs.value = { strength: "whisper" };
  root = document.createElement("div"); document.body.append(root);
  winW.value = 1600; winH.value = 858;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  resetLabsForTest(); resetGlanceForTest(); resetTalkPointForTests();
  presenting.value = false;
  islands.value = {}; toolbarStates.value = {}; pendingRequests.value = []; activityState.value = emptyActivities();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
const three = (): ShellLayout => ({ mode: 3, items: [{ id: "a", appId: A, viewId: "main", slot: "pane" }, { id: "b", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }] });
const rimOn = (id: string) => root.querySelector<HTMLElement>(`[data-pane="${id}"] > .pane-rim`);
const kinds = () => [...root.querySelectorAll<HTMLElement>(".pane-rim")].map((el) => `${el.closest<HTMLElement>("[data-pane]")!.dataset.pane}:${el.dataset.rim}`);

describe("with the switch off", () => {
  it("lights nothing, whatever is happening", () => {
    islands.value = { [A]: { appId: A, kind: "working", text: "Reading", at: 1 } };
    toolbarStates.value = { b: tb(true) };
    pendingRequests.value = [ask];
    show(three());
    expect(root.querySelector(".pane-rim")).toBeNull();
    expect(rimStrength.value).toBeNull();
  });
});

describe("with the switch on", () => {
  beforeEach(() => { labRim.value = true; });

  it("lights the Agent's pane while it works and the Browser pane its hands are in", () => {
    islands.value = { [A]: { appId: A, kind: "working", text: "Reading", at: 1 } };
    toolbarStates.value = { b: tb(true) };
    show(three());
    expect(kinds()).toEqual(["a:working", "b:working"]);
    expect(rimOn("n")).toBeNull();
    // The light carries its glyph and its word, and is never in the way of a press.
    expect(root.querySelector('[data-pane="a"] > .phead .rim-glyph')?.getAttribute("title")).toBe("Working");
    expect(root.querySelectorAll('[data-pane="a"] .rim-glyph')).toHaveLength(1);
    expect(rimOn("a")!.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector('[data-pane="a"]')!.getAttribute("aria-label")).toBe("Agent, Working");
  });

  it("turns the Browser pane to waiting on you when the Agent asks about it, and goes out once answered", () => {
    toolbarStates.value = { b: tb(true) };
    pendingRequests.value = [ask];
    show(three());
    expect(rimOn("b")!.dataset.rim).toBe("needs");
    expect(root.querySelector('[data-pane="b"]')!.getAttribute("aria-label")).toBe("Browser, Waiting on you");
    act(() => { pendingRequests.value = []; toolbarStates.value = {}; });
    expect(root.querySelector(".pane-rim")).toBeNull();
  });

  it("listens on the pane of the app the microphone records for", () => {
    islands.value = { [N]: { appId: N, kind: "listening", text: "Dictating", at: 1 } };
    show(three());
    expect(kinds()).toEqual(["n:listening"]);
  });

  it("dims the focused pane of several, never a lone one", () => {
    islands.value = { [A]: { appId: A, kind: "working", text: "", at: 1 }, [B]: { appId: B, kind: "working", text: "", at: 1 } };
    focusedId.value = "a";
    show(three());
    expect(rimOn("a")!.hasAttribute("data-here")).toBe(true);
    expect(rimOn("b")!.hasAttribute("data-here")).toBe(false);
  });

  it("is a line between the pane's header and its page, so it is never on a page, native or not", () => {
    islands.value = { [B]: { appId: B, kind: "working", text: "", at: 1 } };
    show(three());
    const line = rimOn("b")!;
    expect(line.previousElementSibling?.classList.contains("phead")).toBe(true);
    expect(line.nextElementSibling?.classList.contains("pbody")).toBe(true);
    expect(line.children).toHaveLength(0);
  });

  it("is a still, flat line: no ring round the pane, no wash and no pulse", () => {
    const css = readFileSync("src/frame/rim.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/animation|@keyframes|gradient|inset 0/);
    // The one shadow left is the mark's own outline.
    expect(css.match(/box-shadow/g)).toHaveLength(2);
    expect(css).toMatch(/\.pane-rim \{[^}]*height: 0/);
  });

  it("goes out while Presenting, and Glance-safe only ever makes it quieter", () => {
    islands.value = { [A]: { appId: A, kind: "working", text: "", at: 1 } };
    rimPrefs.value = { strength: "clear" };
    show(three());
    expect(rimOn("a")!.dataset.strength).toBe("clear");
    act(() => { presenting.value = true; });
    expect(rimOn("a")).toBeNull();
    act(() => { presenting.value = false; labGlance.value = true; setGlanceAudience("beside"); });
    expect(rimOn("a")!.dataset.strength).toBe("whisper");
    act(() => setGlanceAudience("away"));
    expect(rimOn("a")).toBeNull();
  });

  it("goes out while the screen is shared, with Glance-safe off too", () => {
    islands.value = { [A]: { appId: A, kind: "working", text: "", at: 1 } };
    show(three());
    expect(rimOn("a")).not.toBeNull();
    act(() => { receiveScreenShared(true); });
    expect(rimOn("a")).toBeNull();
    act(() => { receiveScreenShared(false); });
    expect(rimOn("a")).not.toBeNull();
  });

  it("lights the top bar's edge for the one view alone on the stage, with its glyph and word", () => {
    islands.value = { [N]: { appId: N, kind: "working", text: "", at: 1 } };
    layout.value = { mode: 1, items: [{ id: "n", appId: N, viewId: "main", slot: "pane" }] };
    act(() => render(h(BandRim, { id: "n" }), root));
    expect(root.querySelector<HTMLElement>(".band-rim")?.dataset.rim).toBe("working");
    expect(root.querySelector(".rim-mark")?.textContent).toContain("Working");
    act(() => { islands.value = {}; });
    expect(root.querySelector(".band-rim")).toBeNull();
  });

  it("lights the Agent pane Voice speaks to while it listens, and nothing once it stops", () => {
    show({ mode: 2, items: [{ id: "p", appId: A, viewId: "panel", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }] });
    expect(rimPanes.value.size).toBe(0);
    act(() => { voiceLive.value = { listening: true, open: true, n: 1 }; });
    expect(kinds()).toEqual(["p:listening"]);
    act(() => { voiceLive.value = { listening: false, open: true, n: 1 }; });
    expect(root.querySelector(".pane-rim")).toBeNull();
  });
});

describe("the palette", () => {
  it("offers the strength it is not at, only with the lab on, and keeps the choice on this device", () => {
    const listed = () => RIM_PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name);
    expect(listed()).toEqual([]);
    RIM_COMMANDS[rimCommandName("clear")]!();
    expect(rimPrefs.value.strength).toBe("whisper"); // off: does nothing
    labRim.value = true;
    expect(listed()).toEqual([rimCommandName("clear")]);
    RIM_COMMANDS[rimCommandName("clear")]!();
    expect(rimPrefs.value.strength).toBe("clear");
    expect(JSON.parse(localStorage.getItem(RIM_PREFS_KEY)!)).toEqual({ strength: "clear" });
    expect(listed()).toEqual([rimCommandName("whisper")]);
  });
});
