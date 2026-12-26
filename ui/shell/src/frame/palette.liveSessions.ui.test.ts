// @vitest-environment happy-dom
// Creative's sessions in the launcher (state/liveSessions.ts): found among the sidebar's rows while Creative is closed, in the
// window and in the floating launcher, and opened as an invite link opens them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, focusedId, layout, paletteOpen, paletteScoped, titles, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { OPENED_OFF_KEY, openedList, openedOn } from "../state/openedLately";
import { paletteSession } from "../state/desktopBridge";
import { seedSidebar } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { viewSaid } from "../state/viewRows";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const CREATIVE = "dev.mini.creative";
const invoke = vi.fn(async (_: InvokeRequest) => ({ status: "ok", invocation: "i", output: { notes: [{ id: "n1", title: "Retro notes" }] } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const actions = async () => [{ id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search notes", sideEffect: "none", input: { type: "object", properties: {} } }];
  const get = (path: string) => (path.startsWith("/api/v1/sidebar") ? host() : new Promise(() => {}));
  return { ...m, req: (_: string, path: string) => get(path), api: { ...m.api, actions, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
const sent = vi.hoisted(() => vi.fn());
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<object>()), dispatchPalettePayload: sent }));

const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const session = (id: string, title: string, more: Partial<SbEntry> = {}): SbEntry => ({ appId: CREATIVE, id, kind: "item", title, subtitle: "Brainstorm", lastActiveAt: Date.now() - 1000, ...more });
/** What the host's list of rows says now. */
let rows: SbEntry[] = [];
let host = async (): Promise<unknown> => ({ entries: structuredClone(rows) });

let root: HTMLElement;
const options = () => [...root.querySelectorAll<HTMLElement>('[id="pal-list"] [role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const group = (name: string) => [...root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open(query = "", standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  if (!query) return;
  const field = must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
  field.value = query;
  await act(async () => { field.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(260);
}
const shut = () => act(() => render(null, root));
const press = async (text: string) => { await act(async () => { must(option(text), text).click(); }); await flush(20); };
const shown = () => layout.value.items.map((i) => [i.appId, i.params]);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); openedOn.value = true; openedList.value = [];
  apps.value = [app(CREATIVE, "Creative"), app("dev.mini.notes", "Notes")];
  contexts.value = { local: [{ id: "ws-a", name: "A" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  rows = [session("s1", "Retro sprint", { time: { start: Date.now() - 60_000, end: Date.now() + 11.5 * 60_000 } }), session("s2", "Retro secret", { private: true }), session("s3", "Roadmap", { subtitle: "Review" })];
  host = async () => ({ entries: structuredClone(rows) });
  seedSidebar({ entries: structuredClone(rows) }, "ws-a");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  shut(); root.remove(); paletteOpen.value = false; paletteScoped.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; toasts.value = []; titles.value = {};
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Creative's sessions in the launcher", () => {
  it("are listed under their own heading, say when they are, and open at that session", async () => {
    await open("retro");
    const g = must(group("Creative sessions"), "the group");
    expect(g.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(g.textContent).toContain("On now · 12 min left · Brainstorm");
    expect(root.textContent).not.toContain("Retro secret");
    await press("Retro sprint");
    expect(shown()).toEqual([[CREATIVE, { session: "s1" }]]);
  });
  it("are found by what they decided, which is listed beside them with no app asked", async () => {
    rows = [session("s1", "Launch", { about: { line: "2 decided", points: ["Go with the blue theme", "Ship on Friday"] } })];
    seedSidebar({ entries: structuredClone(rows) }, "ws-a");
    await open("blue");
    const o = must(option("Launch"), "the row");
    expect(o.textContent).toContain("Go with the blue theme · Brainstorm");
    await act(async () => { o.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await flush(20);
    const p = must(root.querySelector<HTMLElement>(".pal-peek"), "the detail");
    expect(p.firstElementChild?.textContent).toContain("2 decided");
    expect([...p.querySelectorAll("li")].map((l) => l.querySelector(".pal-peek-words")?.textContent)).toEqual(["Go with the blue theme", "Ship on Friday"]);
    expect(p.querySelector("mark")?.textContent).toBe("blue");
    expect(invoke.mock.calls.every(([r]) => r.action === "notes.search.v1")).toBe(true);
    await press("Launch");
    expect(shown()).toEqual([[CREATIVE, { session: "s1" }]]);
  });
  it("say in the row's actions that a session that is on is joined", async () => {
    await open("retro sprint");
    const field = must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })); });
    await flush(20);
    expect(root.textContent).toContain("Join the session");
  });
  it("say so when one is gone by the time it is pressed", async () => {
    await open("retro");
    rows = [];
    await press("Retro sprint");
    expect(shown()).toEqual([]);
    expect(toasts.value.at(-1)?.text).toBe('The session "Retro sprint" is no longer in the list of sessions.');
  });
  it("are not found while Creative is off, or in another workspace", async () => {
    apps.value = [app(CREATIVE, "Creative", false), app("dev.mini.notes", "Notes")];
    localStorage.setItem(OPENED_OFF_KEY, "1"); // "Pick up again" reads the rows for itself.
    const read = vi.fn(host);
    host = read;
    await open("retro");
    expect(read).not.toHaveBeenCalled();
    expect(option("Retro notes")).toBeDefined();
    expect(group("Creative sessions")).toBeUndefined();
    shut();
    apps.value = [app(CREATIVE, "Creative")];
    host = () => new Promise(() => {});
    contexts.value = { local: [{ id: "ws-b", name: "B" }], accounts: [], active: { workspace: "ws-b" } } as never;
    await open("retro");
    expect(group("Creative sessions")).toBeUndefined();
  });
  it("are the only thing looked for after “in sessions” or “in creative”", async () => {
    for (const word of ["sessions", "creative"]) {
      await open(`in ${word} r`); await flush(260);
      expect(root.querySelector("#pal-place")?.textContent).toBe("Only in Creative sessions");
      shut();
      await open(`in ${word} review`);
      expect(options().map((o) => o.querySelector(".a")?.textContent)).toEqual(["Roadmap"]);
      shut();
    }
    expect(invoke).not.toHaveBeenCalled();
  });
  it("are found by a sentence, and listed once when one is open already", async () => {
    await open("find retro session");
    expect(options().filter((o) => o.textContent?.includes("Retro sprint"))).toHaveLength(1);
    shut();
    rows = [{ ...session("s1", "Retro sprint"), state: { active: true } }];
    seedSidebar({ entries: structuredClone(rows) }, "ws-a");
    layout.value = { mode: 2, items: [{ id: "v1", appId: CREATIVE, viewId: "main", slot: "pane", params: { session: "s1" } }, { id: "v2", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] } as never;
    titles.value = { v1: { title: "Retro sprint" } } as never;
    viewSaid("v1", "s1"); focusedId.value = "v2";
    await open("go to retro sprint");
    expect(options().filter((o) => o.textContent?.includes("Retro sprint")).map((o) => o.closest('[role="group"]')?.getAttribute("aria-label"))).toEqual(["Open now"]);
  });
  it("are found by when, open the same way, and not while Creative is off", async () => {
    rows = [session("s5", "Offsite", { time: { start: Date.now() + 86_400_000, end: Date.now() + 90_000_000 } }), session("s6", "Hidden", { private: true, time: { start: Date.now() + 86_400_000, end: Date.now() + 90_000_000 } })];
    seedSidebar({ entries: structuredClone(rows) }, "ws-a");
    await open("sessions tomorrow");
    expect(group("Sessions tomorrow")?.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(invoke.mock.calls.some(([r]) => r.action.startsWith("creative"))).toBe(false);
    await press("Offsite");
    expect(shown()).toEqual([[CREATIVE, { session: "s5" }]]);
    shut();
    apps.value = [app(CREATIVE, "Creative", false), app("dev.mini.notes", "Notes")];
    await open("sessions tomorrow");
    expect(group("Sessions tomorrow")).toBeUndefined();
  });
  it("come back under Pick up again", async () => {
    await open("retro"); await press("Retro sprint"); shut();
    layout.value = { mode: 1, items: [] };
    await open();
    expect(group("Pick up again")?.textContent).toContain("Retro sprint");
    await press("Retro sprint");
    expect(shown()).toEqual([[CREATIVE, { session: "s1" }]]);
  });
});

describe("in the floating launcher, which has no sidebar and hears no changes", () => {
  beforeEach(() => { contexts.value = null; });
  it("reads the rows as it is shown, finds what came too late for the first search, and hands the session to the window", async () => {
    let answer = () => {};
    host = () => new Promise((r) => { answer = () => r({ entries: structuredClone(rows) }); });
    await open("retro", true);
    expect(group("Creative sessions")).toBeUndefined();
    answer(); await flush(20); await flush(260);
    expect(group("Creative sessions")?.textContent).toContain("Retro sprint");
    host = async () => ({ entries: structuredClone(rows) });
    await press("Retro sprint");
    expect(sent).toHaveBeenCalledWith({ kind: "view", appId: CREATIVE, params: { session: "s1" } });
  });
  it("finds them by when too, once the rows are read", async () => {
    rows = [session("s7", "Offsite", { time: { start: Date.now() + 86_400_000, end: Date.now() + 90_000_000 } })];
    let answer = () => {};
    host = () => new Promise((r) => { answer = () => r({ entries: structuredClone(rows) }); });
    await open("sessions tomorrow", true);
    expect(option("Offsite")).toBeUndefined();
    answer(); await flush(20); await flush(260);
    expect(group("Sessions tomorrow")?.textContent).toContain("Offsite");
    host = async () => ({ entries: structuredClone(rows) });
    await press("Offsite");
    expect(sent).toHaveBeenCalledWith({ kind: "view", appId: CREATIVE, params: { session: "s7" } });
  });
  it("finds what was added since it was last shown", async () => {
    await open("offsite", true);
    expect(group("Creative sessions")).toBeUndefined();
    rows = [...rows, session("s4", "Offsite ideas")];
    act(() => { paletteSession.value = { shown: true, locked: false, seq: 9 }; });
    await flush();
    await open("offsite", true);
    expect(option("Offsite ideas")).toBeDefined();
  });
  it("reads and shows nothing while Mini is locked", async () => {
    const read = vi.fn(async () => ({ entries: structuredClone(rows) }));
    host = read;
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("retro", true);
    expect(read).not.toHaveBeenCalled();
    expect(group("Creative sessions")).toBeUndefined();
  });
});
