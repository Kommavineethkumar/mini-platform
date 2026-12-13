// @vitest-environment happy-dom
// Labs, Ask from where it asked, round seventy-two: a page dialog on a tab the agent drives says which control the agent used just
// before it (askDialog.ts, ui/Prompts.tsx PageDialog). The line only tells: the buttons and what the engine is told are unchanged.
// Never on the person's own tab, never for a private tab, and nothing with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { DialogPrompt } from "../core/prompts";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerDialog: vi.fn(async (..._a: unknown[]) => ({})), answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PageDialog } = await import("./Prompts");
const Live = await import("../live");
const D = await import("../askDialog");

const agentTab = { id: "t1", private: false };
const privateTab = { id: "t9", private: true };
let now = 10_000;
const dialog = (over: Partial<DialogPrompt> = {}): DialogPrompt => ({
  kind: "dialog", requestId: `r${now}`, wvId: "w1", tabId: "t1", at: now, dialog: "confirm", message: "Remove this item from your cart?", defaultText: "", agent: true, ...over,
});

let root: HTMLElement;
const show = async (p: DialogPrompt) => { await act(async () => { render(h(PageDialog, { prompt: p, host: "shop.example" }), document.body.appendChild(root)); }); };
const line = () => document.querySelector(".br-dialog-from");

beforeEach(() => {
  root = document.createElement("div");
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
  D.resetAskDialogForTests();
  D.startAskDialog((tabId) => tabId === privateTab.id);
  wv.answerDialog.mockClear();
  now += 10_000;
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; D.resetAskDialogForTests(); Live.prompts.value = []; });

describe("a page dialog on the agent's tab", () => {
  it("names the control the agent used just before it", async () => {
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 200);
    D.noteAgentStepEnd("t1", now - 50);
    const p = dialog();
    Live.queuePrompt(p);
    await show(p);
    expect(line()?.textContent).toBe("Asked right after the agent used “Remove”.");
    expect(line()?.getAttribute("data-known")).toBe("yes");
  });

  it("counts a dialog that arrives while the step still runs", async () => {
    D.noteAgentStepStart(agentTab, "Fill", { name: "Quantity", role: "textbox" }, now - 300);
    const p = dialog({ dialog: "alert", message: "Only 3 left" });
    Live.queuePrompt(p);
    await show(p);
    expect(line()?.textContent).toBe("Asked right after the agent typed into “Quantity”.");
  });

  it("says Mini couldn't tell when no step came with it", async () => {
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 9000);
    D.noteAgentStepEnd("t1", now - 8000);
    const p = dialog();
    Live.queuePrompt(p);
    await show(p);
    expect(line()?.textContent).toBe("Mini couldn't tell which part of the page asked.");
    expect(line()?.getAttribute("data-known")).toBe("no");
  });

  it("leaves a leave-page question as it was when no step caused it", async () => {
    const p = dialog({ dialog: "beforeunload" });
    Live.queuePrompt(p);
    await show(p);
    expect(line()).toBeNull();
  });

  it("answers exactly as before", async () => {
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 100);
    const p = dialog();
    Live.queuePrompt(p);
    await show(p);
    const cont = [...document.querySelectorAll("button")].find((b) => b.textContent === "Continue");
    await act(async () => { cont?.click(); });
    expect(wv.answerDialog).toHaveBeenCalledWith("w1", p.requestId, true, undefined);
    expect(Live.prompts.value.some((x) => x.requestId === p.requestId)).toBe(false);
    expect(D.dialogFroms.value.has(p.requestId)).toBe(false);
  });
});

describe("where it never shows", () => {
  it("never on the person's own tab", async () => {
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 100);
    const p = dialog({ agent: false });
    Live.queuePrompt(p);
    await show(p);
    expect(line()).toBeNull();
    expect(D.dialogFroms.value.size).toBe(0);
  });

  it("never for a private tab", async () => {
    D.noteAgentStepStart(privateTab, "Click", { name: "Remove", role: "button" }, now - 100);
    expect(D.agentStepOf("t9")).toBeUndefined();
    const p = dialog({ tabId: "t9" });
    Live.queuePrompt(p);
    await show(p);
    expect(line()).toBeNull();
  });

  it("nothing is kept with the switch off, and turning it off forgets what was", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 100);
    expect(D.agentStepOf("t1")).toBeUndefined();
    const off = dialog();
    Live.queuePrompt(off);
    await show(off);
    expect(line()).toBeNull();
    render(null, root);

    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 100);
    const on = dialog({ requestId: "r-on" });
    Live.queuePrompt(on);
    expect(D.dialogFroms.value.has("r-on")).toBe(true);
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; });
    expect(D.dialogFroms.value.size).toBe(0);
    expect(D.agentStepOf("t1")).toBeUndefined();
  });

  it("a closed tab takes its step", () => {
    D.noteAgentStepStart(agentTab, "Click", { name: "Remove", role: "button" }, now - 100);
    D.forgetAgentSteps("t1");
    expect(D.agentStepOf("t1")).toBeUndefined();
  });
});

it("keeps the last text typed into a page prompt when Continue fires before repaint", async () => {
  const p = dialog({ dialog: "prompt", agent: false, defaultText: "Original" });
  Live.queuePrompt(p);
  await show(p);
  const field = root.querySelector("input");
  const confirm = [...document.querySelectorAll("button")].find(b => b.textContent === "Continue");
  if (!field || !confirm) throw new Error("Page prompt controls missing");
  await act(async () => {
    field.value = "Finished answer";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    confirm.click();
  });
  expect(wv.answerDialog).toHaveBeenCalledExactlyOnceWith("w1", p.requestId, true, "Finished answer");
});

it.each(["Continue", "Cancel", "already closed"] as const)("ignores a competing answer to a page prompt (%s)", async (first) => {
  const p = dialog({ dialog: "prompt", agent: false, defaultText: "Fixture response" });
  Live.queuePrompt(p);
  await show(p);
  const confirm = [...document.querySelectorAll("button")].find(b => b.textContent === "Continue");
  const cancel = [...document.querySelectorAll("button")].find(b => b.textContent === "Cancel");
  if (!confirm || !cancel) throw new Error("Page prompt controls missing");
  await act(() => {
    if (first === "Continue") { confirm.click(); cancel.click(); }
    else if (first === "Cancel") { cancel.click(); confirm.click(); }
    else { Live.settlePrompt(p.requestId); confirm.click(); }
  });
  if (first === "already closed") expect(wv.answerDialog).not.toHaveBeenCalled();
  else expect(wv.answerDialog).toHaveBeenCalledExactlyOnceWith("w1", p.requestId, first === "Continue",
    first === "Continue" ? "Fixture response" : undefined);
  expect(Live.prompts.value).toEqual([]);
});
