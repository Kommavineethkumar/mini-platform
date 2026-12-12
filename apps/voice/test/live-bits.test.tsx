// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closingSeconds, emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { CLOSING_WARN_MS, closingAnnouncement, historyId, keepView, replayMessage } from "../src/core/liveBits";
import { ClosingCountdown, HistoryList, StatusCard } from "../src/ui/LiveBits";
/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

let root: HTMLDivElement | null = null;
const mount = async (node: preact.ComponentChild) => {
  root = document.createElement("div");
  document.body.append(root);
  const el = root;
  await act(() => render(node, el));
  return el;
};
afterEach(async () => { const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } vi.useRealTimers(); });
const button = (r: HTMLElement, text: string) => [...r.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const state = (o: Partial<VoiceSessionState>): VoiceSessionState => ({ ...emptyVoiceSession(), ...o });

describe("closing countdown wording (VOI-02)", () => {
  it("counts whole seconds and never below zero", () => {
    expect(closingSeconds(null, 0)).toBeNull();
    expect(closingSeconds(15_000, 0)).toBe(15);
    expect(closingSeconds(15_000, 14_001)).toBe(1);
    expect(closingSeconds(15_000, 20_000)).toBe(0);
  });
  it("is said once when it starts and at a few marks, not every second", () => {
    expect(closingAnnouncement(15, true)).toMatch(/closes in 15 seconds.*Keep listening/);
    expect(closingAnnouncement(12, false)).toBeNull();
    expect(closingAnnouncement(10, false)).toBe("Closing in 10 seconds.");
    expect(closingAnnouncement(5, false)).toBe("Closing in 5 seconds.");
  });
});

describe("ClosingCountdown", () => {
  it("shows nothing until the session is closing", async () => {
    const r = await mount(<ClosingCountdown closesAt={null} call={vi.fn()} />);
    expect(r.textContent).toBe("");
  });
  it("shows Closing in N s, ticks down, says it politely, and Keep listening calls keep", async () => {
    vi.useFakeTimers();
    let now = 100_000;
    const call = vi.fn(async () => ({ ok: true }));
    const r = await mount(<ClosingCountdown closesAt={now + CLOSING_WARN_MS} call={call} now={() => now} />);
    expect(r.textContent).toContain("Closing in 15 s");
    const live = must(r.querySelector('[role="status"]'));
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toMatch(/closes in 15 seconds/);
    expect(must(r.querySelector(".closing-bar")).getAttribute("aria-hidden")).toBe("true");
    now += 5_000;
    await act(() => { vi.advanceTimersByTime(250); });
    expect(r.textContent).toContain("Closing in 10 s");
    expect(live.textContent).toBe("Closing in 10 seconds.");
    now += 1_000;
    await act(() => { vi.advanceTimersByTime(250); });
    expect(r.textContent).toContain("Closing in 9 s");
    expect(live.textContent).toBe("Closing in 10 seconds."); // not re-read every second
    await act(() => { must(button(r, "Keep listening")).click(); });
    expect(call).toHaveBeenCalledWith("keep");
  });
});

describe("StatusCard (VOI-06)", () => {
  it("shows status, provider and shortcut, and each Change link opens its setting", async () => {
    const onSettings = vi.fn();
    const r = await mount(<StatusCard s={state({ engineLabel: "OpenAI · gpt-4o-transcribe" })} shortcut="⌥Space" onSettings={onSettings} />);
    expect(r.querySelector('[aria-label="Voice status"]')).not.toBeNull();
    expect(r.textContent).toContain("Ready");
    expect(r.textContent).toContain("OpenAI · gpt-4o-transcribe");
    expect(r.textContent).toContain("⌥Space");
    await act(() => { must(button(r, "Change provider")).click(); });
    await act(() => { must(button(r, "Change shortcut")).click(); });
    expect(onSettings.mock.calls).toEqual([["provider"], ["shortcut"]]);
  });
});

describe("HistoryList (VOI-06)", () => {
  const history = [
    { id: historyId(4), text: "what's on today?", at: Date.now(), agent: "done", reply: "Design crit at 3:00." },
    { id: historyId(3), text: "open the release dashboard", at: Date.now() - 60_000, agent: "running", reply: "" },
  ];
  it("replays a row's answer through say and says what happened", async () => {
    const call = vi.fn(async (name: string) => (name === "say" ? { spoken: true } : { ok: true }));
    const r = await mount(<HistoryList s={state({ history })} call={call as never} pill={() => null} onOpenAgent={vi.fn()} />);
    const replays = [...r.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Replay");
    expect(replays).toHaveLength(1); // a row with no answer yet has nothing to replay
    expect(must(replays[0]).getAttribute("aria-label")).toBe("Replay the answer to “what's on today?”");
    await act(async () => { must(replays[0]).click(); await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("say", { text: "Design crit at 3:00." });
    expect(must(r.querySelector(".hist-status")).textContent).toBe("Replaying the answer.");
    expect(button(r, "Stop")).toBeUndefined(); // no session is open
  });
  it("Keep this hands what was heard, and only that, to Notes' sheet as a transcript", async () => {
    const onKeep = vi.fn();
    const r = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} onKeep={onKeep} />);
    const keeps = [...r.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Keep this");
    expect(keeps).toHaveLength(2);
    expect(must(keeps[0]).getAttribute("aria-label")).toBe("Keep “what's on today?” in Notes");
    await act(async () => { must(keeps[0]).click(); });
    expect(onKeep).toHaveBeenCalledWith("what's on today?");
    expect(keepView("  what's on today? ")).toEqual({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "Said to Voice", text: "what's on today?", app: "Voice", kind: "transcript", prefer: "page" } } });
    expect(keepView("   ")).toBeNull();
    // Without a place to keep it (an older host view), there is no button.
    const bare = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} />);
    expect(button(bare, "Keep this")).toBeUndefined();
  });
  it("says why a replay was not spoken", () => {
    expect(replayMessage({ spoken: false, reason: "busy" })).toMatch(/listening/);
    expect(replayMessage({ spoken: false, reason: "replies_off" })).toMatch(/Spoken replies are off/);
    expect(replayMessage(undefined)).toMatch(/did not answer/);
  });
  it("offers Stop only on the session that is still going, and ends it", async () => {
    const call = vi.fn(async () => ({ ok: true }));
    const r = await mount(<HistoryList s={state({ phase: "answering", n: 4, history })} call={call} pill={() => null} onOpenAgent={vi.fn()} />);
    const stops = [...r.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Stop");
    expect(stops).toHaveLength(1);
    expect(must(must(stops[0]).closest("li")).textContent).toContain("what's on today?");
    await act(async () => { must(stops[0]).click(); await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("end");
    expect(must(r.querySelector(".hist-status")).textContent).toMatch(/Stopped/);
    expect([...r.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Open Agent")).toHaveLength(2);
  });
});
