// @vitest-environment happy-dom
// Labs, Say what you want done and What went wrong, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a
// fake WebSocket, a fake Mini and a model that answers when the test says so.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  slot: "pane",
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  copied: vi.fn<(t: string) => Promise<void>>(async () => {}),
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
  kvSet: vi.fn(async (_key: string, _value: unknown) => {}),
  stored: {} as Record<string, unknown>,
  sessions: null as unknown[] | null,
  models: [] as Record<string, unknown>[],
  asked: [] as { req: { provider?: string; model?: string; tools?: unknown[]; textOnly?: boolean; messages: { content: string }[] }; signal: AbortSignal; answer(text: string): void; fail(e: unknown): void }[],
  opened: vi.fn(),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { get slot() { return f.slot; } }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => f.sessions ?? [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored[k], set: f.kvSet, delete: async () => {} },
    intents: { send: f.sent },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.opened },
    model: {
      catalog: async () => ({ models: f.models, providers: [], textOnlyOnce: true }),
      complete: async function* (req: (typeof f.asked)[number]["req"], { signal }: { signal: AbortSignal }) {
        const text = await new Promise<string>((answer, fail) => { f.asked.push({ req, signal, answer, fail }); signal.addEventListener("abort", () => fail(new Error("aborted"))); });
        yield { type: "text", text };
        yield { type: "done", stopReason: "end_turn" };
      },
    },
    updateSettings: vi.fn(async () => {}),
  },
}));

class FakeWs {
  static all: FakeWs[] = [];
  binaryType = ""; readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) { FakeWs.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  typed() { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
vi.stubGlobal("WebSocket", FakeWs);
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: f.copied } });

const { App } = await import("../src/App");
const root = document.createElement("div");
const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(180); };
const setLabs = async (next: Record<string, unknown>) => { f.settings = next; await act(async () => { f.on.get("settings")?.(); }); await pause(20); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string | RegExp) => [...document.querySelectorAll<T>(sel)].find((e) => (typeof words === "string" ? e.textContent?.includes(words) || e.getAttribute("aria-label") === words : words.test(e.textContent ?? "")));
const press = async (e: HTMLElement | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(30); };
const chord = async (key: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await pause(60); };
const key = async (e: Element | null, k: string) => { await act(async () => { e?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await pause(20); };

async function boot(settings: Record<string, unknown>) {
  f.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt());
}

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.sessions = null; f.slot = "pane"; f.models = []; f.asked = [];
  for (const m of [f.toast, f.copied, f.sent, f.kvSet, f.opened]) m.mockClear();
});

const LAB = { labsSayIt: true };
const TEXT = { provider: "p", id: "bee", kind: "openai", default: true };
const YES = { "say-it/v1": { say: true, explain: true } };
const ANSWER = JSON.stringify({ command: "du -sh .", does: "Shows how much room this folder takes.", parts: [{ text: "-sh", means: "one total, easy to read" }] });
const say = () => root.querySelector<HTMLElement>('.say[aria-label="Say what you want done"]'), wrong = () => root.querySelector<HTMLElement>('.say[aria-label="What went wrong"]');
const field = () => { const i = say()?.querySelector("input"); if (!i) throw new Error("no field"); return i; };
const words = async (v: string) => { await act(async () => { const i = field(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); await pause(20); };
const last = () => { const a = f.asked.at(-1); if (!a) throw new Error("nothing was asked"); return a; };
const answer = async (text = ANSWER) => { await act(async () => { last().answer(text); }); await pause(20); };
const button = (w: string | RegExp) => by<HTMLButtonElement>(".say button", w);
const openSay = async () => { await chord("I"); await vi.waitFor(() => expect(say()).not.toBeNull()); await pause(20); };
const askFor = async (v: string) => { await words(v); await key(field(), "Enter"); };

it("off, there is no key, no row and no button, and nothing is read", async () => {
  await boot({});
  await feed(ran("make", "make: *** No rule\r\n", 2));
  await chord("I");
  expect(root.querySelector(".say")).toBeNull();
  expect(by("button", "What went wrong?")).toBeUndefined();
  await press(by("button", "More"));
  expect(by('[role="menuitem"]', "Say what you want")).toBeUndefined();
});

it("from More: words, the question before the first time, the answer, and the command at the prompt without Enter", async () => {
  f.models = [TEXT];
  await boot(LAB);
  await press(by("button", "More"));
  await press(by('[role="menuitem"]', "Say what you want done"));
  await vi.waitFor(() => expect(document.activeElement).toBe(field()));
  await askFor("how much room does this take");
  expect(f.asked).toHaveLength(0);
  expect(say()?.textContent).toContain("bee gets your words and, with them, Linux, sh, the folder's name (w).");
  await press(button("Send to bee"));
  expect(f.kvSet).toHaveBeenCalledWith("say-it/v1", { say: true, explain: false });
  expect(last().req).toMatchObject({ provider: "p", model: "bee", textOnly: true, tools: [] });
  expect(say()?.textContent).toContain("Asking bee…");
  // The keyboard stays in the field, so a screen reader is told by one line that was there before the question was asked.
  const line = say()?.querySelector('.sr-only[role="status"]');
  expect(line?.textContent).toBe("Asking bee…");
  await answer();
  expect(say()?.querySelector('.sr-only[role="status"]')).toBe(line);
  expect(line?.textContent).toBe("The command is “du -sh .”. Shows how much room this folder takes.");
  expect(say()?.querySelector(".say-cmd code")?.textContent).toBe("du -sh .");
  // Enter on the empty field types nothing unread.
  await key(field(), "Enter");
  expect(socket("one").typed()).toBe("");
  await askFor("only the total in bytes");
  expect(JSON.parse(last().req.messages[0]?.content ?? "")).toMatchObject({ request: "only the total in bytes", previous: { command: "du -sh ." } });
  await answer("Sure! Use du for that.");
  expect(say()?.textContent).toContain("The answer was not used.");
  await press(button("Back to the last answer"));
  await press(button("Put at the prompt"));
  expect(say()).toBeNull();
  expect(socket("one").typed()).toBe("du -sh .");
});

it("what the person ran before is found with no model, and typed on Enter", async () => {
  await boot(LAB);
  await act(async () => { f.on.get("pty.command")?.({ id: "one", command: "docker compose up -d" }); });
  await openSay();
  await words("compose");
  expect(say()?.querySelector('[aria-selected="true"]')?.textContent).toContain("docker compose up -d");
  expect(say()?.textContent).toContain("Choose a model in Settings › Models");
  await press(button("Open Settings › Models"));
  expect(f.opened).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "models" } });
  await key(field(), "Enter");
  expect(socket("one").typed()).toBe("docker compose up -d");
});

it("a model that is a coding agent is never asked; another one is, once the person picked it", async () => {
  f.models = [{ provider: "cc", id: "agent", kind: "local_agent", default: true }, { provider: "p", id: "bee", kind: "openai" }, { provider: "q", id: "cat", kind: "ollama" }];
  await boot(LAB);
  await openSay();
  await askFor("zzz room");
  const pick = say()?.querySelector("select");
  if (!pick) throw new Error("no choice of models");
  await act(async () => { pick.value = "q/cat"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
  await press(button("Send to cat"));
  expect(last().req).toMatchObject({ provider: "q", model: "cat" });
  expect(f.kvSet).toHaveBeenCalledWith("say-it/v1", { say: true, explain: false, model: "q/cat" });
});

it("Enter before the model is known asks once it is; Escape cancels and keeps the words, then closes", async () => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await openSay();
  await askFor("zzz room");
  expect(f.asked).toHaveLength(1);
  await key(field(), "Escape");
  expect(last().signal.aborted).toBe(true);
  expect(field().value).toBe("zzz room");
  await key(field(), "Escape");
  expect(say()).toBeNull();
});

it("the pane closed, or the lab turned off, while it waits: the question is dropped and the panel is gone", async () => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await openSay();
  await askFor("zzz room");
  await setLabs({});
  expect(say()).toBeNull();
  expect(last().signal.aborted).toBe(true);
  await setLabs(LAB);
  expect(say()).toBeNull();
  await openSay();
  await askFor("zzz room again");
  await chord("W");
  await pause(80);
  expect(last().signal.aborted).toBe(true);
  expect(say()).toBeNull();
});

it("another session in front while it waits: the answer is there on the way back, and goes to its own pane", async () => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await openSay();
  await askFor("zzz room");
  await press(by(".tab", "Second"));
  expect(root.querySelector<HTMLElement>(".say-place")?.hidden).toBe(true);
  await answer();
  await press(by(".tab", "First"));
  expect(root.querySelector<HTMLElement>(".say-place")?.hidden).toBe(false);
  await press(button("Put at the prompt"));
  expect(socket("one").typed()).toBe("du -sh .");
  expect(FakeWs.all.filter((w) => w.url.endsWith("/two")).map((w) => w.typed()).join("")).toBe("");
});

it.each([
  ["a program that runs", start("sleep 100"), /A program is running/], ["a full-screen program", "\u001b[?1049h", /full-screen program/], ["a question for a password", "\r\nPassword: ", /asking for a password/],
])("%s: the command is not typed into it, and the reason is said", async (_name, out, why) => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await feed(out);
  await openSay();
  await askFor("zzz room");
  await answer();
  expect(say()?.querySelector(".say-note")?.textContent).toMatch(why);
  await press(button("Put at the prompt"));
  expect(say()?.querySelector(".say-note")?.textContent).toMatch(why);
  expect(socket("one").typed()).toBe("");
});

it("a coding agent in the pane gets nothing typed, and its failures are its own", async () => {
  f.models = [TEXT]; f.stored = YES;
  f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w", agent: { id: "claude", label: "Claude Code", status: "working" } }];
  await boot(LAB);
  await feed(ran("make", "no\r\n", 2));
  expect(by("button", "What went wrong?")).toBeUndefined();
  await openSay();
  await askFor("zzz room");
  await answer();
  await press(button("Put at the prompt"));
  expect(say()?.querySelector(".say-note")?.textContent).toMatch(/coding agent is running/);
  expect(socket("one").typed()).toBe("");
});

it("over ssh the command may be put there, with a word that it is another computer, and only that is sent", async () => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await feed(`${start("ssh me@box")}me@box:~$ `);
  await openSay();
  await askFor("zzz room");
  expect(last().req.messages[0]?.content).toContain("another computer over ssh");
  await answer();
  expect(say()?.querySelector(".say-note")?.textContent).toMatch(/connected to another computer/);
  await press(button("Put at the prompt"));
  expect(socket("one").typed()).toBe("du -sh .");
});

it("a failure: the local answer at once, and the model gets the end of the output without the secret", async () => {
  f.models = [TEXT]; f.stored = YES;
  await boot(LAB);
  await feed(ran("gti status", "bash: gti: command not found\r\n", 127));
  await press(by("button", "What went wrong?"));
  await vi.waitFor(() => expect(wrong()).not.toBeNull());
  expect(wrong()?.textContent).toContain("It looks like a slip for git.");
  await press(button(/^Put at the prompt$/));
  expect(socket("one").typed()).toBe("git status");
  await feed(ran("make", "PASSWORD=hunter2hunter\r\nboom\r\n", 2));
  await press(by("button", "What went wrong?"));
  await press(button("Explain with bee"));
  expect(JSON.parse(last().req.messages[0]?.content ?? "")).toMatchObject({ command: "make", exitCode: 2, output: "PASSWORD=[hidden]\nboom" });
  await answer(JSON.stringify({ happened: "It went boom.", why: "A rule is wrong.", try: [{ text: "Look", command: "make -n" }, { text: "Never", command: "a\nb" }] }));
  expect([...(wrong()?.querySelectorAll("h3") ?? [])].map((h) => h.textContent)).toEqual(["What happened", "Why", "What to try"]);
  expect(wrong()?.querySelectorAll(".say-cmd")).toHaveLength(1);
  // The keyboard is on the heading, where Enter does nothing.
  expect(document.activeElement?.textContent).toBe("What went wrong");
  await key(document.activeElement, "Escape");
  expect(wrong()).toBeNull();
});

it("there is no button after a command that worked, or one stopped with Ctrl+C", async () => {
  await boot(LAB);
  await feed(ran("true"));
  expect(by("button", "What went wrong?")).toBeUndefined();
  await feed(ran("sleep 9", "^C\r\n", 130));
  expect(by("button", "What went wrong?")).toBeUndefined();
  await feed(ran("false", "", 1));
  expect(by("button", "What went wrong?")).toBeDefined();
  await feed(start("npm test"));
  expect(by("button", "What went wrong?")).toBeUndefined();
});

it("Try again after an answer that failed keeps the keyboard in the field, so Escape still cancels", async () => {
  f.models = [TEXT]; f.stored = { ...YES };
  await boot(LAB);
  await openSay();
  await askFor("how big is this folder");
  await act(async () => { last().fail(new Error("busy")); });
  await pause(20);
  const again = button("Try again");
  if (!again) throw new Error("no Try again");
  await act(async () => { again.focus(); });
  await press(again);
  expect(f.asked).toHaveLength(2);
  expect(document.activeElement).toBe(field());
  await key(document.activeElement, "Escape");
  expect(last().signal.aborted).toBe(true);
  expect(say()).not.toBeNull();
});
