// @vitest-environment happy-dom
// Pre-mended in Notes (STA-17): with the shell's word that the lab is on, a failed save of a note on this device shows the
// three-part card above the status bar instead of "Not saved: <words>". Try again runs the same save only on a press; Copy the
// text only copies. With the lab off, the line is today's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as (typeof PLAN)[]), search: vi.fn(async () => []), create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string; pinned?: boolean }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const contexts = vi.hoisted(() => new Set<(ctx: { workspace: string }) => void>());
const commands = vi.hoisted(() => new Set<(cmd: { name: string; args?: unknown }) => void>());
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
      if (ev === "context") {
        const listener = fn as unknown as (ctx: { workspace: string }) => void;
        contexts.add(listener);
        return () => { contexts.delete(listener); };
      }
      if (ev !== "command") return () => {};
      commands.add(fn); return () => { commands.delete(fn); };
    },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { setPremended, watchPremended } from "../src/premended";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const editor = () => host.querySelector("textarea") as HTMLTextAreaElement;
const card = () => host.querySelector(".notes-save-fail");
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const say = (on: boolean) => act(() => { for (const f of [...commands]) f({ name: "labs.premended", args: { on } }); });
async function type(text: string) {
  await act(async () => { const ta = editor(); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  await tick();
}
const shownCard = () => { const c = card(); if (!c) throw new Error("no save-failure card"); return c; };
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const button = (label: string) => [...shownCard().querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe("a failed save in Notes with Pre-mended", () => {
  let stop: () => void = () => {};
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stop = watchPremended(mini as never);
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear();
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); stop(); setPremended(false); vi.useRealTimers(); });

  it("keeps a newer saved title when an older unpin reply arrives", async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    let finishPin!: (n: typeof PLAN) => void;
    apiMocks.update.mockImplementationOnce(() => new Promise(resolve => { finishPin = resolve; }));
    const pin = (label: string) => must(host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`));
    const titles = () => [...host.querySelectorAll(".list .item .title")].map(el => el.textContent);
    await act(() => pin("Pin note").click());
    await tick();
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { pinned: true }, "local:ws_1");
    await act(() => finishPin({ ...PLAN, pinned: true, updatedAt: 3_100 }));
    await tick();

    apiMocks.update.mockImplementationOnce(() => new Promise(resolve => { finishPin = resolve; }));
    await act(() => pin("Unpin note").click());
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith(PLAN.id, { pinned: false }, "local:ws_1");
    const newer = "New title\nEdited content";
    apiMocks.update.mockResolvedValueOnce({ ...PLAN, text: newer, title: "New title", updatedAt: 5_000 });
    await type(newer);
    expect(titles()).toContain("New title");
    await act(() => finishPin({ ...PLAN, updatedAt: 4_000 }));
    await tick();
    expect(titles()).toContain("New title");
    expect(titles()).not.toContain("Plan");
    expect(editor().value).toBe(newer);
    expect(pin("Pin note")).toBeTruthy();
    expect(apiMocks.update).toHaveBeenCalledTimes(3);
  });

  it("with the lab off keeps today's line and no card", async () => {
    apiMocks.update.mockRejectedValueOnce(fail("internal", "storage error: database or disk is full"));
    await type("Plan\nfirst line\nmore");
    expect(card()).toBeNull();
    expect(host.querySelector(".foot")?.textContent).toContain("Not saved: storage error: database or disk is full");
  });

  it("a full disk shows the three parts, and Try again saves the same text only on a press", async () => {
    await say(true);
    apiMocks.update.mockRejectedValueOnce(fail("internal", "storage error: database or disk is full"));
    await type("Plan\nfirst line\nmore");
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    const c = shownCard();
    expect(c.getAttribute("data-failure")).toBe("full");
    expect(c.textContent).toContain("Notes could not save your changes");
    expect(c.textContent).toContain("This computer's disk is full, so Mini could not store the note.");
    expect(c.textContent).toContain("Your text is still open here. The note as it was last saved is unchanged.");
    expect(c.textContent).toContain("Free some space on this computer, then press Try again.");
    const foot = host.querySelector(".foot")?.textContent ?? "";
    expect(foot).toContain("Not saved");
    expect(foot).not.toContain("database");
    // Nothing tries again by itself.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    await act(async () => { must(button("Try again")).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenCalledTimes(2);
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { text: "Plan\nfirst line\nmore" }, "local:ws_1");
    expect(card()).toBeNull();
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
  });

  it("keeps a failed autosave in place until Retry is pressed, not just focused", async () => {
    await say(true);
    const ta = editor();
    const text = `${PLAN.text}\nmore`;
    await act(() => ta.focus());
    expect(document.activeElement).toBe(ta);
    apiMocks.update.mockRejectedValueOnce(fail("internal", "storage error: database or disk is full"));
    await type(text);
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { text }, "local:ws_1");
    expect(document.activeElement).toBe(ta);
    expect(ta.value).toBe(text);
    const c = shownCard();
    expect(c.getAttribute("data-failure")).toBe("full");
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    const retry = must(button("Try again"));
    expect(retry.tabIndex).toBe(0);
    await act(() => retry.focus());
    await tick();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(retry);
    expect(retry.isConnected).toBe(true);
    expect(card()).toBe(c);
    expect(ta.value).toBe(text);
    let release!: (note: typeof PLAN) => void;
    const receipt = new Promise<typeof PLAN>((resolve) => { release = resolve; });
    apiMocks.update.mockReturnValueOnce(receipt);
    try {
      await act(() => retry.click());
      await tick();
      expect(apiMocks.update).toHaveBeenCalledTimes(2);
      expect(apiMocks.update).toHaveBeenLastCalledWith(PLAN.id, { text }, "local:ws_1");
      expect(host.querySelector(".foot")?.textContent).toContain("Saving…");
      expect(card()).toBeNull();
    } finally {
      await act(async () => { release({ ...PLAN, text }); await receipt; });
      await tick();
    }
    expect(apiMocks.update).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
  });

  it("still saves on an ordinary blur before the autosave timer", async () => {
    await say(true);
    const ta = editor();
    const outside = document.createElement("button");
    document.body.append(outside);
    const text = `${PLAN.text}\nblur save`;
    try {
      await act(() => { ta.focus(); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(document.activeElement).toBe(ta);
      expect(apiMocks.update).not.toHaveBeenCalled();
      await act(() => outside.focus());
      await tick();
      expect(document.activeElement).toBe(outside);
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { text }, "local:ws_1");
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(apiMocks.update).toHaveBeenCalledTimes(1);
    } finally { outside.remove(); }
  });

  it.each(["wrong note", "older text"])("holds the draft after a resolved save with %s", async mode => {
    const text = "Plan\nMy unsaved change";
    apiMocks.update.mockResolvedValueOnce({ ...PLAN, id: mode === "wrong note" ? "n_other" : PLAN.id, text: mode === "older text" ? PLAN.text : text });
    await type(text);
    expect(host.querySelector(".foot")?.textContent).toContain("Notes could not confirm this save.");
    expect(host.querySelector(".foot")?.textContent).not.toContain("Not saved:");
    expect(editor().value).toBe(text);
    await act(async () => { window.dispatchEvent(new Event("pagehide")); await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    const check = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check saved note"));
    apiMocks.list.mockResolvedValue([PLAN, { ...PLAN, id: "n_other", text }]);
    await act(async () => { check.click(); });
    await tick();
    expect(host.querySelector(".foot")?.textContent).toContain("could not confirm");
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    apiMocks.list.mockResolvedValue([{ ...PLAN, id: "n_other", text }, { ...PLAN, text }]);
    await act(async () => { check.click(); });
    await tick();
    expect(host.querySelector(".foot")?.textContent).toContain("Stored text matches your draft");
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", { text }, "local:ws_1");
  });

  it("checks an older save once without sending the newer draft", async () => {
    const old = "Plan\nFirst submitted draft";
    const newer = "Plan\nNewer unsent draft";
    apiMocks.update.mockResolvedValueOnce(PLAN);
    await type(old);
    await type(newer);
    const check = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check saved note"));
    const startReads = apiMocks.list.mock.calls.length;
    let release!: (rows: (typeof PLAN)[]) => void;
    const receipt = new Promise<(typeof PLAN)[]>(resolve => { release = resolve; });
    apiMocks.list.mockReturnValueOnce(receipt);
    try {
      await act(async () => { check.click(); check.click(); });
      expect(apiMocks.list.mock.calls.length - startReads).toBe(1);
      expect(apiMocks.update).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { release([{ ...PLAN, text:old }]); await receipt; });
      await tick();
    }
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", { text:old }, "local:ws_1");
    expect(editor().value).toBe(newer);
    expect(host.querySelector(".foot")?.textContent).toContain("Unsaved changes");
    expect(host.querySelector(".foot")?.textContent).not.toContain("Saved");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key:"s", ctrlKey:true })); });
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { text:newer }, "local:ws_1");
    expect(apiMocks.update).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
  });

  it("ignores a held disk read when the personal workspace changes", async () => {
    const shell = mini as unknown as { context: { workspace: string } };
    const draft = "Plan\nWorkspace one only";
    apiMocks.update.mockResolvedValueOnce(PLAN);
    await type(draft);
    const check = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check saved note"));
    let release!: (rows: (typeof PLAN)[]) => void;
    const held = new Promise<(typeof PLAN)[]>(resolve => { release = resolve; });
    apiMocks.list.mockReturnValueOnce(held);
    const before = apiMocks.list.mock.calls.length;
    try {
      await act(async () => check.click());
      expect(apiMocks.list.mock.calls.length - before).toBe(1);
      await act(() => {
        shell.context.workspace = "local:ws_2";
        for (const listener of contexts) listener(shell.context);
      });
      await act(async () => { release([{ ...PLAN, text:draft }]); await held; });
      await tick();
      expect(host.querySelector(".foot")?.textContent).not.toContain("Stored text matches");
      expect(editor().value).toBe(draft);
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", { text:draft }, "local:ws_1");
    } finally {
      release([{ ...PLAN, text:draft }]);
      shell.context.workspace = "local:ws_1";
    }
  });

  it("a note deleted since offers only Copy the text, which copies what is open and saves nothing", async () => {
    await say(true);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    apiMocks.update.mockRejectedValueOnce(fail("worker_error", "No note with id n_1"));
    await type("Plan\nkeep me");
    const c = shownCard();
    expect(c.getAttribute("data-failure")).toBe("gone");
    expect(c.textContent).toContain("This note was deleted after you opened it");
    expect(button("Try again")).toBeUndefined();
    await act(async () => { must(button("Copy the text")).click(); });
    await tick();
    expect(writeText).toHaveBeenCalledWith("Plan\nkeep me");
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it.each(["changed", "unchanged"] as const)("only falls back to Copy the text for the exact %s Notes draft", async condition => {
    await say(true);
    let refuse!: (reason: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    const writeText = vi.fn(() => held);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
    const copied: string[] = [];
    const execCommand = vi.fn(() => { copied.push(editor().value); return true; });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    try {
      apiMocks.update.mockRejectedValueOnce(fail("worker_error", "No note with id n_1"));
      const original = "Plan\nkeep me";
      const newer = "Plan\nnewer unsubmitted words";
      await type(original);
      const field = editor();
      const select = vi.spyOn(field, "select");
      await act(() => { must(button("Copy the text")).click(); });
      expect(writeText).toHaveBeenCalledExactlyOnceWith(original);
      if (condition === "changed") await act(() => {
        field.value = newer;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => { refuse(new Error("synthetic clipboard refusal")); });
      await tick();
      if (condition === "changed") {
        expect(execCommand).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
        expect(editor().value).toBe(newer);
        expect(host.textContent).not.toContain("Copied the text.");
      } else {
        expect(execCommand).toHaveBeenCalledExactlyOnceWith("copy");
        expect(select).toHaveBeenCalledTimes(1);
        expect(copied).toEqual([original]);
      }
      expect(apiMocks.update).toHaveBeenCalledTimes(1);
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (exec) Object.defineProperty(document, "execCommand", exec);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("does not copy unfinished Notes text while the input method is composing", async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const field = editor();
      // "Copy as Markdown" is a row of the toolbar's More menu (portalled: looked up in `document`).
      const copy = async () => {
        await act(() => { must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]')).click(); });
        return must([...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === "Copy as Markdown"));
      };
      await act(() => {
        field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        field.value = "Plan\nunfinished";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      { const row = await copy(); await act(() => row.click()); }
      expect(writeText).not.toHaveBeenCalled();
      await act(() => {
        field.value = "Plan\n完成";
        field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      });
      expect(writeText).not.toHaveBeenCalled();
      { const row = await copy(); await act(() => row.click()); }
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Plan\n完成");
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("no storage permission has no button and points to Settings", async () => {
    await say(true);
    apiMocks.update.mockRejectedValueOnce(fail("capability_not_granted", "storage.kv not granted"));
    await type("Plan\nx");
    const c = shownCard();
    expect(c.textContent).toContain("allow storage for Notes in Settings › Apps");
    expect(c.querySelectorAll("button").length).toBeLessThanOrEqual(1); // only Details
    expect(button("Try again")).toBeUndefined();
  });

  it("the lab turned off while the card shows goes back to today's line", async () => {
    await say(true);
    apiMocks.update.mockRejectedValueOnce(fail("network_error", "Failed to fetch"));
    await type("Plan\ny");
    expect(card()?.textContent).toContain("Your text is still open here.");
    expect(card()?.textContent).not.toContain("unchanged");
    await say(false);
    expect(card()).toBeNull();
    expect(host.querySelector(".foot")?.textContent).toContain("Not saved: Failed to fetch");
  });
});
