// @vitest-environment happy-dom
// The home page (the first empty pane) in the shell: a new person sees the greeting, the question and the apps and no empty
// headings; a busy day adds what is going on and where to pick up, each row opening its own thing with one press; asking opens
// the Agent in this pane with the words sent; other empty panes keep to the apps; presenting takes every title off the page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../state/sidebarModel";
import { presenting } from "../state/audience";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { glanceManual } from "../state/glanceSafeStore";
import { labGlance } from "../state/labSignals";
import { NOW_SHOWN } from "../state/home";
import { HOME_IDEAS_KEY, homeIdeasOff } from "../state/homeIdeas";
import { homeRequests } from "../state/homeShown";
import { now } from "../state/sidebar";
import { apps, contexts, layout, pendingRequests, recents, reviewRequestId, winW } from "../state/store";
import { requestToasts } from "./Overlays";
import { Panes } from "./Panes";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, command: vi.fn(async () => undefined) }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sidebarCommand: sb.command }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 14, 0).getTime();
const AGENT = "dev.mini.agent", NOTES = "dev.mini.notes";
const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const run = (id: string, loading: boolean): SbEntry => ({ appId: AGENT, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Task ${id}`, lastActiveAt: NOW, state: { agent: true, loading } });
const note: SbEntry = { appId: NOTES, id: "n1", kind: "item", title: "Launch plan", lastActiveAt: NOW - 5 * 60_000 };
const request = { id: "q1", kind: "action", actor: { kind: "agent", runId: "x", appId: AGENT }, summary: "Delete the old checklist", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW - 60_000, expiresAt: NOW + 3_600_000, routedTo: "user" };

let root: HTMLElement;
const show = () => act(() => render(h(Panes, {}), root));
const sections = () => [...root.querySelectorAll<HTMLElement>("[data-home]")].map((s) => s.dataset.home);
const rows = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-home=${name}] .home-row`)];
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  now.value = NOW;
  winW.value = 1600; layoutMode.value = "shell";
  apps.value = [app(AGENT, "Agent", "agent"), app(NOTES, "Notes")];
  layout.value = emptyLayout();
  sb.entries.value = []; pendingRequests.value = []; recents.value = []; reviewRequestId.value = null; contexts.value = null;
  sb.command.mockClear();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); presenting.value = false; apps.value = []; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("first use: the greeting, the question and the apps, with no empty heading", () => {
  show();
  expect(root.querySelector("h2")?.textContent).toBe("Good afternoon");
  expect(sections()).toEqual(["apps"]);
  expect([...root.querySelectorAll(".home-app-name")].map((b) => b.textContent)).toEqual(["Agent", "Notes", "Library"]);
  expect(root.querySelector(".home-ask-input")?.getAttribute("aria-label")).toBe("Ask the Agent");
  expect(root.querySelector<HTMLButtonElement>(".home-ask-go")?.disabled).toBe(true);
});

it("offers a person who is new to the Agent three ideas: one asks, one to finish opens the Agent unsent, and × is for good", async () => {
  apps.value = [app(AGENT, "Agent"), app("dev.mini.schedule", "Schedule"), app("dev.mini.trips", "Trips"), app("dev.mini.spending", "Spending")];
  show();
  const ideas = () => [...root.querySelectorAll<HTMLButtonElement>(".home-idea")], press = (t: string) => act(async () => { ideas().find((b) => b.textContent === t)?.click(); await flush(); });
  expect(ideas()).toHaveLength(4);
  expect(ideas().at(-1)?.textContent).toBe("More ideas");
  await press("Plan my day");
  expect(layout.value.items).toEqual([expect.objectContaining({ appId: AGENT, params: expect.objectContaining({ source: "palette" }) })]);
  layout.value = emptyLayout(); show();
  await press("More ideas");
  expect(layout.value.items).toEqual([expect.objectContaining({ appId: AGENT, params: { ideas: true } })]);
  layout.value = emptyLayout(); show();
  act(() => { root.querySelector<HTMLButtonElement>(".home-ideas [aria-label=\"Don't show ideas here\"]")?.click(); });
  expect(ideas()).toHaveLength(0);
  expect(localStorage.getItem(HOME_IDEAS_KEY)).toBe("off");
  homeIdeasOff.value = false; localStorage.removeItem(HOME_IDEAS_KEY);
  // Three chats on, the person knows how to ask.
  sb.entries.value = [1, 2, 3].map((n) => ({ ...run(String(n), false), kind: "item" }) as SbEntry);
  show();
  expect(ideas()).toHaveLength(0);
});

it("without an Agent there is no question to ask it", () => {
  apps.value = [app(NOTES, "Notes")];
  show();
  expect(root.querySelector(".home-ask")).toBeNull();
});

it("greets by the account's name", () => {
  contexts.value = { local: [], active: null, accounts: [{ id: "a", user: { id: "u", name: "Ana Ruiz", email: "ana@fieldwork.test" }, orgs: [] }] } as never;
  show();
  expect(root.querySelector("h2")?.textContent).toBe("Good afternoon, Ana Ruiz");
});

it("asking opens the Agent in this pane, with the words sent as the command bar sends them", async () => {
  show();
  const input = root.querySelector<HTMLTextAreaElement>(".home-ask-input") as HTMLTextAreaElement;
  act(() => { input.value = "  Plan my week "; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector<HTMLButtonElement>(".home-ask-go")?.disabled).toBe(false);
  await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await flush(); });
  expect(layout.value.items).toEqual([expect.objectContaining({ appId: AGENT, params: { prompt: "Plan my week", source: "palette" } })]);
});

it("words typed and not asked wait while an app is open over the page, and are gone once asked", async () => {
  const input = () => root.querySelector<HTMLTextAreaElement>(".home-ask-input") as HTMLTextAreaElement;
  const leave = () => act(() => render(null, root));
  show();
  act(() => { input().value = "A letter to the bank"; input().dispatchEvent(new Event("input", { bubbles: true })); });
  leave(); show();
  expect(input().value).toBe("A letter to the bank");
  await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await flush(); });
  leave(); layout.value = emptyLayout(); show();
  expect(input().value).toBe("");
});

it("Enter asks, Shift+Enter starts a line, and an Enter that ends a composed word does neither", async () => {
  show();
  const input = root.querySelector<HTMLTextAreaElement>(".home-ask-input") as HTMLTextAreaElement;
  act(() => { input.value = "One\nTwo"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const press = async (init: KeyboardEventInit) => { const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }); await act(async () => { input.dispatchEvent(ev); await flush(); }); return ev.defaultPrevented; };
  expect(await press({ shiftKey: true })).toBe(false);
  expect(await press({ isComposing: true })).toBe(false);
  expect(layout.value.items).toEqual([]);
  expect(await press({})).toBe(true);
  expect(layout.value.items).toEqual([expect.objectContaining({ appId: AGENT, params: { prompt: "One\nTwo", source: "palette" } })]);
});

it("a busy day: requests open their card, runs and places open as their sidebar rows do", () => {
  sb.entries.value = [run("a", true), note];
  pendingRequests.value = [request as never];
  show();
  expect(sections()).toEqual(["now", "recent", "apps"]);
  const [ask, work] = rows("now");
  expect(ask?.textContent).toContain("Delete the old checklist");
  expect(ask?.querySelector(".home-state")?.textContent).toBe("Review");
  act(() => { ask?.click(); });
  expect(reviewRequestId.value).toBe("q1");
  expect(work?.textContent).toContain("Task a");
  expect(work?.querySelector(".home-state")?.textContent).toBe("Working");
  act(() => { work?.click(); });
  const [place] = rows("recent");
  expect(place?.querySelector(".home-row-sub")?.textContent).toBe("Notes · 5 min ago");
  act(() => { place?.click(); });
  expect(sb.command.mock.calls).toEqual([[expect.objectContaining({ id: "run:a" }), "activate"], [expect.objectContaining({ id: "n1" }), "activate"]]);
});

const CREATIVE = "dev.mini.creative";
const session = (id: string, start: number, end: number, over: Partial<SbEntry> = {}): SbEntry => ({
  appId: CREATIVE, id, kind: "item", title: id, subtitle: "Brainstorm", lastActiveAt: NOW - 3_600_000, time: { start: NOW + start * 60_000, end: NOW + end * 60_000 }, ...over,
});
const seen = () => rows("now").map((r) => [r.dataset.state, ...[".home-row-title", ".home-row-sub", ".home-state"].map((s) => r.querySelector(s)?.textContent)]);
/** The shared clock ticks (the sidebar's half minute); nothing else runs. */
const tick = (min: number) => act(() => { vi.setSystemTime(NOW + min * 60_000); now.value = Date.now(); });

it("a session that is on now or about to start is a row to join, once, with Creative closed", () => {
  apps.value = [app(AGENT, "Agent", "agent"), app(CREATIVE, "Creative")];
  sb.entries.value = [run("a", true), session("Copy review", 5, 65, { subtitle: "Review" }), session("Names", -18, 12), session("Private one", -1, 9, { private: true })];
  show();
  expect(seen()).toEqual([
    ["live", "Names", "Creative · Brainstorm · 12 min left", "Join"],
    ["soon", "Copy review", "Creative · Review", "In 5 min"],
    ["working", "Task a", "Agent", "Working"],
  ]);
  expect(rows("recent")).toEqual([]);
  expect(root.textContent).not.toContain("Private one");
  expect(root.querySelector(".home [role=status]")?.textContent).toBe("");
  act(() => { rows("now")[0]?.click(); });
  expect(sb.command.mock.calls).toEqual([[expect.objectContaining({ id: "Names" }), "activate"]]);
});

it("a session comes, counts down and goes with the clock, then is a place to go back to", () => {
  apps.value = [app(CREATIVE, "Creative")];
  sb.entries.value = [session("Names", 20, 50)];
  show();
  expect([seen(), rows("recent").length]).toEqual([[], 0]);
  tick(6);
  expect([seen().map((r) => r[3]), rows("recent").length]).toEqual([["In 14 min"], 0]);
  tick(20);
  expect(seen()).toEqual([["live", "Names", "Creative · Brainstorm · 30 min left", "Join"]]);
  tick(49);
  expect(seen()[0]?.[2]).toBe("Creative · Brainstorm · 1 min left");
  tick(50);
  expect([sections(), rows("recent").length]).toEqual([["recent", "apps"], 1]);
});

it("a session to go back to says what it came to, but not with someone beside", () => {
  apps.value = [app(CREATIVE, "Creative")];
  sb.entries.value = [session("Names", -300, -120, { lastActiveAt: NOW - 7 * 86_400_000, about: { line: "3 decided, 5 actions" } })];
  show();
  const line = () => rows("recent")[0]?.querySelector(".home-row-sub")?.textContent;
  expect(line()).toMatch(/^Creative · 3 decided, 5 actions · 2 hr? ago$/);
  act(() => { labGlance.value = true; glanceManual.value = "beside"; });
  expect(line()).toMatch(/^Creative · 2 hr? ago$/);
  act(() => { labGlance.value = false; glanceManual.value = "you"; });
});

it("a session open in the pane beside the page is not offered again", () => {
  apps.value = [app(CREATIVE, "Creative")];
  layout.value = { mode: 2, items: [{ id: "v1", appId: CREATIVE, viewId: "main", slot: "pane", col: 1 }] } as ShellLayout;
  sb.entries.value = [session("Names", -5, 12, { state: { active: true } }), session("Copy review", -5, 20)];
  show();
  expect(seen().map((r) => r[1])).toEqual(["Copy review"]);
  expect(rows("recent")).toEqual([]);
});

it("a very busy day shows the first few and offers the rest in place", () => {
  sb.entries.value = Array.from({ length: NOW_SHOWN + 2 }, (_, i) => run(`r${i}`, true));
  show();
  expect(rows("now")).toHaveLength(NOW_SHOWN);
  const more = root.querySelector<HTMLButtonElement>("[data-home=now] .btn");
  expect(more?.textContent).toBe("Show 2 more");
  act(() => { more?.click(); });
  expect(rows("now")).toHaveLength(NOW_SHOWN + 2);
  expect(more?.getAttribute("aria-expanded")).toBe("true");
});

it("only the first empty pane is the home page; an app opens in the pane it was pressed in", () => {
  layout.value = { mode: 2, items: [] } as ShellLayout;
  show();
  const [first, second] = [...root.querySelectorAll<HTMLElement>(".slot-empty")];
  expect(first?.querySelector("h2")).not.toBeNull();
  expect(second?.querySelector("h2, .home-ask, .home-row")).toBeNull();
  expect(second?.textContent).toContain("Open something here");
  act(() => { [...second?.querySelectorAll<HTMLButtonElement>(".home-app") ?? []].find((b) => b.textContent === "Notes")?.click(); });
  expect(layout.value.items).toEqual([expect.objectContaining({ appId: NOTES, slot: "pane", col: 1 })]);
});

it("presenting takes every title off the page", () => {
  sb.entries.value = [run("a", true), note, session("Names", -5, 12)];
  pendingRequests.value = [request as never];
  show();
  act(() => { presenting.value = true; });
  expect(sections()).toEqual(["apps"]);
  expect(root.textContent).not.toMatch(/Launch plan|Task a|checklist|Names/);
});

it("a request the page is showing has no toast on top of it; it gets one when the page goes", () => {
  pendingRequests.value = [request as never];
  show();
  expect([...homeRequests.value]).toEqual(["q1"]);
  expect(requestToasts(false, NOW)).toEqual([]);
  expect(root.querySelector(".home [role=status]")?.textContent).toBe("1 waiting on you");
  act(() => { presenting.value = true; });
  expect(homeRequests.value.size).toBe(0);
  act(() => { presenting.value = false; });
  act(() => render(null, root));
  expect(requestToasts(false, NOW)).toHaveLength(1);
});

it("a request of the chat on screen has no toast on top of its card; it gets one when another view takes its place", () => {
  const pane = (appId: string, viewId = "main"): ShellLayout => ({ ...emptyLayout(), items: [{ id: "p1", appId, viewId, slot: "pane", params: {} }] }) as never;
  const chat: SbEntry = { appId: AGENT, id: "conv_1", kind: "chat", title: "Set up Lisbon", state: { active: true }, lastActiveAt: NOW };
  pendingRequests.value = [request as never];
  sb.entries.value = [chat, { ...run("x", true), parentId: "conv_1" }];
  layout.value = pane(AGENT);
  expect(requestToasts(false, NOW)).toEqual([]);
  // Another chat is open in the same view.
  sb.entries.value = [{ ...chat, state: { active: false } }, { ...run("x", true), parentId: "conv_1" }];
  expect(requestToasts(false, NOW)).toHaveLength(1);
  sb.entries.value = [chat, { ...run("x", true), parentId: "conv_1" }];
  layout.value = pane(NOTES);
  expect(requestToasts(false, NOW)).toHaveLength(1);
  // The Agent's panel beside another app has the card too.
  const agent = apps.value[0];
  apps.value = [{ ...agent, manifest: { ...agent.manifest, views: [...agent.manifest.views, { id: "panel", title: "Agent", entry: "ui/index.html", slots: ["pane", "sidebar-panel"] }] } } as never, ...apps.value.slice(1)];
  layout.value = pane(AGENT, "panel");
  expect(requestToasts(false, NOW)).toEqual([]);
  // The page of a run has no card to answer.
  layout.value = pane(AGENT, "run");
  expect(requestToasts(false, NOW)).toHaveLength(1);
});

it("a row has the menu it has in the sidebar", () => {
  sb.entries.value = [{ ...note, actions: [{ id: "pin", label: "Pin note" }] }];
  show();
  act(() => { rows("recent")[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
  expect(document.body.textContent).toContain("Pin note");
});

it("Shift+F10 on a row opens that menu too", () => {
  sb.entries.value = [{ ...note, actions: [{ id: "pin", label: "Pin note" }] }];
  show();
  act(() => { rows("recent")[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
  expect(document.body.textContent).toContain("Pin note");
});

it("the arrow keys move between the question and what is under it", () => {
  sb.entries.value = [note];
  show();
  const input = root.querySelector<HTMLTextAreaElement>(".home-ask-input"), [first] = rows("recent");
  if (!input || !first) throw new Error("no page");
  const at = (el: Element, top: number) => vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 40));
  root.querySelectorAll(".home-app").forEach((el, i) => { at(el, 200 + i * 60); });
  at(input, 0); at(first, 100);
  const press = (key: string) => { const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); document.activeElement?.dispatchEvent(ev); return ev.defaultPrevented; };
  input.focus();
  expect(press("ArrowLeft")).toBe(false); // the caret's
  expect(press("ArrowDown")).toBe(true);
  expect(document.activeElement).toBe(first);
  expect(press("ArrowUp")).toBe(true);
  expect(document.activeElement).toBe(input);
  // With words in it the arrows are the caret's until it is at the end.
  act(() => { input.value = "One\nTwo"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  input.setSelectionRange(1, 1);
  expect(press("ArrowDown")).toBe(false);
  input.setSelectionRange(7, 7);
  expect(press("ArrowDown")).toBe(true);
});

it("typing with nothing focused starts the question; a chord, or a key pressed elsewhere, does not", () => {
  show();
  const input = root.querySelector(".home-ask-input");
  const press = (init: KeyboardEventInit) => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); };
  (document.activeElement as HTMLElement | null)?.blur();
  press({ key: "k", metaKey: true }); press({ key: " " }); press({ key: "Escape" });
  expect(document.activeElement).not.toBe(input);
  const other = root.querySelector<HTMLElement>(".home-app");
  other?.focus();
  press({ key: "a" });
  expect(document.activeElement).toBe(other);
  other?.blur();
  press({ key: "a" });
  expect(document.activeElement).toBe(input);
});
