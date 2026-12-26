// @vitest-environment happy-dom
// Flow BRW-21: the Browser's right-click menu runs the Lasso card's Summarize / Translate / Explain through the card's own path.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvokeResponse } from "@mini/types";
import { BUILTIN_ACTIONS, DEFAULT_PREFS, promptFor, type LassoAction } from "./lassoActions";
import { AGENT_ASK, closeLasso, lassoActionFor, lassoImmediate, lassoPrefs, lassoRun, lassoSelection, runLassoOn, type LassoDeps, type LassoSelection } from "./lasso";
import { parseAppMessage } from "./bridgeMsg";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({ app: "dev.mini.browser", appName: "Browser", kind: "text", text: "The ferry taught the town to wait.", rect: { x: 40, y: 60, w: 0, h: 0 }, url: "https://harbourline.example/a", title: "Harbour", item: "b1", ...over });
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i1" });
function deps(over: Partial<LassoDeps> = {}) {
  return {
    copy: vi.fn(async () => {}), toast: vi.fn(), openUrl: vi.fn(() => true), sendIntent: vi.fn(async () => ({ ok: true })),
    invoke: vi.fn(async () => ok({ text: "Short answer", status: "done" })), agentInstalled: vi.fn(() => true), timeoutMs: 1000, ...over,
  } as LassoDeps & { invoke: ReturnType<typeof vi.fn>; sendIntent: ReturnType<typeof vi.fn> };
}
const builtin = (id: string) => BUILTIN_ACTIONS.find((a) => a.id === id) as LassoAction;

beforeEach(() => { closeLasso(); lassoPrefs.value = DEFAULT_PREFS; });

describe("lassoActionFor", () => {
  it("is the card's own shortcut: the person's edited prompt when kept, else the built-in", () => {
    expect(lassoActionFor(DEFAULT_PREFS, "summarize")).toEqual(builtin("summarize"));
    const mine = { ...builtin("translate"), run: { kind: "prompt" as const, template: "Into French: {text}" } };
    const prefs = { ...DEFAULT_PREFS, actions: DEFAULT_PREFS.actions.map((a) => (a.id === "translate" ? mine : a)) };
    expect(lassoActionFor(prefs, "translate")).toEqual(mine);
    expect(lassoActionFor({ ...DEFAULT_PREFS, actions: [] }, "explain")).toEqual(builtin("explain"));
  });
  it("sends the answer to the Agent when the card is turned off (there is no panel to answer in)", () => {
    expect(lassoActionFor({ ...DEFAULT_PREFS, enabled: false }, "explain")?.run).toMatchObject({ kind: "prompt", answer: "agent" });
  });
});

describe("runLassoOn", () => {
  it("opens the card at once on the text and answers in it, exactly like a press on the row", async () => {
    const d = deps();
    await runLassoOn(sel(), "summarize", d);
    const prompt = promptFor(builtin("summarize"), { kind: "text", text: sel().text, app: "dev.mini.browser", appName: "Browser", url: sel().url, title: sel().title });
    expect(d.invoke).toHaveBeenCalledWith({ action: AGENT_ASK, input: { prompt } });
    expect(lassoSelection.value).toMatchObject({ app: "dev.mini.browser", text: sel().text, item: "b1" });
    expect(lassoImmediate.value).toBe(true);
    expect(lassoRun.value).toMatchObject({ status: "done", label: "Summarise", answer: "Short answer" });
  });
  it("with the card off, hands the prompt to the Agent app as the Browser", async () => {
    lassoPrefs.value = { ...DEFAULT_PREFS, enabled: false };
    const d = deps();
    await runLassoOn(sel(), "explain", d);
    expect(d.invoke).not.toHaveBeenCalled();
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.browser", "ask.agent", { prompt: expect.stringContaining(sel().text) }, undefined, "b1");
    expect(lassoSelection.value).toBeNull(); // finished: the card closes
  });
  it("leaves a run in flight alone, and ignores empty text", async () => {
    lassoRun.value = { status: "running", label: "Explain" };
    const d = deps();
    await runLassoOn(sel(), "translate", d);
    await runLassoOn(sel({ text: "   " }), "translate", d);
    expect(d.invoke).not.toHaveBeenCalled();
  });
});

describe("lasso.run from a frame", () => {
  const win = {};
  const parse = (data: unknown) => parseAppMessage({ data: { mini: 1, ...(data as object) }, source: win, origin: "null" }, win);
  it("takes the three card shortcuts with text, and drops anything else", () => {
    expect(parse({ type: "lasso.run", action: "explain", text: "  hi  ", rect: { x: 1, y: 2, w: 0, h: 0 }, url: "https://a.example/", title: "A" }))
      .toEqual({ type: "lasso.run", action: "explain", text: "hi", rect: { x: 1, y: 2, w: 0, h: 0 }, url: "https://a.example/", title: "A" });
    expect(parse({ type: "lasso.run", action: "copy", text: "hi" })).toBeNull();
    expect(parse({ type: "lasso.run", action: "ask-agent", text: "hi" })).toBeNull();
    expect(parse({ type: "lasso.run", action: "summarize", text: "   " })).toBeNull();
    expect(parse({ type: "lasso.run", action: "summarize", text: "x".repeat(5000), url: "javascript:alert(1)" })).toEqual({ type: "lasso.run", action: "summarize", text: "x".repeat(4000) });
  });
});
