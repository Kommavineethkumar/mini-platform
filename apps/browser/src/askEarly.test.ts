// Labs, Ask from where it asked, round thirty-four (askEarly.ts): what was pressed is looked for the moment a permission request is
// queued, without drawing, and kept only while the request waits and the switch is on.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "./core/types";
import type { DialogPrompt, PermissionPrompt } from "./core/prompts";
import type { AnchorArgs } from "./webview";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("./state", () => ({ settings }));
vi.mock("./webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})) } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  mini: { kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] }, ui: { toast: vi.fn() }, on: () => () => {}, handle: () => {} },
}));

const E = await import("./askEarly");
const Live = await import("./live");

const element = { kind: "element", box: { x: 100, y: 200, w: 120, h: 32 }, name: "Join with camera", vw: 1000, vh: 600 };
const ask = (extra: Partial<PermissionPrompt> = {}): PermissionPrompt => ({ kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now(), ...extra });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  E.resetAskEarlyForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
});

describe("identifyEarly", () => {
  it("asks the engine what was just pressed, without drawing, and keeps only a control", async () => {
    const engine = vi.fn(async (_t: string, _a: AnchorArgs) => ({ ...element, armed: true }));
    const run = vi.fn(async () => null);
    const a = await E.identifyEarly(ask(), { run, engine });
    expect(a).toMatchObject({ kind: "element", name: "Join with camera" });
    expect(engine.mock.calls[0]?.[0]).toBe("t1");
    expect(engine.mock.calls[0]?.[1]).toMatchObject({ origin: "https://meet.example.com", draw: false });
    const args = engine.mock.calls[0]?.[1];
    expect(args && "pressedWithin" in args ? args.pressedWithin : undefined).toBeGreaterThanOrEqual(1500);
    expect(run).not.toHaveBeenCalled();
    // A frame is not kept: the card finds the one frame from the asking origin whenever it is drawn.
    expect(await E.identifyEarly(ask(), { run, engine: async () => ({ ...element, kind: "frame", armed: true }) })).toBeNull();
  });

  it("an armed engine that saw nothing pressed is not second-guessed; an engine with no answer falls back to the page script", async () => {
    const run = vi.fn(async (_t: string, _s: string) => element);
    expect(await E.identifyEarly(ask(), { run, engine: async () => ({ kind: "none", armed: true, vw: 1, vh: 1 }) })).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(await E.identifyEarly(ask(), { run, engine: async () => { throw new Error("no op"); } })).toMatchObject({ kind: "element" });
    const script = run.mock.calls[0]?.[1] ?? "";
    expect(script).toContain("GESTURE=true");
    expect(script).toContain("DRAW=false");
    expect(await E.identifyEarly(ask(), { run: async () => { throw new Error("gone"); } })).toBeNull();
  });
});

describe("startAskEarly", () => {
  it("looks as a permission request is queued and keeps what it found while the request waits", async () => {
    const engine = vi.fn(async () => ({ ...element, armed: true }));
    E.startAskEarly({ run: async () => null, engine });
    Live.queuePrompt(ask());
    const dialog: DialogPrompt = { kind: "dialog", dialog: "alert", requestId: "d1", wvId: "wv1", tabId: "t1", message: "hi", defaultText: "", at: Date.now() };
    Live.queuePrompt(dialog);
    await flush();
    expect(engine).toHaveBeenCalledTimes(1);
    expect(await E.earlyAnchorOf("r1")).toMatchObject({ name: "Join with camera" });
    expect(E.earlyAnchorOf("d1")).toBeUndefined();
    Live.settlePrompt("r1", "allowed once");
    await flush();
    expect(E.earlyAnchorOf("r1")).toBeUndefined();
    expect(E.earlyCount()).toBe(0);
  });

  it("does nothing with the switch off, and forgets everything when it goes off", async () => {
    const engine = vi.fn(async () => ({ ...element, armed: true }));
    E.startAskEarly({ run: async () => null, engine });
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    Live.queuePrompt(ask());
    await flush();
    expect(engine).not.toHaveBeenCalled();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    Live.queuePrompt(ask({ requestId: "r2" }));
    await flush();
    expect(E.earlyCount()).toBe(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await flush();
    expect(E.earlyCount()).toBe(0);
    expect(E.earlyAnchorOf("r2")).toBeUndefined();
  });

  it("what the page answers after the request left the queue is not kept", async () => {
    let answer: (v: unknown) => void = () => {};
    E.startAskEarly({ run: async () => null, engine: () => new Promise((r) => { answer = r; }) });
    Live.queuePrompt(ask());
    Live.settlePrompt("r1", "not allowed");
    answer({ ...element, armed: true });
    await flush();
    expect(E.earlyCount()).toBe(0);
  });
});
