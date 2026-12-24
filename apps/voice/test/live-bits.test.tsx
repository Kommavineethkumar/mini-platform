// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { closingSeconds, emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { CLOSING_WARN_MS, COPIED, COPY_FAILED, COPY_LABEL, closingAnnouncement, historyId, keepView, replayMessage, wordsToSend, wordsLabel } from "../src/core/liveBits";
import { ClosingCountdown, HistoryList } from "../src/ui/LiveBits";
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
afterEach(async () => {
  const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } vi.useRealTimers();
  document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
});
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

describe("HistoryList (VOI-06)", () => {
  const history = [
    { id: historyId(4), text: "what's on today?", at: Date.now(), agent: "done", reply: "Design crit at 3:00." },
    { id: historyId(3), text: "open the release dashboard", at: Date.now() - 60_000, agent: "running", reply: "" },
  ];
  const more = (r: HTMLElement, text: string) => r.querySelector<HTMLButtonElement>(`button[aria-label="More for “${text}”"]`);
  /** Opens a row's More menu (drawn in the overlay root, outside the row). */
  const openMore = async (r: HTMLElement, text: string) => { await act(() => { must(more(r, text)).click(); }); };
  const menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((t) => t.textContent?.trim() === label);
  const menuLabels = () => [...document.querySelectorAll('[role="menuitem"]')].map((t) => t.textContent?.trim());

  it("replays a row's answer through say and says what happened", async () => {
    const call = vi.fn(async (name: string) => (name === "say" ? { spoken: true } : { ok: true }));
    const r = await mount(<HistoryList s={state({ history })} call={call as never} pill={() => null} onOpenAgent={vi.fn()} />);
    // A row with no answer, no open session and no place to keep it has nothing in a More menu, so no button.
    expect(more(r, "open the release dashboard")).toBeNull();
    expect(must(more(r, "what's on today?")).getAttribute("aria-haspopup")).toBe("menu");
    await openMore(r, "what's on today?");
    expect(menuLabels()).toEqual(["Replay answer"]); // no session is open: no Stop
    await act(async () => { must(menuItem("Replay answer")).click(); await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("say", { text: "Design crit at 3:00." });
    expect(must(r.querySelector(".hist-status")).textContent).toBe("Replaying the answer.");
    expect(document.querySelector('[role="menu"]')).toBeNull(); // the menu closed on the pick
  });
  it("opens a cut answer from its More menu, and folds it again", async () => {
    const r = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} />);
    Object.defineProperty(must(r.querySelector(".a")), "scrollHeight", { configurable: true, get: () => 90 }); // cut at two lines
    await openMore(r, "what's on today?");
    await act(() => { must(menuItem("Show more of the answer")).click(); });
    expect(must(r.querySelector(".a")).classList.contains("whole")).toBe(true);
    await openMore(r, "what's on today?");
    await act(() => { must(menuItem("Show less")).click(); });
    expect(must(r.querySelector(".a")).classList.contains("whole")).toBe(false);
  });
  it("Keep in Notes hands what was heard, and only that, to Notes' sheet as a transcript", async () => {
    const onKeep = vi.fn();
    const r = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} onKeep={onKeep} />);
    expect(more(r, "open the release dashboard")).not.toBeNull(); // it can be kept
    await openMore(r, "what's on today?");
    expect(menuLabels()).toEqual(["Replay answer", "Keep in Notes"]);
    await act(async () => { must(menuItem("Keep in Notes")).click(); });
    expect(onKeep).toHaveBeenCalledWith("what's on today?");
    expect(keepView("  what's on today? ")).toEqual({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "Said to Voice", text: "what's on today?", app: "Voice", kind: "transcript", prefer: "page" } } });
    expect(keepView("   ")).toBeNull();
  });
  it("Send to… hands on what was said with the answer, and asks for the whole of a long one", async () => {
    const onSend = vi.fn(), words = "word ".repeat(60).trim();
    const call = vi.fn(async (name: string) => (name === "words" ? { text: `${words} and the end`, reply: "Done." } : undefined));
    const rows = [...history, { id: "h1", text: words.slice(0, 200), at: 1, agent: "done", reply: "Done." }];
    const r = await mount(<HistoryList s={state({ history: rows })} call={call as never} pill={() => null} onOpenAgent={vi.fn()} onSend={onSend} />);
    await openMore(r, "what's on today?");
    await act(async () => { must(menuItem("Send to…")).click(); });
    expect(onSend).toHaveBeenLastCalledWith("what's on today?", "Design crit at 3:00.");
    expect(call).not.toHaveBeenCalled();
    await openMore(r, words.slice(0, 200));
    await act(async () => { must(menuItem("Send to…")).click(); await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("words", { id: "h1" });
    expect(onSend).toHaveBeenLastCalledWith(`${words} and the end`, "Done.");
  });
  it("names what is sent by its first words", () => {
    expect(wordsToSend(" Rerun the\nfailing shard ", "On it.")).toEqual({ title: "Rerun the failing shard", text: "Rerun the\nfailing shard\n\nMini answered: On it." });
    expect(wordsToSend("Hello", "", "Scout")).toEqual({ title: "Hello", text: "Hello" });
    expect(must(wordsToSend("word ".repeat(60), "")).title.length).toBeLessThanOrEqual(80);
    expect(wordsToSend("  ", "x")).toBeNull();
  });
  it("has no Keep in Notes without a place to keep it (an older host view)", async () => {
    const bare = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} />);
    await openMore(bare, "what's on today?");
    expect(menuItem("Keep in Notes")).toBeUndefined();
  });
  it("says why a replay was not spoken", () => {
    expect(replayMessage({ spoken: false, reason: "busy" })).toMatch(/listening/);
    expect(replayMessage({ spoken: false, reason: "replies_off" })).toMatch(/Speak replies is off/);
    expect(replayMessage(undefined)).toMatch(/did not answer/);
  });
  it("offers Stop this session only on the session that is still going, and ends it", async () => {
    const call = vi.fn(async () => ({ ok: true }));
    const onOpenAgent = vi.fn();
    const r = await mount(<HistoryList s={state({ phase: "answering", n: 4, history })} call={call} pill={() => null} onOpenAgent={onOpenAgent} />);
    expect(more(r, "open the release dashboard")).toBeNull(); // not the open session, no answer
    await openMore(r, "what's on today?");
    expect(menuLabels()).toEqual(["Replay answer", "Stop this session"]);
    expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(1);
    await act(async () => { must(menuItem("Stop this session")).click(); await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("end");
    expect(must(r.querySelector(".hist-status")).textContent).toMatch(/Stopped/);
  });
  it("says Open Agent once, on the heading row, and keeps each row to one button", async () => {
    const onOpenAgent = vi.fn();
    const r = await mount(<HistoryList s={state({ phase: "answering", n: 4, history })} call={vi.fn() as never} pill={() => null} onOpenAgent={onOpenAgent} onKeep={vi.fn()} />);
    const open = [...r.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Open Agent");
    expect(open).toHaveLength(1);
    expect(must(open[0]).closest("li")).toBeNull();
    await act(() => { must(open[0]).click(); });
    expect(onOpenAgent).toHaveBeenCalledTimes(1);
    for (const li of r.querySelectorAll("li")) expect(li.querySelectorAll("button").length).toBeLessThanOrEqual(1);
  });
});

describe("Copy words", () => {
  const history = [{ id: historyId(2), text: "book the small room at 3", at: Date.now(), agent: null, reply: "" }];
  it("copies what was heard from a row's More menu and says so", async () => {
    const onCopy = vi.fn(async () => true);
    const r = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} onCopy={onCopy} />);
    await act(() => { must(r.querySelector<HTMLButtonElement>('button[aria-label="More for “book the small room at 3”"]')).click(); });
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((t) => t.textContent?.trim() === COPY_LABEL);
    await act(async () => { must(item).click(); await Promise.resolve(); });
    expect(onCopy).toHaveBeenCalledWith("book the small room at 3");
    expect(must(r.querySelector(".hist-status")).textContent).toBe(COPIED);
  });
  it("says when the clipboard refused", async () => {
    const r = await mount(<HistoryList s={state({ history })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} onCopy={async () => false} />);
    await act(() => { must(r.querySelector<HTMLButtonElement>("button[aria-haspopup]")).click(); });
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((t) => t.textContent?.trim() === COPY_LABEL);
    await act(async () => { must(item).click(); await Promise.resolve(); });
    expect(must(r.querySelector(".hist-status")).textContent).toBe(COPY_FAILED);
  });
});

describe("word count on a recent request", () => {
  it("counts the words heard", () => {
    expect(wordsLabel("")).toBe("");
    expect(wordsLabel("  hello ")).toBe("1 word");
    expect(wordsLabel("book the  small room\nat 3")).toBe("6 words");
  });
  it("shows on each row beside when it was said", async () => {
    const r = await mount(<HistoryList s={state({ history: [{ id: historyId(1), text: "what's on today?", at: Date.now(), agent: null, reply: "" }] })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} />);
    expect(must(r.querySelector(".hist-words")).textContent).toBe("· 3 words");
  });
});

describe("empty recent requests", () => {
  it("says what shows here when nothing was asked yet", async () => {
    const r = await mount(<HistoryList s={state({ history: [] })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} empty />);
    expect(must(r.querySelector(".hist-empty")).textContent).toMatch(/Nothing yet/);
  });
  it("stays out when the caller does not ask for it", async () => {
    const r = await mount(<HistoryList s={state({ history: [] })} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} />);
    expect(r.querySelector(".hist-empty")).toBeNull();
  });
});
