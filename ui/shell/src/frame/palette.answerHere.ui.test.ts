// @vitest-environment happy-dom
// "Answer here": a question typed in the launcher, asked only on a press, answered in the launcher and forgotten when it closes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { protection } from "../state/lock";
import { labBar } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { paletteSession } from "../state/desktopBridge";
import { apps, layout, paletteOpen, toasts } from "../state/store";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const NOTE = { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create note", sideEffect: "local", input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } };
type Body = { messages: { role: string; content: string }[]; textOnly: boolean; tools: unknown[] };
const asked: Body[] = [];
const invoked: { action: string; input?: unknown }[] = [];
const ended: string[] = [];
let models: unknown[] = [];
let reply: (signal: AbortSignal) => AsyncGenerator<unknown>;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [NOTE], coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    invoke: async (r: { action: string; input?: unknown }) => { invoked.push(r); return { status: "ok", invocation: "i", output: {} }; },
    appToken: async () => ({ token: "t" }), settings: async () => ({}), capAs: async () => ({ models, textOnlyOnce: true }),
    capStreamAs: (_t: string, _c: string, _o: string, body: Body, signal: AbortSignal) => { asked.push(body); signal.addEventListener("abort", () => ended.push("aborted")); return reply(signal); } } };
});
const { openView, navigate } = vi.hoisted(() => ({ openView: vi.fn(), navigate: vi.fn() }));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView, navigate }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string, category: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const says = (...parts: string[]) => async function* () { for (const text of parts) yield { type: "text", text }; yield { type: "done", stopReason: "end_turn" }; };
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const place = () => root.querySelector<HTMLElement>('[data-place="answer"]');
const active = () => document.activeElement as HTMLInputElement;
const main = () => must(root.querySelector<HTMLInputElement>('.pal-root [role="combobox"]'), "field");
const rows = () => [...root.querySelectorAll<HTMLElement>('.pal-root [role="option"] .a')].map((e) => e.textContent);
const row = (text: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)), text);
const button = (text: string) => must([...must(place(), "place").querySelectorAll("button")].find((b) => b.textContent?.trim() === text), text);
const type = async (text: string) => { const el = active(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(20); };
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(20); };
const Q = "what is the capital of Peru";
async function open(standalone = false) { act(() => render(h(Palette, { standalone }), root)); await flush(); main().focus(); }
/** The question is asked and the view has come to rest: the reply is whole, still being written, or not coming. */
async function answer(q = Q) {
  await type(q); await press(row("Answer here"));
  for (let i = 0; i < 100 && !place()?.querySelector(".la-by, .la-words, .la-problem"); i++) await flush(20);
}

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  asked.length = 0; invoked.length = 0; ended.length = 0; toasts.value = [];
  models = [{ provider: "p", kind: "ollama", id: "llama3", default: true }];
  reply = says("**Lima**. See [this](https://x.test/a). <img src=x onerror=alert(1)>");
  apps.value = [app("dev.mini.agent", "Agent", "agent"), app("dev.mini.notes", "Notes", "productivity")];
  layout.value = { mode: 1, items: [] }; protection.value = null; paletteOpen.value = true;
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; protection.value = null; Object.assign(window, { ipc: undefined, __MINI__: undefined }); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("offered beside the ask", () => {
  it("comes after Ask the agent, only for a question, and sends nothing while the person types", async () => {
    await open();
    await type(Q);
    const all = rows();
    expect(all.indexOf("Answer here")).toBe(all.findIndex((t) => t?.startsWith("Ask the agent")) + 1);
    await type("budget");
    expect(rows()).not.toContain("Answer here");
    await flush(300);
    expect(asked).toEqual([]);
  });

  it("is not there without Mini's Agent or while Mini is locked", async () => {
    apps.value = [app("dev.mini.notes", "Notes", "productivity")];
    await open(); await type(Q);
    expect(rows()).not.toContain("Answer here");
    act(() => render(null, root));
    apps.value = [app("dev.mini.agent", "Agent", "agent")];
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open(true); await type(Q);
    expect(rows()).not.toContain("Answer here");
  });

  it("leaves Mod+Enter to the Agent and answers here on Mod+Shift+Enter", async () => {
    await open(); await type(Q);
    await key("Enter", { ctrlKey: true, shiftKey: true });
    await flush(60);
    expect(place()?.textContent).toContain("Lima");
    expect(openView).not.toHaveBeenCalled();
    act(() => render(null, root)); asked.length = 0;
    paletteOpen.value = true;
    await open(); await type(Q);
    await key("Enter", { ctrlKey: true });
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ appId: "dev.mini.agent", params: { prompt: Q, source: "palette" } }));
    expect(asked).toEqual([]);
  });
});

describe("the answer", () => {
  it("is words only, says an AI wrote it, and takes a follow-up in the same field", async () => {
    await open(); await answer();
    const p = must(place(), "place");
    expect(p.querySelector("h2")?.textContent).toBe(`You asked: ${Q}`);
    expect(p.querySelector("strong")?.textContent).toBe("Lima");
    expect(p.querySelector("a, img, script")).toBeNull();
    expect(p.textContent).toContain("this (https://x.test/a)");
    expect(p.textContent).toContain("Written by AI (llama3). It may be wrong.");
    expect(asked[0]).toMatchObject({ textOnly: true, tools: [], messages: [{ role: "user", content: Q }] });
    expect(active().getAttribute("aria-label")).toBe("Ask a follow-up");
    reply = says("Eleven million.");
    await type("how many people live there"); await key("Enter"); await flush(60);
    expect(asked[1]?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(p.textContent).toContain("Eleven million.");
    expect(active().value).toBe("");
  });

  it("goes back to the list with what was typed, and is still there when its row is pressed again", async () => {
    await open(); await answer();
    await key("Escape");
    expect(place()).toBeNull();
    expect(active()).toBe(main());
    expect(main().value).toBe(Q);
    await press(row("Back to the answer"));
    expect(place()?.textContent).toContain("Lima");
    expect(asked).toHaveLength(1);
  });

  it("stops the call on Stop, on Escape and when Mini locks", async () => {
    reply = async function* (signal) { yield { type: "text", text: "Half an ans" }; await new Promise((_, no) => signal.addEventListener("abort", () => no(new DOMException("", "AbortError")))); };
    await open(); await answer();
    expect(place()?.textContent).toContain("Writing…");
    await press(button("Stop"));
    expect(place()?.textContent).toContain("Half an ans");
    expect(place()?.textContent).toContain("Stopped.");
    expect(place()?.textContent).toContain("It may be wrong.");
    await press(button("Try again")); await flush(80);
    await key("Escape");
    expect(ended).toHaveLength(2);
    await press(row("Back to the answer")); await press(button("Try again")); await flush(80);
    await act(async () => { protection.value = { state: "locked" } as never; });
    expect(place()).toBeNull();
    expect(ended).toHaveLength(3);
    expect(rows()).not.toContain("Answer here");
    await act(async () => { protection.value = null; });
    expect(rows()).toContain("Answer here");
  });
});

describe("what to do with it", () => {
  it("saves a note that says who wrote it, on the person's press", async () => {
    await open(); await answer();
    expect(invoked.filter((i) => i.action === NOTE.id)).toEqual([]);
    await press(button("Save as a note"));
    expect(invoked.find((i) => i.action === NOTE.id)?.input).toEqual({ text: expect.stringMatching(/^# what is the capital of Peru\n\n\*\*Lima\*\*[\s\S]*Written by AI \(llama3\)/) });
    expect(place()).not.toBeNull();
  });

  it("goes on in the Agent with the exchange attached and the typed words as a draft", async () => {
    await open(); await answer();
    await type("and its history?"); await key("Enter", { ctrlKey: true });
    const [req] = openView.mock.calls[0] as [{ appId: string; params: Record<string, unknown> }];
    expect(req).toMatchObject({ appId: "dev.mini.agent", placement: "beside", params: { source: "launcher", prefill: "and its history?" } });
    expect(JSON.stringify(req.params.attachments)).toContain("Lima");
    expect(req.params.send).toBeUndefined();
    expect(paletteOpen.value).toBe(false);
  });

  it("copies with its key, and puts the words where the person was typing only when there is a caret", async () => {
    const writeText = vi.fn(async () => {}); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    reply = says("```\n^a$\n```");
    await open(); await answer("regex for an a");
    expect([...must(place(), "place").querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Put it where I was typing");
    await key("c", { ctrlKey: true, shiftKey: true });
    expect(writeText).toHaveBeenCalledWith("^a$");
    act(() => render(null, root));
    const box = document.createElement("textarea"); document.body.appendChild(box); box.value = "re: "; box.focus(); box.setSelectionRange(4, 4);
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), root)); await flush();
    await answer("regex for an a");
    await press(button("Put it where I was typing"));
    act(() => render(null, root)); await flush(20);
    expect(box.value).toBe("re: ^a$");
    box.remove();
  });
});

describe("with text selected when the launcher opened", () => {
  it("sends it only for a question about it, and shows that it went along", async () => {
    labBar.value = true;
    lassoSelection.value = { kind: "text", text: "Ubi sunt", app: "dev.mini.notes", appName: "Notes" } as never;
    try {
      await open(); await type(Q);
      await press(row("Answer here")); await flush(80);
      expect(JSON.stringify(asked[0])).not.toContain("Ubi sunt");
      expect(place()?.textContent).not.toContain("Selected in");
      await key("Escape");
      await answer("translate this");
      expect(asked[1]?.messages).toEqual([{ role: "user", content: "translate this\n\nSelected in Notes:\n> Ubi sunt" }]);
      expect(place()?.textContent).toContain("Selected in Notes: “Ubi sunt”");
    } finally { labBar.value = false; lassoSelection.value = null; }
  });
});

describe("in the floating launcher", () => {
  it("answers there, hands work to the window in a message small enough to arrive, and forgets it when it goes away", async () => {
    const sent: { type: string; payload?: Record<string, unknown> }[] = [];
    Object.assign(window, { __MINI__: { desktop: true }, ipc: { postMessage: (m: string) => { sent.push(JSON.parse(m)); } } });
    reply = says("word ".repeat(4000));
    paletteSession.value = { shown: true, locked: false, seq: 1 };
    await open(true); await answer();
    expect(place()?.textContent).toContain("word word");
    await key("Enter", { ctrlKey: true });
    const out = must(sent.find((m) => m.type === "palette.dispatch"), "dispatch");
    expect(out.payload).toMatchObject({ kind: "view", appId: "dev.mini.agent", placement: "beside" });
    expect(JSON.stringify(out).length).toBeLessThan(7000);
    await act(async () => { paletteSession.value = { shown: false, locked: false, seq: 1 }; });
    await flush();
    expect(place()).toBeNull();
    expect(root.textContent).not.toContain("word word");
  });
});

describe("when no answer comes", () => {
  it("says no model is connected, sends nothing, and Return opens the page that connects one", async () => {
    models = [];
    await open(); await answer();
    expect(must(place(), "place").querySelector('[role="alert"]')?.textContent).toContain("No AI model is connected yet");
    expect(asked).toEqual([]);
    await key("Enter");
    expect(navigate).toHaveBeenCalledWith("settings/models");
  });
});
