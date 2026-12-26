// @vitest-environment happy-dom
// Highlights in the app: the ready-made ones in one press, a rule from its form to the terminals, undo, import, and an alert from a
// terminal that is not in front.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Terminal } from "@xterm/xterm";
import type { LiveHooks } from "../src/live";
import type { HighlightLayer } from "../src/highlights/layer";
import { SCHEMES } from "../src/theme";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  on: new Map<string, (payload: Record<string, unknown>) => void>(),
  insert: vi.fn(), trigger: vi.fn(async () => {}), broken: false, terms: new Map<string, Terminal>(),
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
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First terminal", status: "running" }, { id: "two", customName: "Second terminal", status: "running" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => { if (fixture.broken) throw new Error("no"); return structuredClone(fixture.store.get(k)); }, set: async (k: string, v: unknown) => { fixture.store.set(k, structuredClone(v)); }, delete: async (k: string) => { fixture.store.delete(k); } },
    actions: { list: async () => [] }, activities: { trigger: fixture.trigger }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: fixture.update,
  },
}));
let print: (id: string, text: string) => Promise<void>;
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  const all = new Map<string, { highlights: HighlightLayer | null; term: Terminal }>();
  print = (id, text) => new Promise<void>((ok) => { fixture.panes.get(id)?.onActivity?.(id); const p = all.get(id)!; p.highlights?.chunk(false); p.term.write(text, () => { p.highlights?.parsed(false); ok(); }); });
  class Pane {
    id = "";
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.terms.set(id, this.term); all.set(id, this); fixture.panes.set(id, this.o.hooks); }
    term = new Terminal({ cols: 60, rows: 10, allowProposedApi: true });
    highlights: HighlightLayer | null = null;
    colours = { background: SCHEMES.paper.bg, foreground: SCHEMES.paper.fg, ...SCHEMES.paper.ansi };
    shown = true;
    text() { return "$ make\nerror: no rule\nPASSWORD=hunter2secret"; }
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
    dispose() { this.highlights?.dispose(); this.term.dispose(); fixture.panes.delete(this.id); }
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
  fixture.settings = {}; fixture.broken = false; fixture.trigger.mockClear();
});

const start = async (settings: Record<string, unknown> = {}) => {
  fixture.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};
const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const wordsOf = (el: HTMLElement) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
const press = (words: string, sel = "button, [role=menuitem]") => act(async () => {
  const el = all(sel).find((b) => wordsOf(b).startsWith(words));
  if (!el) throw new Error(`Missing ${words}: ${all(sel).map(wordsOf).join(" | ")}`);
  el.click();
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async () => {
  await press("More", 'button[aria-label="More"]');
  if (!all("[role=menuitem]").some((r) => r.textContent?.includes("Highlights"))) await press("More…", "[role=menuitem]");
  await press("Highlights…", "[role=menuitem]");
  await vi.waitFor(() => expect(document.querySelector(".hl")).not.toBeNull(), { timeout: 5000 });
  await settle();
};
const said = () => document.querySelector(".hl")?.textContent ?? "";
const names = () => all(".hl-list .hl-words b").map((b) => b.firstChild?.textContent);
const rules = () => (fixture.store.get("highlights/v1") as { rules: { id: string; name: string; tell: boolean; on: boolean; find: string }[] } | undefined)?.rules ?? [];
const type = (label: string, value: string) => act(async () => {
  const at = all<HTMLLabelElement>("label.lbl").find((l) => l.textContent === label), el = document.getElementById(at?.htmlFor ?? "") as HTMLInputElement;
  el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
});

it("nothing is on until it is chosen, and a ready-made set is one press", async () => {
  await start(); await open();
  expect(names()).toEqual([]); expect(fixture.store.has("highlights/v1")).toBe(false);
  await press("Add errors"); await settle();
  expect(names()).toEqual(["Errors"]); expect(said()).toContain("2 of 7 lines match");
  await press("Add addresses"); await settle();
  expect(names()).toEqual(["Errors", "Web addresses", "IP addresses"]);
  expect(all(".hl-offer").map((o) => o.querySelector("b")?.textContent)).toEqual(["Warnings"]);
});

it("shows a rule as it is written, on the person's own lines without their secrets, and refuses what could freeze Terminal", async () => {
  await start(); await open(); await press("New highlight");
  await type("Look for", "rule, make"); await press("Your terminal"); 
  expect(said()).toContain("2 of 3 lines match"); expect(said()).not.toContain("hunter2");
  await press("Pattern"); await type("Look for", "(a+)+$");
  expect(document.querySelector(".hl [role=alert]")?.textContent).toMatch(/can’t be used/);
  expect(all<HTMLButtonElement>(".hl .primary")[0]?.disabled).toBe(true);
  await type("Look for", "zzz"); expect(said()).toContain("No line here matches");
  await press("Add highlight"); await settle();
  expect(rules()).toMatchObject([{ name: "zzz", kind: "pattern", tell: false, on: true }]);
  await vi.waitFor(() => expect(document.activeElement?.textContent).toContain("zzz"));
});

it("deletes with a way back, moves and copies", async () => {
  await start(); fixture.store.set("highlights/v1", { v: 1, rules: ["a", "b", "c"].map((id) => ({ id, name: id, kind: "words", find: id })) });
  await act(async () => { fixture.on.get("storage.changed")?.({ key: "highlights/v1" }); }); await open();
  await press("More for b"); await press("Delete", "[role=menuitem]"); await settle();
  expect(names()).toEqual(["a", "c"]);
  await press("Undo deleting b"); await settle(); expect(names()).toEqual(["a", "b", "c"]);
  await press("More for c"); await press("Move up", "[role=menuitem]"); await settle(); expect(rules().map((r) => r.id)).toEqual(["a", "c", "b"]);
  await press("More for a"); await press("Duplicate", "[role=menuitem]"); await settle(); expect(names()).toEqual(["a", "a copy", "c", "b"]);
});

it("shows what is in a file before any of it is added, with alerts off", async () => {
  await start(); await open(); await press("Import…");
  const file = new File([JSON.stringify({ kind: "mini-terminal-highlights", version: 1, highlights: [{ name: "Bad", kind: "pattern", find: "(a|a)*b" }, { name: "Good", kind: "words", find: "ok", tell: true }] })], "h.json");
  const input = document.querySelector<HTMLInputElement>(".hl input[type=file]")!;
  await act(async () => { Object.defineProperty(input, "files", { value: [file] }); input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
  expect(said()).toContain("can take too long"); expect(rules()).toEqual([]);
  await press("Add highlight"); await settle();
  expect(rules()).toMatchObject([{ name: "Good", tell: false }]);
});

it("says so when the list cannot be read, and writes nothing", async () => {
  fixture.broken = true; await start(); await open();
  expect(said()).toContain("couldn’t read your highlights"); expect(fixture.store.has("highlights/v1")).toBe(false);
  expect(all<HTMLButtonElement>(".hl button").find((b) => wordsOf(b) === "New highlight")?.disabled).toBe(true);
});

it("colours what a terminal prints, and tells of one that is not in front, once", async () => {
  fixture.store.set("highlights/v1", { v: 1, rules: [{ id: "e", name: "Errors", kind: "words", find: "error", tell: true }] });
  await start();
  await vi.waitFor(async () => { await print("one", ""); expect((fixture.terms.get("one") as unknown as { _core: { _decorationService: object } })._core).toBeTruthy(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
  await print("one", "error: seen\r\n"); await act(async () => { await new Promise((r) => setTimeout(r, 330)); });
  expect([...(fixture.terms.get("one") as unknown as { _core: { _decorationService: { decorations: Iterable<unknown> } } })._core._decorationService.decorations]).toHaveLength(1);
  expect(fixture.trigger).not.toHaveBeenCalled();
  await act(async () => { all('[role=tab]').find((t) => t.textContent?.includes("Second"))!.click(); }); await settle();
  await print("one", "error: token=hunter2secret9\r\nerror\r\n"); await act(async () => { await new Promise((r) => setTimeout(r, 330)); });
  expect(fixture.trigger).toHaveBeenCalledTimes(1);
  expect(fixture.trigger.mock.calls[0]).toMatchObject(["highlight.matched", { rule: "Errors", session: "First terminal", sessionId: "one" }, { title: "Errors in First terminal" }]);
  expect(JSON.stringify(fixture.trigger.mock.calls)).not.toContain("hunter2");
});
