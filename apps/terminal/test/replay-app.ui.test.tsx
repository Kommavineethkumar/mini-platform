// @vitest-environment happy-dom
// Recordings in the app: started and stopped from More, marked while they run, played with what looks like a secret covered, kept only
// when the person says so, and a file from elsewhere that can do nothing but draw.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Terminal } from "@xterm/xterm";
import type { LiveHooks, OutputTap } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(), live: new Map<string, { term: Terminal; tap: OutputTap | null; el: HTMLElement }>(),
  toast: vi.fn(), toastError: vi.fn(),
  on: new Map<string, (payload: Record<string, unknown>) => void>(),
  insert: vi.fn(),
  settings: {} as Record<string, unknown>,
  store: new Map<string, unknown>(), type: vi.fn(), update: vi.fn(async (_: Record<string, unknown>) => {}),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return fixture.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (event: string, cb: (payload: Record<string, unknown>) => void) => { fixture.on.set(event, cb); return () => { fixture.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First terminal", status: "running" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => structuredClone(fixture.store.get(k)), set: async (k: string, v: unknown) => { fixture.store.set(k, structuredClone(v)); }, delete: async (k: string) => { fixture.store.delete(k); } },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: fixture.toastError },
    updateSettings: fixture.update,
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; ended = false; tap: OutputTap | null = null; themeId = "mini";
    el = document.createElement("div");
    constructor(host: HTMLElement, private o: { hooks: LiveHooks }) { host.append(this.el); }
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); fixture.live.set(id, this); }
    term = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
    last = { entry: null, output: () => null }; lastOutput() { return null; }
    fullText() { return ""; }
    insert(text: string) { fixture.insert(this.id, text); }
    type(text: string) { fixture.type(text); }
    preloadFind() {}
    find() { return Promise.resolve(false); }
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    focus() {}
    safeFit() {}
    scheduleFit() {}
    apply() {}
    refreshTheme() {}
    dispose() { this.tap?.over("closed"); fixture.panes.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.on.clear();
  fixture.insert.mockClear();
  fixture.type.mockClear(); fixture.update.mockClear(); fixture.store.clear(); fixture.toast.mockClear(); fixture.toastError.mockClear();
  fixture.settings = {};
});

const start = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};
const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const nameOf = (b: HTMLElement) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const press = (words: string, sel = "button, [role=menuitem]") => act(async () => {
  const el = all(sel).find((b) => nameOf(b).startsWith(words));
  if (!el) throw new Error(`Missing ${words}: ${all(sel).map(nameOf).join(" | ")}`);
  el.click();
});
const more = async (row: string) => {
  await press("More", 'button[aria-label="More"]');
  if (!all("[role=menuitem]").some((r) => r.textContent?.includes(row))) await press("More…", "[role=menuitem]");
  await press(row, "[role=menuitem]");
};
const pane = () => { const p = fixture.live.get("one"); if (!p) throw new Error("no pane"); return p; };
const prints = (s: string) => act(async () => { pane().tap?.output(new TextEncoder().encode(s)); });
const drawn = () => act(async () => { await new Promise<void>((r) => pane().term.write("", r)); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]:last-of-type");
const until = (test: () => void) => vi.waitFor(async () => { await act(async () => {}); test(); }, { timeout: 5000 });
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const choose = async (name: string, text: string) => {
  const input = document.querySelector<HTMLInputElement>(".recs input[type=file]");
  if (!input) throw new Error("no file field");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
};

it("records from More, says so on the tab and over the terminal, and plays it with the secret covered and nothing stored", async () => {
  await start();
  await act(async () => { await new Promise<void>((r) => pane().term.write("before it began\r\n$ ", r)); });
  await more("Record this session");
  await drawn();
  expect(pane().el.textContent).toContain("Recording0:00Stop");
  expect(document.querySelector("[role=tab]")?.getAttribute("aria-label")).toContain("recording");
  expect(document.querySelector("[role=tab]")?.textContent).toContain("Rec");
  await prints(`TOKEN=${TOKEN.slice(0, 12)}`); await prints(`${TOKEN.slice(12)}\r\n`);
  await more("Stop recording");
  await until(() => expect(document.querySelector(".rply-play")).not.toBeNull());
  expect(pane().tap).toBeNull();
  expect(pane().el.textContent).not.toContain("Recording");
  expect(dialog()?.textContent).toContain("1 value that looks like a secret is covered. This check can miss some");
  expect([...fixture.store.keys()].filter((k) => k.startsWith("recording"))).toEqual([]);
  await press("Keep in Terminal");
  await until(() => expect(dialog()?.textContent).toContain("Kept in Terminal"));
  const key = [...fixture.store.keys()].find((k) => k.startsWith("recording/")), kept = String(fixture.store.get(key ?? ""));
  expect(kept).toContain("before it began");
  expect(kept).toContain("TOKEN=█");
  expect(kept).not.toContain("ghp_");
  await press("All recordings");
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Play First terminal.*kept in Terminal$/);
  await press("More for First terminal"); await press("Delete");
  await until(() => expect(fixture.store.has(key ?? "")).toBe(false));
  await press("Undo");
  await until(() => expect(fixture.store.get(key ?? "")).toBe(kept));
});

it("stops by itself when the session ends, says so, and leaves the keyboard where it is", async () => {
  await start();
  await more("Record this session");
  await prints("hello\r\n");
  await act(async () => { pane().tap?.over("ended"); });
  await until(() => expect(fixture.toast).toHaveBeenCalledWith("Recording stopped because the session ended. It is in More, under Recordings."));
  expect(dialog()).toBeNull();
  await more("Recordings…");
  await until(() => expect(all(".recs-row")).toHaveLength(1));
  expect(dialog()?.textContent).toContain("Until Terminal closes");
});

it("explains itself when there is nothing yet, says why a file can't be played, and plays one that can", async () => {
  const clip = vi.spyOn(navigator.clipboard, "writeText"), title = document.title;
  await start();
  await more("Recordings…");
  await until(() => expect(dialog()?.textContent).toContain("No recordings yet"));
  expect(dialog()?.textContent).toContain("What you type is never recorded.");
  await choose("notes.txt", "hello");
  await until(() => expect(document.querySelector(".recs [role=alert]")?.textContent).toContain("not a terminal recording"));
  await choose("demo.cast", ['{"version":2,"width":80,"height":24,"title":"Demo"}', '[1,"m","npm test"]', '[1,"o","\\u001b]0;evil\\u0007\\u001b]52;c;eA==\\u0007\\u0007\\u001b[6nran"]', '[90,"m","git push"]', '[91,"o","done"]', "broken"].join("\n"));
  await until(() => expect(document.querySelector(".rply-play")).not.toBeNull());
  expect(dialog()?.textContent).toContain("1 line of this file could not be read and was left out.");
  const place = () => document.querySelector<HTMLInputElement>(".rply input[type=range]");
  const key = (k: string, shiftKey = false) => act(async () => { document.querySelector(".rply-stage")?.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); });
  if (document.querySelector(".rply-play")?.textContent === "Pause") await key(" ");
  expect(document.querySelector(".rply-play")?.textContent).toBe("Play");
  await key("ArrowRight", true); await key("ArrowRight", true);
  // The wait of 89 seconds is played as 2.
  expect(place()?.getAttribute("aria-valuetext")).toBe("3 seconds of 4 seconds");
  expect(document.querySelector('.rply-cmds [aria-current="true"]')?.textContent).toContain("git push");
  await key("ArrowLeft");
  expect(place()?.getAttribute("aria-valuetext")).toBe("0 seconds of 4 seconds");
  await act(async () => { document.querySelector<HTMLInputElement>(".rply-keys input[type=checkbox]")?.click(); });
  expect(place()?.getAttribute("aria-valuetext")).toBe("0 seconds of 1 minute 31 seconds");
  expect(document.title).toBe(title);
  expect(clip).not.toHaveBeenCalled();
  clip.mockRestore();
});
