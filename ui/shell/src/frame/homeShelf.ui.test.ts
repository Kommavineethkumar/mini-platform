// @vitest-environment happy-dom
// "Team shelf" on the home page: the first things on it, each opening in one press, from the first paint once this computer has seen
// them; no thing twice on the page; and nothing when it is empty, in a personal workspace or while titles are held back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { SbEntry } from "../state/sidebarModel";
import { presenting } from "../state/audience";
import { shelfShown } from "../state/homeTeam";
import { resetHomeTeamForTests } from "../state/homeTeamStore";
import { activeTeamScope, loadIndex, resetDiscussionsForTests } from "../state/itemDiscussions";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { now } from "../state/sidebar";
import { apps, contexts, layout, pendingRequests, recents, winW } from "../state/store";
import { loadShelf, resetShelfForTests, shelfSheet } from "../state/teamShelf";
import { must } from "../testSupport";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
const rooms = vi.hoisted(() => ({ shelf: [] as object[], items: [] as object[] }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<Record<string, unknown>>()), readCoreRoom: vi.fn(async (_s: unknown, room: "shelf" | "items") => ({ head: 50, entries: rooms[room], gone: [], whole: true })) }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 9, 0).getTime(), NOTES = "dev.mini.notes";
let at = 0;
const kept = (key: string, title: string, over: { app?: string; note?: string; by?: string } = {}) => {
  const app = over.app ?? NOTES;
  return { id: discussionEntryId(app, key), seq: ++at, by: "priya", at: 1, value: { v: 1, app, view: "main", key, title, by: over.by ?? "priya", byName: "Priya", at: NOW, pos: at, ...(over.note ? { note: over.note } : {}) } };
};
const talk = (key: string, title: string) => ({ id: discussionEntryId(NOTES, key), seq: 1, by: "priya", at: 1, value: { v: 1, app: NOTES, view: "main", key, title, conversation: `c-${key}`, count: 2, lastSeq: 2, lastAt: NOW - 60_000, lastBy: "priya", lastByName: "Priya" } });
const item = (id: string, title: string, loading = false): SbEntry => ({ appId: NOTES, id, kind: "item", title, lastActiveAt: NOW - 60_000, state: { loading } });
const team = (role = "member") => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "mine", name: "Mine" }], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;

let root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const section = () => root.querySelector<HTMLElement>('[data-home="shelf"]');
const rows = (name = "shelf") => [...root.querySelectorAll<HTMLButtonElement>(`[data-home=${name}] .home-row`)];
const titles = (name?: string) => rows(name).map((r) => r.querySelector(".home-row-title")?.textContent);
const see = () => section()?.querySelector<HTMLButtonElement>(".home-sec-head .btn");
const keep = async (...e: ReturnType<typeof kept>[]) => { rooms.shelf = e; resetShelfForTests(); await act(async () => { await loadShelf(must(activeTeamScope.peek())); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW; at = 0;
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [{ id: NOTES, enabled: true, scope: { kind: "local" }, manifest: { id: NOTES, name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } }] as never;
  sb.entries.value = []; pendingRequests.value = []; recents.value = []; rooms.shelf = []; rooms.items = [];
  contexts.value = team();
  localStorage.clear(); resetHomeTeamForTests(); resetDiscussionsForTests(); resetShelfForTests();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); presenting.value = false; apps.value = []; contexts.value = null;
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("shows the first three in the shelf's order, with why each is there, and the way to the rest", async () => {
  await keep(kept("plan", "Launch plan", { note: "For Friday" }), kept("own", "Budget", { by: "me" }), kept("c", "Spec"), kept("d", "Fourth"));
  show();
  expect(section()?.querySelector("h3")?.textContent).toBe("Team shelf");
  expect(rows().map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".home-row-sub")?.textContent]))
    .toEqual([["Launch plan", "For Friday"], ["Budget", "Notes, kept by you"], ["Spec", "Notes, kept by Priya"]]);
  expect(see()?.textContent).toBe("See the shelf");
  act(() => must(see()).click());
  expect(shelfSheet.value?.workspaceId).toBe("acc/ws");
});

it("opens a thing in one press, by its key alone, and has no button when everything is in sight", async () => {
  await keep(kept("plan", "Launch plan"));
  show();
  expect(see()).toBeNull();
  act(() => rows()[0]?.click());
  expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[NOTES, { sharedItem: "plan" }]]);
});

it("draws nothing for an empty shelf, in a personal workspace, or while presenting", async () => {
  await keep(); show();
  expect(section()).toBeNull();
  await keep(kept("plan", "Launch plan"));
  expect(titles()).toEqual(["Launch plan"]);
  act(() => { presenting.value = true; });
  expect(root.textContent).not.toContain("Launch plan");
  act(() => { presenting.value = false; contexts.value = { ...(team() as object), active: { workspace: "mine" } } as never; });
  expect(section()).toBeNull();
});

it("a thing the page has already is not on the shelf here, and what the shelf shows is not in Pick up", async () => {
  sb.entries.value = [item("run", "Report", true), item("plan", "Launch plan"), item("rest", "Something else")];
  rooms.items = [talk("spec", "Spec")];
  await act(async () => { await loadIndex(must(activeTeamScope.peek())); });
  await keep(kept("run", "Report"), kept("spec", "Spec"), kept("plan", "Launch plan"));
  show();
  expect([titles("now"), titles("team"), titles(), titles("recent")]).toEqual([["Report"], ["Spec"], ["Launch plan"], ["Something else"]]);
  expect(see()).not.toBeNull();
});

it("is there from the first paint when this computer has seen the shelf, before anything is read", async () => {
  await keep(kept("plan", "Launch plan"));
  resetShelfForTests();
  show();
  expect(titles()).toEqual(["Launch plan"]);
});

it("a viewer opens things from it like anyone else, and finds nothing to change", async () => {
  contexts.value = team("viewer");
  await keep(kept("plan", "Launch plan"));
  show();
  expect(titles()).toEqual(["Launch plan"]);
  expect(section()?.querySelectorAll(".home-list button")).toHaveLength(1);
});

it("leaves out what cannot be opened here, and still leads to the sheet that says why", () => {
  const r = (id: string, blocked?: string) => ({ id, ...(blocked ? { blocked } : {}) });
  expect(shelfShown([r("a", "Its app is not installed here."), r("b"), r("c")], (x) => x.id === "c")).toEqual({ rows: [r("b")], more: true });
  expect(shelfShown([r("b")], () => false)).toEqual({ rows: [r("b")], more: false });
  expect(shelfShown([], () => false)).toEqual({ rows: [], more: false });
});
