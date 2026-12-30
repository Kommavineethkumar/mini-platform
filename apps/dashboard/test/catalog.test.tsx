// @vitest-environment happy-dom
// The widget Catalog, catalog drag and drop, and Edit widget (docs/design/liquid-glass-and-widget-themes.md §§ 2, 3).
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WIDGET_PRESETS } from "@mini/types";
import { WG_TOKENS } from "@mini/kit";
import { Store } from "../src/store";
import { App, catalogOpen } from "../src/ui/App";
import { Builder } from "../src/ui/Builder";
import { catalogEntries, filterCatalog, bestFirst, type CatEntry } from "../src/ui/Catalog";
import { StoreCtx, catalogDrag, editing, modal } from "../src/ui/ctx";
import { GridCtl, cellAtPoint } from "../src/ui/gridctl";
import { DOC_KEY } from "../src/core/doc";
import { insertIndexForCell } from "../src/core/grid";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import { NEW_WIDGETS_KEY } from "../src/core/newWidgets";
import type { HostApi } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); modal.value = null; editing.value = null; catalogDrag.value = null; catalogOpen.value = true; });

const decl = (appId: string, id: string, o: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId, appName: appId.split(".").pop()!, id, title: `${id} widget`, description: `About ${id}`, action: `${id}.read`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, placements: ["sidebar", "dashboard"], preview: { kind: "list", items: [{ title: `${id} one` }, { title: `${id} two` }] }, ...o });
const DECLS = [decl("dev.mini.notes", "pinned"), decl("dev.mini.agent", "runs", { sizes: ["s", "m"] }), decl("dev.mini.dashboard", "activity", { placements: ["sidebar"] })];
const LIB: WidgetDecl[] = [decl("dev.example.weather", "now", { library: true, action: "" })];

function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: DECLS, source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; },
    widgetRead: vi.fn(async (app: string, widget: string) => ({ key: "k", appId: app, widget, status: "ok", data: DECLS.find((d) => d.id === widget)?.preview ?? null, updatedAt: 1 })) as never,
    async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(items: Doc["items"] = [], h = host()) {
  const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items, customs: {}, edited: true, seeded: [] }], [SETUP_DISMISSED_KEY, true]]);
  const s = new Store({ host: h, kv: { async get(k: string) { return m.get(k) ?? null; }, async set(k: string, v: unknown) { m.set(k, v); } }, saveDelayMs: 0 });
  s.library.value = LIB;
  await s.load();
  s.editing.value = true;
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return s;
}
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);

it("a card with no sample says its name and what it is once, and is dragged by its name", async () => {
  await mount();
  const card = (title: string) => {
    const c = [...root.querySelectorAll(".cat-card")].find((x) => x.querySelector(".cat-name")?.textContent === title);
    if (!c) throw new Error(`No card ${title}`);
    return c;
  };
  const plain = card("Needs you"), drawn = card("pinned widget");
  expect(plain.textContent?.split("Needs you")).toHaveLength(2);
  expect(plain.textContent?.split("Requests waiting for your decision.")).toHaveLength(2);
  expect(plain.querySelector(".cat-pv")).toBeNull();
  expect(plain.querySelector(".cat-grab .cat-name")).not.toBeNull();
  expect(drawn.querySelector(".cat-grab .cat-pv")?.textContent).toContain("pinned one");
});

describe("the glass preset", () => {
  it("defines every widget token for light and dark", () => {
    const glass = WIDGET_PRESETS.find((p) => p.id === "glass")!;
    for (const scheme of ["light", "dark"] as const) expect(Object.keys(glass.tokens[scheme]).sort()).toEqual(WG_TOKENS.map((t) => `--wg-${t}`).sort());
  });
});

describe("catalog entries", () => {
  const store = { decls: { value: DECLS }, library: { value: [...LIB, decl("dev.mini.notes", "pinned", { library: true })] } } as never;

  it("offers built-ins, every installed widget (any placement) and the Library's, without duplicates", () => {
    const all = catalogEntries(store);
    expect(all.filter((e) => e.kind === "app").map((e) => e.key)).toEqual(["a:dev.mini.notes:pinned", "a:dev.mini.agent:runs", "a:dev.mini.dashboard:activity"]);
    expect(all.filter((e) => e.kind === "library").map((e) => e.key)).toEqual(["l:dev.example.weather:now"]);
    expect(all.some((e) => e.kind === "builtin")).toBe(true);
  });

  it("filters by search words and by app", () => {
    const all = catalogEntries(store);
    expect(filterCatalog(all, "runs widget", "*").map((e) => e.title)).toEqual(["runs widget"]);
    expect(filterCatalog(all, "", "dev.mini.notes").map((e) => e.key)).toEqual(["a:dev.mini.notes:pinned"]);
    expect(filterCatalog(all, "WEATHER", "*").map((e) => e.appId)).toEqual(["dev.example.weather"]);
  });
});

describe("placing from the catalog (store)", () => {
  it("puts a dropped widget where the cell says, clamps its size to the declared ones, and says so", async () => {
    const s = await mount([{ id: "x", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "y", ref: { t: "builtin", id: "clock" }, size: "s" }]);
    const want = insertIndexForCell(s.doc.value!.items, "m", { col: 0, row: 0 }, 4);
    const r = s.place({ app: "dev.mini.agent", widget: "runs", size: "xl", cell: { col: 0, row: 0 }, cols: 4 });
    expect(r).toMatchObject({ ok: true, index: want });
    const added = s.doc.value!.items[want];
    expect(added).toMatchObject({ ref: { t: "app", app: "dev.mini.agent", widget: "runs" }, size: "m" }); // xl is not declared: its default
    expect(s.announce.value).toMatch(/runs widget added to your dashboard, position 1 of 3/);
  });

  it("refuses a widget with no Dashboard placement, a Library widget and a fixed dashboard", async () => {
    const s = await mount();
    expect(s.place({ app: "dev.mini.dashboard", widget: "activity", size: "s" })).toEqual({ ok: false, reason: "activity widget is not available on the Dashboard." });
    expect(s.place({ app: "dev.example.weather", widget: "now", size: "s" })).toEqual({ ok: false, reason: "Install weather first to use now widget." });
    s.fixed.value = true;
    expect(s.place({ app: "dev.mini.notes", widget: "pinned", size: "m" }).ok).toBe(false);
    expect(s.doc.value!.items).toHaveLength(0);
  });

  it("saves a tile's theme and puts the default look back", async () => {
    const s = await mount([{ id: "t", ref: { t: "app", app: "dev.mini.notes", widget: "pinned" }, size: "m" }]);
    s.styleTile("t", { mode: "dark", tint: "accent" });
    expect(s.doc.value!.items[0].style).toEqual({ preset: "glass", mode: "dark", split: true, tint: "accent" });
    s.styleTile("t", null);
    expect(s.doc.value!.items[0].style).toBeUndefined();
  });
});

describe("the Catalog panel", () => {
  it("draws every widget from its static preview, without reading any widget", async () => {
    const h = host();
    await mount([], h);
    const cards = [...root.querySelectorAll<HTMLElement>(".cat-card")];
    expect(cards.map((c) => c.dataset.entry)).toEqual(expect.arrayContaining(["a:dev.mini.notes:pinned", "a:dev.mini.agent:runs", "l:dev.example.weather:now"]));
    expect(root.querySelector('[data-entry="a:dev.mini.notes:pinned"]')!.textContent).toContain("pinned one");
    expect(h.widgetRead).not.toHaveBeenCalled();
  });

  it("filters with the search box and the app chips", async () => {
    await mount();
    const input = root.querySelector<HTMLInputElement>('.cat input')!;
    await act(async () => { input.value = "runs widget"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...root.querySelectorAll<HTMLElement>(".cat-card")].map((c) => c.dataset.entry)).toEqual(["a:dev.mini.agent:runs"]);
    await act(async () => { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Show widgets from"] button')].find((b) => b.textContent === "notes")!.click(); });
    expect([...root.querySelectorAll<HTMLElement>(".cat-card")].map((c) => c.dataset.entry)).toEqual(["a:dev.mini.notes:pinned"]);
  });

  it("puts what is called that first, then what only mentions it", () => {
    const e = (title: string, description = "", appName = "Dashboard") => ({ key: title, kind: "builtin", title, description, appId: "x", appName, sizes: ["m"], defaultSize: "m", placements: [] }) as CatEntry;
    const list = [e("Write it down", "a note or a task"), e("My open tasks"), e("Today", "due tasks"), e("Tasks this week"), e("Board", "", "Task board")];
    expect(bestFirst(list, " Task").map((x) => x.title)).toEqual(["Tasks this week", "My open tasks", "Board", "Write it down", "Today"]);
    expect(bestFirst(list, "")).toBe(list);
  });

  it("goes from the search box to the first widget found with Enter, and adds it with the next one", async () => {
    const s = await mount();
    const input = root.querySelector<HTMLInputElement>('.cat input')!;
    const enter = (el: Element) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    input.focus();
    await enter(input); // nothing looked for yet
    expect(document.activeElement).toBe(input);
    await act(async () => { input.value = "runs widget"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await enter(input);
    expect((document.activeElement as HTMLElement).dataset.entry).toBe("a:dev.mini.agent:runs");
    expect(s.doc.value!.items).toHaveLength(0);
    await enter(document.activeElement!);
    expect(s.doc.value!.items.map((i) => i.ref)).toEqual([{ t: "app", app: "dev.mini.agent", widget: "runs" }]);
  });

  it("limits the size switcher to the declared sizes and redraws the preview at the chosen size", async () => {
    await mount();
    const card = root.querySelector<HTMLElement>('[data-entry="a:dev.mini.agent:runs"]')!;
    expect([...card.querySelectorAll('.cat-sizes [role="radio"]')].map((b) => b.textContent)).toEqual(["S", "M"]);
    await act(async () => { card.querySelector<HTMLButtonElement>('[aria-label="Small"]')!.click(); });
    expect(card.querySelector(".wg")!.getAttribute("data-wsize")).toBe("s");
  });

  it("lists what the dashboard does not have yet first, and leaves a card where it is once it is added", async () => {
    const names = () => [...root.querySelectorAll(".cat-name")].map((x) => x.textContent);
    await mount([{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }, { id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" }]);
    const before = names();
    expect(before[0]).toBe("Write it down");
    expect(before.slice(-2)).toEqual(["Greeting and composer", "Needs you"]);
    await act(async () => { btn("Add Clock and date")?.click(); });
    await settle();
    expect(names()).toEqual(before);
  });

  it("adds with the Add button and with Enter on a focused card, and announces it", async () => {
    const s = await mount();
    await act(async () => { btn("Add pinned widget")!.click(); });
    expect(s.doc.value!.items.map((i) => i.ref)).toEqual([{ t: "app", app: "dev.mini.notes", widget: "pinned" }]);
    expect(root.querySelector('[aria-live="polite"]')!.textContent).toMatch(/pinned widget added/);
    const card = root.querySelector<HTMLElement>('[data-entry="a:dev.mini.agent:runs"]')!;
    await act(async () => { card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(s.doc.value!.items).toHaveLength(2);
  });

  it("does not add a widget from repeated or composing Enter on a focused catalog card", async () => {
    const s = await mount();
    const card = root.querySelector<HTMLElement>('[data-entry="a:dev.mini.agent:runs"]');
    if (!card) throw new Error("No runs card");
    card.focus();
    const press = (options: KeyboardEventInit) => act(async () => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options }));
    });
    await press({ repeat: true });
    await press({ isComposing: true });
    expect(s.doc.value?.items).toHaveLength(0);
    await press({});
    expect(s.doc.value?.items.map((i) => i.ref)).toEqual([{ t: "app", app: "dev.mini.agent", widget: "runs" }]);
  });

  it("describes add, install choices and unavailable catalog cards honestly", async () => {
    await mount();
    const label = (key: string) => root.querySelector(`[data-entry="${key}"]`)?.getAttribute("aria-label");
    expect(label("a:dev.mini.agent:runs")).toContain("Press Enter to add it.");
    expect(label("l:dev.example.weather:now")).toContain("Press Enter for install options.");
    expect(label("a:dev.mini.dashboard:activity")).not.toContain("Press Enter to add it.");
  });

  it("shows 'not available' for a widget without a Dashboard placement and offers the sidebar instead", async () => {
    const s = await mount();
    const sent: unknown[] = [];
    s.toShell = (m) => sent.push(m);
    await act(async () => { catalogOpen.value = false; }); await act(async () => { catalogOpen.value = true; });
    const card = root.querySelector<HTMLElement>('[data-entry="a:dev.mini.dashboard:activity"]')!;
    expect(card.dataset.ok).toBe("no");
    expect(card.textContent).toContain("Not available on the Dashboard");
    expect(btn("Add activity widget")!.disabled).toBe(true);
    await act(async () => { btn("Add activity widget to the sidebar")!.click(); });
    expect(sent).toEqual([{ target: "sidebar", app: "dev.mini.dashboard", widget: "activity", size: "m" }]);
    expect(root.querySelector('[data-entry="l:dev.example.weather:now"]')!.textContent).toContain("Not installed");
  });
});

describe("dragging a catalog card", () => {
  const pe = (type: string, x: number, y: number) => Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 }) as unknown as PointerEvent;

  function setup(items: { id: string; size: "s" | "m" | "l" | "xl" }[] = []) {
    const store = { focusId: null, sizesOf: () => ["s", "m"], say: vi.fn(), reorder: vi.fn(), resize: vi.fn(), remove: vi.fn(), titleOf: () => "x" } as never;
    const box = document.createElement("div"), src = document.createElement("div");
    document.body.append(box, src);
    Object.defineProperty(box, "clientWidth", { value: 800 });
    box.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON() {} });
    src.getBoundingClientRect = () => ({ left: 900, top: 0, right: 1000, bottom: 100, width: 100, height: 100, x: 900, y: 0, toJSON() {} });
    const ctl = new GridCtl(store);
    ctl.attach(box);
    ctl.update(items.map((i) => ({ id: i.id, ref: { t: "builtin", id: "clock" }, size: i.size })), true);
    return { ctl, box, src };
  }

  it("shows the ghost and the drop slot, and drops at the index the cell gives", () => {
    const { ctl, box, src } = setup([{ id: "a", size: "m" }, { id: "b", size: "m" }]);
    const onDrop = vi.fn(), onState = vi.fn();
    ctl.beginExternal(pe("pointerdown", 950, 50), { size: "m", ok: true, source: src, onDrop, onState });
    src.dispatchEvent(pe("pointermove", 960, 50));
    src.dispatchEvent(pe("pointermove", 100, 60));
    expect(document.querySelector(".cat-ghost")).not.toBeNull();
    expect(box.querySelector(".drop-slot")).not.toBeNull();
    expect(onState).toHaveBeenLastCalledWith({ over: "grid", ok: true });
    src.dispatchEvent(pe("pointerup", 100, 60));
    expect(onDrop).toHaveBeenCalledWith({ t: "grid", cell: { col: 0, row: 0 }, cols: 4, index: 0 });
    expect(document.querySelector(".cat-ghost")).toBeNull();
    expect(box.querySelector(".drop-slot")).toBeNull();
  });

  it("refuses a widget that is not available here: no slot, no drop", () => {
    const { ctl, box, src } = setup();
    const onDrop = vi.fn(), onState = vi.fn();
    ctl.beginExternal(pe("pointerdown", 950, 50), { size: "s", ok: false, source: src, onDrop, onState });
    src.dispatchEvent(pe("pointermove", 960, 50));
    src.dispatchEvent(pe("pointermove", 100, 60));
    expect(onState).toHaveBeenLastCalledWith({ over: "grid", ok: false });
    expect(document.querySelector<HTMLElement>(".cat-ghost")!.dataset.ok).toBe("no");
    expect(box.querySelector(".drop-slot")).toBeNull();
    src.dispatchEvent(pe("pointerup", 100, 60));
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("cancels on Escape without the Escape reaching anything else (edit mode stays on)", () => {
    const { ctl, src } = setup();
    const onDrop = vi.fn(), onCancel = vi.fn(), other = vi.fn();
    window.addEventListener("keydown", other);
    try {
      ctl.beginExternal(pe("pointerdown", 950, 50), { size: "m", ok: true, source: src, onDrop, onCancel });
      src.dispatchEvent(pe("pointermove", 960, 50));
      src.dispatchEvent(pe("pointermove", 100, 60));
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(onCancel).toHaveBeenCalled();
      expect(other).not.toHaveBeenCalled();
      src.dispatchEvent(pe("pointerup", 100, 60));
      expect(onDrop).not.toHaveBeenCalled();
      expect(ctl.externalDragging).toBe(false);
    } finally { window.removeEventListener("keydown", other); }
  });

  it("drops on the sidebar edge when the widget may go there", () => {
    const { ctl, src } = setup();
    const zone = document.createElement("div");
    zone.getBoundingClientRect = () => ({ left: 0, top: 700, right: 300, bottom: 760, width: 300, height: 60, x: 0, y: 700, toJSON() {} });
    const onDrop = vi.fn();
    ctl.beginExternal(pe("pointerdown", 950, 50), { size: "m", ok: true, source: src, sidebarZone: () => zone, onDrop });
    src.dispatchEvent(pe("pointermove", 960, 50));
    src.dispatchEvent(pe("pointermove", 100, 720));
    src.dispatchEvent(pe("pointerup", 100, 720));
    expect(onDrop).toHaveBeenCalledWith({ t: "sidebar" });
  });

  it("centres the widget under the pointer when it picks a cell", () => {
    const m = { width: 800, cols: 4 as const, gap: 14, rowH: 150 };
    expect(cellAtPoint(10, 10, "m", m)).toEqual({ col: 0, row: 0 });
    expect(cellAtPoint(790, 400, "m", m)).toEqual({ col: 2, row: 2 });
    expect(cellAtPoint(790, 10, "xl", m)).toEqual({ col: 0, row: 0 });
  });
});

describe("Edit widget", () => {
  it("opens on right click, offers only the declared sizes, and pins the theme of that tile only", async () => {
    const s = await mount([{ id: "t", ref: { t: "app", app: "dev.mini.agent", widget: "runs" }, size: "m" }, { id: "u", ref: { t: "app", app: "dev.mini.notes", widget: "pinned" }, size: "m" }]);
    const tile = root.querySelector<HTMLElement>('section.w[data-id="t"]')!;
    await act(async () => { tile.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 300, clientY: 200 })); });
    await vi.waitFor(() => { expect(document.querySelector('[data-testid="edit-widget"]')).not.toBeNull(); });
    const pop = document.querySelector('[data-testid="edit-widget"]')!;
    expect(pop).not.toBeNull();
    const sizeSeg = [...pop.querySelectorAll('[role="tablist"], [role="radiogroup"], .mini-seg')][0];
    expect([...sizeSeg.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["S", "M"]);
    await act(async () => { [...pop.querySelectorAll("button")].find((b) => b.textContent === "Dark")!.click(); });
    expect(s.doc.value!.items.find((i) => i.id === "t")!.style?.mode).toBe("dark");
    expect(s.doc.value!.items.find((i) => i.id === "u")!.style).toBeUndefined();
    await settle();
    const card = root.querySelector('section.w[data-id="t"] .wg')!;
    expect(card.getAttribute("data-wmode")).toBe("dark");
    expect(card.classList.contains("dark")).toBe(true);
    expect(root.querySelector('section.w[data-id="u"] .wg')!.getAttribute("data-wmode")).toBe("auto");
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Orange"]')!.click(); });
    expect(s.doc.value!.items.find((i) => i.id === "t")!.style?.tint).toBe("accent");
  });
});

describe("what the catalog reads", () => {
  it("keeps a widget's static preview from the host, normalized, and drops one that is too big", async () => {
    const { parseDecl } = await import("../src/client");
    const d = parseDecl({ appId: "a", id: "w", title: "W", action: "w.read", preview: { kind: "list", items: [{ title: "x" }], junk: 1 } })!;
    expect(d.preview).toMatchObject({ kind: "list", items: [{ title: "x" }] });
    expect(parseDecl({ appId: "a", id: "w", title: "W", action: "w.read", preview: { kind: "markdown", markdown: "x".repeat(9000) } })!.preview).toBeUndefined();
    expect(parseDecl({ appId: "a", id: "w", title: "W", sourceKind: "library", preview: { kind: "metric", value: 1 } })).toMatchObject({ action: "", preview: { kind: "metric" } });
  });

  it("hears the Library's widgets from the shell, even when they arrive before it listens", async () => {
    const { createBridge } = await import("../src/bridge");
    let push!: (d: unknown, fromParent: boolean) => void;
    const sent: unknown[] = [];
    const b = createBridge({ parent: { postMessage: (m) => sent.push(m) }, listen: (cb) => { push = cb; return () => {}; } });
    push({ mini: 1, type: "widgets.library", widgets: [{ appId: "x", id: "y" }] }, true);
    const got = vi.fn();
    b.onLibrary(got);
    expect(got).toHaveBeenCalledWith([{ appId: "x", id: "y" }]);
    b.send("widget.place", { target: "sidebar", app: "a", widget: "w", size: "s" });
    expect(sent).toEqual([{ target: "sidebar", app: "a", widget: "w", size: "s", mini: 1, type: "widget.place" }]);
  });
});


describe("custom widget preview", () => {
  const actions = [
    { id:"notes.read", appId:"dev.mini.notes", title:"Sample notes", sideEffect:"none" as const },
    { id:"tasks.read", appId:"dev.mini.teamboard", title:"Sample tasks", sideEffect:"none" as const,
      input:{ type:"object", properties:{ project:{ type:"string", title:"Project name" } } } },
  ];
  const pick = (name: string) => act(() => {
    const option = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.includes(name))!;
    option.click();
  });
  const openBuilder = async (invokeRead: HostApi["invokeRead"], askAgent?: HostApi["askAgent"]) => {
    const s = new Store({ host:host({ actions:async () => actions, ...(askAgent ? { askAgent } : {}),
      invokeRead:(id, value) => actions.some(action => action.id === id) ? invokeRead(id, value) : Promise.resolve({}) }),
      kv:{ async get() { return null; }, async set() {} } });
    await s.load();
    await act(() => render(<StoreCtx.Provider value={s}><Builder /></StoreCtx.Provider>, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Sample notes"));
    return s;
  };
  const read = () => act(() => btn("Run and see the output")!.click());

  it("sends a widget-building request to the Agent only once while the chooser waits", async () => {
    let finish!: (value: "pending") => void;
    const ask = vi.fn((_prompt: string) => new Promise<"pending">(resolve => { finish = resolve; }));
    const s = await openBuilder(async () => ({}), ask);
    try {
      await act(() => btn("Ask the agent to build this widget")!.click());
      const input = root.querySelector("textarea")!;
      await act(() => { input.value = "List the pinned notes"; input.dispatchEvent(new Event("input", { bubbles:true })); });
      try {
        await act(() => { const button = btn("Ask the agent")!; button.click(); button.click(); });
        expect(ask).toHaveBeenCalledTimes(1);
        expect(root.textContent).toContain("Asking the Agent");
      } finally { await act(async () => { finish("pending"); await Promise.resolve(); }); }
      expect(ask.mock.calls[0]?.[0]).toContain("List the pinned notes");
      expect(root.textContent).toContain("Waiting for your approval in Requests");
    } finally { s.dispose(); }
  });

  it("does not show a completed preview for a previously selected action", async () => {
    let finish!: (value: unknown) => void;
    const invoke = vi.fn(() => new Promise<unknown>(resolve => { finish = resolve; }));
    const s = await openBuilder(invoke);
    try {
      await pick("Sample notes");
      await read();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
      await pick("Sample tasks");
      await act(async () => { finish({ items:[{ title:"Notes result from a previous selection" }] }); });
      await settle();
      expect(root.querySelector("details.raw")).toBeNull();
      expect(btn("Add to dashboard")?.disabled).toBe(true);
      expect(invoke.mock.calls).toEqual([["notes.read", {}]]);
      await read();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
      await act(async () => { finish({ items:[{ title:"Current tasks result" }] }); });
      await vi.waitFor(() => expect(root.querySelector("details.raw")?.textContent).toContain("Current tasks result"));
      expect(btn("Add to dashboard")?.disabled).toBe(false);
    } finally { s.dispose(); }
  });

  it("keeps an old preview or error from appearing after the action input changes", async () => {
    let fail!: (error: Error) => void;
    const invoke = vi.fn(() => new Promise<unknown>((_resolve, reject) => { fail = reject; }));
    const s = await openBuilder(invoke);
    try {
      await pick("Sample tasks");
      const input = [...root.querySelectorAll<HTMLInputElement>("input")].find(el => el.labels?.[0]?.textContent?.includes("Project name"))!;
      const fill = (value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles:true })); });
      await fill("First project");
      await read();
      await fill("Second project");
      await act(async () => { fail(new Error("Read failed for my first project")); });
      await settle();
      expect(input.value).toBe("Second project");
      expect(root.textContent).not.toContain("Read failed for my first project");
      expect(btn("Run and see the output")?.disabled).toBe(false);
      expect(invoke.mock.calls).toEqual([["tasks.read", { project:"First project" }]]);
    } finally { s.dispose(); }
  });
});

describe("the catalog search shortcut", () => {
  it("focuses the search field when you press / outside a text field, and shows the / key", async () => {
    await mount();
    const inp = root.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')!;
    expect(inp.getAttribute("aria-keyshortcuts")).toBe("/");
    expect(root.querySelector(".cat-search .kbd")?.textContent).toBe("/");
    (document.activeElement as HTMLElement | null)?.blur?.();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(inp);
  });

  it("leaves / alone while you type in a field", async () => {
    await mount();
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    const ev = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    other.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("New badges", () => {
  afterEach(() => localStorage.removeItem(NEW_WIDGETS_KEY));
  it("shows New on a widget the catalog had not shown before, and not on the others", async () => {
    const all = catalogEntries({ decls: { value: DECLS }, library: { value: LIB } } as never).filter((e) => e.kind !== "library");
    localStorage.setItem(NEW_WIDGETS_KEY, JSON.stringify(Object.fromEntries(all.filter((e) => e.key !== "a:dev.mini.agent:runs").map((e) => [e.key, 0]))));
    await mount();
    const card = root.querySelector('[data-entry="a:dev.mini.agent:runs"]');
    expect(card?.querySelector(".cat-new")?.textContent).toBe("New");
    expect(card?.getAttribute("aria-label")).toContain(", new");
    expect(root.querySelectorAll(".cat-new").length).toBe(1);
  });
});

describe("the New chip", () => {
  afterEach(() => localStorage.removeItem(NEW_WIDGETS_KEY));
  it("shows only when something is new, and narrows the list to the new widgets", async () => {
    await mount();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.startsWith("New"))).toBe(false);
    render(null, root);
    const all = catalogEntries({ decls: { value: DECLS }, library: { value: LIB } } as never).filter((e) => e.kind !== "library");
    localStorage.setItem(NEW_WIDGETS_KEY, JSON.stringify(Object.fromEntries(all.filter((e) => e.key !== "a:dev.mini.agent:runs").map((e) => [e.key, 0]))));
    await mount();
    const chip = [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("New"))!;
    expect(chip).toBeTruthy();
    await act(async () => { chip.click(); });
    expect([...root.querySelectorAll(".cat-list [data-entry]")].map((c) => c.getAttribute("data-entry"))).toEqual(["a:dev.mini.agent:runs"]);
  });
});

describe("clearing the catalog search", () => {
  it("Escape in the search field clears the words and keeps you editing", async () => {
    const s = await mount();
    const inp = root.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')!;
    const every = root.querySelectorAll(".cat-list [data-entry]").length;
    await act(async () => { inp.value = "runs widget"; inp.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelectorAll(".cat-list [data-entry]").length).toBeLessThan(every);
    await act(async () => { inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(inp.value).toBe("");
    expect(root.querySelectorAll(".cat-list [data-entry]").length).toBe(every);
    expect(s.editing.value).toBe(true);
  });
});

describe("the catalog's widget count", () => {
  it("shows every widget, then how many match a search", async () => {
    await mount();
    const count = () => root.querySelector(".cat-count")!.textContent;
    const every = root.querySelectorAll(".cat-list [data-entry]").length;
    expect(count()).toBe(String(every));
    const inp = root.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')!;
    await act(async () => { inp.value = "runs widget"; inp.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(count()).toBe(`${root.querySelectorAll(".cat-list [data-entry]").length} of ${every}`);
  });
});

describe("the E shortcut", () => {
  const press = (target: EventTarget = document.body) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
  it("leaves edit mode and enters it again, and says so in the buttons' tooltips", async () => {
    const s = await mount();
    expect(btn("Done")!.getAttribute("title")).toBe("Done (E)");
    await press();
    expect(s.editing.value).toBe(false);
    expect(btn("Edit")!.getAttribute("title")).toBe("Edit dashboard (E)");
    expect(btn("Edit")!.getAttribute("aria-keyshortcuts")).toBe("E");
    await press();
    expect(s.editing.value).toBe(true);
  });
  it("types an e in a text field instead", async () => {
    const s = await mount();
    await press(root.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')!);
    expect(s.editing.value).toBe(true);
  });
  it("does nothing while a sheet is open", async () => {
    const s = await mount();
    modal.value = { t: "reset" };
    await press();
    expect(s.editing.value).toBe(true);
  });
});
