// A talk in the menu bar window, step by step: Voice says how far it is, the chat says when the answer is in, and the talk decides what
// comes next. Voice is played by hand here; its own half is tested in apps/voice/test/sayit.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { GlanceBot, GlanceChat } from "./glanceChat";
import { createTalker, TALK_LEAVE_MS, TALK_QUIET_MS, TALK_SAY_MS, TALK_WORDS, talkError, type GlanceSaid, type GlanceTalk } from "./glanceTalk";

const voice = (over: Record<string, unknown> = {}) => ({ phase: "ready", muted: false, speaking: false, hearing: false, heard: "", ...over });
function rig(there = true) {
  const told: [string, Record<string, unknown>][] = [];
  const timers: { ms: number; fn: () => void; on: boolean }[] = [];
  const talk = { value: null as GlanceTalk | null }, said = { value: null as GlanceSaid | null };
  let chat: GlanceChat | null = null;
  const ask = vi.fn(), stopRun = vi.fn();
  const t = createTalker({
    tell: (name, args) => { told.push([name, args]); return there; },
    after: (ms, fn) => { const x = { ms, fn, on: true }; timers.push(x); return () => { x.on = false; }; },
    newId: () => "s1", talk, said, chat: () => chat, ask, stopRun,
  });
  const moved = (c: GlanceChat | null) => { chat = c; t.chatMoved(c); };
  return {
    t, talk, said, ask, stopRun, told, moved,
    names: () => told.map(([n]) => n),
    fire: (ms: number) => { const x = timers.filter((y) => y.on && y.ms === ms); x.forEach((y) => { y.on = false; y.fn(); }); return x.length; },
    v: (over: Record<string, unknown>) => t.follow(voice(over)),
    say(words: string) { this.v({ phase: "listening" }); this.v({ phase: "listening", hearing: true }); this.v({ phase: "thinking" }); this.v({ phase: "ready", heard: words }); },
  };
}
const busy = (state = "working"): GlanceChat => ({ at: 1, busy: true, turns: [{ id: "q", who: "you", text: "Hi" }, { id: "a", who: "mini", text: "", state, line: "" }] }) as never;
const done = (text = "Two things.", state = "done"): GlanceChat => ({ at: 2, turns: [{ id: "q", who: "you", text: "Hi" }, { id: "a", who: "mini", text, state }] }) as never;

describe("a talk in the menu bar window", () => {
  it("listens, asks what was said, reads the answer out and listens again", () => {
    const r = rig();
    expect(r.t.start()).toBe(true);
    expect(r.told).toEqual([["voice.sayit", { on: true, recorded: true }], ["voice.listen", { source: "menubar" }]]);
    expect(r.talk.value).toEqual({ phase: "starting" });
    r.v({ phase: "listening" });
    expect(r.talk.value).toEqual({ phase: "listening" });
    r.v({ phase: "listening", hearing: true });
    expect(r.talk.value).toEqual({ phase: "listening", hearing: true });
    r.v({ phase: "thinking" });
    expect(r.talk.value).toEqual({ phase: "reading" });
    r.v({ phase: "ready", heard: "What is on today?" });
    expect(r.ask).toHaveBeenCalledWith("What is on today?", undefined);
    expect(r.talk.value).toEqual({ phase: "thinking" });
    r.moved(busy()); r.moved(done());
    expect(r.told.at(-1)).toEqual(["voice.say", { text: "Two things." }]);
    r.v({ phase: "ready", speaking: true });
    expect(r.talk.value).toEqual({ phase: "speaking" });
    r.v({ phase: "ready" });
    expect(r.told.at(-1)).toEqual(["voice.listen", { source: "menubar" }]);
    expect(r.talk.value).toEqual({ phase: "starting" });
  });
  it("never sends words Voice heard before this turn", () => {
    const r = rig();
    r.t.start();
    r.v({ phase: "ready", heard: "something older" });
    expect(r.ask).not.toHaveBeenCalled();
  });
  it("talks to the bot the window is with", () => {
    const r = rig(), bot = { id: "b1" } as GlanceBot;
    r.t.start(bot); r.say("Anything overdue?");
    expect(r.ask).toHaveBeenCalledWith("Anything overdue?", bot);
  });
  it("says so when Voice is not there", () => {
    const r = rig(false);
    expect(r.t.start()).toBe(false);
    expect(r.talk.value).toBeNull();
  });
  it("lets go of the microphone when nobody speaks, and not while they do", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening" });
    expect(r.fire(TALK_QUIET_MS)).toBe(1);
    expect(r.names().at(-1)).toBe("voice.end");
    expect(r.talk.value).toEqual({ phase: "ready", note: TALK_WORDS.quiet });
    r.t.tap(); r.v({ phase: "listening" }); r.v({ phase: "listening", hearing: true });
    expect(r.fire(TALK_QUIET_MS)).toBe(0);
  });
  it("waits for a press after something it did not catch", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening" }); r.v({ phase: "error", error: { kind: "no_speech", message: "x" } });
    expect(r.talk.value).toEqual({ phase: "ready", note: TALK_WORDS.missed });
  });
  it("the one button sends, interrupts the answer, and stops the work", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening", hearing: true }); r.t.tap();
    expect(r.names().at(-1)).toBe("voice.send");
    r.v({ phase: "thinking" }); r.v({ phase: "ready", heard: "Hi" }); r.moved(busy());
    r.t.tap();
    expect(r.stopRun).toHaveBeenCalledOnce();
    r.moved(done("", "stopped"));
    expect(r.talk.value).toEqual({ phase: "ready" });
    r.t.tap(); r.say("Again"); r.moved(busy()); r.moved(done()); r.v({ phase: "ready", speaking: true });
    r.t.tap();
    expect(r.names().at(-1)).toBe("voice.listen");
  });
  it("goes on without a voice when Voice does not speak", () => {
    const r = rig();
    r.t.start(); r.say("Hi"); r.moved(busy()); r.moved(done());
    r.fire(TALK_SAY_MS);
    expect(r.talk.value).toEqual({ phase: "ready" });
  });
  it("says once that it waits for the person", () => {
    const r = rig();
    r.t.start(); r.say("Send it"); r.moved(busy("waiting")); r.moved(busy("waiting"));
    expect(r.told.filter(([n, a]) => n === "voice.say" && a.text === TALK_WORDS.waiting)).toHaveLength(1);
    expect(r.talk.value?.phase).toBe("thinking");
  });
  it("shows what went wrong, and reads the same recording again when that can help", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening" }); r.v({ phase: "thinking" }); r.v({ phase: "error", error: { kind: "transcribe", message: "The model did not answer." } });
    expect(r.talk.value).toMatchObject({ phase: "error", error: { title: "Your words were not understood" } });
    r.t.retry();
    expect(r.names().at(-1)).toBe("voice.retry");
    r.v({ phase: "ready", heard: "Hi" });
    expect(r.ask).toHaveBeenCalledWith("Hi", undefined);
  });
  it("closing the window ends it; what was being said waits in the box, not sent", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening", hearing: true }); r.t.leave();
    r.v({ phase: "thinking" }); r.v({ phase: "ready", heard: "Remind me to" });
    expect(r.ask).not.toHaveBeenCalled();
    expect(r.said.value).toEqual({ id: "s1", text: "Remind me to" });
    expect(r.talk.value).toBeNull();
    expect(r.names().at(-1)).toBe("voice.end");
    r.t.took("other"); expect(r.said.value).not.toBeNull();
    r.t.took("s1"); expect(r.said.value).toBeNull();
  });
  it("closing it with nothing said ends it at once, and words that never come are not waited for", () => {
    const r = rig();
    r.t.start(); r.v({ phase: "listening" }); r.t.leave();
    expect(r.talk.value).toBeNull();
    r.t.start(); r.v({ phase: "listening", hearing: true }); r.t.leave(); r.fire(TALK_LEAVE_MS);
    expect(r.talk.value).toBeNull();
  });
  it("a lock forgets the words too", () => {
    const r = rig();
    r.said.value = { id: "s1", text: "private" }; r.t.start(); r.t.forget();
    expect([r.talk.value, r.said.value]).toEqual([null, null]);
  });
});

describe("what it says about a problem", () => {
  it("names a place this window can open, and leaves out that Voice cannot", () => {
    expect(talkError({ kind: "setup", message: "x" })).toMatchObject({ fix: "voice" });
    const mic = talkError({ kind: "mic_denied", message: "Allow it in Settings, then try again. Mini can't open these settings for you.", steps: ["One"] });
    expect(mic).toEqual({ title: "Mini can't use the microphone", text: "Allow it in Settings, then try again.", steps: ["One"], fix: "microphone" });
    expect(talkError({ kind: "transcribe", message: "Set up a model in Settings › Agent › Models." })).toMatchObject({ fix: "models" });
    expect(talkError(null)).toEqual({ title: "That did not work", text: "Something went wrong." });
  });
});
