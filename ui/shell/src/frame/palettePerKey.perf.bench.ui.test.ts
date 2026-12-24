// @vitest-environment happy-dom
// What one key costs in the launcher itself: the time from the key to the rows with 800 rows and 300 things in the apps, how
// often its lists are ranked for it, and how often each app is asked. `launcherMatch.perf.bench` times the ranking alone.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apps, layout, paletteOpen } from "../state/store";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const counts = vi.hoisted(() => ({ rank: 0, group: 0, draw: 0 }));
vi.mock("../state/rank", async (orig) => {
  const m = await orig<typeof import("../state/rank")>();
  return {
    ...m,
    rankItems: (...a: Parameters<typeof m.rankItems>) => { counts.rank++; return m.rankItems(...a); },
    groupByKind: (...a: Parameters<typeof m.groupByKind>) => { counts.group++; return m.groupByKind(...a); },
  };
});
// Drawn once for every render of the launcher.
vi.mock("./paletteFit", async (orig) => {
  const m = await orig<typeof import("./paletteFit")>();
  return { ...m, useScrollCue: (...a: Parameters<typeof m.useScrollCue>) => { counts.draw++; m.useScrollCue(...a); } };
});

const VERBS = ["Create", "Rename", "Archive", "Export", "Share", "Duplicate", "Start", "Schedule"], NOUNS = ["note", "budget", "report", "invoice", "meeting", "photo", "folder", "session", "recipe", "contact"];
const APPS = ["notes", "files", "teamboard", "browser", "agent", "recipes", "editor", "schedule", "reader", "terminal"];
const SEARCHES = ["notes.search.v1", "files.search.v1", "teamboard.tasks.list.v1", "browser.tabs.list.v1", "browser.bookmarks.list.v1", "browser.history.search.v1", "agent.conversations.list.v1", "recipes.list.v1", "editor.files.recent.v1", "agent.bots.list.v1"];
const act1 = (id: string, title: string, sideEffect = "none") => ({ id, appId: `dev.mini.${id.split(".")[0]}`, appName: id.split(".")[0], title, description: `${title} for the person who asked, from any app.`, sideEffect, input: { type: "object", properties: { text: { type: "string" } } } });
const ACTIONS = [
  ...SEARCHES.map((id) => act1(id, id.split(".").slice(0, 2).join(" "))),
  ...Array.from({ length: 640 }, (_, i) => act1(`${APPS[i % 10]}.${String(VERBS[i % 8]).toLowerCase()}.n${i}.v1`, `${VERBS[i % 8]} ${NOUNS[(i >> 3) % 10]} ${i}`, i % 3 ? "local" : "none")),
];
const thing = (i: number) => `${NOUNS[i % 10]} for ${["spring", "the launch", "Sam", "finance"][i % 4]} ${i}`;
const list = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const OUT: Record<string, unknown> = {
  "notes.search.v1": { notes: list(40, (i) => ({ id: `n${i}`, title: thing(i), text: `budget ${i}` })) },
  "files.search.v1": { results: list(40, (i) => ({ path: `plans/${thing(i)}.md`, kind: "file", match: "name" })) },
  "teamboard.tasks.list.v1": { tasks: list(40, (i) => ({ id: `T-${i}`, title: thing(i), column: "Doing" })) },
  "browser.tabs.list.v1": { tabs: list(40, (i) => ({ id: `t${i}`, title: thing(i), url: `https://example.com/${i}` })) },
  "browser.bookmarks.list.v1": { bookmarks: list(40, (i) => ({ id: `b${i}`, title: thing(i), url: `https://example.org/${i}` })) },
  "browser.history.search.v1": { entries: list(40, (i) => ({ title: thing(i), url: `https://example.net/${i}` })) },
  "agent.conversations.list.v1": { conversations: list(30, (i) => ({ id: `c${i}`, title: thing(i) })) },
  "recipes.list.v1": { recipes: list(30, (i) => ({ id: `r${i}`, title: thing(i) })) },
};
const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output: OUT[r.action] ?? {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string }) => invoke(r), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const wait = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const type = (text: string) => { const el = field(); el.value = text; act(() => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const arrow = (key: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const median = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1] ?? 0;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = APPS.map((a) => ({ id: `dev.mini.${a}`, enabled: true, scope: { kind: "local" }, manifest: { name: a.charAt(0).toUpperCase() + a.slice(1), category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: a, slots: ["pane"] }] } })) as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("answers a key with one pass over its rows, and asks each app once for the same words", async () => {
  act(() => render(h(Palette, {}), root));
  await wait(30);
  const times: number[] = [], moves: number[] = [];
  const words = ["budget", "create note", "open budget", "find invoice for sam", "share report"];
  for (const w of words) for (let i = 1; i <= w.length; i++) type(w.slice(0, i)); // Warm: the first keys also read every row once.
  counts.rank = counts.group = counts.draw = 0;
  for (let round = 0; round < 3; round++) for (const w of words) for (let i = 1; i <= w.length; i++) { const t = performance.now(); type(w.slice(0, i)); times.push(performance.now() - t); }
  const perKey = { rank: +(counts.rank / times.length).toFixed(2), group: +(counts.group / times.length).toFixed(2), draw: +(counts.draw / times.length).toFixed(2) };
  counts.rank = counts.group = counts.draw = 0;
  type("report");
  counts.rank = counts.group = counts.draw = 0;
  for (let i = 0; i < 20; i++) { const t = performance.now(); arrow(i < 10 ? "ArrowDown" : "ArrowUp"); moves.push(performance.now() - t); }
  const perMove = { rank: counts.rank / 20, group: counts.group / 20, draw: counts.draw / 20 };
  // The apps answer: what the whole search of one sentence costs, and how often each app is asked for it.
  type(""); await wait(250); invoke.mockClear(); counts.rank = counts.group = counts.draw = 0;
  type("open budget");
  await wait(400);
  const asked = new Map<string, number>();
  for (const [r] of invoke.mock.calls) { const k = JSON.stringify([r.action, r.input]); asked.set(k, (asked.get(k) ?? 0) + 1); }
  const found = { ...counts };
  console.log(JSON.stringify({ bench: "shell.palette_per_key", keys: times.length, msPerKey: +median(times).toFixed(2), msP95: +[...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)]?.toFixed(2), msPerMove: +median(moves).toFixed(2), perKey, perMove, sentence: { calls: invoke.mock.calls.length, twice: [...asked.values()].filter((n) => n > 1).length, ...found }, rows: root.querySelectorAll('[role="option"]').length }));
  if (process.env.SPEED_CALLS) console.log([...asked].map(([k, n]) => `${n} ${k}`).join("\n"));
  // Counts, not times, so a busy machine does not fail it. Moving the selection ranks nothing again.
  expect(perMove).toMatchObject({ rank: 0, group: 0 });
  // Mini's own rows and the computer's are two lists, and what a sentence is about a third.
  expect(perKey.rank).toBeLessThan(3);
  expect(Object.fromEntries([...asked].filter(([, n]) => n > 1))).toEqual({});
}, 60_000);
