// @vitest-environment happy-dom
// Dictation that punctuates and says what it is doing: marks and capitals in the box, the listening line, the note when the
// device stops by itself, and the chord, palette entry and Escape. A fake recogniser stands in for the device's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { paletteCommands } from "../src/ui/CommandPalette";
import { applyLook } from "../src/ui/look";
import { Composer } from "../src/ui/parts";
import { installShortcuts, shortcutFor } from "../src/ui/shortcuts";

type Listener = (v: unknown) => void;
type Heard = [text: string, final?: boolean];

class FakeRecognition {
  static last: FakeRecognition | undefined;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() { FakeRecognition.last = this; }
  start() { this.started = true; }
  stop() { this.onend?.(); }
  abort() { this.onend?.(); }
  /** Everything the device holds for this session, as it sends it: results so far, the last one maybe still a guess. */
  hear(...results: Heard[]) { this.hearFrom(0, ...results); }
  /** The same, telling the page which result is the first that changed (the device keeps the earlier ones in the list). */
  hearFrom(resultIndex: number, ...results: Heard[]) {
    this.onresult?.({ resultIndex, results: results.map(([text, isFinal]) => ({ isFinal: !!isFinal, 0: { transcript: text } })) });
  }
  /** The device ends by itself, after an error code or not. */
  end(error?: string) { if (error) this.onerror?.({ error }); this.onend?.(); }
}

const root = document.createElement("div");
document.body.append(root);
const win = window as unknown as Record<string, unknown>;
afterEach(() => {
  render(null, root);
  delete win.webkitSpeechRecognition;
  vi.useRealTimers();
});

function setup(settings: Record<string, unknown>) {
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, send: async () => true,
    setResearch: () => {}, setEnsemble: () => {}, stop: () => {},
    mini: { settings, on: (_ev: string, _fn: Listener) => () => {}, ui: { openView: () => {} } },
  };
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, runs: {}, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", ...o });
  return { c, state };
}

const show = async (c: unknown, s: unknown) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };
const box = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = async (value: string) => { await act(() => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = (label: string) => act(() => { root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)?.click(); });
const rec = () => { if (!FakeRecognition.last) throw new Error("dictation did not start"); return FakeRecognition.last; };
const hear = (...r: Heard[]) => act(() => { rec().hear(...r); });
const hearFrom = (at: number, ...r: Heard[]) => act(() => { rec().hearFrom(at, ...r); });

/** The composer with dictation on and one tap on the microphone. */
async function listening(typed = "") {
  win.webkitSpeechRecognition = FakeRecognition;
  FakeRecognition.last = undefined;
  const { c, state } = setup({ labsShades: true });
  await show(c, state());
  if (typed) await type(typed);
  await press("Dictate");
  return { c, state };
}

describe("dictation writes the marks a person says", () => {
  it("puts spoken punctuation and capitals in the box", async () => {
    await listening();
    expect(rec().lang).not.toBe("");
    await hear(["hello comma how are you question mark"]);
    expect(box().value).toBe("Hello, how are you?");
    await hear(["hello comma how are you question mark", true], ["i think i'm done full stop"]);
    expect(box().value).toBe("Hello, how are you? I think I'm done.");
  });

  it("continues after what was typed, without a capital in the middle of a sentence", async () => {
    await listening("Fix the bug");
    await hear(["in the cart comma then ship"]);
    expect(box().value).toBe("Fix the bug in the cart, then ship");
  });

  it("starts a new line from the spoken words", async () => {
    await listening();
    await hear(["first line new line second line"]);
    expect(box().value).toBe("First line\nSecond line");
  });

  it("leaves the words alone when they are talked about", async () => {
    await listening("Fix");
    await hear(["add a comma after the key"]);
    expect(box().value).toBe("Fix add a comma after the key");
  });

  it("leaves text that is not English as the device gave it", async () => {
    win.webkitSpeechRecognition = class extends FakeRecognition { constructor() { super(); this.lang = ""; } };
    const { c, state } = setup({ labsShades: true });
    const language = vi.spyOn(window.navigator, "language", "get").mockReturnValue("es-ES");
    try {
      await show(c, state());
      await press("Dictate");
      await hear(["hola comma que tal"]);
      expect(box().value).toBe("hola comma que tal");
    } finally { language.mockRestore(); }
  });

  it("never shows a mark that then vanishes: a spoken mark in a guess is replaced by the final words", async () => {
    await listening();
    await hear(["hello"]);
    expect(box().value).toBe("Hello");
    await hear(["hello comma"]);
    expect(box().value).toBe("Hello,");
    await hear(["Hello, how"]);
    expect(box().value).toBe("Hello, how");
    await hear(["Hello, how", true], ["are you"]);
    expect(box().value).toBe("Hello, how are you");
    expect(box().value).not.toMatch(/\s$/);
  });

  it("does not repeat the guess still on screen when the person types", async () => {
    await listening();
    await hear(["hello comma", true], ["how are you question mark"]);
    expect(box().value).toBe("Hello, how are you?");
    await type("Hello, how are you? Really");
    await hearFrom(1, ["hello comma", true], ["how are you question mark", true], ["and then"]);
    expect(box().value).toBe("Hello, Really how are you? And then");
    expect(box().value.match(/how are you/g)?.length).toBe(1);
  });

  it("keeps a guess that is only a mark once when the person types beside it", async () => {
    await listening();
    await hear(["one comma", true], ["two comma"]);
    expect(box().value).toBe("One, two,");
    await type("One, two, 2");
    await hearFrom(1, ["one comma", true], ["two comma", true]);
    expect(box().value).toBe("One, 2 two,");
  });
});

describe("the listening line", () => {
  it("says to speak, then that nothing was heard yet, and drops both once words arrive", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    await listening();
    const line = () => root.querySelector(".ag-shade-listen");
    expect(line()?.textContent).toContain("Say something");
    expect(line()?.querySelector(".ag-shade-wave")?.classList.contains("ag-shade-quiet")).toBe(true);
    await act(() => { vi.advanceTimersByTime(7_000); });
    expect(line()?.textContent).toContain("Say something");
    await act(() => { vi.advanceTimersByTime(2_000); });
    expect(line()?.textContent).toContain("Nothing heard yet");
    expect(root.querySelector('[aria-label="Stop dictation"]')).not.toBeNull();
    await hear(["hello"]);
    expect(line()?.textContent).not.toContain("Say something");
    expect(line()?.textContent).not.toContain("Nothing heard yet");
    expect(line()?.querySelector(".ag-shade-wave")?.classList.contains("ag-shade-quiet")).toBe(false);
    expect(line()?.getAttribute("aria-label")).toMatch(/^Listening, \d:\d\d$/);
  });
});

describe("when the device stops by itself", () => {
  const note = () => root.querySelector(".ag-dict-note");

  it("says it stopped and what to press, keeping the words", async () => {
    await listening();
    await hear(["hello there"]);
    await act(() => { rec().end(); });
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
    expect(box().value).toBe("Hello there");
    expect(note()?.textContent).toBe("Stopped listening. Press the microphone to carry on.");
    expect(note()?.getAttribute("role")).toBe("status");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("says nothing was heard, as a quiet note and not an error", async () => {
    await listening();
    await act(() => { rec().end("no-speech"); });
    expect(note()?.textContent).toBe("Nothing heard. Press the microphone to try again.");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps the error words for an error", async () => {
    await listening();
    await act(() => { rec().end("not-allowed"); });
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/microphone/);
    expect(note()).toBeNull();
  });

  it("has no note when the person stopped it, and drops an old one when they start again", async () => {
    await listening();
    await hear(["hello"]);
    await press("Stop dictation");
    expect(note()).toBeNull();
    await press("Dictate");
    await act(() => { rec().end(); });
    expect(note()).not.toBeNull();
    await press("Dictate");
    expect(note()).toBeNull();
  });
});

describe("Escape and the request to start or stop", () => {
  const pressEscape = () => act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

  it("Escape in the box stops listening and keeps the words", async () => {
    await listening();
    await hear(["hello there"]);
    await pressEscape();
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
    expect(box().value).toBe("Hello there");
    expect(note()).toBeNull();
  });

  it("Escape on the Stop button, where a tap on the microphone leaves the focus, stops listening, keeps the words and goes back to the box", async () => {
    await listening();
    await hear(["hello there"]);
    const stop = root.querySelector<HTMLButtonElement>('[aria-label="Stop dictation"]');
    if (!stop) throw new Error("no Stop button while listening");
    stop.focus();
    expect(document.activeElement).toBe(stop);
    await act(() => { stop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
    expect(box().value).toBe("Hello there");
    expect(document.activeElement).toBe(box());
  });

  it("Escape does nothing to the box when it is not listening", async () => {
    win.webkitSpeechRecognition = FakeRecognition;
    FakeRecognition.last = undefined;
    const { c, state } = setup({ labsShades: true });
    await show(c, state());
    await type("keep me");
    await pressEscape();
    expect(box().value).toBe("keep me");
    expect(FakeRecognition.last).toBeUndefined();
  });

  function note() { return root.querySelector(".ag-dict-note"); }

  it("a fresh request starts listening, the next one stops it", async () => {
    win.webkitSpeechRecognition = FakeRecognition;
    FakeRecognition.last = undefined;
    const { c, state } = setup({ labsShades: true });
    await show(c, state());
    expect(FakeRecognition.last).toBeUndefined();
    await show(c, state({ dictateAsk: Date.now() }));
    expect(rec().started).toBe(true);
    expect(root.querySelector(".ag-shade-listen")).not.toBeNull();
    await show(c, state({ dictateAsk: Date.now() + 1 }));
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
  });

  it("an old request is ignored by a composer that mounts later", async () => {
    win.webkitSpeechRecognition = FakeRecognition;
    FakeRecognition.last = undefined;
    const { c, state } = setup({ labsShades: true });
    await show(c, state({ dictateAsk: Date.now() - 5_000 }));
    expect(FakeRecognition.last).toBeUndefined();
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
  });

  it("a request is ignored where the microphone is not offered", async () => {
    win.webkitSpeechRecognition = FakeRecognition;
    FakeRecognition.last = undefined;
    const { c, state } = setup({ labsShades: false });
    await show(c, state({ dictateAsk: Date.now() }));
    expect(FakeRecognition.last).toBeUndefined();
    const locked = setup({ labsShades: true });
    await show(locked.c, locked.state({ dictateAsk: Date.now(), models: [] }));
    expect(FakeRecognition.last).toBeUndefined();
  });
});

describe("the chord", () => {
  const press = (init: Partial<KeyboardEventInit>) => ({ key: "j", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false, ...init });
  const field = (attrs: Record<string, string> = {}) => {
    const el = document.createElement("textarea");
    el.id = "ag-input";
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.body.append(el);
    return el;
  };
  const wire = (settings: Record<string, unknown>) => {
    const set = vi.fn();
    const c = { state: { session: { running: false } }, mini: { settings }, set } as unknown as Controller;
    const target = new EventTarget();
    const off = installShortcuts(c, target as never);
    const send = (o: Partial<KeyboardEventInit> = {}) => {
      const e = new KeyboardEvent("keydown", { ...press(o), cancelable: true });
      target.dispatchEvent(e);
      return e;
    };
    return { set, send, off };
  };
  afterEach(() => { document.getElementById("ag-input")?.remove(); });

  it("is Mod+Shift+J and no other press", () => {
    expect(shortcutFor(press({}))).toBe("dictate");
    expect(shortcutFor(press({ metaKey: false, ctrlKey: true }))).toBe("dictate");
    expect(shortcutFor(press({ shiftKey: false }))).toBeUndefined();
    expect(shortcutFor(press({ metaKey: false }))).toBeUndefined();
    expect(shortcutFor(press({ key: "h" }))).toBeUndefined();
  });

  it("asks the box to start or stop while the microphone is offered and the chat is open", () => {
    win.webkitSpeechRecognition = FakeRecognition;
    field();
    const { set, send, off } = wire({ lookDictation: "on" });
    const e = send();
    expect(e.defaultPrevented).toBe(true);
    expect(set).toHaveBeenCalledWith({ dictateAsk: expect.any(Number) });
    off();
  });

  it("asks once when the key is held down", () => {
    win.webkitSpeechRecognition = FakeRecognition;
    field();
    const { set, send, off } = wire({ lookDictation: "on" });
    send();
    const held = send({ repeat: true });
    expect(held.defaultPrevented).toBe(true);
    expect(set).toHaveBeenCalledTimes(1);
    off();
  });

  it("passes the key through untouched when it is not offered", () => {
    const cases: [string, () => void][] = [
      ["no speech recognition on the device", () => { delete win.webkitSpeechRecognition; field(); }],
      ["the look's Dictation is off", () => { win.webkitSpeechRecognition = FakeRecognition; field(); }],
      ["no chat is open", () => { win.webkitSpeechRecognition = FakeRecognition; }],
      ["the box cannot be written to", () => { win.webkitSpeechRecognition = FakeRecognition; field({ readonly: "" }); }],
      ["there is no model", () => { win.webkitSpeechRecognition = FakeRecognition; field({ disabled: "" }); }],
    ];
    for (const [why, prepare] of cases) {
      document.getElementById("ag-input")?.remove();
      prepare();
      const { set, send, off } = wire({ lookDictation: why === "the look's Dictation is off" ? "off" : "on" });
      const e = send();
      expect(e.defaultPrevented, why).toBe(false);
      expect(set, why).not.toHaveBeenCalled();
      off();
    }
  });
});

describe("the palette", () => {
  const stub = (settings: Record<string, unknown>) => {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "local:w" }, settings, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async () => ({}), actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} },
    };
    return mini;
  };
  const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" };
  const commands = async (settings: Record<string, unknown>) => {
    const c = new Controller(stub(settings) as never, INIT as never);
    await c.load({ openLast: false });
    return { c, list: paletteCommands(c, c.state) };
  };

  it("lists Dictate with its chord while the microphone is offered, and asks the box", async () => {
    win.webkitSpeechRecognition = FakeRecognition;
    const { c, list } = await commands({ lookDictation: "on" });
    const cmd = list.find((x) => x.id === "dictate");
    expect(cmd).toMatchObject({ label: "Dictate", group: "Chats", icon: "mic", keys: "mod+shift+j" });
    cmd?.run();
    expect(Date.now() - (c.state.dictateAsk ?? 0)).toBeLessThan(1_500);
  });

  it("hides it where nothing would start", async () => {
    delete win.webkitSpeechRecognition;
    expect((await commands({ lookDictation: "on" })).list.find((x) => x.id === "dictate")).toBeUndefined();
    win.webkitSpeechRecognition = FakeRecognition;
    expect((await commands({})).list.find((x) => x.id === "dictate")).toBeUndefined();
  });
});

afterEach(() => { applyLook({}); });
