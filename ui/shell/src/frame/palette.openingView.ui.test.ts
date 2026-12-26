// @vitest-environment happy-dom
// The command bar before anything is typed (palette/opening.ts), in the window and in the floating launcher: what was open last, what
// is still to come today and what is usual now, each part moved, kept at the top or hidden from its own menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, recents, toasts } from "../state/store";
import { answersOn, pastAnswers } from "../state/calcHistory";
import { paletteSession } from "../state/desktopBridge";
import { keptSearches, KEPT_KEY } from "../state/keptSearches";
import { nextUpOn } from "../state/nextUp";
import { openedList, openedOn } from "../state/openedLately";
import { DEFAULT_LAYOUT, habits, HABITS_KEY, leftOut, openingLayout, withHabit, type Habit } from "../state/openingView";
import { seedSidebar } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { forgetNextUp } from "./palette/useNextUp";

const NOW = new Date(2026, 11, 21, 9, 30).getTime(), HOUR = 3_600_000, NOTES = "dev.mini.notes";
const local = (t: number) => { const d = new Date(t), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const invoke = vi.fn(async (r: InvokeRequest) => ({ status: "ok", invocation: "i", output: r.action === "schedule.events.list.v1" ? { events: [["Lunch with Priya", 3], ["Budget review", 5]].map(([title, at]) => ({ id: String(title), title, start: local(NOW + Number(at) * HOUR), end: local(NOW + Number(at) * HOUR + HOUR / 2) })) } : r.action === "notes.search.v1" ? { notes: [{ id: "n9", title: "Budget 2027" }] } : {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const act = (id: string, appId: string, appName: string, title: string) => ({ id, appId, appName, title, sideEffect: "none", input: { type: "object", properties: {} } });
  return { ...m, req: (_: string, path: string) => (path.startsWith("/api/v1/sidebar") ? host() : new Promise(() => {})), api: { ...m.api, actions: async () => [act("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"), act("schedule.events.list.v1", "dev.mini.schedule", "Schedule", "List events")], coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
const sent = vi.hoisted(() => vi.fn());
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<object>()), dispatchPalettePayload: sent }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], launcher: id === NOTES ? { search: { action: "notes.search.v1" } } : undefined, actions: id === NOTES ? [{ id: "notes.search.v1", sideEffect: "none" }] : [] } }) as never;
const note = (id: string, title: string, at: number): SbEntry => ({ appId: NOTES, id, kind: "item", title, lastActiveAt: at });
const rows: SbEntry[] = [note("n1", "Offsite plan", NOW - 1000), note("n2", "Questions for Priya", NOW - 2000)];
const host = async (): Promise<unknown> => ({ entries: structuredClone(rows) });
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const groups = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')];
const names = () => groups().map((g) => g.getAttribute("aria-label")).filter((n) => ["Next", "Pick up again", "Later today", "Your searches", "Usual around now"].includes(n ?? ""));
const group = (name: string) => must(groups().find((g) => g.getAttribute("aria-label") === name), name);
const titles = (name: string) => [...group(name).querySelectorAll(".a")].map((n) => n.textContent);
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const type = async (text: string, wait = 260) => { field().value = text; await act(async () => { field().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(wait); };
const open = async (standalone = false) => { act(() => render(null, root)); act(() => render(h(Palette, { standalone }), root)); for (const ms of [30, 120, 120]) await flush(ms); };
const pick = async (part: string, title: string) => {
  await act(async () => { must(group(part).querySelector<HTMLElement>(".pal-sec-more")).click(); }); await flush(20);
  await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitem"]')].find((n) => n.textContent?.includes(title)), title).click(); }); await flush(60);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); forgetNextUp(); openedOn.value = true; openedList.value = []; nextUpOn.value = true; openingLayout.value = DEFAULT_LAYOUT; habits.value = []; leftOut.value = []; recents.value = []; pastAnswers.value = []; answersOn.value = true;
  apps.value = [app(NOTES, "Notes"), app("dev.mini.schedule", "Schedule")];
  contexts.value = { local: [{ id: "ws-a", name: "A" }], accounts: [], active: { workspace: "ws-a" } } as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; layout.value = { mode: 1, items: [] }; usageInfo.value = null; toasts.value = []; paletteOpen.value = true;
  let list: Habit[] = [];
  for (const d of [4, 3, 2]) list = withHabit(list, `app:dev.mini.schedule`, NOW - d * 7 * 24 * HOUR);
  localStorage.setItem(HABITS_KEY, JSON.stringify(list));
  localStorage.setItem(KEPT_KEY, JSON.stringify([{ id: "k1", ws: "ws-a", q: "budget", at: NOW, seen: [], name: "Money things" }]));
  seedSidebar({ entries: structuredClone(rows) }, "ws-a");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null; keptSearches.value = []; habits.value = [];
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

for (const standalone of [false, true]) describe(standalone ? "in the floating launcher" : "in the window", () => {
  it("lists what was open, what is still to come, kept searches and what is usual now", async () => {
    await open(standalone);
    expect([...names()].sort()).toEqual(["Later today", "Pick up again", "Usual around now", "Your searches"]);
    expect(titles("Pick up again")).toEqual(["Offsite plan", "Questions for Priya"]);
    expect(titles("Later today")).toEqual(["Lunch with Priya", "Budget review"]);
    expect(titles("Usual around now")).toEqual(["Schedule"]);
  });
  it("keeps a part at the top, moves and hides it, and opens the same way again", async () => {
    await open(standalone);
    await pick("Usual around now", "at the top");
    expect(names()[0]).toBe("Usual around now");
    await pick("Pick up again", "Hide");
    expect(names()).not.toContain("Pick up again");
    await open(standalone);
    expect(names()[0]).toBe("Usual around now");
    expect(names()).not.toContain("Pick up again");
  });
  it("still filters, runs a kept search and works things out", async () => {
    await open(standalone); await type("budget"); await flush(300);
    expect(root.querySelector(".pal-found, .pal-strip, [class*='found']")).not.toBeNull();
    await type("120 + 45");
    expect(root.querySelector(".pal-instant")).not.toBeNull();
    await type("");
    await act(async () => { must(group("Your searches").querySelector<HTMLElement>('[role="option"]')).click(); }); await flush(60);
    expect(field().value).toBe("budget");
  });
});
