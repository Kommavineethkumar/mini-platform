// @vitest-environment happy-dom
// The Widget Gallery's ready-made sets and its search, rendered: one press adds the widgets of a set that are not there yet as one
// change, with one Undo that takes out exactly those; a missing app is named and installs only on its own button; the sets come first
// in a sidebar nobody has filled; a search or a filter puts what was found first.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry, InstalledApp, WidgetInfo } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps, toasts } from "../../state/store";
import { sidebarWidgets } from "../../state/widgets";
import { must } from "../../testSupport";
import { WidgetsPage } from "../widgets";

const DAY = [["dev.mini.schedule", "Schedule", "next", "Up next"], ["dev.mini.teamboard", "Board", "my-open", "My open tasks"], ["dev.mini.notes", "Notes", "todos", "To-dos in notes"]] as const;
const preview = { kind: "list", items: [{ title: "Sample", action: { id: "x", label: "Done", icon: "check" } }] };
const app = ([id, name, widget, title]: (typeof DAY)[number]) => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: {}, views: [], capabilities: [], actions: [], widgets: [{ id: widget, title, action: "x", sizes: ["s", "m"], defaultSize: "m", placements: ["sidebar", "dashboard"], preview }] },
}) as unknown as InstalledApp;
const info = ([appId, appName, id, title]: (typeof DAY)[number]) => ({
  key: `${appId}/${id}`, appId, appName, icon: "", description: "", id, title, action: "x", sizes: ["s", "m"], defaultSize: "m", refreshSec: 60, placements: ["sidebar", "dashboard"], preview,
}) as unknown as WidgetInfo;
const FOCUS = {
  packageId: "dev.mini.focus", version: "1.0.0", name: "Focus", publisher: "Mini", description: "", category: "utilities", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local",
  widgets: [{ id: "active", title: "Focus", description: "", sizes: ["s"], defaultSize: "s", placements: ["sidebar", "dashboard"], preview: { kind: "progress", progress: { value: 1, max: 2 } } }],
} as CatalogEntry;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
let root: HTMLDivElement;
let save: ReturnType<typeof vi.fn>;
let toast: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = DAY.map(app);
  sidebarWidgets.value = [];
  save = vi.fn(async () => ({}));
  toast = vi.fn();
  vi.spyOn(api, "widgets").mockResolvedValue(DAY.map(info));
  vi.spyOn(api, "catalog").mockResolvedValue([FOCUS]);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(save as never);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; sidebarWidgets.value = []; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const open = async () => { await act(async () => { render(h(WidgetsPage, { params: {}, navigate: vi.fn(), openApp: vi.fn(), toast } as never), root); }); await settle(); };
const set = () => must(root.querySelector<HTMLElement>('[data-widget-set="day"]'));
const button = (el: Element, label: string) => Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
const press = async (el: Element, label: string) => { await act(async () => { must(button(el, label)).click(); }); await settle(); };
const type = async (text: string) => { const i = must(root.querySelector<HTMLInputElement>('input[placeholder="Search widgets"]')); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const keys = () => sidebarWidgets.value.map((w) => `${w.app}/${w.widget}`);
const ALL_DAY = ["dev.mini.schedule/next", "dev.mini.teamboard/my-open", "dev.mini.notes/todos"];

describe("ready-made sets", () => {
  it("adds what is not there yet in one change, keeps what the person has, and takes out only that on Undo", async () => {
    sidebarWidgets.value = [{ id: "mine", app: "dev.mini.notes", widget: "todos", size: "s" }];
    await open();
    expect(set().textContent).toContain("1 of 4 is in your sidebar already.");
    await press(set(), "Add 2 widgets");
    expect(keys()).toEqual(["dev.mini.notes/todos", "dev.mini.schedule/next", "dev.mini.teamboard/my-open"]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(button(set(), "Add 2 widgets")).toBeUndefined();
    const [text, undo] = must(toast.mock.calls[0]) as [string, { label: string; run: () => void }];
    expect([text, undo.label]).toEqual(["2 widgets added to the sidebar", "Undo"]);
    // Something of the person's own that came after the press stays, too.
    sidebarWidgets.value = [...sidebarWidgets.value, { id: "later", app: "dev.mini.sysmon", widget: "summary" }];
    await act(async () => { undo.run(); });
    expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["mine", "later"]);
  });

  it("names a missing app and installs it only on its own button", async () => {
    await open();
    expect(set().textContent).toContain("Focus is not installed.");
    await press(set(), "Add 3 widgets");
    expect(keys()).toEqual(ALL_DAY);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press(set(), "Install Focus");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Focus");
    expect(keys()).toEqual(ALL_DAY);
  });

  it("turns on an app that is off when asked, and adds its widget", async () => {
    apps.value = DAY.map((d) => { const a = app(d); return d[0] === "dev.mini.notes" ? { ...a, enabled: false } : a; });
    vi.mocked(api.widgets).mockResolvedValue(DAY.slice(0, 2).map(info));
    const enable = vi.spyOn(api, "enable").mockResolvedValue({} as never);
    await open();
    expect(set().textContent).toContain("Notes is turned off.");
    await press(set(), "Turn on Notes");
    expect(enable).toHaveBeenCalledWith("dev.mini.notes", true);
    expect(keys()).toEqual(["dev.mini.notes/todos"]);
  });

  it("says Added when all of it is there", async () => {
    vi.mocked(api.catalog).mockResolvedValue([]);
    await open();
    await press(set(), "Add 3 widgets");
    expect(set().textContent).toContain("Added");
    expect(set().querySelectorAll(".wset-actions button")).toHaveLength(0);
  });

  it("offers no press while the sidebar is full, and says so", async () => {
    sidebarWidgets.value = Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, app: "dev.mini.notes", widget: `w${i}` }));
    await open();
    expect(set().textContent).toContain("Your sidebar is full.");
    expect(set().querySelectorAll('button:not([aria-haspopup="menu"])')).toHaveLength(0);
  });

  it("goes above the widget Mini put in the sidebar itself, unless the person has put one under it", async () => {
    const own = { id: "sysmon-summary", app: "dev.mini.notes", widget: "own" }, mine = { id: "m", app: "dev.mini.notes", widget: "mine" };
    sidebarWidgets.value = [mine, own];
    await open();
    await press(set(), "Add 3 widgets");
    expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["mine", "next", "my-open", "todos", "own"]);
    await act(async () => { toast.mock.calls.at(-1)?.[1]?.run(); });
    expect(sidebarWidgets.value).toEqual([mine, own]);
    await act(async () => { sidebarWidgets.value = [own, mine]; });
    await press(set(), "Add 3 widgets");
    expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["own", "mine", "next", "my-open", "todos"]);
  });

  it("stands above the sidebar's list only while the person has chosen no widget", async () => {
    const setsFirst = () => { const s = must(root.querySelector('[data-testid="widget-sets"]')), l = must(root.querySelector(".wg-side")); return !!(s.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING); };
    // Mini's own System use, in a sidebar nobody changed, is not a choice.
    sidebarWidgets.value = [{ id: "sysmon-summary", app: "dev.mini.sysmon", widget: "summary" }];
    await open();
    expect(setsFirst()).toBe(true);
    await act(async () => { render(null, root); });
    sidebarWidgets.value = [{ id: "mine", app: "dev.mini.notes", widget: "todos" }];
    await open();
    expect(setsFirst()).toBe(false);
  });
});

it("has one main button on the page: the first set with something to add", async () => {
  await open();
  const main = [...root.querySelectorAll<HTMLElement>("[data-widget-set] .btn")].filter((b) => b.classList.contains("primary"));
  expect(main).toHaveLength(1);
});

describe("finding a widget", () => {
  const cards = () => Array.from(root.querySelectorAll(".wg-card")).map((c) => c.getAttribute("data-widget"));

  it("puts what was found first and brings the shelves back when the search is cleared", async () => {
    await open();
    await type("calendar");
    expect(cards()).toEqual(["dev.mini.schedule/next"]);
    expect(root.querySelector(".wg-side")).toBeNull();
    expect(root.querySelector('[data-testid="widget-sets"]')).toBeNull();
    await type("plan my day");
    expect(set()).toBeTruthy();
    expect(root.textContent).not.toContain("No widgets match");
    await type("xylophone");
    await press(root, "Show all widgets");
    expect(cards()).toHaveLength(4);
    expect(root.querySelector(".wg-side")).not.toBeNull();
  });

  it("keeps the widgets with buttons when asked, and says what the filters hid", async () => {
    await open();
    await press(root, "Do things in the widget");
    expect(cards()).not.toContain("dev.mini.focus/active");
    expect(cards()).toHaveLength(3);
    await type("focus");
    expect(root.textContent).toContain("1 widget matches without the filters.");
    await press(root, "Search all widgets");
    expect(cards()).toEqual(["dev.mini.focus/active"]);
  });

  it("says on a card what it does in place and that it is in the sidebar, with Remove in its menu", async () => {
    await open();
    const card = () => must(root.querySelector<HTMLElement>('.wg-card[data-widget="dev.mini.schedule/next"]'));
    expect(card().querySelector(".wg-does")?.textContent).toContain("Tick off");
    expect(card().textContent).not.toContain("In your sidebar");
    await act(async () => { must(card().querySelector<HTMLButtonElement>('button[aria-label="Add Up next"]')).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((m) => m.textContent === "Add to sidebar")).click(); });
    expect(card().textContent).toContain("In your sidebar");
    expect(button(card(), "Add to sidebar")).toBeUndefined();
    await act(async () => { must(card().querySelector<HTMLButtonElement>('button[aria-label="More for Up next"]')).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((m) => m.textContent === "Remove from sidebar")).click(); });
    expect(keys()).toEqual([]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); });
    expect(keys()).toEqual(["dev.mini.schedule/next"]);
  });
});
