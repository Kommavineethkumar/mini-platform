// @vitest-environment happy-dom
// Ask more: a recent request goes on in its own chat, which knows what was asked before, and Open this chat finds it in Agent. The chat is
// told only to Voice's own view, and is never in what is published or kept.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { VoiceController, type Platform } from "../src/controller";
import { copyFor } from "../src/core/copy";
import type { AskResult } from "../src/core/ownCalls";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import { SessionProvider } from "../src/session/provider";
import { HistoryList } from "../src/ui/LiveBits";
import type { Chats } from "../src/ui/useChats";

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = async (n = 80) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function rig(o: { settings?: Partial<VoiceSettings>; pinned?: string; ask?: (chat: string) => Promise<{ status?: string; text?: string }> } = {}) {
  let now = 1_000;
  const words: string[] = [], asked: { prompt: string; chat: string; must: boolean }[] = [], left: string[] = [], published: unknown[] = [];
  const p = {
    settings: () => ({ ...DEFAULTS, speakReplies: false, ...o.settings }), now: () => ++now, sleep: async () => {}, after: () => () => {}, navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never), webSpeech: null, canRecord: () => true,
    startRecording: async () => ({ stop: async () => ({ audio: async () => new Blob(), mime: "audio/webm", durationMs: 2_000, peak: 0.5 }), cancel() {} }), startMeter: async () => null,
    transcribe: async () => words.shift() ?? "", listRuns: async () => [], getRun: async () => ({ status: "running" }), handOff: () => {}, notify: () => {}, tts: null,
    bots: async () => [{ id: "b1", title: "Scout" }], target: async () => o.pinned ?? "", leave: async (to: { title: string }, text: string) => { left.push(`${to.title}: ${text}`); },
    ask: async (prompt: string, chat: string, mustExist: boolean) => { asked.push({ prompt, chat, must: mustExist }); return o.ask ? o.ask(chat) : { status: "done", text: "It is on Tuesday." }; },
  } as unknown as Platform;
  const ctl = new VoiceController(p);
  let onCall: ((n: string, a: unknown, from: { appId: string }) => unknown) | undefined;
  new SessionProvider({
    ctl, activities: null, settings: () => ({ ...DEFAULTS }), now: () => now, shortcut: () => ({ accelerator: "", supported: true, registered: false }),
    provide: (_l, x) => { onCall = x.onCall; return { publish: (s: unknown) => { published.push(s); }, signal() {}, close() {} }; },
  });
  const call = async (n: string, a?: unknown, appId = "dev.mini.voice") => must(onCall)(n, a ?? null, { appId });
  const finish = async (text: string) => { words.push(text); await flush(); await ctl.stop(); await flush(); };
  const say = async (text: string) => { await ctl.start("button"); await finish(text); };
  return { ctl, asked, left, published, call, say, finish };
}

describe("going on in a request's own chat", () => {
  it("listens, and sends what is said to the chat of that request, not a new one", async () => {
    const r = rig();
    await r.say("When is the launch"); r.ctl.end();
    await r.say("Book the van"); r.ctl.end();
    const [launch, van] = r.asked.map((a) => a.chat);
    expect(launch).not.toBe(van);
    expect(await r.call("chats")).toEqual({ h1: launch, h2: van });
    expect(await r.call("more", { id: "h1" })).toEqual({ sent: true });
    await flush();
    expect(r.ctl.s.phase).toBe("listening");
    expect(copyFor(r.ctl.s, "listening", "listen").text).toBe("Go ahead. Mini remembers what you asked before.");
    await r.finish("And who runs it");
    expect(r.asked[2]).toEqual({ prompt: "And who runs it", chat: launch, must: true });
  });

  it("goes before the bot Talk to names, and still hands over to a bot the person names", async () => {
    const r = rig({ pinned: "b1" });
    await r.say("Check the build"); r.ctl.end();
    expect(r.asked[0]?.chat).toBe("b1");
    const other = rig({ pinned: "" });
    await other.say("When is the launch"); other.ctl.end();
    await other.call("more", { id: "h1" });
    await other.finish("Ask Scout to check the build");
    expect(other.asked[1]).toEqual({ prompt: "check the build", chat: "b1", must: true });
  });

  it("keeps a follow-up in the same session in the same chat", async () => {
    const r = rig({ settings: { afterReply: "listen" } });
    await r.say("When is the launch");
    await r.finish("And who runs it");
    expect(r.asked).toHaveLength(2);
    expect(r.asked[1]?.chat).toBe(r.asked[0]?.chat);
  });

  it("starts over when that chat was deleted, instead of failing again and again", async () => {
    let gone = "";
    const r = rig({ ask: async (chat) => { if (chat === gone) throw Object.assign(new Error("no"), { code: "not_found" }); return { status: "done", text: "Yes." }; } });
    await r.say("When is the launch"); r.ctl.end();
    gone = must(r.asked[0]).chat;
    await r.call("more", { id: "h1" });
    await r.finish("And who runs it");
    expect(r.ctl.s.error?.message).toMatch(/was deleted/);
    r.ctl.retry(); await flush();
    expect(r.asked.at(-1)?.prompt).toBe("And who runs it");
    expect(r.asked.at(-1)?.chat).not.toBe(gone);
    expect(r.ctl.s.phase).toBe("answering");
  });

  it("leaves it as a message when that chat is still busy", async () => {
    let busy = false;
    const r = rig({ ask: async () => { if (busy) throw Object.assign(new Error("busy"), { reason: "chat_busy" }); return { status: "done", text: "Yes." }; } });
    await r.say("When is the launch"); r.ctl.end();
    busy = true;
    await r.call("more", { id: "h1" });
    await r.finish("And who runs it");
    expect(r.left).toEqual(["That chat: And who runs it"]);
  });

  it("does not cut into a turn, and knows nothing of a row it never had", async () => {
    const r = rig();
    await r.say("When is the launch"); r.ctl.end();
    await r.ctl.start("button"); await flush();
    expect(await r.call("more", { id: "h1" })).toEqual({ sent: false, reason: "busy" });
    expect(await r.call("more", { id: "kept5" })).toEqual({ sent: false });
  });

  it("tells no other app which chat it was", async () => {
    const r = rig();
    await r.say("When is the launch");
    const chat = must(r.asked[0]).chat;
    expect(JSON.stringify(r.published)).toContain("When is the launch");
    expect(JSON.stringify(r.published)).not.toContain(chat);
    await expect(r.call("chats", null, "dev.mini.island")).rejects.toThrow(/Unknown call/);
    await expect(r.call("more", { id: "h1" }, "dev.mini.island")).rejects.toThrow(/Unknown call/);
  });
});

describe("in the list", () => {
  let root: HTMLDivElement | null = null;
  afterEach(async () => {
    const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; }
    document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
  });
  const row = (id: string, at: number, agent = "done") => ({ id, text: `Request ${id}`, at, agent, reply: "Yes." });
  async function open(over: Partial<VoiceSessionState>, chats: Chats, onMore = vi.fn(async (_: string): Promise<AskResult | undefined> => ({ sent: true }))) {
    const el = document.createElement("div"); root = el; document.body.append(el);
    const onOpenChat = vi.fn();
    await act(() => render(<HistoryList s={{ ...emptyVoiceSession(), ...over }} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} chats={chats} onMore={onMore} onOpenChat={onOpenChat} />, el));
    const inline = () => [...el.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === "Ask more");
    const menu = async (i: number) => { await act(async () => { must(el.querySelectorAll<HTMLButtonElement>("button[aria-haspopup]")[i]).click(); await flush(); }); return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]; };
    return { el, inline, menu, onMore, onOpenChat };
  }
  it("offers it once, on the newest answer, and in the menu of the others", async () => {
    const r = await open({ history: [row("h2", 2), row("h1", 1)] }, { h1: "c1", h2: "c2" });
    expect(r.inline()).toHaveLength(1);
    await act(async () => { must(r.inline()[0]).click(); await flush(); });
    expect(r.onMore).toHaveBeenCalledWith("h2");
    const rows = await r.menu(1);
    const names = rows.map((b) => b.textContent?.trim());
    expect(names).toEqual(expect.arrayContaining(["Ask more", "Open this chat"]));
    await act(async () => { must(rows.find((b) => b.textContent?.trim() === "Open this chat")).click(); await flush(); });
    expect(r.onOpenChat).toHaveBeenCalledWith("c1");
  });
  it("is not there while the Agent is still at it, during a session, or for a row without a chat", async () => {
    const r = await open({ history: [row("h1", 1, "running")] }, { h1: "c1" });
    expect(r.inline()).toHaveLength(0);
    expect((await r.menu(0)).map((b) => b.textContent?.trim())).toContain("Open this chat");
    act(() => { if (root) render(null, root); });
    expect((await open({ history: [row("h1", 1)] }, {})).inline()).toHaveLength(0);
    act(() => { if (root) render(null, root); });
    expect((await open({ phase: "listening", history: [row("h1", 1)] }, { h1: "c1" })).inline()).toHaveLength(0);
  });
  it("says why when it did not start", async () => {
    const answers: (AskResult | undefined)[] = [undefined, { sent: false, reason: "busy" }, { sent: false }];
    const r = await open({ history: [row("h1", 1)] }, { h1: "c1" }, vi.fn(async (_: string) => answers.shift()));
    for (const words of [/did not answer/, /in the middle of something/, /not known any more/]) {
      await act(async () => { must(r.inline()[0]).click(); await flush(); });
      expect(must(r.el.querySelector(".hist-status")).textContent).toMatch(words);
    }
  });
});
