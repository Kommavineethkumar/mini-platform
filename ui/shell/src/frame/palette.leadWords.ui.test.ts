// @vitest-environment happy-dom
// A sentence that names something in Mini, in the palette: "open budget" lists the note called Budget above the ask, "go to
// library" the Library, a request stays with the agent, what is open still comes first, and a slip in a note's name is forgiven.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, titles } from "../state/store";
import { paletteSession } from "../state/desktopBridge";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "none") => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"), A("teamboard.tasks.list.v1", "dev.mini.teamboard", "Board", "List tasks"), A("notes.create.v1", "dev.mini.notes", "Notes", "Create a note", "local"), A("notes.find.v1", "dev.mini.notes", "Notes", "Find a calendar's notes")];
const NOTES = [{ id: "n1", title: "Budget", text: "Budget for the spring" }, { id: "n2", title: "Calendar", text: "Calendar of the year" }, { id: "n3", title: "Trip", text: "find me a good hotel in Paris" }];
const TASKS = [{ id: "t1", title: "Budget review", column: "To do" }];
const calls: { action: string; words: string }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: { query: string } }) => {
      calls.push({ action: r.action, words: r.input.query });
      const has = (x: { title: string; text?: string }) => r.input.query.toLowerCase().split(/\s+/).every((w) => `${x.title} ${x.text ?? ""}`.toLowerCase().includes(w));
      return { status: "ok", invocation: "i", output: r.action === "notes.search.v1" ? { notes: NOTES.filter(has) } : { tasks: TASKS.filter(has) } };
    } } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
const app = (id: string, name: string) => ({ id: `dev.mini.${id}`, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.querySelector(".a")?.textContent ?? "");
const line = () => root.querySelector(".pal-instead")?.textContent ?? null;
const missed = () => root.querySelector(".pal-nomatch")?.textContent ?? null;
async function search(text: string) {
  const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(260);
}
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  calls.length = 0; usageInfo.value = null; localStorage.clear();
  apps.value = [app("notes", "Notes"), app("teamboard", "Board"), app("schedule", "Schedule"), app("agent", "Agent"), app("terminal", "Terminal")] as never;
  layout.value = { mode: 1, items: [] }; paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Palette, {}), root));
  await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; titles.value = {}; vi.unstubAllGlobals(); });

describe("a sentence about something in Mini", () => {
  it("opens with the thing it names, and says nothing is missing", async () => {
    await search("open budget");
    expect(options()[0]).toBe("Budget");
    expect(options()).toContain("Budget review");
    expect(options().findIndex((t) => t.startsWith("Ask the agent"))).toBeGreaterThan(0);
    expect([missed(), line()]).toEqual([null, null]);
    await search("go to library");
    expect(options()[0]).toBe("Library");
    await search("launch terminal");
    expect(options()[0]).toBe("Terminal");
  });
  it("lists only the kind that was said", async () => {
    await search("find budget task");
    expect(options()[0]).toBe("Budget review");
    expect(options()).not.toContain("Budget");
    await search("find budget note");
    expect(options()[0]).toBe("Budget");
  });
  it("leaves a request with the agent", async () => {
    await search("find me a good hotel in Rome");
    expect(options().every((t) => /^(Ask the agent|Save as a note)/.test(t))).toBe(true);
    expect(calls.map((c) => c.words)).not.toContain("good hotel in Rome");
    await search("open zebra");
    expect(options().every((t) => /^(Ask the agent|Save as a note)/.test(t))).toBe(true);
  });
  it("goes to what is open before it opens it again", async () => {
    await act(async () => {
      layout.value = { mode: 2, items: [{ id: "b", appId: "dev.mini.teamboard", viewId: "main", slot: "pane" }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] as never };
      titles.value = { n: { title: "Budget", subtitle: "Notes" } }; focusedId.value = "b";
    });
    for (const q of ["open budget", "find the budget", "where is budget?", "go to budget note"]) {
      await search(q);
      expect(options()[0], q).toBe("Go to Budget · Notes");
      expect(options(), q).not.toContain("Budget");
    }
  });
  it("searches nothing while Mini is locked", async () => {
    await act(async () => { paletteSession.value = { shown: true, locked: true, seq: 2 }; });
    act(() => render(null, root)); act(() => render(h(Palette, { standalone: true }), root)); await flush();
    calls.length = 0;
    await search("open budget");
    expect(calls).toEqual([]);
    expect(options()).not.toContain("Budget");
  });
});

describe("a slip in a thing's name", () => {
  it("finds the note by the word that was meant, and says so once", async () => {
    await search("calender");
    expect(options()).toContain("Calendar");
    expect(line()).toBe("Showing results for calendar");
    await search("find calender note");
    expect(options()[0]).toBe("Calendar");
    expect(line()).toBe("Showing results for calendar");
  });
});
