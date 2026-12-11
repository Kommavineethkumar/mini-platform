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
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const commands = vi.hoisted(() => new Set<(cmd: { name: string; args?: unknown }) => void>());
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => { if (ev !== "command") return () => {}; commands.add(fn); return () => { commands.delete(fn); }; },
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
