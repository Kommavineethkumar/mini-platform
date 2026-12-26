// @vitest-environment happy-dom
// Read aloud in the Notes view, with a voice made for the test: from the caret, word by word, pause and go on, speed, edits while it
// reads, and what is said where there is no voice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), openView: vi.fn(async () => {}),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); } },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { App } from "../src/App";
import { forgetPrefs } from "../src/aloud/prefs";
import "../src/aloud/Aloud";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
class Utterance { voice: { name: string } | null = null; lang = ""; rate = 1; onstart?: () => void; onend?: () => void; onerror?: (e: unknown) => void; onboundary?: (e: unknown) => void; constructor(readonly text: string) {} }
class Synth extends EventTarget {
  voices: object[] = []; said: Utterance[] = []; now: Utterance | null = null; paused = false; pending = false; cancels = 0;
  get speaking() { return !!this.now; }
  getVoices() { return this.voices; }
  speak(u: Utterance) { this.said.push(u); this.now = u; u.onstart?.(); }
  // As real engines do: an error for what was broken off.
  cancel() { this.cancels++; const u = this.now; this.now = null; u?.onerror?.({ error: "interrupted" }); }
  resume() {}
  word(w: string) { const u = this.now; u?.onboundary?.({ name: "word", charIndex: u.text.indexOf(w), charLength: w.length }); }
  end() { const u = this.now; this.now = null; u?.onend?.(); }
}
const VOICES = [{ name: "Daniel", lang: "en-GB", voiceURI: "daniel", localService: true, default: true }, { name: "Google US English", lang: "en-US", voiceURI: "google", localService: false, default: false }];
let synth: Synth;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "Plan\n\nOne is **here** now. Two is over there. Three ends it.";
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); await wait(5); };
const start = async (text = NOTE) => { mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Plan", pinned: false, createdAt: 1, updatedAt: 5 }]); mocks.api.update.mockImplementation(async (_: string, p: object) => ({ id: "n_1", text, title: "Plan", pinned: false, createdAt: 1, updatedAt: 6, ...p })); await act(async () => { render(<App />, host); }); await tick(); };
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
const bar = () => host.querySelector<HTMLElement>(".aloud-bar");
const key = async (o: KeyboardEventInit, at: EventTarget = window) => { await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o })); }); await tick(); };
const listen = async () => { await key({ key: "O", code: "KeyO", ctrlKey: true, shiftKey: true }); await wait(30); };
const press = async (name: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.startsWith(name)); expect(b, name).toBeTruthy(); await act(async () => { b?.click(); }); await tick(); };
/** What is marked in the text box: the sentence and the word. */
const lit = new Map<string, Range[]>();
const marked = (name: string) => (lit.get(name) ?? []).map(String).join("|");

beforeEach(() => {
  mocks.kv.clear(); forgetPrefs(); lit.clear();
  synth = new Synth(); synth.voices = VOICES;
  vi.stubGlobal("speechSynthesis", synth); vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("Highlight", class { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } });
  vi.stubGlobal("CSS", { ...globalThis.CSS, highlights: { set: (n: string, h: { ranges: Range[] }) => lit.set(n, h.ranges), delete: (n: string) => lit.delete(n) } });
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.unstubAllGlobals(); });

describe("Read aloud", () => {
  it("starts at the caret's sentence, marks the words, pauses at the word and goes on from it", async () => {
    await start();
    const ta = box(), at = NOTE.indexOf("Two") + 5; ta.focus(); ta.setSelectionRange(at, at);
    await listen();
    expect(synth.now?.text).toBe("Two is over there.");
    expect(synth.now?.voice?.name).toBe("Daniel");
    expect(marked("note-aloud")).toBe("Two is over there.");
    await act(async () => synth.word("over"));
    expect(marked("note-aloud-word")).toBe("over");
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([at, at]);
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe("Pause");
    await press("Pause");
    expect(synth.now).toBeNull();
    await wait(700);
    expect(synth.said).toHaveLength(1);
    expect(marked("note-aloud-word")).toBe("over");
    await press("Play");
    expect(synth.now?.text).toBe("over there.");
    await act(async () => synth.word("there"));
    expect(marked("note-aloud-word")).toBe("there");
    await act(async () => synth.end()); await wait(90);
    expect(synth.now?.text).toBe("Three ends it.");
    await key({ key: "Escape" });
    expect(bar()).toBeNull();
    expect(synth.now).toBeNull();
    expect(lit.size).toBe(0);
    expect(document.activeElement).toBe(ta);
  });

  it("reads only chosen words, and says when they are over", async () => {
    await start();
    box().focus(); box().setSelectionRange(NOTE.indexOf("here"), NOTE.indexOf("Two") + 3);
    await listen();
    expect(synth.now?.text).toBe("here now.");
    await act(async () => synth.end()); await wait(90);
    expect(synth.now?.text).toBe("Two");
    await act(async () => synth.end()); await wait(400);
    expect(synth.now).toBeNull();
    expect(bar()?.textContent).toContain("End of the selected words");
  });

  it("a new speed goes on from the same place and is kept; a new voice says the sentence again, and an online one is named", async () => {
    await start();
    box().focus(); box().setSelectionRange(NOTE.indexOf("One"), NOTE.indexOf("One"));
    await listen();
    expect(synth.now?.text).toBe("One is here now.");
    await act(async () => synth.word("here"));
    expect(marked("note-aloud-word")).toBe("here");
    await press("Speed,"); await press("1.5×");
    expect([synth.now?.text, synth.now?.rate]).toEqual(["here now.", 1.5]);
    expect(mocks.kv.get("aloud/prefs")).toMatchObject({ rate: 1.5 });
    await key({ key: "Escape" }, document.activeElement ?? window);
    expect(bar()).toBeTruthy();
    await press("Voice,"); await press("Try US English");
    expect(synth.now?.text).toBe("This is how your note will sound.");
    await act(async () => synth.end()); await tick();
    expect(synth.now?.text).toBe("here now.");
    await press("US English");
    expect([synth.now?.text, synth.now?.voice?.name]).toEqual(["One is here now.", "Google US English"]);
    expect(bar()?.textContent).toContain("is an online voice");
    expect(mocks.kv.get("aloud/prefs")).toEqual({ rate: 1.5, voices: { en: "google" } });
  });

  it("carries on when the note is changed elsewhere, and goes on after a sentence that was changed", async () => {
    await start();
    const ta = box(); ta.focus(); ta.setSelectionRange(NOTE.indexOf("Two"), NOTE.indexOf("Two"));
    await listen();
    const write = async (text: string) => { await act(async () => { ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
    await write(NOTE.replace("Plan", "A longer plan"));
    expect(synth.said).toHaveLength(1);
    await act(async () => synth.word("over"));
    expect([marked("note-aloud"), marked("note-aloud-word")]).toEqual(["Two is over there.", "over"]);
    await write(ta.value.replace("over there", "over yonder"));
    expect(synth.now?.text).toBe("Two is over there.");
    expect(marked("note-aloud")).toBe("Two is over yonder.");
    await act(async () => synth.end()); await wait(90);
    expect(synth.now?.text).toBe("Three ends it.");
    await write("");
    expect(synth.now).toBeNull();
  });

  it("a voice that never tells its words marks the sentence alone, and Play says it again; one that fails is said in words", async () => {
    await start(); box().focus(); box().setSelectionRange(NOTE.indexOf("Two"), NOTE.indexOf("Two")); await listen();
    expect([marked("note-aloud"), lit.has("note-aloud-word")]).toEqual(["Two is over there.", false]);
    await press("Pause"); await press("Play");
    expect(synth.now?.text).toBe("Two is over there.");
    const fail = () => act(async () => { const u = synth.now; synth.now = null; u?.onerror?.({ error: "synthesis-failed" }); });
    await fail(); expect(synth.now?.text).toBe("Two is over there.");
    await fail(); expect(synth.now).toBeNull();
    expect(bar()?.querySelector('[role="alert"]')?.textContent).toContain("The voice stopped.");
  });

  it("waits for voices that come late", async () => {
    synth.voices = []; await start(); box().focus(); box().setSelectionRange(0, 0); await listen();
    expect(synth.said).toHaveLength(0);
    synth.voices = VOICES; await act(async () => { synth.dispatchEvent(new Event("voiceschanged")); }); await tick();
    expect(synth.now?.text).toBe("Plan");
  });

  it("says in plain words that there is no voice, and looks again when asked", async () => {
    synth.voices = []; await start(); await listen();
    await wait(2300);
    expect(bar()?.textContent).toContain("No voice to read with");
    expect(bar()?.textContent).not.toContain("Looking");
    synth.voices = [VOICES[1] as object];
    await press("Look again");
    expect(bar()?.textContent).toContain("Only online voices here");
    expect(synth.said).toHaveLength(0);
    synth.voices = VOICES;
    await act(async () => { render(null, host); });
    vi.stubGlobal("speechSynthesis", undefined);
    await start(); await listen();
    expect(bar()?.textContent).toContain("No voice to read with");
    await press("Close read aloud");
    expect(bar()).toBeNull();
  });

  it("is a row of More, and marks the drawn note in Preview", async () => {
    await start();
    await press("Preview");
    await act(async () => { host.querySelector<HTMLElement>('.editor .bar [aria-label="More"]')?.click(); }); await tick();
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("More…"))?.click(); }); await tick();
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Read aloud"))?.click(); }); await wait(40); await tick();
    expect(synth.now?.text).toBe("Plan");
    await press("On one sentence");
    expect(synth.now?.text).toBe("One is here now.");
    await act(async () => synth.word("here"));
    expect([marked("note-aloud-page"), marked("note-aloud-page-word")]).toEqual(["One is here now.", "here"]);
  });
});
