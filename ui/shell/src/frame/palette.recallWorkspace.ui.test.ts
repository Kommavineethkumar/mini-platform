// @vitest-environment happy-dom
// Half-remembered in "Search this workspace" (labs.recall; command.html#recall lists SRC-20 among the flows it changes).
// The scoped search used to leave every Half-remembered row out, so a layout or thing recorded in this workspace could
// only be found by widening to everything. With the lab on, the scoped search now lists what you had open in the
// workspace in front, in a group of its own after the apps, and never a layout from another workspace. Nothing opens until
// a row is pressed; "Search everything" shows the rest. Since round seventy-five a layout row opens the clue form limited
// to this workspace (frame/palette.recallWorkspaceClue.ui.test.ts); a Things I had row still does not, since the sketch
// reads every workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, focusedId, layout, openWorkspaceSearch, paletteOpen, paletteScoped, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files" };
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing ${what}`);
  return x;
};
const v = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
const H = 3_600_000;
/** Browser and Notes in Design (ws-a) an hour ago; Terminal and Notes in Home (ws-b) two hours ago. */
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const now = Date.now();
  const rows: [ShellLayout, number, string, string][] = [
    [lay("browser", "notes"), now - H, "ws-a", "Design"],
    [lay("term", "notes"), now - 2 * H, "ws-b", "Home"],
  ];
  for (const [k, [l, t, ws, name]] of rows.entries()) {
    const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: ws, workspaceName: name }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
    r = noteRecall(r, e, t);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const options = () => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const groups = () => [...root.querySelectorAll<HTMLElement>('.pal-list [role="group"]')].map((g) => g.getAttribute("aria-label"));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240); }
async function openScoped(query: string) {
  act(() => { openWorkspaceSearch("", true); });
  act(() => render(h(Palette, {}), root));
  await flush();
  await type(query);
}
const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
const key = async (k: string) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  labRecall.value = true;
  winW.value = 1400;
  apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
  contexts.value = { local: [{ id: "ws-a", name: "Design" }, { id: "ws-b", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [v("t", "files")] }; focusedId.value = null;
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; paletteScoped.value = false; labRecall.value = false;
  apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Half-remembered in Search this workspace", () => {
  it("lists only what was had open in the workspace in front, under its own heading, and opens nothing until pressed", async () => {
    await openScoped("notes");
    expect(root.querySelector(".pal-scoped-label")?.textContent).toContain("Only looking in Design");
    expect(groups()).toEqual(["What you had open in Design, 1 result"]);
    const head = must(root.querySelector('[data-group="scope:recall"] .pal-sec'), "heading");
    expect(head.textContent).toBe("What you had open in Design1");
    const row = must(option("Bring back this layout: Browser, Notes"), "Design's layout");
    // The heading names the workspace, so the row does not repeat it.
    expect(row.textContent).not.toContain("Design");
    // Home's layout is never listed here.
    expect(option("Terminal, Notes")).toBeUndefined();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);

    await act(async () => { row.click(); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
  });

  it("does not open the clue form from a Things I had row in the scoped search, since the sketch reads every workspace", async () => {
    await openScoped("the browser next to notes");
    await select("Open again: Browser");
    expect(root.querySelector(".rcl-hint")).toBeNull();
    await key("Tab");
    expect(root.querySelector(".rcl")).toBeNull();
    expect(option("Open again: Browser")).toBeDefined();
  });

  it("a layout only another workspace kept is not found here; Search everything shows it", async () => {
    await openScoped("terminal");
    expect(option("Bring back this layout")).toBeUndefined();
    // No loosen row either: it would open a form that counts other workspaces.
    expect(option("Nothing fits")).toBeUndefined();
    expect(groups()).toEqual([]);
    const widen = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Search everything"), "Search everything");
    await act(async () => { widen.click(); });
    await flush();
    expect(option("Bring back this layout: Terminal, Notes")?.textContent).toContain("Home");
  });

  it("finds one thing by what stood beside it, only among this workspace's layouts", async () => {
    // Home's Terminal stood beside Notes, but only Design's layouts are read: no row for it, only Design's own view.
    await openScoped("the terminal next to notes");
    expect(option("Open again: Terminal")).toBeUndefined();
    expect(options().filter((o) => o.textContent?.includes("Open again")).every((o) => o.textContent?.includes("Open again: Browser"))).toBe(true);
    await type("the browser next to notes");
    const row = must(option("Open again: Browser"), "Design's thing");
    expect(must(row.closest('[role="group"]'), "group").getAttribute("data-group")).toBe("scope:recall");
  });

  it("shows no such group with the lab off", async () => {
    labRecall.value = false;
    await openScoped("notes");
    expect(groups()).toEqual([]);
    expect(option("Bring back this layout")).toBeUndefined();
  });
});
