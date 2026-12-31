// @vitest-environment happy-dom
// "Arrange Home": opened from the page, a section's menu and the command bar; a part is hidden, shown and moved with the page following;
// Undo and "Put back as it was"; the cover; the apps; another window's change; and nothing of it on a page nobody arranged.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { api } from "../api/client";
import { politeText } from "../state/announce";
import { presenting } from "../state/audience";
import { arrangingHome, loadHomeArrange } from "../state/homeArrangeStore";
import { DEFAULT_ORDER } from "../state/homeParts";
import { layoutMode } from "../state/layoutModeModel";
import { emptyLayout } from "../state/layout";
import type { SbEntry } from "../state/sidebarModel";
import { now } from "../state/sidebar";
import { apps, contexts, eventTaps, layout, pendingRequests, recents, toasts, winW } from "../state/store";
import { must } from "../testSupport";
import { searchSettings } from "../pages/settings/search";
import { paletteCommands, runCommand } from "./commands";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = Date.now(), AGENT = "dev.mini.agent", NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const tree = (workspace: string) => ({ active: { workspace }, local: [{ id: "local:me", name: "Personal" }, { id: "local:two", name: "Studio" }], accounts: [] }) as unknown as ContextsTree;
let root: HTMLElement, stored: Record<string, unknown>;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const sections = () => [...root.querySelectorAll<HTMLElement>("[data-home]")].map((s) => s.dataset.home);
const press = async (el: Element | null | undefined) => { act(() => { (must(el, "control") as HTMLElement).click(); }); await settle(); };
const byLabel = (label: string) => must(document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`), label);
const named = (text: string, sel = "button") => must([...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.textContent?.trim() === text), text);
const panel = () => root.querySelector<HTMLElement>(".harr");
const listed = () => [...root.querySelectorAll<HTMLElement>(".harr-list [data-flip-key]")].map((el) => el.dataset.flipKey);
const key = async (el: Element, k: string, x: KeyboardEventInit = {}) => { act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...x })); }); await settle(); };
const mine = () => (stored["home.arrange"] as Record<string, Record<string, unknown>> | undefined)?.["local:me"];
const open = () => press(byLabel("Arrange Home"));

beforeEach(async () => {
  localStorage.clear();
  stored = {};
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => stored);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { stored = JSON.parse(JSON.stringify({ ...stored, ...s }), (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)); return {} as never; }); // the host gives fields back sorted
  now.value = NOW; winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout(); pendingRequests.value = []; recents.value = []; toasts.value = [];
  apps.value = [app(AGENT, "Agent"), app(NOTES, "Notes"), app("dev.mini.board", "Board")];
  contexts.value = tree("local:me");
  sb.entries.value = [{ appId: AGENT, id: "run:1", kind: "run", title: "Working…", subtitle: "Sort the photos", lastActiveAt: NOW, state: { agent: true, loading: true } } as SbEntry, { appId: NOTES, id: "n1", kind: "item", title: "Launch plan", lastActiveAt: NOW - 60_000 } as SbEntry];
  await loadHomeArrange();
  root = document.body.appendChild(document.createElement("div"));
  act(() => render(h(Panes, {}), root));
});
afterEach(async () => { await settle(); act(() => render(null, root)); root.remove(); presenting.value = false; arrangingHome.value = null; apps.value = []; contexts.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("a page nobody arranged is as it was, with one quiet button, and saves nothing", async () => {
  expect(sections()).toEqual(["now", "recent", "apps"]);
  expect(panel()).toBeNull();
  expect(root.querySelector(".home-covered")).toBeNull();
  await open();
  expect(listed()).toEqual(["ideas", "next", "now", "recent", "apps"]);
  expect((named("Put back as it was") as HTMLButtonElement).disabled).toBe(true);
  await key(must(panel()), "Escape");
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(byLabel("Arrange Home"));
  expect(api.saveCoreSettings).not.toHaveBeenCalled();
});

it("hides and shows a part, moves it with the keyboard and the buttons, and goes back step by step", async () => {
  await open();
  await press(byLabel("Show Pick up where you left off"));
  expect(sections()).toEqual(["now", "apps"]);
  expect(mine()).toMatchObject({ v: 1, hidden: ["recent"] });
  await press(byLabel("Show Pick up where you left off"));
  expect(sections()).toEqual(["now", "recent", "apps"]);
  expect(mine()).toBeUndefined();

  const grip = byLabel("Move Apps");
  act(() => grip.focus());
  await key(grip, "ArrowUp", { altKey: true });
  expect(sections()).toEqual(["now", "apps", "recent"]);
  expect(document.activeElement).toBe(byLabel("Move Apps"));
  expect(politeText.value).toBe("Moved Apps, 4 of 5");
  await press(byLabel("Move Apps up"));
  expect(sections()).toEqual(["apps", "now", "recent"]);

  await key(must(panel()), "z", { ctrlKey: true });
  await press(named("Undo"));
  expect(sections()).toEqual(["now", "recent", "apps"]);
});

it("never hides what waits on the person, and says why", async () => {
  await open();
  expect(document.querySelector('[aria-label="Show Right now"]')).toBeNull();
  expect(must(root.querySelector('.harr-list [data-flip-key="now"]')).textContent).toContain("because it holds what waits for your answer");
});

it("a section's own menu moves it, hides it with an Undo, and opens the panel at it", async () => {
  const menu = () => press(byLabel("Arrange Pick up where you left off"));
  await menu();
  await press(named("Move up", "[role=menuitem]"));
  expect(sections()).toEqual(["recent", "now", "apps"]);
  await menu();
  await press(named("Hide from Home", "[role=menuitem]"));
  expect(sections()).toEqual(["now", "apps"]);
  act(() => { toasts.value.at(-1)?.onAction?.(); });
  await settle();
  expect(sections()).toEqual(["recent", "now", "apps"]);
  await menu();
  await press(named("Arrange Home…", "[role=menuitem]"));
  expect(document.activeElement).toBe(byLabel("Move Pick up where you left off"));
});

it("the Undo of a hidden part brings it back in the workspace it was hidden in, after going to another", async () => {
  await press(byLabel("Arrange Pick up where you left off"));
  await press(named("Hide from Home", "[role=menuitem]"));
  act(() => { contexts.value = tree("local:two"); });
  await settle();
  act(() => { toasts.value.at(-1)?.onAction?.(); });
  await settle();
  expect(stored["home.arrange"]).toEqual({});
  act(() => { contexts.value = tree("local:me"); });
  await settle();
  expect(sections()).toEqual(["now", "recent", "apps"]);
});

it("puts a cover on the head, and everything back as it was in one step that can be undone", async () => {
  act(() => { runCommand("home.arrange"); });
  await settle();
  expect(paletteCommands().find((c) => c.name === "home.arrange")?.title).toBe("Arrange Home");
  await press(named("Cover", "[role=tab]"));
  expect(root.querySelectorAll("[role=radio].harr-cover")).toHaveLength(9);
  await press(named("Hills", ".harr-cover"));
  await press(named("Tall", "[role=radio]"));
  const head = () => must(root.querySelector<HTMLElement>(".home-head"));
  expect([head().dataset.cover, head().dataset.coverSize]).toEqual(["hills", "tall"]);
  expect(head().querySelector("h2")?.textContent).toMatch(/^Good /);
  await press(named("Put back as it was"));
  expect(head().dataset.cover).toBeUndefined();
  expect(mine()).toBeUndefined();
  await press(named("Undo"));
  expect(head().dataset.cover).toBe("hills");
});

it("puts apps first, in the person's order", async () => {
  const tiles = () => [...root.querySelectorAll(".home-app-name")].map((x) => x.textContent);
  expect(tiles()).toEqual(["Agent", "Notes", "Board", "Library"]);
  await open();
  await press(named("Apps", "[role=tab]"));
  await press(named("Add an app"));
  await press(named("Board", "[role=menuitem]"));
  expect(tiles()).toEqual(["Board", "Agent", "Notes", "Library"]);
  const notes = must([...root.querySelectorAll<HTMLElement>(".home-app")].find((b) => b.textContent === "Notes"));
  act(() => { notes.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })); });
  await press(named("Put first", "[role=menuitem]"));
  expect(tiles()).toEqual(["Notes", "Board", "Agent", "Library"]);
  await key(must([...root.querySelectorAll<HTMLElement>(".home-app")].find((b) => b.textContent === "Notes")), "ArrowRight", { altKey: true });
  expect(mine()).toMatchObject({ apps: { first: ["dev.mini.board", NOTES] } });
});

it("is a page for each workspace, follows another window, and leaves a newer Mini's as it is", async () => {
  stored = { "home.arrange": { "local:me": { v: 1, hidden: ["recent"] }, "local:two": { v: 9, order: ["apps", ...DEFAULT_ORDER.filter((x) => x !== "apps")], glow: 1 } } };
  act(() => { for (const f of eventTaps) f({ type: "settings.changed", keys: ["home.arrange"] } as never); });
  await settle();
  expect(sections()).toEqual(["now", "apps"]);
  act(() => { contexts.value = tree("local:two"); });
  await settle();
  expect(sections()).toEqual(["apps", "now", "recent"]);
  await open();
  expect(panel()?.textContent).toContain("arranged in a newer Mini");
  expect((byLabel("Show Apps") as HTMLButtonElement).disabled).toBe(true);
  expect(api.saveCoreSettings).not.toHaveBeenCalled();
});

it("a save that fails puts the page back", async () => {
  vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("no"));
  await open();
  await press(byLabel("Show Apps"));
  await settle();
  expect(sections()).toEqual(["now", "recent", "apps"]);
});

it("Settings search finds it, by its name and by what a person would call it", () => {
  const sections = [{ value: "general", label: "General", icon: "gear" }];
  for (const words of ["arrange home", "home cover", "hide sections"]) expect(searchSettings(sections, words)[0], words).toMatchObject({ value: "general", row: "arrange-home" });
});

it("in a short window the panel stands beside the page or takes most of the height, so its list is more than one row", () => {
  const css = readFileSync("src/frame/homeArrange.css", "utf8"), short = css.slice(css.indexOf("@media (max-height: 560px)"));
  // After the rule for a narrow pane, which gives the panel about half the height.
  expect(css.indexOf("@media (max-height: 560px)")).toBeGreaterThan(css.indexOf(".harr { inset: 46%"));
  expect(short).toMatch(/\(min-width: 560px\) and \(max-width: 720px\) \{\s*\.home-slot:has\(> \.harr\) > \.home \{ width: calc\(100% - var\(--harr-w\)\); height: 100%; \}/);
  expect(short).toMatch(/\.harr \{ inset-block-start: 18%; \}/);
});
