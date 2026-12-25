// @vitest-environment happy-dom
// The calm Dashboard: the Editing bar's More menu, the shelves held while setup shows, the quieter Edit widget, catalog
// and gallery app lists, the builder's folded fields, and the Links and Needs you widgets at rest.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SuggestionCard } from "@mini/types";
import { Store } from "../src/store";
import { App, catalogOpen } from "../src/ui/App";
import { Builder } from "../src/ui/Builder";
import { Catalog } from "../src/ui/Catalog";
import { Gallery } from "../src/ui/Gallery";
import { BuiltinView } from "../src/ui/builtins";
import { cards } from "../src/ui/Suggested";
import { StoreCtx, catalogDrag, editing, modal } from "../src/ui/ctx";
import { DOC_KEY } from "../src/core/doc";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import type { HostApi, HostWidget } from "../src/client";
import type { CustomWidget, Doc, Instance, WidgetDecl } from "../src/core/types";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => {
  render(null, root); modal.value = null; editing.value = null; catalogDrag.value = null; catalogOpen.value = true; cards.value = [];
  localStorage.clear();
});

const decl = (appId: string, id: string, o: Partial<WidgetDecl> = {}): WidgetDecl => ({
  appId, appName: appId.split(".").pop() ?? appId, id, title: `${id} widget`, description: `About ${id}`, action: `${id}.read`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, placements: ["dashboard"], ...o,
});
const DECLS = [decl("dev.mini.notes", "pinned"), decl("dev.mini.agent", "runs", { sizes: ["s", "m"] })];

function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: DECLS, source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; },
    widgetRead: vi.fn(async (app: string, widget: string) => ({ key: "k", appId: app, widget, status: "ok", data: null, updatedAt: 1 })) as never,
    async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const CUSTOM: CustomWidget = { id: "c1", title: "My notes", source: { action: "notes.read" }, template: "list", map: { items: "$.items" }, refreshSec: 60, appId: "dev.mini.notes" };
async function mount(items: Doc["items"] = [], o: { setup?: boolean; edit?: boolean; h?: HostApi } = {}) {
  const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items, customs: { c1: CUSTOM }, edited: true, seeded: [] }], [SETUP_DISMISSED_KEY, !o.setup]]);
  const s = new Store({ host: o.h ?? host(), kv: { async get(k: string) { return m.get(k) ?? null; }, async set(k: string, v: unknown) { m.set(k, v); } }, saveDelayMs: 0 });
  await s.load();
  if (o.edit) s.editing.value = true;
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return s;
}
const all = () => [...document.querySelectorAll("button")];
const btn = (label: string) => all().find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = async (label: string) => {
  const b = btn(label);
  if (!b) throw new Error(`no button "${label}"`);
  await act(async () => { b.click(); });
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((b) => b.querySelector(".t")?.firstChild?.textContent ?? b.textContent?.trim());

describe("the Editing bar", () => {
  it("keeps Add widget, Done and one More; the rest is in More", async () => {
    const s = await mount([], { edit: true });
    const bar = [...root.querySelectorAll(".mini-toolbar, [role=toolbar]")].find((t) => t.textContent?.includes("Add widget"));
    expect(bar).toBeDefined();
    for (const gone of ["Build widget", "Layouts", "Export or import", "Reset"]) expect(btn(gone)).toBeUndefined();
    const more = btn("More");
    expect(more?.getAttribute("aria-haspopup")).toBe("menu");
    await press("More");
    expect(more?.getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toEqual(["Build widget…", "Layouts…", "Export or import…", "Reset…"]);
    await press("Export or import…");
    expect(modal.value).toEqual({ t: "io" });
    expect(rows()).toEqual([]);
    s.dispose();
  });

  it("Escape closes the menu first and leaves editing on", async () => {
    const s = await mount([], { edit: true });
    await press("More");
    expect(rows().length).toBe(4);
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(rows()).toEqual([]);
    expect(s.editing.value).toBe(true);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(s.editing.value).toBe(false);
    s.dispose();
  });
});

describe("the overview at rest", () => {
  const card = (id: string, widget: string): SuggestionCard => ({ id, source: "app", kind: "add", app: "dev.mini.weather", appName: "Weather", widget, widgetTitle: widget, reason: "Handy", createdAt: 1 });

  it("holds the suggestion shelves behind one button while setup shows", async () => {
    cards.value = [card("a", "now"), card("b", "week")];
    const s = await mount([], { setup: true });
    expect(root.querySelector('[data-testid="suggested-shelf"]')).toBeNull();
    await press("Show 2 suggestions");
    expect(root.querySelector('[data-testid="suggested-shelf"]')).not.toBeNull();
    expect(btn("Show 2 suggestions")).toBeUndefined();
    s.dispose();
  });

  it("shows the shelves as before once setup is dismissed", async () => {
    cards.value = [card("a", "now")];
    const s = await mount([], { setup: false });
    expect(root.querySelector('[data-testid="suggested-shelf"]')).not.toBeNull();
    expect(btn("Show 1 suggestion")).toBeUndefined();
    s.dispose();
  });
});

describe("Edit widget", () => {
  const open = async (id: string) => {
    const tile = root.querySelector<HTMLElement>(`section.w[data-id="${id}"]`);
    if (!tile) throw new Error(`no tile ${id}`);
    await act(async () => { tile.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 300, clientY: 200 })); });
    await vi.waitFor(() => expect(document.querySelector('[data-testid="edit-widget"]')).not.toBeNull());
    return document.querySelector<HTMLElement>('[data-testid="edit-widget"]') as HTMLElement;
  };

  it("shows size up front and folds the look options, remembering the fold", async () => {
    const s = await mount([{ id: "t", ref: { t: "app", app: "dev.mini.agent", widget: "runs" }, size: "m" }], { edit: true });
    let pop = await open("t");
    const head = pop.querySelector<HTMLButtonElement>(".mini-disc-head");
    expect(head?.textContent).toContain("More look options");
    expect(head?.getAttribute("aria-expanded")).toBe("false");
    expect(pop.querySelector<HTMLElement>(".mini-disc-body")?.hidden).toBe(true);
    expect(pop.textContent).not.toContain("Save settings");
    expect(pop.textContent).toContain("Rename…");
    await act(async () => { head?.click(); });
    expect(pop.textContent).toContain("Show the summary beside the details");
    expect(localStorage.getItem("dash.ew.look")).toBe("1");
    await press("Done");
    pop = await open("t");
    expect(pop.querySelector(".mini-disc-head")?.getAttribute("aria-expanded")).toBe("true");
    s.dispose();
  });

  it("opens the fold when the tile has its own look, and Reset look is inside it", async () => {
    const s = await mount([{ id: "t", ref: { t: "app", app: "dev.mini.agent", widget: "runs" }, size: "m", style: { mode: "dark" } } as Instance], { edit: true });
    const pop = await open("t");
    expect(pop.querySelector(".mini-disc-head")?.getAttribute("aria-expanded")).toBe("true");
    expect(pop.querySelector(".mini-disc-body")?.textContent).toContain("Reset look");
    s.dispose();
  });

  it("names settings in the dialog button, and Rebuild moved here from the tile", async () => {
    const s = await mount([{ id: "g", ref: { t: "builtin", id: "greeting" }, size: "m" }, { id: "c", ref: { t: "custom", id: "c1" }, size: "m" }], { edit: true });
    expect(root.querySelector('.wc [aria-label="Rebuild My notes"]')).toBeNull();
    let pop = await open("c");
    await press("Rebuild My notes");
    expect(modal.value).toEqual({ t: "builder", edit: { custom: CUSTOM, instanceId: "c" } });
    modal.value = null;
    await settle();
    pop = await open("g");
    const label = [...pop.querySelectorAll("button")].map((b) => b.textContent?.trim()).find((t) => t?.startsWith("Rename"));
    expect(label === "Rename and settings…" || label === "Rename…").toBe(true);
    s.dispose();
  });
});

describe("app lists", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => decl(`dev.example.app${String(i).padStart(2, "0")}`, `w${i}`));
  const withDecls = async (decls: WidgetDecl[], view: "catalog" | "gallery") => {
    const s = new Store({ host: host({ async widgets() { return { decls, source: "widgets" }; } }), kv: { async get() { return null; }, async set() {} } });
    await s.load();
    await act(async () => { render(<StoreCtx.Provider value={s}>{view === "catalog" ? <Catalog /> : <Gallery />}</StoreCtx.Provider>, root); });
    await settle();
    return s;
  };

  it("catalog: chips for a few apps, one menu past five", async () => {
    let s = await withDecls(many(3), "catalog");
    expect(root.querySelector('[aria-label="Show widgets from"]')?.tagName).not.toBe("SELECT");
    s.dispose(); render(null, root);
    s = await withDecls(many(7), "catalog");
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Show widgets from"]');
    expect(select).not.toBeNull();
    expect(select?.options[0]?.textContent).toMatch(/^All \(\d+\)$/);
    expect(btn("Preview widgets and actions")).toBeDefined();
    s.dispose();
  });

  it("gallery: past ten apps the rest fold under More apps", async () => {
    const s = await withDecls(many(12), "gallery");
    const names = () => [...root.querySelectorAll(".gal-apps .ga-n")].map((e) => e.textContent);
    expect(names()).toContain("More apps");
    const listedBefore = names().filter((n) => n !== "More apps").length;
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".gal-apps .ga")].find((b) => b.textContent?.startsWith("More apps"))?.click(); });
    expect(names()).not.toContain("More apps");
    expect(names().length).toBeGreaterThan(listedBefore);
    expect(root.querySelector('[aria-label="Search widgets"]')).not.toBeNull();
    s.dispose();
  });

  it("gallery: a search previews and adds what it found, and Escape empties it before it closes the window", async () => {
    const s = await withDecls([decl("dev.mini.notes", "pinned"), decl("dev.mini.agent", "runs")], "gallery");
    modal.value = { t: "gallery" };
    const search = () => root.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]') as HTMLInputElement;
    const look = async (words: string) => { await act(async () => { search().value = words; search().dispatchEvent(new Event("input", { bubbles: true })); }); };
    const rest = () => act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    const preview = () => root.querySelector('[aria-label="Preview"] .pv-head b')?.textContent;
    const first = preview();
    expect(first).toBeTruthy();
    await look("runs widget");
    expect(btn("Add to dashboard")?.disabled).toBe(true); // what was previewed is not in the list any more
    await rest();
    expect(preview()).toBe("runs widget");
    expect(btn("Add to dashboard")?.disabled).toBe(false);
    await look("runs");
    expect(preview()).toBe("runs widget");
    await look("no such thing"); await rest();
    expect(btn("Add to dashboard")?.disabled).toBe(true);
    search().focus();
    await act(async () => { search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(search().value).toBe("");
    await rest();
    expect(preview()).toBe(first);
    expect(modal.value).toBeTruthy();
    await act(async () => { search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(modal.value).toBeNull();
    s.dispose();
  });
});

describe("the builder's form", () => {
  it("names an action's app, folds the raw output and the optional fields", async () => {
    const actions = [{ id: "tasks.read", appId: "dev.mini.teamboard", title: "Sample tasks", sideEffect: "none" as const }];
    const s = new Store({ host: host({ actions: async () => actions, invokeRead: async () => ({ items: [{ title: "One", note: "x" }] }) }), kv: { async get() { return null; }, async set() {} } });
    await s.load();
    await act(async () => { render(<StoreCtx.Provider value={s}><Builder /></StoreCtx.Provider>, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Sample tasks"));
    const option = root.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option?.textContent).toContain("teamboard");
    expect(option?.textContent).not.toContain("tasks.read");
    expect(option?.getAttribute("title")).toBe("tasks.read");
    await act(async () => { option?.click(); });
    await press("Run and see the output");
    await settle();
    await vi.waitFor(() => expect(root.querySelector("details.raw")).not.toBeNull());
    expect(root.querySelector<HTMLDetailsElement>("details.raw")?.open).toBe(false);
    const fold = [...root.querySelectorAll(".map .mini-disc-head")].find((h) => h.textContent?.includes("More fields"));
    expect(fold).toBeDefined();
    s.dispose();
  });

  it("asks before what was typed is lost, and closes at once while nothing was", async () => {
    const s = new Store({ host: host({ actions: async () => [] }), kv: { async get() { return null; }, async set() {} } });
    await s.load();
    const open = async () => { modal.value = { t: "builder" }; await act(async () => { render(<StoreCtx.Provider value={s}><Builder /></StoreCtx.Provider>, root); }); await settle(); };
    const pressEscape = async () => { await act(async () => { document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
    const asks = () => document.body.textContent?.includes("Leave without saving?");
    await open(); await pressEscape();
    expect([asks(), modal.value]).toEqual([false, null]);
    render(null, root);
    await open();
    await press("Ask the agent to build this widget");
    const box = root.querySelector<HTMLTextAreaElement>("textarea");
    await act(async () => { if (box) { box.value = "My bills this week"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    await pressEscape();
    expect([asks(), modal.value]).toEqual([true, { t: "builder" }]);
    await press("Keep editing");
    expect([asks(), box?.value]).toEqual([false, "My bills this week"]);
    s.dispose();
  });
});

describe("widgets at rest", () => {
  const draw = (s: Store, inst: Instance, id: string, data: unknown) =>
    act(async () => { render(<StoreCtx.Provider value={s}><BuiltinView inst={inst} id={id} state={{ status: "ok", data } as never} /></StoreCtx.Provider>, root); });

  it("an empty Links widget says what it is for and offers Add links on your own dashboard", async () => {
    const inst: Instance = { id: "l", ref: { t: "builtin", id: "links" }, size: "m" };
    const s = await mount([inst]);
    await draw(s, inst, "links", undefined);
    expect(root.textContent).toContain("Add links to the apps and sites you use most.");
    await press("Add links");
    expect(modal.value).toEqual({ t: "settings", instance: inst });
    s.fixed.value = true;
    await draw(s, inst, "links", undefined);
    expect(btn("Add links")).toBeUndefined();
    s.dispose();
  });

  it("Needs you shows its keys only while you are in the list", async () => {
    const inst: Instance = { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" };
    const s = await mount([inst]);
    await draw(s, inst, "needs-you", { ok: true, requests: [{ id: "r1", kind: "action", summary: "Send it", risk: "low", createdAt: 1 }] });
    expect(root.querySelector('[aria-label="Needs you"]')).not.toBeNull();
    expect(root.textContent).not.toContain("j/k");
    const first = root.querySelector<HTMLButtonElement>(".wv-main button");
    await act(async () => { first?.focus(); });
    expect(root.textContent).toContain("j/k");
    await act(async () => { first?.blur(); });
    expect(root.textContent).not.toContain("j/k");
    s.dispose();
  });
});


it("retires a selected widget when the refreshed catalogue no longer offers it", async () => {
  const notes = decl("dev.mini.notes", "pinned", { appName: "Notes", title: "Up next", description: "From Notes" });
  const schedule = decl("dev.mini.schedule", "next", { appName: "Schedule", title: "Up next", description: "From Schedule" });
  let decls = [notes, schedule];
  const noteReceipt: HostWidget = { status: "ok", data: { kind: "list", items: [{ title: "Old note preview" }] }, updatedAt: 1 };
  let finishNotes: (r: HostWidget) => void = () => {};
  const waiting = new Promise<HostWidget>((resolve) => { finishNotes = resolve; });
  const widgetRead = vi.fn(async (app: string, _widget: string) => app === notes.appId ? waiting :
    { status: "ok" as const, data: { kind: "list", items: [{ title: "Current schedule preview" }] }, updatedAt: 2 });
  const widgets = vi.fn(async () => ({ decls, source: "widgets" as const }));
  const s = new Store({ host: host({ widgets, widgetRead }), kv: { async get(k) { return k === DOC_KEY ? { v: 1, items: [], customs: {}, edited: true, seeded: [] } : null; }, async set() {} } });
  try {
    await s.load();
    await act(async () => { render(<StoreCtx.Provider value={s}><Gallery /></StoreCtx.Provider>, root); });
    await settle();
    const choose = async (which: string) => {
      const row = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((b) => b.textContent?.includes(which));
      expect(row).toBeDefined();
      await act(async () => row?.click());
      await settle();
    };
    const preview = () => document.querySelector('[aria-label="Preview"]');
    await choose("From Notes");
    expect(preview()?.textContent).toContain("Notes");
    expect(btn("Add to dashboard")?.disabled).toBe(false);
    expect(widgetRead).toHaveBeenCalledTimes(1);
    decls = [schedule];
    await act(async () => { await s.refreshDecls(); });
    await settle();
    expect(document.querySelector('[role="listbox"]')?.textContent).not.toContain("From Notes");
    expect({ canAdd: !btn("Add to dashboard")?.disabled, preview: preview()?.textContent?.includes("Notes") }).toEqual({ canAdd: false, preview: false });
    // Reappearing in the catalogue is not another choice or preview request.
    decls = [notes, schedule];
    await act(async () => { await s.refreshDecls(); });
    await settle();
    expect(document.querySelector('[role="listbox"]')?.textContent).toContain("From Notes");
    expect(btn("Add to dashboard")?.disabled).toBe(true);
    expect(widgetRead).toHaveBeenCalledTimes(1);
    await choose("From Schedule");
    await act(async () => { finishNotes(noteReceipt); await waiting; });
    await settle();
    expect(preview()?.textContent).not.toContain("Old note preview");
    expect(preview()?.textContent).toContain("Current schedule preview");
    expect(btn("Add to dashboard")?.disabled).toBe(false);
    expect(widgetRead.mock.calls.map(([app, widget]) => [app, widget])).toEqual([[notes.appId, notes.id], [schedule.appId, schedule.id]]);
    expect(widgets).toHaveBeenCalledTimes(3);
    expect(s.doc.value?.items).toEqual([]);
  } finally {
    finishNotes(noteReceipt);
    render(null, root);
    s.dispose();
  }
});
