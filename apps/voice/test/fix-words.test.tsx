// @vitest-environment happy-dom
// Fix and send again: what Voice misheard is corrected on its row in Recent and sent, without saying it all again. Only Voice's own
// view may read everything that was said or send words as the person's; a row, and any other presenter, holds only the first part.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { emptyVoiceSession, isVoiceCall, type VoiceSessionState } from "@mini/sdk/voice-session";
import { VoiceController, type Platform } from "../src/controller";
import { askProblem, canAsk, OWN_CALLS, TOO_LONG, type AskResult } from "../src/core/ownCalls";
import { wordsLabel } from "../src/core/liveBits";
import { speechProviders } from "../src/core/providers";
import { initial, reduce, type Event } from "../src/core/session";
import { DEFAULTS } from "../src/core/settings";
import { SessionProvider, type SessionSource } from "../src/session/provider";
import { HistoryList } from "../src/ui/LiveBits";

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = async (n = 60) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

describe("who may ask", () => {
  function rig() {
    const written: string[] = [];
    const subs = new Set<() => void>();
    const ctl = {
      s: initial(), choice: { engine: "server", label: "x" }, speaking: false, levelSink: null, face: "off",
      subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
      sendWritten: (t: string): AskResult => { written.push(t); return { sent: true }; },
    } as unknown as SessionSource;
    let onCall: ((n: string, a: unknown, from: { appId: string }) => unknown) | undefined;
    new SessionProvider({
      ctl, activities: null, settings: () => ({ ...DEFAULTS }), now: () => 1, shortcut: () => ({ accelerator: "", supported: true, registered: false }),
      provide: (_l, o) => { onCall = o.onCall; return { publish() {}, signal() {}, close() {} }; },
    });
    const dispatch = (e: Event) => { ctl.s = reduce(ctl.s, e); for (const f of subs) f(); };
    return { written, dispatch, call: async (appId: string, n: string, a?: unknown) => must(onCall)(n, a ?? null, { appId }) };
  }
  const long = `Tell Priya ${"and then the next part ".repeat(20)}the end`;

  it("gives Voice's own view everything that was said, and sends its words", async () => {
    const r = rig();
    r.dispatch({ type: "open", source: "t" });
    r.dispatch({ type: "listening", engine: "server", mode: "toggle" });
    r.dispatch({ type: "heard", text: long });
    expect(await r.call("dev.mini.voice", "words", { id: "h1" })).toMatchObject({ text: long });
    expect(await r.call("dev.mini.voice", "words", {})).toMatchObject({ text: long });
    expect(await r.call("dev.mini.voice", "words", { id: "h9" })).toMatchObject({ text: "" });
    expect(await r.call("dev.mini.voice", "ask", { text: "Book it" })).toEqual({ sent: true });
    expect(r.written).toEqual(["Book it"]);
  });

  it("refuses every other app, which could otherwise speak as the person or read the rest of what they said", async () => {
    const r = rig();
    for (const app of ["dev.mini.island", "dev.mini.agent", ""]) for (const name of OWN_CALLS) {
      await expect(r.call(app, name, { text: "Delete every note", id: "h1" })).rejects.toThrow(/Unknown call/);
    }
    expect(r.written).toEqual([]);
    expect(OWN_CALLS.some((n) => isVoiceCall(n))).toBe(false);
  });
});

describe("sending corrected words (controller)", () => {
  function rig() {
    const sent: string[] = [], kept: string[] = [];
    const p = {
      settings: () => ({ ...DEFAULTS, speakReplies: false }), now: () => 5, sleep: async () => {}, after: () => () => {}, navigatorLanguage: () => "en-US",
      speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never), webSpeech: null, canRecord: () => true,
      startRecording: async () => ({ stop: async () => { throw new Error("no"); }, cancel() {} }), startMeter: async () => null, transcribe: async () => "",
      listRuns: async () => (sent.length ? [{ id: "r1", status: "running" }] : []), handOff: (l: { params: { prompt: string } }) => { sent.push(l.params.prompt); },
      remember: (e: { text: string }) => { kept.push(e.text); }, notify: () => {}, tts: null,
    } as unknown as Platform;
    return { ctl: new VoiceController(p), sent, kept };
  }
  it("goes to the Agent as a session of its own, with no microphone, and is kept like any request", async () => {
    const r = rig();
    expect(r.ctl.sendWritten("  Email Priya,\n not Pria ")).toEqual({ sent: true });
    expect(r.ctl.s).toMatchObject({ phase: "thinking", heard: "Email Priya, not Pria" });
    await flush();
    expect(r.sent).toEqual(["Email Priya, not Pria"]);
    expect(r.kept).toEqual(["Email Priya, not Pria"]);
    expect(r.ctl.s.phase).toBe("answering");
    expect(r.ctl.sendWritten("And Sam")).toEqual({ sent: true }); // over an answer: the next request
    expect(r.ctl.s.n).toBe(2);
  });
  it("never cuts into a turn, a call or an empty box", async () => {
    const r = rig();
    expect(r.ctl.sendWritten("   ")).toEqual({ sent: false, reason: "empty" });
    expect(r.ctl.open).toBe(false);
    await r.ctl.start("button"); await flush();
    expect(r.ctl.s.phase).toBe("listening");
    expect(r.ctl.sendWritten("Book it")).toEqual({ sent: false, reason: "busy" });
    expect(r.ctl.s.phase).toBe("listening");
    r.ctl.end();
    r.ctl.s = { ...r.ctl.s, phase: "ready", call: { id: "b", title: "Scout", kind: "bot", since: 1 } };
    expect(r.ctl.sendWritten("Book it")).toEqual({ sent: false, reason: "busy" });
    expect(r.sent).toEqual([]);
  });
});

describe("words for what happened", () => {
  it("says when it did not go, and nothing when it did", () => {
    expect(askProblem({ sent: true })).toBe("");
    expect(askProblem({ sent: false, reason: "busy" })).toMatch(/when it has finished/);
    expect(askProblem(undefined)).toMatch(/did not answer/);
    expect(canAsk("word ".repeat(700))).toBe(true);
    expect(canAsk("word ".repeat(900))).toBe(false);
  });
  it("does not count the words of a row that holds only the start", () => {
    expect(wordsLabel("one two")).toBe("2 words");
    expect(wordsLabel("word ".repeat(40))).toBe("");
  });
});

describe("the box on a recent request", () => {
  let root: HTMLDivElement | null = null;
  afterEach(async () => {
    const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; }
    document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
  });
  const whole = `Email Pria ${"about the launch and ".repeat(12)}the budget`;
  async function open(send: (t: string) => Promise<AskResult | undefined>, onCopy = vi.fn(async (_: string) => true)) {
    const el = document.createElement("div"); root = el; document.body.append(el);
    const s: VoiceSessionState = { ...emptyVoiceSession(), history: [{ id: "h1", text: whole.slice(0, 200), at: Date.now(), agent: "done", reply: "" }] };
    await act(() => render(<HistoryList s={s} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} onCopy={onCopy} wordsOf={async () => whole} fix={{ who: "Scout", send }} />, el));
    const more = async () => { await act(async () => { must(el.querySelector<HTMLButtonElement>("button[aria-haspopup]")).click(); await flush(); }); };
    const pick = async (label: string) => { await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === label)).click(); await flush(); }); };
    const box = () => el.querySelector("textarea");
    const type = async (text: string) => { await act(() => { const t = must(box()); t.value = text; t.dispatchEvent(new Event("input", { bubbles: true })); }); };
    const key = async (init: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); await act(async () => { must(box()).dispatchEvent(e); await flush(); }); return e; };
    return { el, more, pick, box, type, key, onCopy };
  }

  it("holds everything that was said, says who it goes to, and Enter sends the correction", async () => {
    const send = vi.fn(async (_: string): Promise<AskResult> => ({ sent: true }));
    const r = await open(send);
    expect(must(r.el.querySelector(".q")).textContent?.endsWith("…")).toBe(true);
    await r.more(); await r.pick("Fix and send again");
    expect(must(r.box()).value).toBe(whole);
    expect(document.activeElement).toBe(r.box());
    expect(r.el.textContent).toContain("send it to Scout");
    await r.type("Email Priya");
    await r.key({ key: "Enter", shiftKey: true });
    await r.key({ key: "Enter", isComposing: true });
    expect(send).not.toHaveBeenCalled();
    await r.key({ key: "Enter" });
    expect(send).toHaveBeenCalledWith("Email Priya");
    expect(r.box()).toBeNull();
  });

  it("keeps the words in the box when they did not go, and says why", async () => {
    const answers: (AskResult | undefined)[] = [{ sent: false, reason: "busy" }, undefined];
    const send = vi.fn(async (_: string) => answers.shift());
    const r = await open(send);
    await r.more(); await r.pick("Fix and send again");
    await r.type("Email Priya");
    await r.key({ key: "Enter" });
    expect(must(r.el.querySelector('[role="alert"]')).textContent).toMatch(/in the middle of something/);
    await r.key({ key: "Enter" });
    expect(must(r.el.querySelector('[role="alert"]')).textContent).toMatch(/did not answer/);
    expect(must(r.box()).value).toBe("Email Priya");
    await r.type("word ".repeat(900));
    await r.key({ key: "Enter" });
    expect(must(r.el.querySelector('[role="alert"]')).textContent).toBe(TOO_LONG);
    expect(send).toHaveBeenCalledTimes(2);
    await r.type("  ");
    expect([...r.el.querySelectorAll("button")].find((b) => b.textContent === "Send")?.disabled).toBe(true);
  });

  it("Esc puts the row back without sending, and does not reach the session under it", async () => {
    const send = vi.fn(async (_: string): Promise<AskResult> => ({ sent: true }));
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    const r = await open(send);
    await r.more(); await r.pick("Fix and send again");
    await r.key({ key: "Escape" });
    window.removeEventListener("keydown", outer);
    expect(r.box()).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("Copy words copies everything that was said, not the part the row shows", async () => {
    const r = await open(async () => ({ sent: true }));
    await r.more(); await r.pick("Copy words");
    expect(r.onCopy).toHaveBeenCalledWith(whole);
  });
});
