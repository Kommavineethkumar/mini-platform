// @vitest-environment happy-dom
// Half-remembered, a clue form limited to one workspace (labs.recall; command.html#recall lists SRC-20, "Search this
// workspace", among the flows it changes). Round seventy-three listed this workspace's layouts in the scoped search but
// left out the clue form, since the form read every workspace. Now Tab, or Narrow it down, on a layout row there opens the
// form with the workspace in front as a sure clue: only its layouts are listed until the person marks the clue a maybe,
// removes it, or presses the usual loosen line, with Put it back. The workspace is a chip row in the form opened from the
// ordinary search too. Nothing is restored until a layout is picked.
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
/** Browser and Notes in Design (ws-a); Terminal and Notes, and Terminal and Files, in Home (ws-b). */
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const now = Date.now();
  const rows: [ShellLayout, number, string, string][] = [
    [lay("browser", "notes"), now - H, "ws-a", "Design"],
    [lay("term", "notes"), now - 2 * H, "ws-b", "Home"],
    [lay("term", "files"), now - 3 * H, "ws-b", "Home"],
  ];
  for (const [k, [l, t, ws, name]] of rows.entries()) {
    const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: ws, workspaceName: name }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
    r = noteRecall(r, e, t);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const chip = (group: string, text: string) => must([...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const chipNames = (group: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].map((b) => b.textContent);
const results = () => [...root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
const count = () => root.querySelector(".rcl-count")?.textContent ?? "";
const button = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>(".rcl button")].find((b) => b.textContent?.trim() === text), text);
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240); }
const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
const key = async (k: string) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };
async function openScopedForm() {
  act(() => { openWorkspaceSearch("", true); });
  act(() => render(h(Palette, {}), root));
  await flush();
  await type("notes");
  await select("Bring back this layout: Browser, Notes");
  await key("Tab");
}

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

describe("the clue form from Search this workspace", () => {
  it("offers Narrow it down on a layout row, naming the workspace it starts in", async () => {
    act(() => { openWorkspaceSearch("", true); });
    act(() => render(h(Palette, {}), root));
    await flush();
    await type("notes");
    await select("Bring back this layout: Browser, Notes");
    expect(root.querySelector(".rcl-hint")?.textContent).toContain("starting with only Design");
  });

  it("opens with the workspace in front as a sure clue, listing only its layouts, and restores only on a pick", async () => {
    await openScopedForm();
    expect(root.querySelector(".rcl")).not.toBeNull();
    expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
    expect(chip("rcl-ws", "Design").getAttribute("aria-pressed")).toBe("true");
    expect(chip("rcl-ws", "Design").dataset.level).toBe("sure");
    expect(chip("rcl-sure", "Workspace Design").getAttribute("aria-pressed")).toBe("true");
    expect(results()).toEqual(["Browser, Notes"]);
    expect(count()).toContain("Only layouts from Design.");
    // "notes" typed in the search is a maybe clue too.
    expect(root.querySelector(".rcl .why")?.textContent).toBe("Sure: in Design. Maybe, fits: Notes.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);

    await act(async () => { must(root.querySelector<HTMLElement>(".rcl .rcl-opt"), "result").click(); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
  });

  it("made a maybe, looks in every workspace, this one first; removed, lists them all", async () => {
    await openScopedForm();
    await act(async () => { chip("rcl-sure", "Workspace Design").click(); });
    expect(results()).toEqual(["Browser, Notes", "Terminal, Notes", "Terminal, Files"]);
    expect([...root.querySelectorAll(".rcl .why")].map((w) => w.textContent)[1]).toBe("Maybe, fits: Notes. Maybe, missed: in Home, not Design.");
    await act(async () => { chip("rcl-ws", "Design").click(); });
    expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
    expect(root.querySelector('[data-group="rcl-ws"] [aria-pressed="true"]')).toBeNull();
    expect(results()).toHaveLength(3);
  });

  it("when nothing in this workspace fits, offers to loosen the workspace, with Put it back", async () => {
    await openScopedForm();
    await act(async () => { chip("rcl-apps", "Terminal").click(); });
    await act(async () => { chip("rcl-sure", "Terminal").click(); });
    expect(results()).toEqual([]);
    expect(root.querySelector(".rcl-empty")?.textContent).toContain("Nothing left. Loosen “workspace Design”?");
    await act(async () => { button("Make it a maybe").click(); });
    expect(results()).toEqual(["Terminal, Notes", "Terminal, Files"]);
    expect(count()).toContain("Made “workspace Design” a maybe.");
    await act(async () => { button("Put it back").click(); });
    expect(results()).toEqual([]);
    // Nothing was restored by any of it.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.files"]);
  });
});

describe("the workspace chips in the ordinary clue form", () => {
  it("are offered with none picked, so every workspace is read, and picking one narrows to it", async () => {
    act(() => render(h(Palette, {}), root));
    await flush();
    await type("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    expect(chipNames("rcl-ws")).toEqual(["Design", "Home"]);
    expect(results()).toHaveLength(3);
    await act(async () => { chip("rcl-ws", "Home").click(); });
    expect(chip("rcl-ws", "Home").dataset.level).toBe("maybe");
    expect(results()).toEqual(["Terminal, Notes", "Terminal, Files", "Browser, Notes"]);
    await act(async () => { chip("rcl-sure", "Workspace Home").click(); });
    expect(results()).toEqual(["Terminal, Notes", "Terminal, Files"]);
  });
});
