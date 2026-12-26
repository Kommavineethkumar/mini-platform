// @vitest-environment happy-dom
// Command insights in the app: fed by the host's `pty.command`, stored only while Terminal may keep past commands, and a command goes
// from there to the prompt, never past it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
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
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: fixture.update,
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => "", getSelectionPosition: () => undefined, cols: 80, rows: 24, parser: { registerEscHandler: () => ({ dispose() {} }) } };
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
    dispose() { fixture.panes.delete(this.id); }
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
  fixture.type.mockClear(); fixture.update.mockClear(); fixture.store.clear();
  fixture.settings = {};
});

const start = async (settings: Record<string, unknown> = {}) => {
  fixture.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};
const ran = (command: string | null, exitCode: number | null = 0, cwd = "/w/shop") => act(() => {
  fixture.panes.get("one")?.onCommandStart?.("one");
  fixture.on.get("pty.command")?.({ id: "one", command, exitCode, cwd });
  fixture.panes.get("one")?.onCommandDone?.(exitCode, "one");
});
const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const press = (words: string, sel = "button, [role=menuitem]") => act(async () => {
  const el = all(sel).find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(words));
  if (!el) throw new Error(`Missing ${words}: ${all(sel).map((b) => b.getAttribute("aria-label") ?? b.textContent).join(" | ")}`);
  el.click();
});
const open = async () => {
  await press("More", 'button[aria-label="More"]');
  if (!all("[role=menuitem]").some((r) => r.textContent?.includes("Command insights"))) await press("More…", "[role=menuitem]");
  await press("Command insights…", "[role=menuitem]");
  await vi.waitFor(() => expect(document.querySelector(".ins")).not.toBeNull(), { timeout: 5000 });
};
const said = () => document.querySelector(".ins")?.textContent ?? "";
const rows = () => all(".ins-row").map((r) => r.dataset.insRow);
const stored = () => fixture.store.get("insights/v1") as { commands: string[] } | undefined;
const setting = (p: Record<string, unknown>) => act(async () => { fixture.settings = { ...fixture.settings, ...p }; fixture.on.get("settings")?.({}); });

it("counts what the shell reports, stores nothing while remembering is off, and says so", async () => {
  await start();
  await open();
  expect(said()).toContain("Nothing counted yet");
  await ran("npm test", 1); await ran("npm test"); await ran("export API_KEY=abc123"); await ran(null);
  expect(rows()).toEqual(["npm test"]);
  expect(said()).toContain("only this session is counted");
  expect(said()).not.toContain("abc123");
  expect(fixture.store.has("insights/v1")).toBe(false);
  await press("Remember commands");
  expect(fixture.update).toHaveBeenCalledWith({ persistHistory: true });
});

it("opens a command to its past runs, and puts it at the prompt without running it", async () => {
  await start();
  await ran("npm test", 1); await ran("npm test");
  await open();
  await act(() => all(".ins-row")[0]?.click());
  expect(all(".ins-past li").map((l) => l.querySelector(".ins-was")?.textContent)).toEqual(["Worked", "Failed"]);
  expect(document.activeElement?.textContent).toContain("All commands");
  await press("Put at the prompt");
  await vi.waitFor(() => expect(fixture.insert).toHaveBeenCalledExactlyOnceWith("one", "npm test"));
  expect(fixture.type).not.toHaveBeenCalled();
  expect(document.querySelector(".ins")).toBeNull();
});

it("goes back with Escape, then to the snippet form with the command in it", async () => {
  await start();
  await ran("npm run build -- --watch");
  await open();
  await act(() => all(".ins-row")[0]?.click());
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(rows()).toHaveLength(1);
  expect(document.activeElement).toBe(all(".ins-row")[0]);
  await act(() => all(".ins-row")[0]?.click());
  await press("Save as snippet…");
  await vi.waitFor(() => expect(all<HTMLTextAreaElement>('[aria-label="Snippets"] textarea').some((t) => t.value === "npm run build -- --watch")).toBe(true), { timeout: 5000 });
});

it("keeps the record while remembering is on, clears it with a way back, and drops it when that is turned off", async () => {
  await start({ persistHistory: true });
  await ran("npm test"); await ran("make deploy", 2); await ran("mysql --password=x");
  await vi.waitFor(() => expect(stored()?.commands).toEqual(["npm test", "make deploy"]), { timeout: 5000 });
  await open();
  await press("Clear the record");
  await vi.waitFor(() => expect(stored()).toBeUndefined());
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo clearing the record");
  await press("Undo clearing the record");
  await vi.waitFor(() => expect(stored()?.commands).toHaveLength(2));
  expect(rows()).toHaveLength(2);
  await setting({ persistHistory: false });
  await vi.waitFor(() => expect(stored()).toBeUndefined());
  await setting({ persistHistory: true });
  await vi.waitFor(() => expect(stored()?.commands).toHaveLength(2)); // this session's own
}, 15_000);

it("leaves nothing behind when remembering was turned off while Terminal was closed", async () => {
  fixture.store.set("insights/v1", { v: 1, commands: ["ls"], folders: ["/w"], runs: [[0, 0, Date.now(), 5, 0]] });
  await start();
  await vi.waitFor(() => expect(stored()).toBeUndefined());
});
