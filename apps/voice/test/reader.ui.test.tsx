// @vitest-environment happy-dom
// Read aloud in Voice's own view: a text that arrives opens calm and says where it came from, Play reads it with the sentence marked, the
// keyboard and a press on a sentence move it, a talk with Mini stops it, and the place is kept until the end.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { Kept } from "../src/core/readKept";
import { mini } from "@mini/sdk";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { Main } from "../src/ui/Main";
import type { SpeechPacks } from "../src/core/installs";
import { fakeVoice } from "./fakeVoice";

const h = vi.hoisted(() => ({
  state: null as unknown as VoiceSessionState, calls: [] as [string, unknown][], answer: undefined as unknown, kv: new Map<string, unknown>(), params: {} as unknown, pane: "p1",
  on: new Map<string, Set<(v: unknown) => void>>(), opened: [] as unknown[], errors: [] as string[], sent: [] as unknown[],
  actions: [] as string[], answers: {} as Record<string, unknown>, asked: [] as [string, unknown][],
}));
vi.mock("@mini/sdk", async (real) => ({ parseIntentBack: (await real<typeof import("@mini/sdk")>()).parseIntentBack, mini: {
  on: (e: string, f: (v: unknown) => void) => { const s = h.on.get(e) ?? new Set(); s.add(f); h.on.set(e, s); return () => { s.delete(f); }; },
  get view() { return { id: "main", instance: h.pane, params: h.params }; },
  activities: { onOpen: (f: (v: unknown) => void) => { h.on.set("activity.open", new Set([f])); return () => {}; } }, app: async () => null, cap: async () => [], context: { workspace: "local:ws_1" }, actions: { list: async () => h.actions.map((id) => ({ id })) },
  invoke: async (id: string, input: unknown) => { h.asked.push([id, input]); return h.answers[id] ?? { status: "ok", output: { projects: [] } }; },
  intents: { send: async (r: unknown) => { h.sent.push(r); return { ok: true, handler: "x" }; } },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, compareExchange: async () => true },
  ui: { setTitle: () => {}, toast: () => {}, toastError: (t: string) => { h.errors.push(t); }, openView: (v: unknown) => { h.opened.push(v); } },
  activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: h.state, status: { state: "up" }, level: { current: 0 }, call: async (n: string, a: unknown) => { h.calls.push([n, a]); return h.answer; } }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [], canRecord: () => false, startRecording: async () => { throw new Error("no"); } }));

const flush = async () => { for (let i = 0; i < 30; i++) await act(async () => { await Promise.resolve(); }); };
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const NOTE = { intent: "share.text", from: "dev.mini.notes", data: { title: "Launch plan", text: "# Launch plan\n\nWe ship **Friday**. All is ready.\n\n- Tell the team", back: { view: "main", params: { noteId: "n1" } } } };

let voice = fakeVoice();
let root: HTMLElement;
let hasTts = true;
let speakers: unknown[] = [];
let packs: SpeechPacks | null = null;
const host = (): Host => ({
  platform: { webSpeech: null, tts: voice.tts, now: () => Date.now(), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } } as unknown as Host["platform"],
  agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: speakers as never }), packs: async () => { if (!packs) throw new Error("no packs"); return structuredClone(packs); }, pack: async () => { throw new Error("no packs"); },
  browserVoice: hasTts, forgetRecent: async () => {}, forgetOne: async () => null, putBackOne: async () => {},
});
let current = readSettings({});
const theHost = { h: null as unknown as Host };
const draw = () => act(() => render(<Main host={theHost.h} settings={{ current }} />, root));
async function mount(state: Partial<VoiceSessionState> = {}, raw: Record<string, unknown> = {}) {
  h.state = { ...emptyVoiceSession(), engineLabel: "On this device", ...state };
  current = readSettings(raw);
  theHost.h = host();
  await draw(); await flush();
}
const session = async (s: Partial<VoiceSessionState>) => { h.state = { ...h.state, ...s }; await draw(); await flush(); };
const arrive = async (i: unknown) => { await act(async () => { for (const f of [...(h.on.get("intent") ?? [])]) f(i); }); await flush(); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { await act(async () => { must(button(name)).click(); }); await flush(); };
const key = async (k: string, on: EventTarget = document.body) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const now = () => root.querySelector("[data-now]")?.textContent ?? "";
const status = () => root.querySelector('.reader [role="status"]')?.textContent;
const readingCalls = () => h.calls.filter(([n]) => n === "reading").map(([, a]) => a as { id: string; on: boolean; at?: number });

beforeEach(() => {
  voice = fakeVoice(); hasTts = true; speakers = []; packs = null; h.calls = []; h.answer = undefined; h.kv.clear(); h.on.clear(); h.opened = []; h.errors = []; h.sent = []; h.params = {}; h.pane = "p1"; h.actions = []; h.answers = {}; h.asked = [];
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { vi.useRealTimers(); await act(() => render(null, root)); root.remove(); });

describe("a text from another app", () => {
  it("opens on Read aloud with its title, where it came from and Play in focus, and says nothing by itself", async () => {
    await mount(); await arrive(NOTE);
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Read aloud");
    expect(root.querySelector(".rd-from")?.textContent).toBe("From Notes: Launch plan");
    expect([...root.querySelectorAll(".rd-text > *")].map((b) => b.textContent?.trim())).toEqual(["Launch plan", "We ship Friday. All is ready.", "•Tell the team"]);
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Play"]);
    expect(document.activeElement).toBe(button("Play"));
    expect(voice.said).toEqual([]);
    // Opening is not reading: nothing is kept yet.
    expect([...h.kv.keys()]).toEqual([]);
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".rd-from button")).click(); });
    expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  });

  it("reads sentence by sentence, marks the spoken one, and tells the state without reading the text twice", async () => {
    await mount(); await arrive(NOTE);
    await click("Play");
    expect(voice.now).toBe("Launch plan");
    await act(async () => { voice.start(); }); await flush();
    expect(now()).toBe("Launch plan");
    expect(status()).toBe("Reading aloud.");
    await act(async () => { await voice.end(); }); await flush();
    expect(now()).toBe("We ship Friday.");
    expect(root.querySelectorAll("[data-now]")).toHaveLength(1);
    expect(root.querySelector("[data-now]")?.getAttribute("aria-current")).toBe("true");
    expect(status()).toBe("Reading aloud.");
    expect(root.querySelector(".rd-text [aria-live], .rd-text [role=status]")).toBeNull();
    await click("Pause");
    expect(voice.now).toBe("");
    expect(status()).toBe("Paused at sentence 2 of 4.");
  });

  it("is moved with the keyboard and by pressing a sentence", async () => {
    await mount(); await arrive(NOTE);
    await key("ArrowRight");
    expect(now()).toBe("We ship Friday.");
    await key(" ");
    expect(voice.now).toBe("We ship Friday.");
    await key("ArrowRight");
    expect(voice.now).toBe("All is ready.");
    await key("ArrowLeft"); await key("ArrowLeft");
    expect(voice.now).toBe("Launch plan");
    // Space on a button is that button's own press, not a second one.
    const n = voice.said.length;
    await key(" ", must(button("Pause")));
    expect(voice.said).toHaveLength(n);
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".rd-s")].find((s) => s.textContent === "Tell the team")).click(); }); await flush();
    expect(voice.now).toBe("Tell the team");
    await key(" ");
    expect(voice.now).toBe("");
  });

  it("follows the chosen voice, language and speed", async () => {
    await mount({}, { voice: "Daniel", language: "en-GB", rate: 1.2 }); await arrive(NOTE);
    await click("Play");
    expect(voice.opts[0]).toMatchObject({ voice: "Daniel", lang: "en-GB", rate: 1.2 });
    const speed = must(root.querySelector<HTMLSelectElement>('select[aria-label="Speed"]'));
    expect(speed.value).toBe("1.2");
    await act(async () => { speed.value = "2"; speed.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
    expect(voice.opts.at(-1)?.rate).toBe(2);
    expect(voice.now).toBe("Launch plan");
  });

  it("goes on while the person looks at another page of Voice, and says so on the tab", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { voice.start(); });
    await act(async () => { must(root.querySelector<HTMLElement>('[role="tab"]')).click(); }); await flush();
    expect(voice.now).toBe("Launch plan");
    expect(root.querySelectorAll('[role="tab"]')[2]?.textContent).toContain("reading now");
    // The island's entry leads back to it.
    await act(async () => { for (const f of h.on.get("activity.open") ?? []) f({ id: "voice.reading" }); }); await flush();
    expect(now()).toBe("Launch plan");
  });

  it("can be sent on, as it came", async () => {
    await mount(); await arrive(NOTE);
    await click("More");
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Send to…"))).click(); }); await flush();
    expect(h.sent).toEqual([{ intent: "share.text", choose: true, data: { title: "Launch plan", text: NOTE.data.text } }]);
  });
});

describe("\"Read this page aloud\" pressed in another app", () => {
  const page = (o: Record<string, unknown> = {}, from = "dev.mini.browser") => ({ intent: "share.text", from, data: { title: "Tea", text: "Tea is grown on hills. It is picked by hand.", back: { view: "main", params: { url: "https://tea.example/" } }, play: Date.now(), ...o } });

  it("reads it at once, in the pane it opens, and goes on from its place when pressed again", async () => {
    // The pane was opened with it: it arrives before Voice knows what can speak here.
    const first = page(); h.params = first;
    await mount(); await arrive(first);
    expect(voice.now).toBe("Tea");
    expect(root.querySelector(".rd-from")?.textContent).toBe("From Browser: Tea");
    await act(async () => { voice.start(); await voice.end(); }); await flush();
    expect(voice.now).toBe("Tea is grown on hills.");
    await click("Pause");
    await arrive(page());
    expect(voice.now).toBe("Tea is grown on hills.");
    await click("Pause"); await click("Close");
    await arrive(page());
    expect(voice.now).toBe("Tea is grown on hills.");
  });

  it("waits its turn while another text is read", async () => {
    await mount(); await arrive(NOTE); await click("Play"); await act(async () => { voice.start(); });
    await arrive(page());
    expect(voice.now).toBe("Launch plan");
    expect(root.querySelector(".un-next")?.textContent).toBe("Next: Tea");
    await click("Read it now");
    expect(voice.now).toBe("Tea");
  });

  it("takes the place of a text nobody pressed Play on, which is up next then", async () => {
    await mount(); await arrive(NOTE); await arrive(page());
    expect(voice.now).toBe("Tea");
    expect(root.querySelector(".un-next")?.textContent).toBe("Next: Launch plan");
  });

  it("starts by itself only for Mini's own rows, only just after the press, and never over a talk", async () => {
    await mount();
    for (const i of [page({}, "com.example.other"), page({ play: Date.now() - 10 * 60_000 }), page({ play: true }), page({ play: undefined })]) { await arrive(i); expect(voice.said).toEqual([]); await click("Close"); }
    await session({ phase: "listening" }); await arrive(page());
    expect(voice.said).toEqual([]);
    expect(button("Play")?.disabled).toBe(true);
  });

  it("says what is missing when nothing here can speak, and does not start later by itself", async () => {
    hasTts = false; await mount(); await arrive(page());
    expect(root.querySelector(".rd-novoice h2")?.textContent).toBe("Mini needs a voice to read aloud");
    expect(voice.said).toEqual([]);
  });
});

describe("Keep this", () => {
  const PAGE = { intent: "share.text", from: "dev.mini.browser", data: { title: "Tea", text: "Tea is grown on hills. The market opens on 2027-01-05. It is loud.", back: { view: "main", params: { url: "https://tea.example/a?utm_source=x" } } } };
  const upTo = async (i: unknown, n: number) => { await mount(); await arrive(i); await click("Play"); for (let k = 0; k < n; k++) { await act(async () => { voice.start(); await voice.end(); }); await flush(); } };
  const row = () => [...root.querySelectorAll(".rd-keep fieldset button")].map((b) => b.textContent);

  it("keeps the sentence being read as a note with its page, while the reading goes on", async () => {
    await upTo(PAGE, 1);
    expect(voice.now).toBe("Tea is grown on hills.");
    await click("Keep this");
    expect(root.querySelector(".rd-keep q")?.textContent).toBe("Tea is grown on hills.");
    expect(row()).toEqual(["Note", "Task", "Event"]);
    expect(document.activeElement?.textContent).toBe("Note");
    expect(voice.now).toBe("Tea is grown on hills.");
    // It stays the sentence it was pressed on.
    await act(async () => { voice.start(); await voice.end(); }); await flush();
    expect(now()).toBe("The market opens on 2027-01-05.");
    await click("Keep as a note");
    expect(h.sent).toEqual([{ intent: "create.note", data: { text: "> Tea is grown on hills.", url: "https://tea.example/a", sourceTitle: "Tea", app: "Browser" } }]);
    expect(root.querySelector(".rd-keep")).toBeNull();
    expect(root.querySelector('.rd-say [role="status"]')?.textContent).toBe("Kept as a note.");
    expect(document.activeElement).toBe(button("Keep this"));
  });

  it("keeps the keyboard when there is no more to add before it, so Escape still closes it", async () => {
    await upTo(PAGE, 1); await click("Keep this");
    must(button("Add the sentence before")).focus(); await click("Add the sentence before");
    expect(button("Add the sentence before")).toBeUndefined();
    await flush();
    expect(root.querySelector(".rd-keep")?.contains(document.activeElement)).toBe(true);
    await key("Escape", must(document.activeElement));
    expect(root.querySelector(".rd-keep")).toBeNull();
  });

  it("offers the day a sentence names, takes the one before along, and leads back to that place here", async () => {
    vi.setSystemTime(new Date(2026, 11, 20, 10)); // the day it names is still to come
    await upTo(PAGE, 2);
    await key("k");
    expect(row()[0]).toContain("Event");
    await click("Add the sentence before");
    expect(root.querySelector(".rd-keep q")?.textContent).toBe("Tea is grown on hills. The market opens on 2027-01-05.");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".rd-keep fieldset button")).click(); }); await flush();
    const { intent, data } = h.sent[0] as { intent: string; data: { back: { view: string; params: { listen: { id: string } } } } };
    expect(intent).toBe("create.event");
    expect(data).toMatchObject({ title: "Tea is grown on hills. The market opens on 2027-01-05.", start: "2027-01-05", url: "https://tea.example/a", notes: "From “Tea”\nhttps://tea.example/a", back: { view: "main", params: { listen: { at: 2, source: { kind: "page", url: "https://tea.example/a" } } } } });
    expect(JSON.stringify(data.back)).not.toContain("grown");
    // Its way back opens the text there, and waits.
    await click("Pause"); await click("Close");
    await act(async () => { for (const f of h.on.get("params") ?? []) f(data.back.params); }); await flush();
    expect(now()).toBe("The market opens on 2027-01-05.");
    expect(button("Play")).toBeTruthy();
    // Gone from here: where it came from is one press away.
    await click("Close"); h.kv.clear(); h.opened = [];
    await act(async () => { for (const f of h.on.get("params") ?? []) f(data.back.params); }); await flush();
    expect(root.textContent).toContain("That text is no longer kept in Voice.");
    await click("Open tea.example");
    expect(h.opened).toEqual([{ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: "https://tea.example/a" } }]);
  });

  it("is not there before anything was read or at the end, and Escape puts it away without sending", async () => {
    await mount(); await arrive(PAGE);
    expect(button("Keep this")).toBeUndefined();
    await click("Play"); await click("Keep this"); await key("Escape", must(root.querySelector(".rd-keep button")));
    expect(root.querySelector(".rd-keep")).toBeNull();
    expect(h.sent).toEqual([]);
    for (let k = 0; k < 4; k++) await act(async () => { voice.start(); await voice.end(); });
    await flush();
    expect(button("Keep this")).toBeUndefined();
  });
});

describe("a page", () => {
  it("says that Voice has only its title and a passage", async () => {
    await mount();
    await arrive({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://www.example.com/fares", title: "Fares", excerpt: "Fares go up in May." } });
    expect(root.querySelector(".rd-given")?.textContent).toBe("From example.com. Voice was given the title and a passage of this page, not the whole page.");
    expect(root.querySelector(".rd-from button")).toBeNull();
    await click("Close");
    await arrive({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/b", title: "Only a title" } });
    expect(root.querySelector(".rd-given")?.textContent).toContain("only the title");
    await arrive({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/b" } });
    expect(h.errors).toEqual(["Browser sent only an address, so there is nothing to read aloud."]);
  });
});

describe("a talk with Mini", () => {
  it("stops the reading, holds Play back while it lasts, and does not start it again by itself", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { voice.start(); });
    const id = must(readingCalls()[0]).id;
    await session({ reading: id });
    await session({ reading: "", phase: "listening", face: "listening" });
    expect(voice.now).toBe("");
    expect(must(button("Play")).disabled).toBe(true);
    expect(root.textContent).toContain("Mini is listening or talking.");
    await key(" ");
    expect(voice.said).toHaveLength(1);
    await session({ phase: "off", face: "off" });
    expect(must(button("Play")).disabled).toBe(false);
    expect(root.textContent).toContain("Paused when Mini started listening or talking.");
    expect(voice.said).toHaveLength(1);
    expect(readingCalls().at(-1)).toEqual({ id, on: false });
  });
  it("stops when Voice was asked for quiet from outside, and not at the state from before it was heard", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { voice.start(); });
    await session({ n: 1 });
    expect(voice.now).toBe("Launch plan");
    await session({ reading: must(readingCalls()[0]).id });
    await session({ reading: "" });
    expect(voice.now).toBe("");
    expect(root.textContent).toContain("Stopped. Press Play to go on from here.");
  });
  it("is not talked over when the session says it is busy", async () => {
    await mount(); await arrive(NOTE);
    h.answer = { ok: false, reason: "busy" };
    await click("Play");
    expect(voice.now).toBe("");
  });
});

describe("up next", () => {
  const NEXT = (n: number, more = "") => ({ intent: "share.text", from: "dev.mini.browser", data: { title: `Text ${n}`, text: `Words of ${n}.${more}` } });
  const rows = () => [...root.querySelectorAll(".un-row")].map((r) => r.querySelector(".un-t > span")?.textContent);
  const kept = () => (h.kv.get("voice.read.next") as { title: string }[] | undefined)?.map((x) => x.title) ?? [];
  const texts = () => [...h.kv.keys()].filter((k) => k.startsWith("voice.read.text."));
  const finish = async () => { await act(async () => { await voice.end(); }); await flush(); };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.useRealTimers(); });
  const wait = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };

  it("adds what arrives while something is read, and goes on to it by itself, saying what it is", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await arrive(NEXT(1)); await arrive(NEXT(2)); await arrive(NEXT(1));
    expect(voice.now).toBe("Launch plan");
    expect(root.querySelector(".rd-title")?.textContent?.trim()).toBe("Launch plan");
    expect(root.querySelector(".un-next")?.textContent).toBe("Next: Text 1");
    expect(root.querySelector(".un-said")?.textContent).toContain("“Text 1” is already up next.");
    expect(kept()).toEqual(["Text 1", "Text 2"]);
    const id = must(readingCalls()[0]).id;
    for (let i = 0; i < 4; i++) await finish();
    // The next one is on screen and quiet for a breath, and the session still knows the same stretch of reading.
    expect(root.querySelector(".rd-title")?.textContent?.trim()).toBe("Text 1");
    expect(status()).toBe("Up next: Text 1");
    expect(voice.now).toBe("");
    expect(button("Pause")).toBeTruthy();
    expect(readingCalls().some((c) => !c.on)).toBe(false);
    await wait(1200);
    expect(voice.now).toBe("Next: Text 1");
    expect(readingCalls().at(-1)).toMatchObject({ id, on: true });
    await finish(); expect(voice.now).toBe("Words of 1.");
    await finish(); await wait(1200);
    expect(voice.now).toBe("Next: Text 2");
    await finish(); await finish();
    expect(status()).toBe("Finished reading.");
    expect(readingCalls().at(-1)).toEqual({ id, on: false });
    expect([...h.kv.keys()].filter((k) => k.startsWith("voice.read."))).toEqual([]);
  });

  it("waits when the person pauses in the breath between two, and when a talk begins", async () => {
    await mount(); await arrive(NEXT(1)); await click("Play"); await arrive(NEXT(2)); await arrive(NEXT(3));
    await finish(); await finish(); await click("Pause");
    await wait(5000);
    expect(voice.now).toBe("");
    expect(readingCalls().at(-1)?.on).toBe(false);
    await click("Play"); expect(voice.now).toBe("Next: Text 2");
    await finish(); await finish();
    await session({ phase: "listening", face: "listening" }); await wait(5000);
    expect(voice.now).toBe("");
    expect(root.querySelector(".rd-title")?.textContent?.trim()).toBe("Text 3");
  });

  it("does not take away a text that waits for its Play, and reads another one now on request, keeping the place in the first", async () => {
    await mount(); await arrive(NOTE); await arrive(NEXT(1));
    expect(root.querySelector(".rd-title")?.textContent?.trim()).toBe("Launch plan");
    await click("Play"); await finish(); await click("Read it now");
    expect(voice.now).toBe("Text 1");
    expect(kept()).toEqual([]);
    expect((h.kv.get("voice.read.list") as { title: string; at: number }[]).map((p) => [p.title, p.at])).toEqual([["Text 1", 0], ["Launch plan", 1]]);
  });

  it("is put in another order with the keys and with the pointer, and the handle keeps the keyboard", async () => {
    await mount(); await arrive(NOTE); for (const n of [1, 2, 3]) await arrive(NEXT(n));
    await click("Show all 3");
    expect(rows()).toEqual(["Text 1", "Text 2", "Text 3"]);
    const grip = () => must(button("Move “Text 1”, 1 of 3"));
    grip().focus(); await key("ArrowDown", grip());
    expect(rows()).toEqual(["Text 2", "Text 1", "Text 3"]);
    expect(kept()).toEqual(["Text 2", "Text 1", "Text 3"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move “Text 1”, 2 of 3");
    [...root.querySelectorAll<HTMLElement>(".un-row")].forEach((r, i) => { Object.defineProperties(r, { offsetTop: { value: i * 40, configurable: true }, offsetHeight: { value: 40, configurable: true } }); });
    const from = must(button("Move “Text 2”, 1 of 3"));
    await act(async () => { from.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })); });
    await act(async () => { window.dispatchEvent(new PointerEvent("pointermove", { clientY: 100 })); });
    expect(rows()).toEqual(["Text 1", "Text 3", "Text 2"]);
    expect(kept()).toEqual(["Text 2", "Text 1", "Text 3"]);
    await act(async () => { window.dispatchEvent(new PointerEvent("pointerup", { clientY: 100 })); }); await flush();
    expect(kept()).toEqual(["Text 1", "Text 3", "Text 2"]);
    await click("Remove “Text 3”");
    expect(kept()).toEqual(["Text 1", "Text 2"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove “Text 2”");
    expect(texts()).toHaveLength(2);
  });

  it("the last one taken off, and a Cancel, leave the keyboard on the text that is open, and both are said", async () => {
    await mount(); await arrive(NOTE); await arrive(NEXT(1));
    const said = () => root.querySelector('.reader > .sr-only[role="status"]')?.textContent;
    expect(said()).toContain("Text 1");
    await click("Show");
    must(button("Remove “Text 1”")).focus(); await click("Remove “Text 1”");
    expect(rows()).toEqual([]);
    expect(said()).toBe("Removed Text 1.");
    expect(document.activeElement).toBe(button("Play"));
    await click("More");
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Read another text next"))).click(); }); await flush();
    must(button("Cancel")).focus(); await click("Cancel");
    expect(document.activeElement).toBe(button("Play"));
  });

  it("takes a typed text too, holds ten, and is still there after Close and a restart", async () => {
    await mount(); await arrive(NOTE); await click("More");
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Read another text next"))).click(); }); await flush();
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text to read next"]'));
    expect(document.activeElement).toBe(box);
    await act(async () => { box.value = "Milk and eggs. Then home."; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Add to up next");
    for (let n = 1; n <= 10; n++) await arrive(NEXT(n));
    expect(kept()).toHaveLength(10);
    expect(root.querySelector(".un-said")?.textContent).toContain("10 texts are waiting already.");
    await click("Close");
    expect(root.textContent).toContain("Up next · 10 texts, 10 min");
    await act(() => render(null, root)); h.on.clear(); voice = fakeVoice(); await mount();
    await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[2]).click(); }); await flush();
    expect(rows()[0]).toBe("Milk and eggs.");
    await click("Read them");
    expect(voice.now).toBe("Milk and eggs.");
  });
});

describe("when there is no sound", () => {
  it("says there is no voice, and where to get one", async () => {
    hasTts = false;
    await mount(); await arrive(NOTE);
    // The text is there to read, and what stands in the place of Play is the way to a voice.
    expect(root.querySelector(".rd-text")?.textContent).toContain("We ship Friday.");
    expect(button("Play")).toBeUndefined();
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Open Models"]);
    await key(" ");
    expect(voice.said).toEqual([]);
    await click("Open Models");
    expect(h.opened).toEqual([{ app: "core", view: "settings", params: { section: "models" } }]);
    // One was added there: Play is back as soon as the person is.
    speakers = [{ id: "openai", kind: "openai", name: "OpenAI", model: "tts" }];
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush();
    await click("Play");
    expect(voice.now).toBe("Launch plan");
  });
  it("offers a voice that can be downloaded first, and only a voice", async () => {
    hasTts = false; packs = { supported: true, items: [{ id: "w", role: "transcribe", name: "Listen", detail: "", bytes: 1, licence: "", state: "available" }] };
    await mount(); await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[2]).click(); }); await flush();
    expect(root.querySelector("textarea")).toBeNull();
    expect(button("Open Models")).toBeTruthy();
    packs.items.push({ id: "k", role: "speak", name: "Speak", detail: "", bytes: 1, licence: "", state: "available" });
    await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[0]).click(); }); await flush();
    // Reading is not among the things that are ready here.
    expect([...root.querySelectorAll(".starter-t")].map((x) => x.textContent)).toEqual(["Write a debrief"]);
    await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[2]).click(); }); await flush();
    await click("Download a voice");
    expect(root.querySelector('[data-voice-row="packs"]')).toBeTruthy();
  });
  it("says that the voice did not work, keeps Play, and opens the setting for it", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { voice.fail(); }); await flush();
    expect(root.textContent).toContain("There was no sound.");
    expect(button("Play")).toBeTruthy();
    await click("Choose a voice");
    expect(must(root.querySelector('[data-voice-row="speaker"]')).contains(document.activeElement)).toBe(true);
  });
  it("names the service the text is sent to, and what it said went wrong", async () => {
    speakers = [{ id: "openai", kind: "openai", name: "OpenAI", model: "tts" }];
    await mount({}, { speakProvider: "openai" }); await arrive(NOTE);
    expect(root.textContent).toContain("Read by OpenAI. The text is sent there to be spoken.");
    await click("Play");
    expect(voice.opts[0]?.provider).toBe("openai");
    await act(async () => { voice.fail("The key was refused."); }); await flush();
    expect(root.textContent).toContain("OpenAI could not read this: The key was refused. Try again, or choose another voice.");
  });
});

describe("the start screen", () => {
  const tab = async () => { await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[2]).click(); }); await flush(); };
  it("is one press from a first look at Voice, and reads what is pasted at once", async () => {
    await mount({ engineLabel: "No voice model" });
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Open Models"]);
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".starter")].find((b) => b.textContent?.includes("Read something aloud"))).click(); }); await flush();
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text to read aloud"]'));
    expect(must([...root.querySelectorAll<HTMLButtonElement>("button.primary")][0]).disabled).toBe(true);
    await act(async () => { box.value = "Milk and eggs. Then home."; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button.primary")).click(); }); await flush();
    expect(voice.now).toBe("Milk and eggs.");
    expect(root.querySelector(".rd-from")?.textContent).toBe("Your text");
  });

  it("lists what was left unfinished, goes on from there, and forgets it at the end", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { await voice.end(); }); await flush();
    await click("Close");
    expect(voice.now).toBe("");
    expect(root.querySelector(".read-kept")?.textContent).toContain("Launch plan");
    expect(root.querySelector(".read-kept")?.textContent).toContain("From Notes · Sentence 2 of 4");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".read-row")).click(); }); await flush();
    expect(voice.now).toBe("We ship Friday.");
    expect(root.querySelector(".rd-from")?.textContent).toBe("From Notes: Launch plan");
    for (let i = 0; i < 3; i++) { await act(async () => { await voice.end(); }); await flush(); }
    expect(status()).toBe("Finished reading.");
    expect(button("Read again")).toBeTruthy();
    expect([...h.kv.keys()].filter((k) => k.startsWith("voice.read."))).toEqual([]);
    await click("Close");
    expect(root.querySelector(".read-kept")).toBeNull();
  });

  it("takes the same text up where it was when it is sent again, and removes one on request", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { await voice.end(); }); await flush();
    await click("Close");
    await arrive(NOTE);
    expect(now()).toBe("We ship Friday.");
    await click("Close");
    await click("Remove “Launch plan”");
    expect([...h.kv.keys()].filter((k) => k.startsWith("voice.read."))).toEqual([]);
  });

  it("keeps the keyboard on the page when Close or a Remove goes with its own press", async () => {
    await mount(); await arrive(NOTE); await click("Play");
    await act(async () => { await voice.end(); }); await flush();
    must(button("Close")).focus(); await click("Close");
    const box = must(root.querySelector('textarea[aria-label="Text to read aloud"]'));
    expect(document.activeElement).toBe(box);
    must(button("Remove “Launch plan”")).focus(); await click("Remove “Launch plan”");
    await flush();
    expect(document.activeElement).toBe(box);
  });

  it("says when a kept text is gone", async () => {
    h.kv.set("voice.read.list", [{ id: "abcd12", title: "Old one", from: "", at: 1, of: 3, when: Date.now() }]);
    await mount(); await tab();
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".read-row")).click(); }); await flush();
    expect(root.textContent).toContain("“Old one” is no longer kept here.");
  });
});

describe("what this pane was opened with, handed over again when Mini starts", () => {
  const start = async () => { h.params = NOTE; await mount(); await arrive(NOTE); };
  const restart = async () => { await act(() => render(null, root)); h.on.clear(); voice = fakeVoice(); await start(); };
  it("comes back at its place while it is unfinished, and stays quiet", async () => {
    await start(); await click("Play");
    await act(async () => { await voice.end(); }); await flush();
    await restart();
    expect(now()).toBe("We ship Friday.");
    expect(voice.said).toEqual([]);
  });
  it("does not come back once it was closed or read to the end, but the same text sent again does", async () => {
    await start(); await click("Close");
    await restart();
    expect(root.querySelector(".reader")).toBeNull();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Talk");
    await arrive({ ...NOTE, data: { ...NOTE.data } }); await click("Play");
    for (let i = 0; i < 4; i++) { await act(async () => { await voice.end(); }); await flush(); }
    expect(status()).toBe("Finished reading.");
    await restart();
    expect(root.querySelector(".reader")).toBeNull();
    // Another pane with the same text is its own.
    h.pane = "p2"; await restart();
    expect(button("Play")).toBeTruthy();
    expect(JSON.stringify(h.kv.get("voice.over"))).not.toContain("Friday");
  });
});

describe("Send to… on something said", () => {
  it("sends all of it with its answer, though the list shows the start", async () => {
    const words = "word ".repeat(60).trim();
    h.answer = { text: `${words} and the end`, reply: "Done, all of it." };
    await mount({ history: [{ id: "h1", text: words.slice(0, 200), at: 1, agent: "done", reply: "Done" }] });
    await act(async () => { must(root.querySelector<HTMLElement>(".hist-more button")).click(); }); await flush();
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Send to…"))).click(); }); await flush();
    expect(h.sent).toMatchObject([{ intent: "share.text", choose: true, data: { text: `${words} and the end\n\nMini answered: Done, all of it.` } }]);
  });
});

describe("a debrief that is being written", () => {
  it("is still there after a text to read arrived over it", async () => {
    await mount();
    await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[3]).click(); });
    await vi.waitFor(async () => { await flush(); must(root.querySelector('textarea[aria-label="Debrief text"]')); }, 20_000);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Debrief text"]'));
    await act(async () => { box.value = "We finished the export."; box.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    await arrive(NOTE);
    expect(must(root.querySelector<HTMLElement>(".vkeep")).hidden).toBe(true);
    expect(button("Play")).toBeTruthy();
    await act(async () => { must(root.querySelectorAll<HTMLElement>('[role="tab"]')[3]).click(); }); await flush();
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Debrief text"]')?.value).toBe("We finished the export.");
  });
});

describe("the way back to a text that is gone", () => {
  const listen = { id: "abcd1", at: 2, source: { kind: "file", path: "talks/notes.txt" } };
  const lost = () => root.textContent?.includes("That text is no longer kept in Voice.");
  const tab = () => root.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
  it("is said once: Mini opens the pane with the same words each time it starts", async () => {
    h.params = { listen };
    await mount(); expect(lost()).toBe(true);
    await act(() => render(null, root)); await mount();
    expect(lost()).toBe(false); expect(tab()).toBe("Talk");
    // Pressed again in the other app, it is wanted again.
    await act(async () => { for (const f of h.on.get("params") ?? []) f({ listen }); }); await flush();
    expect(lost()).toBe(true); expect(tab()).toBe("Read aloud");
    await click("Open in Files");
    expect(h.opened).toEqual([{ app: "dev.mini.files", view: "main", slot: "pane", params: { path: "talks/notes.txt" } }]);
  });
});

describe("the way back to a text that is kept", () => {
  it("goes on where the person was when Mini starts again, and leaves a text they closed alone", async () => {
    const again = async () => { await act(() => render(null, root)); await mount(); };
    await mount(); await arrive(NOTE); await click("Play"); await act(async () => { voice.start(); }); await click("Pause");
    const [place] = await new Kept(mini.kv, () => 0).list();
    h.params = { listen: { id: must(place).id, at: 1 } };
    await again(); expect(now()).toBe("We ship Friday.");
    await key("ArrowRight"); await click("Play"); await act(async () => { voice.start(); }); await click("Pause"); expect(now()).toBe("All is ready.");
    await again(); expect(now()).toBe("All is ready.");
    await click("Close"); await again();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Talk");
  });
});

describe("the way back to a debrief", () => {
  it("opens Debrief, and says so when the draft is gone", async () => {
    h.params = { debrief: "d1" };
    await mount();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Debrief");
    await vi.waitFor(async () => { await flush(); expect(root.textContent).toContain("That draft is no longer here."); }, 20_000);
  });
});

describe("the way back to a voice message", () => {
  it("shows Talk with that message in focus", async () => {
    h.params = { message: "m1" };
    h.kv.set("voice.messages", Array.from({ length: 8 }, (_, i) => ({ id: `m${i + 1}`, botId: "", who: "Scout", text: `Message ${i + 1}`, at: 1000 + i, state: "left", heard: true })));
    await mount();
    const li = must(document.activeElement?.closest("li"));
    expect(li.textContent).toContain("Message 1");
  });
});

describe("reading ahead of the voice", () => {
  /** The text box is 100 high; the sentence that is read stands where `top` says. */
  const place = (at: { top: number }) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.hasAttribute("data-now") ? at.top : 0, height = this.classList.contains("rd-text") ? 100 : 20;
    return { top, height, bottom: top + height, left: 0, right: 0, width: 0 } as DOMRect;
  });
  it("leaves the text where the person scrolled it, and one press goes back to the voice", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = { top: 10 }, rect = place(at), to = vi.fn();
    try {
      await mount(); await arrive(NOTE); await click("Play"); await act(async () => { voice.start(); }); await flush();
      const box = must(root.querySelector<HTMLElement>(".rd-text"));
      box.scrollTo = to as unknown as typeof box.scrollTo;
      const scroll = (type = "wheel") => act(async () => { box.dispatchEvent(new Event(type)); box.dispatchEvent(new Event("scroll")); });
      await scroll(); expect(button("Back to the voice")).toBeUndefined();
      at.top = -300; await scroll();
      expect(must(button("Back to the voice")).querySelector("svg")).not.toBeNull();
      // Long after the last scroll the voice moves on, and the text stays.
      vi.setSystemTime(Date.now() + 60_000);
      await act(async () => { await voice.end(); }); await flush();
      expect(now()).toBe("We ship Friday."); expect(to).not.toHaveBeenCalled();
      await click("Back to the voice");
      expect(to).toHaveBeenCalledTimes(1); expect(button("Back to the voice")).toBeUndefined(); expect(document.activeElement).toBe(button("Pause"));
      // Scrolling that is not the person's own says nothing.
      vi.setSystemTime(Date.now() + 60_000);
      await act(async () => { box.dispatchEvent(new Event("scroll")); }); expect(button("Back to the voice")).toBeUndefined();
      // Paused it is the place that is kept; an arrow key moves it, and the text goes along.
      await click("Pause"); await scroll(); expect(button("Back to your place")).toBeDefined();
      await key("ArrowRight"); expect(button("Back to your place")).toBeUndefined(); expect(to).toHaveBeenCalledTimes(2);
      // Where the voice gets to what is on screen, it is followed again.
      await scroll(); expect(button("Back to your place")).toBeDefined();
      at.top = 40; await act(async () => { box.dispatchEvent(new Event("scroll")); }); expect(button("Back to your place")).toBeUndefined();
    } finally { rect.mockRestore(); vi.useRealTimers(); }
  });
});

describe("a text taken off a list by a slip", () => {
  it("is put back among the ones to go on with, at its sentence", async () => {
    await mount(); await arrive(NOTE); await click("Play"); await act(async () => { voice.start(); }); await key("ArrowRight"); await click("Pause"); await click("Close");
    const before = structuredClone([...h.kv]).filter(([k]) => k !== "voice.over");
    await click("Remove “Launch plan”");
    expect(root.querySelector(".read-kept li")).toBeNull(); expect(root.textContent).toContain("Removed “Launch plan”.");
    expect([...h.kv.keys()].filter((k) => k.startsWith("voice.read."))).toEqual([]);
    await click("Undo");
    expect(new Map([...h.kv].filter(([k]) => k !== "voice.over"))).toEqual(new Map(before));
    expect(root.querySelector(".read-kept .read-where")?.textContent).toContain("Sentence 2 of 4"); expect(button("Undo")).toBeUndefined();
  });
  it("is put back where it stood in what is up next", async () => {
    await mount();
    const kept = new Kept(mini.kv, () => Date.now());
    for (const t of ["One.", "Two.", "Three."]) await kept.add({ title: t, text: `${t} More.`, from: "" }, t, 1);
    await act(() => render(null, root)); await mount(); await click("Read aloud");
    const rows = () => [...root.querySelectorAll(".un-t > span:first-child")].map((x) => x.textContent);
    await click("Remove “Two.”"); expect(rows()).toEqual(["One.", "Three."]);
    await click("Undo"); expect(rows()).toEqual(["One.", "Two.", "Three."]);
    expect((await kept.next()).map((x) => x.title)).toEqual(["One.", "Two.", "Three."]);
  });
});

describe("the box for a text to read", () => {
  const draftIn = async (t: string) => { const b = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Text to read aloud"]')); await act(async () => { b.value = t; b.dispatchEvent(new Event("input", { bubbles: true })); }); return b; };
  const ctrlEnter = async (b: HTMLElement) => { await act(async () => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush(); };
  it("says how long it takes, starts with Ctrl+Enter, and does not read an address out", async () => {
    await mount(); await click("Read aloud");
    const b = await draftIn("https://example.com/a/long/address");
    await ctrlEnter(b);
    expect(root.querySelector('.read-start [role="alert"]')?.textContent).toContain("only an address"); expect(voice.said).toEqual([]); expect(b.value).toContain("example.com");
    await draftIn("It is a fine day. ".repeat(300)); expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector(".read-start form .btns")?.textContent).toContain("About 7 minutes");
    await ctrlEnter(b); expect(voice.now).toBe("It is a fine day.");
  });
  it("reads the next text at the speed picked for the last one", async () => {
    h.kv.set("voice.readRate", 1.5);
    await mount(); await arrive(NOTE);
    expect(root.querySelector('.rd-ctl select, .rd-ctl [aria-label="Speed"]')?.textContent).toContain("1.5");
    h.kv.set("voice.readRate", "fast"); await act(() => render(null, root)); await mount(); await arrive(NOTE);
    expect(root.querySelector<HTMLSelectElement>(".rd-ctl select")?.value ?? "1").toBe("1");
  });
});
