// @vitest-environment happy-dom
// The home page with every lab of Settings › Labs › Start page and history on, and Seasons: each thing is said once. The season
// that is on is in the day's list and not in a line above it too; a pane left with a note, or a tab offered as the next thing, is
// not in "Pick up where you left off" as well, and is back there once nothing above it names it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { emptyCairn, type Stone } from "../state/cairn";
import { cairnState, resetCairnForTest } from "../state/cairnStore";
import { gravityWeights } from "../state/gravity";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { LABS, labAcrossDay, labCairn, labDeskHour, labFork, labGravity, labKeptOnHome, labMise, labNextThing, labRecall, labSeasons, labTape } from "../state/labs";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, miseEvents } from "../state/miseStore";
import { __resetNextForTests, nextEvents } from "../state/nextThingStore";
import { __resetRoomsForTests } from "../state/roomsStore";
import { emptySeasons, makeSeason } from "../state/seasons";
import { __resetSeasonsForTests, seasonsState } from "../state/seasonsStore";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { now } from "../state/sidebar";
import { apps, layout, recents, toasts, winW } from "../state/store";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const HISTORY = { recall: labRecall, cairn: labCairn, mise: labMise, tape: labTape, nextthing: labNextThing, deskhour: labDeskHour, fork: labFork, acrossday: labAcrossDay, keptonhome: labKeptOnHome };
const MIN = 60_000;
// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const row = (appId: string, id: string, title: string, ago: number): SbEntry => ({ appId, id, kind: "item", title, lastActiveAt: NOW - ago * MIN });
const stone = (state: "draft" | "kept"): Stone => ({ id: "st1", paneId: "gone", appId: NOTES_APP, viewId: "main", app: "Notes", title: "Launch plan", kind: "edit", where: {}, about: "Finish it", state, how: "closed", createdAt: NOW - 60 * MIN, ...(state === "kept" ? { keptAt: NOW - 50 * MIN } : {}) });
const review = { id: "ev1", title: "Design review", start: NOW + 12 * MIN };

let root: HTMLElement;
const times = (words: string) => (root.querySelector(".slot-empty")?.textContent ?? "").split(words).length - 1;
const titles = (section: string) => [...root.querySelectorAll(`[data-home=${section}] .home-row-title`)].map((e) => e.textContent);
const show = () => act(() => render(h(Panes, {}), root));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetNextForTests(); __resetMiseForTests(); __resetRoomsForTests(""); __resetSeasonsForTests();
  now.value = NOW; toasts.value = []; winW.value = 1600; layoutMode.value = "shell";
  apps.value = [app(SCHEDULE_APP, "Schedule"), app(NOTES_APP, "Notes"), app(EDITOR, "Editor")];
  layout.value = emptyLayout();
  for (const lab of Object.values(HISTORY)) lab.value = true;
  labSeasons.value = true;
  seasonsState.value = { ...emptySeasons(), seasons: [makeSeason({ id: "s_work", name: "Deep work", workspace: "", slots: [{ days: [3], from: 540, to: 1080 }] })], on: { id: "s_work", how: "schedule", at: NOW - 40 * MIN } };
  sb.entries.value = [row(NOTES_APP, "n1", "Launch plan", 60), row(EDITOR, "f1", "readme.md", 70)];
  recents.value = [{ appId: NOTES_APP, viewId: "main" }];
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  for (const lab of [...Object.values(HISTORY), labSeasons, labGravity]) lab.value = false;
  __resetNextForTests(); __resetMiseForTests(); __resetRoomsForTests(""); __resetSeasonsForTests(); resetCairnForTest(emptyCairn());
  gravityWeights.value = {}; sb.entries.value = []; recents.value = []; apps.value = []; toasts.value = [];
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it("covers every lab that Settings lists under Start page and history", () => {
  expect(LABS.filter((l) => l.place === "history").map((l) => l.id).sort()).toEqual(Object.keys(HISTORY).sort());
});

it("the season that is on is said once: in the day's list, or in the quiet line without it", () => {
  show();
  expect(titles("today")).toEqual(["Deep work"]);
  expect(times("Deep work")).toBe(1);
  act(() => { labDeskHour.value = false; });
  expect(root.querySelector(".season-line")?.textContent).toMatch(/^Deep work is on\./);
});

it("a pane left with a note is one suggestion or one row, never a row to pick up as well", () => {
  cairnState.value = { ...emptyCairn(), stones: [stone("kept")] };
  show();
  expect(root.querySelector(".next-thing-title")?.textContent).toBe("Continue Launch plan");
  expect(titles("today")).toEqual(["Deep work"]);
  expect(titles("recent")).toEqual(["readme.md"]);

  act(() => { miseEvents.value = [review]; nextEvents.value = [review]; });
  expect(root.querySelector(".mise-title")?.textContent).toBe("Get panes ready for Design review");
  expect(titles("today")).toEqual(["Launch plan", "Deep work"]);
  expect(titles("recent")).toEqual(["readme.md"]);

  act(() => { labDeskHour.value = false; }); // nothing above names it now
  expect(titles("recent")).toEqual(["Launch plan", "readme.md"]);
});

it("a tab offered as the next thing is not a row to pick up as well", () => {
  const tab: SbEntry = { ...row(EDITOR, "f1", "readme.md", 70), kind: "tab" };
  sb.entries.value = [row(NOTES_APP, "n1", "Launch plan", 60), tab];
  labGravity.value = true;
  gravityWeights.value = { [keyOf(tab)]: { w: 8, at: NOW - 2 * 60 * MIN } };
  show();
  expect(root.querySelector(".next-thing-title")?.textContent).toBe("Go back to readme.md");
  expect(titles("recent")).toEqual(["Launch plan"]);
  act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Not now")?.click(); });
  expect(titles("recent")).toEqual(["Launch plan", "readme.md"]);
});
