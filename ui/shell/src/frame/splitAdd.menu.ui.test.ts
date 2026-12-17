// @vitest-environment happy-dom
// A pane's View options menu can add a web page, a note or a chat beside. The web page row is always in view (after Open beside);
// the note and chat rows wait behind More…. With no room, only the web page row shows, greyed, with the reason.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PaneMenu, VIEW_MENU_MORE } from "./ViewActions";
import { apps, layout, peerWindows, winW } from "../state/store";
import { BROWSER_APP_ID } from "../state/startPage";
import type { ViewItem } from "../state/layout";

vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));
const added = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../state/splitAdd", async (orig) => {
  const real = await orig<typeof import("../state/splitAdd")>();
  return { ...real, addToSplit: (k: string) => { added.calls.push(k); return true; } };
});

const NOTES = "dev.mini.notes", AGENT = "dev.mini.agent";
const app = (id: string, name: string, extra: object = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "full-page"] }], ...extra } }) as never;
const pane = (id: string, appId = BROWSER_APP_ID): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;

let root: HTMLElement;
let savedApps: typeof apps.value, savedLayout: typeof layout.value, savedW: number;
let onClose: ReturnType<typeof vi.fn>;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const menu = () => must(document.querySelector<HTMLElement>('[role="menu"][aria-label="View options"]'));
const words = (b: HTMLElement) => [...must(b.querySelector(".t")).childNodes].filter((n) => !(n instanceof Element && n.classList.contains("mi-sub"))).map((n) => n.textContent).join("").trim();
const items = () => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')];
const rows = () => items().map(words);
const row = (t: string) => items().find((b) => words(b) === t);
const open = (item: ViewItem) => act(() => render(h(PaneMenu, { item, x: 0, y: 0, onClose }), root));

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  savedApps = apps.peek(); savedLayout = layout.peek(); savedW = winW.peek();
  apps.value = [app(BROWSER_APP_ID, "Browser"), app(NOTES, "Notes"), app(AGENT, "Agent", { category: "agent" })];
  winW.value = 1600;
  layout.value = { mode: 1, items: [pane("v1")] } as never;
  // Two other windows make the menu long enough to fold its less-used rows behind More….
  peerWindows.value = [{ windowId: "w2", title: "Studio", hidden: false }, { windowId: "w3", title: "Desk", hidden: false }] as never;
  onClose = vi.fn(); added.calls.length = 0;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = savedApps; layout.value = savedLayout; winW.value = savedW; peerWindows.value = [];
});

describe("Add a web page, a note, a chat in the View options menu", () => {
  it("shows Add a web page right after Open beside, and the other two behind More…", () => {
    open(pane("v1"));
    const r = rows();
    expect(r.indexOf("Add a web page")).toBe(r.indexOf("Open beside") + 1);
    expect(r).not.toContain("Add a note");
    expect(r).not.toContain("Add a chat");
    act(() => { must(row(VIEW_MENU_MORE)).click(); });
    const after = rows();
    expect(after.indexOf("Add a note")).toBeGreaterThan(-1);
    expect(after.indexOf("Add a chat")).toBe(after.indexOf("Add a note") + 1);
  });
  it("closes the menu then adds a web page", () => {
    open(pane("v1"));
    act(() => { must(row("Add a web page")).click(); });
    expect(onClose).toHaveBeenCalled();
    expect(added.calls).toEqual(["page"]);
  });
  it("adds a chat from behind More…", () => {
    open(pane("v1"));
    act(() => { must(row(VIEW_MENU_MORE)).click(); });
    act(() => { must(row("Add a chat")).click(); });
    expect(added.calls).toEqual(["chat"]);
  });
  it("greys the web page row with the reason when the split is full, and leaves the others out", () => {
    layout.value = { mode: 3, items: [pane("a"), pane("b", NOTES), pane("c", NOTES)] } as never;
    open(pane("a"));
    const b = must(row("Add a web page"));
    expect(b.hasAttribute("disabled") || b.getAttribute("aria-disabled") === "true").toBe(true);
    expect(b.textContent).toContain("The split is full. Close a pane to add another.");
    expect(rows()).not.toContain("Add a note");
  });
  it("lists a short menu in place, with no More…", () => {
    peerWindows.value = [];
    open(pane("v1"));
    expect(rows()).toEqual(expect.arrayContaining(["Add a web page", "Add a note", "Add a chat"]));
    expect(rows()).not.toContain(VIEW_MENU_MORE);
  });
  it("is absent when the window is too narrow for two panes", () => {
    winW.value = 500;
    open(pane("v1"));
    expect(rows().filter((t) => t.startsWith("Add a"))).toEqual([]);
  });
  it("is absent for a view in the dock", () => {
    open({ ...pane("d1"), slot: "dock" } as ViewItem);
    expect(rows().filter((t) => t.startsWith("Add a"))).toEqual([]);
  });
  it("leaves out a row whose app is off", () => {
    apps.value = [app(BROWSER_APP_ID, "Browser")];
    open(pane("v1"));
    expect(rows()).toContain("Add a web page");
    expect(rows().filter((t) => t === "Add a note" || t === "Add a chat")).toEqual([]);
  });
});
