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

const h = vi.hoisted(() => ({ collab: undefined as unknown, kv: new Map<string, unknown>(), shown: [] as unknown[], openers: new Set<(key: string) => unknown>(), state: null as unknown as VoiceSessionState, calls: [] as [string, unknown][], answers: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, compareExchange: async () => true },
    on: () => () => {}, activities: { onOpen: () => () => {} }, cap: async () => [], invoke: async () => ({ status: "denied" }), activeInterval: () => () => {},
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: () => {} }, context: { workspace: "acct/ws_team" }, view: null,
    shared: { show: (item: unknown) => { h.shown.push(item); }, onOpen: (f: (key: string) => unknown) => { h.openers.add(f); return () => { h.openers.delete(f); }; } },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? h.collab : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: h.state, status: { state: "up" }, level: { current: 0 }, call: async (n: string, a: unknown) => { h.calls.push([n, a]); return h.answers[n]; } }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));
vi.mock("../src/platform/debrief-host", () => ({ createDebriefPlatform: () => ({ now: () => 0, newId: () => "d1", after: () => () => {}, canRecord: () => true, startRecording: async () => { throw new Error("no"); }, projects: async () => [], members: async () => [] }) as unknown as DebriefPlatform }));
const { Main } = await import("../src/ui/Main");
const { openSayTeam } = await import("../src/session/sayTeam");
await import("../src/ui/Debrief");

let root: HTMLElement, net: ReturnType<typeof portal>, voice = fakeVoice(), hasTts = true, settings: Record<string, unknown> = {};
const settled = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const host = () => ({
  platform: { webSpeech: null, tts: hasTts ? voice.tts : null, now: () => Date.now(), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
  agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: hasTts ? [{ id: "openai", kind: "openai", name: "OpenAI", model: "tts" }] : [] }), packs: async () => { throw new Error("none"); }, browserVoice: hasTts,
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
const write = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const box = () => must(dialog()?.querySelector("textarea"));
const messages = () => must(root.querySelector('[aria-labelledby="say-title"]'));
const news = () => messages().querySelectorAll('[aria-label="New"]').length;
const teammate = async (name = "Kim"): Promise<SayTeam> => must(await openSayTeam(net.collab(scopeOf(name))));
const sent = () => [...net.rows.values()].filter((r) => !r.tomb).map((r) => r.value);
/** Says the rest of what is being read. */
const readOut = async () => { await act(async () => { await voice.end(); }); await settled(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_600_000 });
  root = document.createElement("div"); document.body.append(root); net = portal(); voice = fakeVoice(); hasTts = true;
  settings = {}; h.kv.clear(); h.shown = []; h.calls = []; h.state = emptyVoiceSession(); h.answers = { reading: { ok: true } };
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.textContent = ""; vi.useRealTimers(); });

describe("saying something to the team", () => {
  it("is spoken, read and fixed, and goes only on Send: the words, the name, who it is for", async () => {
    await show(); await press("Debrief");
    expect(messages().textContent).toContain("No messages yet.");
    await press("Say something to the team");
    expect(dialog()?.textContent).toContain("Everyone in Design can read it, with your name, also when it is for one person. Only the words go, never a recording.");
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
  it("marks new ones on the way in, reads them one after another, oldest first, and remembers what was heard on this device", async () => {
    const kim = await teammate(); await kim.send("a", { text: "The room moved.", to: "" }); await kim.send("b", { text: "Lunch is here.", to: "Sam" });
    await show(); expect(must(button("Debrief")).textContent).toBe("Debrief, new message");
    await press("Debrief"); expect(must(button("Debrief")).textContent).toBe("Debrief"); expect(news()).toBe(2);
    await press("Listen to all new");
    expect(voice.now).toBe("From Kim. The room moved."); expect(button("Stop listening")).toBeDefined(); await readOut();
    expect(voice.now).toBe("From Kim, for you. Lunch is here."); expect(news()).toBe(1); await readOut();
    expect(voice.now).toBe(""); expect(news()).toBe(0); expect(button("Stop listening")).toBeUndefined();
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
    expect(messages().textContent).toContain("Messages are read by OpenAI. The text of one you listen to is sent there.");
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
    await press("Take it back"); expect(sent()).toEqual([]); expect(said()).toContain("You took your message back.");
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

it("is not there at all in a person's own workspace, and opens no room", async () => {
  await show(PERSONAL); await press("Debrief");
  expect(said()).not.toMatch(/message|team area/i); expect(net.open).toBe(0); expect(h.kv.size).toBe(0);
});
