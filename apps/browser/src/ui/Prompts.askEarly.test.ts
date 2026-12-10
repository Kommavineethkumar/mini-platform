// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirty-four: a card drawn after the gesture (a request a run hands over from its own tab, or
// one waiting behind another) still grows out of the control that was pressed as the request arrived (askEarly.ts). The answers
// are exactly the same either way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { PermissionPrompt, Waiting } from "../core/prompts";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askWhere");
const E = await import("../askEarly");
const { ASK_GUARD_MS } = await import("../core/prompts");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear();
  E.resetAskEarlyForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const rect = (el: Element, left: number, top: number, width: number, height: number) => { el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect; };
const frame = () => {
  const br = document.createElement("div"); br.className = "br";
  const col = document.createElement("div"); const page = document.createElement("div"); page.className = "br-page";
  br.append(col, page); root.appendChild(br);
  rect(col, 0, 0, 1000, 700); rect(page, 0, 120, 1000, 580);
  return col;
};
const element = { kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Join with camera", vw: 1000, vh: 580 };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
/** A request that arrived `ago` ms before its card is drawn, looked at as it was queued by an engine that saw `pressed`. */
const arrived = async (ago: number, pressed: unknown, extra: Partial<Omit<PermissionPrompt, "waiting">> & { waiting?: Omit<Waiting, "run"> } = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now() - ago, ...extra } as PermissionPrompt;
  Live.queuePrompt(p);
  E.noteQueued(p, { run: async () => null, engine: async () => pressed });
  await tick();
  return p;
};
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

describe("a card drawn late, from what was pressed as the request arrived", () => {
  it("a run's request handed over later: finds the control again, outlines and points at it, and says the agent used it", async () => {
    const p = await arrived(40_000, { ...element, armed: true }, { agent: true, waiting: { label: "Sam's task", since: Date.now() } });
    const scripts: string[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return s.includes("AT={") ? element : null; });
    const anchorPage = vi.fn(async () => ({ kind: "none", armed: true, vw: 1000, vh: 580 }));
    const col = frame();
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab({ agent: true, run: { id: "run1" } }), evalPage, anchorPage }), col); });
    await tick(); await tick();
    const card = col.querySelector(".ask-where") as HTMLElement;
    expect(scripts[0]).toContain('"name":"Join with camera"');
    expect(scripts[0]).toContain("GESTURE=false");
    // Never held on a run's tab.
    expect(scripts[0]).toContain("HOLD=false");
    // Found by the page script, so the engine's "last pressed" is not asked to draw something else.
    expect(anchorPage).not.toHaveBeenCalled();
    expect(card.querySelector(".ask-from")?.textContent).toBe("Asked right after the agent used “Join with camera”, outlined on the page.");
    expect(card.classList.contains("at-page")).toBe(true);
    expect(card.querySelector("[data-held]")).toBeNull();
  });

  it("on the person's own tab the late card holds the page around the control, as a fresh one does", async () => {
    const p = await arrived(5_000, { ...element, armed: true });
    const evalPage = vi.fn(async (s: string) => (s.includes("AT={") ? { ...element, held: true } : null));
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }), frame()); });
    await tick(); await tick();
    expect(must(evalPage.mock.calls[0])[0]).toContain("HOLD=true");
    expect(root.querySelector("[data-held]")).not.toBeNull();
  });

  it("when the page changed so it can't be found, the card still names it, claims no outline, and the answer keeps where it asked from", async () => {
    const p = await arrived(5_000, { ...element, armed: true });
    const evalPage = vi.fn(async () => ({ kind: "none", vw: 1000, vh: 580 }));
    const anchorPage = vi.fn(async () => ({ kind: "none", armed: true, vw: 1000, vh: 580 }));
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage }), frame()); });
    await tick(); await tick();
    const card = root.querySelector(".ask-where") as HTMLElement;
    expect(card.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Join with camera”. It has moved or left the page since.");
    expect(card.classList.contains("at-page")).toBe(false);
    expect(card.querySelector("[data-held]")).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
    await act(async () => { must([...card.querySelectorAll("button")].find((b) => b.textContent === "Allow for this task")).click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(A.taskAnswers.value[0]?.from).toEqual({ kind: "control", name: "Join with camera" });
  });

  it("nothing pressed as it arrived: the late card says it couldn't tell, as before", async () => {
    const p = await arrived(5_000, { kind: "none", armed: true, vw: 1000, vh: 580 });
    const evalPage = vi.fn(async (_s: string) => ({ kind: "none", vw: 1000, vh: 580 }));
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }), frame()); });
    await tick(); await tick();
    expect(evalPage.mock.calls.some(([s]) => s.includes("AT={"))).toBe(false);
    expect(root.querySelector(".ask-from")).toBeNull();
    expect(root.querySelector('[data-cell="where"]')?.textContent).toContain("couldn't tell");
  });

  it("with the switch off nothing is looked for as requests arrive", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    const engine = vi.fn(async () => ({ ...element, armed: true }));
    const p = { kind: "permission", requestId: "r9", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now() } as PermissionPrompt;
    Live.queuePrompt(p);
    E.noteQueued(p, { run: async () => null, engine });
    expect(engine).not.toHaveBeenCalled();
    expect(E.earlyAnchorOf("r9")).toBeUndefined();
  });
});
