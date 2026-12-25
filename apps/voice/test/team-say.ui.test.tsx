// @vitest-environment happy-dom
// Messages to the team in Voice's own view, with a teammate in the same room: speak or type one and send it, listen to what came, answer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { DebriefPlatform } from "../src/session/debrief";
import type { SayTeam } from "../src/session/sayTeam";
import type { Host } from "../src/platform/host";
import { fakeVoice } from "./fakeVoice";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const h = vi.hoisted(() => ({ collab: undefined as unknown, kv: new Map<string, unknown>(), shown: [] as unknown[], did: [] as unknown[], openers: new Set<(key: string) => unknown>(), state: null as unknown as VoiceSessionState, calls: [] as [string, unknown][], answers: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, compareExchange: async () => true },
    on: () => () => {}, activities: { onOpen: () => () => {} }, cap: async () => [], invoke: async () => ({ status: "denied" }), activeInterval: () => () => {},
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: () => {} }, context: { workspace: "acct/ws_team" }, view: null,
    shared: { did: (words: string, item: unknown) => { h.did.push([words, item]); }, gone: (key: string) => { h.did.push(["gone", key]); }, show: (item: unknown) => { h.shown.push(item); }, onOpen: (f: (key: string) => unknown) => { h.openers.add(f); return () => { h.openers.delete(f); }; } },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? h.collab : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: h.state, status: { state: "up" }, level: { current: 0 }, call: async (n: string, a: unknown) => { h.calls.push([n, a]); return h.answers[n]; } }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));
vi.mock("../src/platform/debrief-host", () => ({ createDebriefPlatform: () => ({ now: () => 0, newId: () => "d1", after: () => () => {}, canRecord: () => true, startRecording: async () => ({ stop: async () => ({ durationMs: 1000, peak: 1 }), cancel() {} }), projects: async () => [], members: async () => [] }) as unknown as DebriefPlatform }));
const { Main } = await import("../src/ui/Main");
const { openSayTeam } = await import("../src/session/sayTeam");
const { openHandoffTeam } = await import("../src/session/handoffTeam");
await import("../src/ui/Debrief");

let root: HTMLElement, net: ReturnType<typeof portal>, voice = fakeVoice(), hasTts = true, listeners: unknown[] = [], settings: Record<string, unknown> = {};
const settled = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const host = () => ({
  platform: { webSpeech: null, tts: hasTts ? voice.tts : null, now: () => Date.now(), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
  agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners, speakers: hasTts ? [{ id: "openai", kind: "openai", name: "OpenAI", model: "tts" }] : [] }), packs: async () => { throw new Error("none"); }, browserVoice: hasTts,
}) as unknown as Host;
let theHost: Host;
const draw = () => act(() => render(<Main host={theHost} settings={{ current: readSettings(settings) }} />, root));
const show = async (scope: CollabScope = scopeOf("Sam")) => { const c = net.collab(scope); h.collab = c; theHost = host(); await draw(); await settled(); return c; };
const session = async (s: Partial<VoiceSessionState>) => { h.state = { ...h.state, ...s }; await draw(); await settled(); };
const said = () => root.textContent ?? "";
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=tab]")].find((b) => nameOf(b).startsWith(text));
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error(`missing in ${root.textContent}`); return v; };
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no button "${text}" in ${said()}`); b.focus(); await act(() => b.click()); await settled(); };
/** Opens a message from the list, by its words. */
const openRow = async (text: string) => { const b = must([...messages().querySelectorAll<HTMLElement>("li button")].find((x) => x.querySelector(".ho-title")?.textContent === text)); b.focus(); await act(() => b.click()); await settled(); };
const openHandoff = async (title: string) => { const b = must([...root.querySelectorAll<HTMLElement>('[aria-labelledby="ho-home-title"] li button')].find((x) => x.querySelector(".ho-title")?.textContent === title)); b.focus(); await act(() => b.click()); await settled(); };
const write = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const box = () => must(dialog()?.querySelector("textarea"));
const messages = () => must(root.querySelector('[aria-labelledby="say-title"]'));
/** What is new, or what is read. */
const player = () => must(root.querySelector<HTMLElement>(".li-now"));
const news = () => messages().querySelectorAll(".ho-new").length;
const teammate = async (name = "Kim"): Promise<SayTeam> => must(await openSayTeam(net.collab(scopeOf(name))));
const sent = () => [...net.rows.values()].filter((r) => !r.tomb).map((r) => r.value);
/** Says the rest of what is being read. */
const readOut = async () => { await act(async () => { await voice.end(); }); await settled(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_600_000 });
  root = document.createElement("div"); document.body.append(root); net = portal(); voice = fakeVoice(); hasTts = true; listeners = [];
  settings = {}; h.kv.clear(); h.shown = []; h.did = []; h.calls = []; h.state = emptyVoiceSession(); h.answers = { reading: { ok: true } };
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.textContent = ""; vi.useRealTimers(); });

describe("saying something to the team", () => {
  it("is spoken, read and fixed, and goes only on Send: the words, the name, who it is for", async () => {
    await show(); await press("Debrief");
    expect(messages().textContent).toContain("No messages yet.");
    await press("Say something to the team");
    expect(dialog()?.textContent).toContain("Everyone in Design can read it, with your name, also when it is for one person. They get only the words, never a recording.");
    h.answers.dictate = { n: 1 }; h.answers.dictated = { text: "The room moved to for." };
    await press("Speak");
    await session({ n: 1, phase: "listening", interim: "The room" });
    expect(dialog()?.textContent).toContain("Listening"); expect(dialog()?.textContent).toContain("The room");
    expect(nameOf(must(document.activeElement))).toBe("Stop and write it down");
    await press("Stop and write it down"); expect(h.calls.at(-1)?.[0]).toBe("done");
    await session({ phase: "thinking", interim: "" }); await session({ phase: "off" });
    expect(h.calls.filter(([n]) => n === "dictated")).toEqual([["dictated", { n: 1 }]]);
    expect(box().value).toBe("The room moved to for.");
    await write(box(), "The room moved to four."); await write(must(dialog()?.querySelector("input")), "Kim");
    expect(net.rows.size).toBe(0);
    await press("Send to the team");
    expect(sent()).toEqual([{ v: 1, by: "Sam", text: "The room moved to four.", to: "Kim" }]);
    expect(dialog()).toBeNull(); expect(said()).toContain("Sent. Everyone in Design can read it.");
    expect(messages().textContent).toContain("From you · For Kim"); expect(news()).toBe(0);
  });

  it("keeps the words when the dialog closes and while the person looks elsewhere, and sends nothing", async () => {
    await show(); await press("Debrief"); await press("Say something to the team");
    await write(box(), "Half a thought"); await press("Keep for later");
    await press("Talk"); await press("Debrief"); await press("Finish your message");
    expect(box().value).toBe("Half a thought"); expect(net.rows.size).toBe(0);
  });

  it("says who gets the recording to write it down, before anybody speaks, and nothing where that is this computer", async () => {
    listeners = [{ id: "oa", kind: "openai", name: "OpenAI", model: "whisper-1", auto: true }];
    await show(); await press("Debrief"); await press("Say something to the team");
    expect(dialog()?.textContent).toContain("OpenAI writes down what you say. The recording is sent there."); expect(h.calls).toEqual([]);
    await press("Cancel"); listeners = [{ id: "on-device", kind: "local_speech", model: "parakeet", auto: true }, ...listeners];
    await press("Say something to the team"); expect(dialog()?.textContent).not.toContain("The recording is sent there.");
  });

  it("does not send a secret, and says so beside the words", async () => {
    await show(); await press("Debrief"); await press("Say something to the team");
    await write(box(), "The admin password is hunter2hunter2"); await press("Send to the team");
    expect(dialog()?.textContent).toContain("looks like a secret"); expect(box().value).toContain("hunter2"); expect(net.rows.size).toBe(0);
  });

  it("says why it could not listen, and typing still works", async () => {
    await show(); await press("Debrief"); await press("Say something to the team");
    h.answers.dictate = { reason: "busy" }; await press("Speak");
    expect(dialog()?.textContent).toContain("Voice is in the middle of something.");
    h.answers.dictate = { n: 4 }; await press("Speak");
    await session({ n: 4, phase: "error", error: { kind: "setup", message: "No speech model" } as never });
    expect(dialog()?.textContent).toContain("Voice needs a speech model to write down what you say.");
    await write(box(), "Typed then"); await press("Send to the team"); expect(sent()).toHaveLength(1);
  });

  it("waits without a connection, and says so; refused later, the words are back in the box", async () => {
    await show(); await press("Debrief"); await act(() => net.connect(false)); await settled();
    expect(said().match(/You are offline/g)).toHaveLength(1);
    await press("Say something to the team"); await write(box(), "Back at two"); await press("Send to the team");
    expect(said()).toContain("Your message goes out when you are back online, and waits on this device until then."); expect(said().match(/You are offline/g)).toHaveLength(1); expect(messages().textContent).toContain("Waiting to send");
    net.refuse = "too_large"; await act(() => net.connect(true)); await settled();
    expect(said()).toContain("Your message could not be sent, so its words are kept here.");
    await press("Finish your message"); expect(box().value).toBe("Back at two");
  });
});

describe("nothing written is lost or lands elsewhere", () => {
  const elsewhere = () => { const s = scopeOf("Sam"); return { ...s, key: "w:acc/org/ws_2", workspaceId: "ws_2", label: { workspace: "Sales" } }; };
  it("a box that is open when the workspace changes does not open again over the other team", async () => {
    const c = await show(); await press("Debrief"); await press("Say something to the team"); await write(box(), "For Design only");
    await act(() => c.setScope(elsewhere())); await settled();
    expect(said()).toContain("Messages in Sales"); expect(dialog()).toBeNull(); expect(button("Say something to the team")).toBeDefined();
    await act(() => c.setScope(scopeOf("Sam"))); await settled();
    await press("Finish your message"); expect(box().value).toBe("For Design only"); expect(net.rows.size).toBe(0);
  });

  it("what is written while a message is on its way stays", async () => {
    let go = () => {};
    const c = net.collab(scopeOf("Sam"));
    h.collab = { ...c, room: async (...a: Parameters<typeof c.room>) => { const r = await c.room(...a), update = r.update.bind(r); if (a[0] === "messages") Object.assign(r, { update: async (...u: Parameters<typeof update>) => { await new Promise<void>((ok) => { go = ok; }); return update(...u); } }); return r; } };
    theHost = host(); await draw(); await settled();
    await press("Debrief"); await press("Say something to the team"); await write(box(), "Back at two"); await press("Send to the team");
    await press("Keep for later"); await press("Finish your message"); await write(box(), "Back at two, with lunch");
    await act(async () => go()); await settled();
    expect(sent()).toMatchObject([{ text: "Back at two" }]); expect(box().value).toBe("Back at two, with lunch");
  });

  it("does not read the whole room again for each letter", async () => {
    let reads = 0;
    const c = net.collab(scopeOf("Sam"));
    h.collab = { ...c, room: async (...a: Parameters<typeof c.room>) => { const r = await c.room(...a), entries = r.entries; Object.assign(r, { entries: () => { reads++; return entries.call(r); } }); return r; } };
    theHost = host(); await draw(); await settled();
    await press("Debrief"); await press("Say something to the team"); reads = 0;
    for (const t of ["B", "Ba", "Bac", "Back"]) await write(box(), t);
    expect(box().value).toBe("Back"); expect(reads).toBe(0);
  });

  it("an answer half written when the message is taken back is still there to copy", async () => {
    const kim = await teammate(); await kim.send("a", { text: "Who has the keys?", to: "" });
    await show(); await press("Debrief"); await openRow("Who has the keys?"); await press("Answer");
    await write(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), "Lee has them until Friday");
    await act(async () => { await kim.takeBack("t~usr_kim~a"); }); await settled();
    expect(said()).toContain("This message was taken back."); expect(said()).toContain("Lee has them until Friday");
  });
});

describe("listening", () => {
  it("marks new ones on the way in, reads them one after another, those for this person first, and remembers what was heard on this device", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" }); await kim.send("b", { text: "Lunch is here.", to: "Sam" });
    await show(); expect(must(button("Debrief")).textContent).toBe("Debrief, new message");
    await press("Debrief"); expect(must(button("Debrief")).textContent).toBe("Debrief"); expect(news()).toBe(2);
    expect(player().textContent).toContain("2 messages");
    await press("Listen to what is new");
    expect(voice.now).toBe("From Kim, for you. Lunch is here."); expect(button("Pause")).toBeDefined(); await readOut();
    expect(voice.now).toBe("From Kim. The room moved."); expect(news()).toBe(1); await readOut();
    expect(voice.now).toBe(""); expect(news()).toBe(0); expect(button("Pause")).toBeUndefined(); expect(player().textContent).toContain("That was everything new"); expect(document.activeElement?.id).toBe("li-title");
    expect(h.calls.filter(([n]) => n === "reading").at(-1)?.[1]).toMatchObject({ on: false });
    // What was heard is nobody else's to know: nothing about it is in the room.
    expect(sent()).toHaveLength(2); expect(JSON.stringify([...h.kv])).not.toMatch(/room moved|Lunch/i);
    await act(() => render(null, root)); await show(); await press("Debrief"); expect(news()).toBe(0); expect(must(button("Debrief")).textContent).toBe("Debrief");
  });

  it("stops when a talk begins, when Stop is pressed, and when the message is taken back while it is read", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" });
    await show(); await press("Debrief");
    await press("Listen to the message from Kim"); expect(voice.now).not.toBe("");
    await press("Stop reading the message from Kim"); expect(voice.now).toBe(""); expect(news()).toBe(1);
    await press("Listen to the message from Kim"); await session({ n: 2, phase: "listening" }); expect(voice.now).toBe("");
    await session({ phase: "off" }); await press("Listen to the message from Kim"); expect(voice.now).not.toBe("");
    await act(async () => { await kim.takeBack("t~usr_kim~a"); }); await settled();
    expect(voice.now).toBe(""); expect(messages().textContent).toContain("No messages yet.");
  });

  it("says which service reads, where one does", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" });
    settings = { speakProvider: "openai" }; await show(); await press("Debrief");
    expect(said().match(/OpenAI reads aloud\. The text of what you listen to is sent there\./g)).toHaveLength(1);
    await press("Listen to what is new"); await readOut(); await press("Talk"); await press("Debrief");
    expect(said().match(/OpenAI reads aloud/g)).toHaveLength(1);
  });

  it("offers no Listen where nothing can speak", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" });
    hasTts = false; await show(); await press("Debrief"); expect(button("Listen")).toBeUndefined(); expect(messages().textContent).toContain("The room moved.");
  });

  it("stops when Stop is pressed somewhere else in Mini", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" });
    await show(); await press("Debrief"); await press("Listen to the message from Kim");
    const { id } = must(h.calls.filter(([n]) => n === "reading").at(-1))[1] as { id: string };
    await session({ reading: id }); expect(voice.now).not.toBe("");
    await session({ reading: "" }); expect(voice.now).toBe("");
  });

  it("does not call an old message news", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" });
    vi.setSystemTime(1_700_000_600_000 + 8 * 86_400_000);
    await show(); expect(must(button("Debrief")).textContent).toBe("Debrief"); await press("Debrief"); expect(news()).toBe(0); expect(button("Listen to the message")).toBeDefined();
  });
});

describe("one message", () => {
  it("opens with its name for Mini, counts as heard, is answered, and the answer can be changed and removed", async () => {
    const kim = await teammate(); await kim.send("a", { text: "Who has the keys?", to: "" });
    await show(); await press("Debrief"); await openRow("Who has the keys?");
    expect(h.shown.at(-1)).toEqual({ key: "t~usr_kim~a", title: "Who has the keys?" });
    expect(said()).toContain("Message from Kim"); expect(button("Take back")).toBeUndefined();
    await press("Answer");
    const field = () => must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea"));
    expect(document.activeElement).toBe(field()); expect(said()).toContain("Everyone in Design can read it.");
    await write(field(), "I do"); await press("Share answer");
    expect(kim.list()[0]?.answers.map((a) => a.text)).toEqual(["I do"]);
    await press("Change your answer"); await write(field(), "Lee does"); await press("Share answer"); expect(kim.list()[0]?.answers.map((a) => a.text)).toEqual(["Lee does"]);
    await press("Remove your answer"); expect(kim.list()[0]?.answers).toEqual([]);
    await press("All messages"); expect(news()).toBe(0); expect(nameOf(must(document.activeElement))).toContain("Who has the keys?"); expect(h.shown.at(-1)).toBeNull();
  });

  it("is taken back by its writer after a question, and whoever has it open is told", async () => {
    await show(); await press("Debrief"); await press("Say something to the team"); await write(box(), "Never mind"); await press("Send to the team");
    await openRow("Never mind"); await press("Take back"); expect(net.rows.size).toBe(1);
    const { key } = h.shown.at(-1) as { key: string };
    await press("Take it back"); expect(sent()).toEqual([]); expect(h.did.at(-1)).toEqual(["gone", key]); expect(said()).toContain("You took your message back.");
    const kim = await teammate(); await kim.send("b", { text: "Lunch?", to: "" }); await settled();
    await openRow("Lunch?"); await act(async () => { await kim.takeBack("t~usr_kim~b"); }); await settled();
    expect(said()).toContain("This message was taken back.");
  });

  it("is opened when Mini asks for it, and says so when it is gone", async () => {
    const kim = await teammate(); await kim.send("a", { text: "Who has the keys?", to: "" });
    await show();
    const ask = async (key: string) => { await act(() => { for (const f of h.openers) f(key); }); await settled(); };
    await ask("t~usr_kim~a"); expect(said()).toContain("Message from Kim");
    await ask("t~usr_kim~gone"); expect(said()).toContain("This message was taken back.");
  });

  it("someone who may only look can read and listen, not send or answer", async () => {
    const kim = await teammate(); await kim.send("a", { text: "Who has the keys?", to: "" });
    await show(scopeOf("Lee", "viewer")); await press("Debrief");
    expect(button("Say something")).toBeUndefined(); expect(button("Listen to the message")).toBeDefined();
    await openRow("Who has the keys?"); expect(button("Answer")).toBeUndefined(); expect(said()).toContain("You can read these messages. To add to them, ask someone who manages the workspace.");
  });
});

describe("what is new, all of it", () => {
  const NOTES = { title: "Friday notes", summary: ["The export runs.", "See https://example.com/a?b=c for `npm run x --all`"], questions: [{ id: "q1", text: "Who owns the rota?" }], tasks: [{ id: "t1", text: "Write the runbook", for: "Sam" }, { id: "t2", text: "Call the vendor" }] };
  const shares = async (content = NOTES, id = "k1") => { const kim = must(await openHandoffTeam(net.collab(scopeOf("Kim")))); return { kim, key: await kim.share(id, content) }; };
  const marked = () => root.querySelector('.ho-page [aria-current="true"]')?.textContent;
  const starts = () => h.calls.filter(([n, a]) => n === "reading" && (a as { on: boolean }).on);
  /** Says one sentence, and gives it back. */
  const hear = async () => { const s = voice.now; await act(async () => { await voice.end(); }); await settled(); return s; };

  it("reads what is for this person first, here a handoff with their task, then the messages, and marks each as heard only at its end", async () => {
    const kim = await teammate(); await kim.send("a", { text: "Lunch is here.", to: "" }); await shares();
    await show(); await press("Debrief");
    expect(player().textContent).toContain("1 message and 1 handoff"); expect(voice.now).toBe(""); expect(root.querySelectorAll(".ho-new")).toHaveLength(2);
    await press("Listen to what is new");
    expect(player().textContent).toContain("Handoff from Kim"); expect(player().textContent).toContain("1 more after this"); expect(root.querySelector('[aria-labelledby="ho-home-title"] [data-reading]')?.textContent).toContain("Friday notes");
    const heard: string[] = [];
    while (!voice.now.startsWith("From Kim")) { expect(root.querySelectorAll(".ho-new")).toHaveLength(2); heard.push(await hear()); }
    expect(heard).toEqual(["Kim shared a handoff: Friday notes.", "The export runs.", "See a link to example.com for some code.", "One question is still open.", "Who owns the rota?", "Nobody has taken these 2 tasks yet.", "For you: Write the runbook.", "Call the vendor."]);
    expect(root.querySelectorAll(".ho-new")).toHaveLength(1); expect(player().textContent).toContain("Message from Kim"); expect(messages().querySelector("[data-reading]")).not.toBeNull();
    expect(await hear()).toBe("From Kim. Lunch is here.");
    expect(root.querySelectorAll(".ho-new")).toHaveLength(0);
    // The session is told who has the voice and nothing of what is said, so none of it can reach the Agent or Recent.
    expect(JSON.stringify(h.calls)).not.toMatch(/Lunch|export|rota|runbook/); expect(new Set(h.calls.map(([n]) => n))).toEqual(new Set(["reading"]));
    await act(() => render(null, root)); await show(); await press("Debrief"); expect(button("Listen to what is new")).toBeUndefined();
  });

  it("reads a long handoff whole, so that it is heard and not offered again", async () => {
    await shares({ ...NOTES, summary: Array.from({ length: 40 }, (_, i) => `Point ${i} ${"and more ".repeat(20)}`) });
    await show(); await press("Debrief"); await press("Listen to what is new");
    let all = ""; while (voice.now) all += ` ${await hear()}`;
    expect(all).toContain("Point 39"); expect(all).toContain("Call the vendor.");
    expect(root.querySelector(".ho-new")).toBeNull(); expect(button("Listen to what is new")).toBeUndefined(); expect(player().textContent).toContain("That was the handoff from Kim");
  });

  it("stands before the box to write in, but does not push that away under somebody who types", async () => {
    const isFirst = () => !!(player().compareDocumentPosition(must(root.querySelector('[aria-label="Debrief text"]'))) & Node.DOCUMENT_POSITION_FOLLOWING);
    const { kim, key } = await shares(); await show(); await press("Debrief"); expect(isFirst()).toBe(true);
    await write(must(root.querySelector<HTMLTextAreaElement>('[aria-label="Debrief text"]')), "We met"); expect(isFirst()).toBe(true);
    await act(async () => { await kim.stop(key); }); await settled(); expect(root.querySelector(".li-now")).toBeNull();
    await act(async () => { await kim.share("k2", NOTES); }); await settled(); expect(isFirst()).toBe(false);
  });

  it("does not call a handoff heard that was skipped or stopped, and an opened one is not offered again", async () => {
    await shares(); await shares({ ...NOTES, title: "Monday notes" }, "k2");
    await show(); await press("Debrief"); await press("Listen to what is new"); expect(voice.now).toContain("Friday notes");
    await press("Next"); expect(voice.now).toContain("Monday notes"); expect(button("Next")).toBeUndefined();
    await press("Stop"); expect(voice.now).toBe(""); expect(player().textContent).toContain("2 handoffs");
    await act(async () => must([...root.querySelectorAll<HTMLElement>('[aria-labelledby="ho-home-title"] li button')][0]).click()); await settled(); await press("All handoffs");
    expect(player().textContent).toContain("1 handoff");
  });

  it("pauses and goes on from the same sentence, and gives the voice back meanwhile", async () => {
    await shares(); await show(); await press("Debrief"); await press("Listen to what is new"); await hear();
    const at = voice.now, was = starts().length; await press("Pause"); expect(voice.now).toBe(""); expect(h.calls.at(-1)?.[1]).toMatchObject({ on: false });
    // A talk with Mini in between: what is paused stays, and cannot go on over it.
    await session({ n: 3, phase: "listening" }); expect(must(button("Go on")).disabled).toBe(true); await session({ phase: "off" });
    expect(starts()).toHaveLength(was);
    await press("Go on"); expect(voice.now).toBe(at); expect(nameOf(must(document.activeElement))).toBe("Pause");
    await session({ n: 4, phase: "listening" }); expect(voice.now).toBe(""); expect(button("Go on")).toBeUndefined();
  });

  it("a question that is read is answered by speaking, and goes only on Share answer", async () => {
    const { kim, key } = await shares(); await show(); await press("Debrief"); await press("Listen to what is new");
    while (voice.now !== "Who owns the rota?") await hear();
    await press("Answer this question"); expect(voice.now).toBe(""); expect(said()).toContain("Handoff from Kim");
    expect(nameOf(must(document.activeElement))).toBe("Speak");
    h.answers.dictate = { n: 1 }; h.answers.dictated = { text: "I do until May" };
    await press("Speak"); await session({ n: 1, phase: "listening" }); await session({ phase: "off" });
    const field = must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")); expect(field.value).toBe("I do until May"); expect(kim.list()[0]?.questions[0]?.answers).toEqual([]); expect(h.did).toEqual([]);
    await press("Share answer"); expect(kim.list()[0]?.questions[0]?.answers.map((a) => a.text)).toEqual(["I do until May"]);
    expect(h.did).toEqual([["answered a question", { key, title: "Friday notes" }]]);
    expect(button("Answer this question")).toBeUndefined();
    await press("Go on"); expect(voice.now).toBe("Who owns the rota?"); expect(button("Answer this question")).toBeUndefined();
  });

  it("an open handoff is read on its own, its lines marked, and at its end its question can be answered", async () => {
    await shares(); await show(); await press("Debrief"); await openHandoff("Friday notes");
    await press("Listen to “Friday notes”"); expect(marked()).toBe("Friday notes"); await hear(); expect(marked()).toBe("The export runs.");
    while (voice.now) await hear();
    expect(marked()).toBeUndefined(); expect(player().textContent).toContain("That was the handoff from Kim"); expect(player().textContent).toContain("Who owns the rota?");
    await press("Answer this question"); expect(nameOf(must(document.activeElement))).toBe("Speak"); expect(root.querySelector(".li-now")).toBeNull();
    // Typing works as before: Escape lets go of an empty box, Enter shares.
    const field = () => must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), key = async (k: string) => { await act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settled(); };
    await key("Escape"); expect(root.querySelector(".ho-form")).toBeNull(); expect(root.contains(document.activeElement)).toBe(true);
    await press("Answer “Who owns"); expect(document.activeElement).toBe(field()); await write(field(), "Lee"); await key("Enter"); expect(said()).toContain("Your answer is shared.");
  });

  it("goes on with the next when one is taken back, stays silent when that one was paused, and stops in another workspace", async () => {
    const { kim, key } = await shares(); await shares({ ...NOTES, title: "Monday notes" }, "k2");
    const c = await show(); await press("Debrief"); await press("Listen to what is new");
    await act(async () => { await kim.stop(key); }); await settled(); expect(voice.now).toBe("Kim shared a handoff: Monday notes.");
    await press("Pause"); await act(async () => { await kim.stop("h~usr_kim~k2"); }); await settled(); expect(voice.now).toBe("");
    await act(async () => { await kim.share("k3", NOTES); }); await settled(); expect(voice.now).toBe("");
    await press("Listen to what is new"); expect(voice.now).not.toBe(""); await act(() => c.setScope(PERSONAL)); await settled(); expect(voice.now).toBe("");
  });

  it("falls silent when a debrief is recorded, and does not go on over it", async () => {
    await shares(); await show(); await press("Debrief"); await press("Listen to what is new"); expect(voice.now).not.toBe("");
    await press("Record a debrief"); expect(voice.now).toBe("");
  });

  it("someone who may only look hears it all and is not offered to answer", async () => {
    await shares(); await show(scopeOf("Lee", "viewer")); await press("Debrief"); await press("Listen to what is new"); while (voice.now) await hear();
    expect(button("Answer")).toBeUndefined(); expect(player().textContent).toContain("That was everything new");
  });

  it("what was looked at before this was kept is not new", async () => {
    await shares(); h.kv.set(`voice.handoffs.seen:${encodeURIComponent(scopeOf("Sam").key)}`, 1_700_000_500_000);
    await show(); await press("Debrief"); expect(button("Listen to what is new")).toBeUndefined(); expect(root.querySelector(".ho-new")).toBeNull();
  });
});

describe("what teammates are told was done", () => {
  it("names the act and the handoff, never the words, and nothing that waits or that somebody else got", async () => {
    const kim = await teammate(), hands = must(await openHandoffTeam(net.collab(scopeOf("Kim"))));
    await kim.send("a", { text: "Who has the keys?", to: "" });
    const key = await hands.share("k1", { title: "Friday notes", summary: [], questions: [], tasks: [{ id: "t1", text: "Write the runbook" }, { id: "t2", text: "Call the vendor" }] });
    await show(); await press("Debrief"); await press("Say something to the team"); await write(box(), "The room moved."); await press("Send to the team");
    await openRow("Who has the keys?"); await press("Answer"); await write(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), "Lee does"); await press("Share answer"); await press("All messages");
    const mine = must([...net.rows.keys()].find((k) => k.startsWith("t~usr_sam"))), message = "A message to the team", hand = { key, title: "Friday notes" };
    expect(h.did).toEqual([["sent a message", { key: mine, title: message }], ["answered a message", { key: "t~usr_kim~a", title: message }]]);
    h.did = []; await openHandoff("Friday notes"); await press("Take “Write the runbook”"); await press("Done: “Write the runbook”");
    expect(h.did).toEqual([["took a task", hand], ["finished a task", hand]].map(([w, i]) => [w, expect.objectContaining(i as object)]));
    h.did = []; const take = must(button("Take “Call the vendor”")); await act(async () => { void hands.take(key, "t2"); take.click(); }); await settled(); expect(h.did).toEqual([]);
    await act(() => net.connect(false)); await settled(); await press("All handoffs"); await press("Say something to the team"); await write(box(), "Back at two"); await press("Send to the team"); expect(h.did).toEqual([]);
  });

  it("a shared debrief too", async () => {
    await show(); await press("Debrief"); await write(must(root.querySelector("textarea")), "Priya will write the runbook."); await press("Make a draft"); await press("Preview what"); await press("Share with the workspace");
    expect(h.did).toEqual([["shared a handoff", { key: "h~usr_sam~d1", title: expect.stringMatching(/^Debrief /) }]]);
  });
});

it("is not there at all in a person's own workspace, and opens no room", async () => {
  await show(PERSONAL); await press("Debrief");
  expect(said()).not.toMatch(/message|team area/i); expect(net.open).toBe(0); expect(h.kv.size).toBe(0);
});
