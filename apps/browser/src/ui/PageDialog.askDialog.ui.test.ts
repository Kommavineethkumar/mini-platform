// @vitest-environment happy-dom
// Labs, Ask from where it asked, round seventy-two: a page dialog on a tab the agent drives says which control the agent used just
// before it (askDialog.ts, ui/Prompts.tsx PageDialog). The line only tells: the buttons and what the engine is told are unchanged.
// Never on the person's own tab, never for a private tab, and nothing with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { DialogPrompt } from "../core/prompts";
import { PAGE_LOOP_BUTTON, PAGE_LOOP_LINE, PAGE_STOPPED_TOAST } from "../core/askDialog";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal({ tabs: [] as unknown[], groups: [] as unknown[], activeId: null as string | null, rev: 0 });
const wv = { answerDialog: vi.fn(async (..._a: unknown[]) => ({})), answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings, tabs }));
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
const { mini } = await import("../mini");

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

// Stop a page that keeps raising dialogs: the third alert, confirm or prompt within 30 seconds on a tab the person drives offers
// "Stop this page asking" (still behind the same Labs switch). Counts are times and origins only, in this view's memory.
describe("a page that keeps raising dialogs", () => {
  const SITE = "https://shop.example/cart";
  const setTabs = (urls: Record<string, string>) => { tabs.value = { ...tabs.value, tabs: Object.entries(urls).map(([id, url]) => ({ id, url })) }; };
  const own = (n: number, over: Partial<DialogPrompt> = {}): DialogPrompt => dialog({ agent: false, requestId: `own${n}`, at: now + n * 1000, ...over });
  const raise = (n: number, over: Partial<DialogPrompt> = {}) => { const p = own(n, over); Live.queuePrompt(p); return p; };
  const note = () => document.querySelector("[role=note]");
  const stopButton = () => [...document.querySelectorAll("button")].find((b) => b.textContent === PAGE_LOOP_BUTTON);
  const toastError = mini.ui.toastError as ReturnType<typeof vi.fn>;
  const queued = (id: string) => Live.prompts.value.some((p) => p.requestId === id);
  const stop = async () => { await act(async () => { stopButton()?.click(); }); };

  beforeEach(() => { setTabs({ t1: SITE, t2: SITE, t9: SITE }); Live.toasts.value = []; toastError.mockClear(); wv.answerDialog.mockReset(); wv.answerDialog.mockImplementation(async () => ({})); });
  afterEach(() => { tabs.value = { ...tabs.value, tabs: [] }; });

  it("shows nothing extra for the first and second dialog", async () => {
    await show(raise(1));
    expect(note()).toBeNull();
    expect(stopButton()).toBeUndefined();
    render(null, root);
    await show(raise(2));
    expect(note()).toBeNull();
    expect(stopButton()).toBeUndefined();
  });

  it("offers to stop on the third dialog within 30 seconds, and says nothing of the agent", async () => {
    raise(1); raise(2);
    await show(raise(3));
    expect(note()?.textContent).toContain(PAGE_LOOP_LINE);
    expect(stopButton()).toBeDefined();
    expect(line()).toBeNull();
  });

  it("on an agent's tab keeps the Labs line and offers no button", async () => {
    const agent = (n: number) => { const p = own(n, { agent: true }); Live.queuePrompt(p); return p; };
    agent(1); agent(2);
    await show(agent(3));
    expect(line()?.textContent).toBe("Mini couldn't tell which part of the page asked.");
    expect(note()).toBeNull();
    expect(stopButton()).toBeUndefined();
  });

  it("offers nothing when the third dialog comes after the window has passed", async () => {
    raise(1); raise(2);
    await show(raise(3, { at: now + 2000 + 30_000 }));
    expect(note()).toBeNull();
  });

  it("offers nothing on a leave-page question, even a third one", async () => {
    raise(1, { dialog: "beforeunload" }); raise(2, { dialog: "beforeunload" });
    await show(raise(3, { dialog: "beforeunload" }));
    expect(note()).toBeNull();
    expect(stopButton()).toBeUndefined();
  });

  it("offers nothing on a private view, nor with the switch off", async () => {
    raise(1, { tabId: "t9" }); raise(2, { tabId: "t9" });
    await show(raise(3, { tabId: "t9" }));
    expect(note()).toBeNull();
    render(null, root);
    D.resetAskDialogForTests();
    D.startAskDialog((tabId) => tabId === privateTab.id);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    raise(11); raise(12);
    await show(raise(13));
    expect(note()).toBeNull();
  });

  it("counts, mutes and offers nothing on a tab with no web address", async () => {
    for (const url of ["about:blank", "file:///tmp/a.html", ""]) {
      setTabs({ t1: url });
      Live.prompts.value = [];
      D.resetAskDialogForTests();
      D.startAskDialog((tabId) => tabId === privateTab.id);
      raise(1); raise(2);
      const third = raise(3);
      await show(third);
      expect(note()).toBeNull();
      render(null, root);
      expect(queued(third.requestId)).toBe(true);
    }
  });

  it("stopping answers every waiting dialog on that tab as dismissed, and tells the person once", async () => {
    raise(1); raise(2);
    const third = raise(3);
    const other = raise(4, { tabId: "t2" });
    await show(third);
    await stop();
    expect(wv.answerDialog).toHaveBeenCalledTimes(3);
    for (const id of ["own1", "own2", "own3"]) expect(wv.answerDialog).toHaveBeenCalledWith("w1", id, false);
    expect(Live.prompts.value.map((p) => p.requestId)).toEqual([other.requestId]);
    expect(Live.toasts.value.map((t) => t.text)).toEqual([PAGE_STOPPED_TOAST]);
  });

  it("stopping leaves a dialog the agent raised on that tab waiting", async () => {
    raise(1); raise(2);
    const third = raise(3);
    const agent = raise(4, { agent: true });
    await show(third);
    await stop();
    expect(wv.answerDialog).toHaveBeenCalledTimes(3);
    expect(wv.answerDialog).not.toHaveBeenCalledWith("w1", agent.requestId, false);
    expect(Live.prompts.value.map((p) => p.requestId)).toEqual([agent.requestId]);
  });

  it("stopping leaves a leave-page question waiting, and a new one on the muted tab still shows", async () => {
    raise(1); raise(2);
    const third = raise(3);
    const leave = raise(4, { dialog: "beforeunload" });
    await show(third);
    await stop();
    expect(wv.answerDialog).toHaveBeenCalledTimes(3);
    expect(wv.answerDialog).not.toHaveBeenCalledWith("w1", leave.requestId, false);
    expect(Live.prompts.value.map((p) => p.requestId)).toEqual([leave.requestId]);
    wv.answerDialog.mockClear();
    const again = raise(5, { dialog: "beforeunload" });
    expect(queued(again.requestId)).toBe(true);
    expect(wv.answerDialog).not.toHaveBeenCalled();
  });

  it("dismisses the next dialog from the same site without queueing it", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    wv.answerDialog.mockClear();
    const next = raise(5);
    expect(queued(next.requestId)).toBe(false);
    expect(wv.answerDialog).toHaveBeenCalledExactlyOnceWith("w1", next.requestId, false);
  });

  it("shows dialogs again once the tab goes to another site", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    setTabs({ t1: "https://other.example/", t2: SITE });
    const next = raise(5);
    expect(queued(next.requestId)).toBe(true);
    render(null, root);
    await show(next);
    expect(note()).toBeNull();
  });

  it("clears the mute when the tab leaves the site even if it comes back with no dialog between", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    setTabs({ t1: "https://other.example/", t2: SITE });
    setTabs({ t1: SITE, t2: SITE });
    expect(queued(raise(5).requestId)).toBe(true);
  });

  it("never mutes another tab", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    expect(queued(raise(5, { tabId: "t2" }).requestId)).toBe(true);
  });

  it("forgets the mute and the count when the tab closes", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    D.forgetAgentSteps("t1");
    expect(queued(raise(5).requestId)).toBe(true);
    Live.prompts.value = [];
    raise(6);
    D.forgetAgentSteps("t1");
    raise(7);
    render(null, root);
    await show(raise(8));
    expect(note()).toBeNull();
  });

  it("tells the person once, in plain words, when the page did not get the answer", async () => {
    wv.answerDialog.mockRejectedValue(new Error("page gone"));
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("The page didn't get your answer."));
  });

  it("forgets the count and the mute when the switch goes off", async () => {
    raise(1); raise(2);
    await show(raise(3));
    await stop();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    expect(queued(raise(5).requestId)).toBe(true);
    Live.prompts.value = [];
    raise(6);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    raise(7);
    render(null, root);
    await show(raise(8));
    expect(note()).toBeNull();
  });
});

describe("an answer the page no longer waits for", () => {
  const toastError = mini.ui.toastError as ReturnType<typeof vi.fn>;
  const clickContinue = async () => {
    const cont = [...document.querySelectorAll("button")].find((b) => b.textContent === "Continue");
    await act(async () => { cont?.click(); });
  };
  beforeEach(() => { toastError.mockClear(); wv.answerDialog.mockReset(); wv.answerDialog.mockImplementation(async () => ({})); });

  it("is not reported when the request had already ended by itself (a timeout, a close or a reload)", async () => {
    // The engine answers "not found" when it no longer holds the request. The person did nothing wrong and the card is already gone.
    wv.answerDialog.mockRejectedValue(new MiniApiError("not_found", "That request is no longer waiting.", 404));
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const p = dialog({ dialog: "confirm", agent: false });
    Live.queuePrompt(p);
    await show(p);
    await clickContinue();
    expect(wv.answerDialog).toHaveBeenCalledExactlyOnceWith("w1", p.requestId, true, undefined);
    expect(toastError).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledOnce();
    debug.mockRestore();
    expect(Live.prompts.value).toEqual([]);
  });

  it("is still reported when the answer failed for any other reason", async () => {
    wv.answerDialog.mockRejectedValue(new MiniApiError("worker_error", "The engine stopped.", 500));
    const p = dialog({ dialog: "confirm", agent: false });
    Live.queuePrompt(p);
    await show(p);
    await clickContinue();
    expect(toastError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("The page didn't get your answer."));
  });
});
