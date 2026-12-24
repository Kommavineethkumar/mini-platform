// @vitest-environment happy-dom
// "Kept on Home" (labs.keptOnHome): the person's own list on the home page. Kept from a row's menu, the command bar or a drag; one order
// across workspaces, by menu and by keyboard; a line of one's own; each thing opened in its own workspace; nothing shown while someone
// else may be looking; and each workspace's things in a file of their own that goes with its account.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { politeText } from "../state/announce";
import { presenting } from "../state/audience";
import { homeMenuFor, keepOnHome, keptKey, keptOnHome } from "../state/homeKeptStore";
import { labKeptOnHome } from "../state/labSignals";
import { emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { isOtherItem, parseOther } from "../state/otherWorkspaceModel";
import { now } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts, layout, pendingRequests, recents, toasts, winW } from "../state/store";
import { must } from "../testSupport";
import { KEPT_COMMANDS, KEPT_PALETTE_COMMANDS } from "./homeKeptCommands";
import { Panes } from "./Panes";
import { endDrag, startDrag } from "./sidebar/dnd";
import { EntryMenu } from "./sidebar/rows";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, command: vi.fn(async (): Promise<unknown> => undefined), go: vi.fn() }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries, wireSidebar: () => undefined };
});
vi.mock("../state/store", async (orig) => {
  const real = await orig<typeof import("../state/store")>();
  // Going to a workspace, without a host to confirm it.
  return { ...real, switchContext: async (c: ContextsTree["active"]) => { sb.go(c); const t = real.contexts.peek(); if (t) real.contexts.value = { ...t, active: c }; } };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sidebarCommand: sb.command }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const NOW = new Date(2026, 11, 9, 14, 0).getTime(), N = "dev.mini.notes", B = "dev.mini.browser", T = "dev.mini.terminal";
const ME = { workspace: "local:me" }, ACME = { account: "acc", org: "org", workspace: "acc/ws" };
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const tree = (active: ContextsTree["active"], status = "online") => ({ active, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", status, user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Acme", role: "member", projects: [] }] }] }] }) as unknown as ContextsTree;
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, lastActiveAt: NOW - 60_000, ...x });
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, lastActiveAt: NOW - 60_000, ...x });

let root: HTMLElement, under: Element[];
const show = () => act(() => render(h(Panes, {}), root));
const section = () => root.querySelector<HTMLElement>("[data-home=kept]");
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("[data-home=kept] .home-row")];
const titles = (name = "kept") => [...root.querySelectorAll(`[data-home=${name}] .home-row-title`)].map((e) => e.textContent);
const item = (text: string) => must([...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.querySelector(".t")?.textContent === text), text);
const press = (el: Element | null | undefined) => act(async () => { (must(el, "control") as HTMLElement).click(); });
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const openMenu = (r: Element | undefined) => act(() => { must(r).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })); });
const keep = (at: ContextsTree["active"], ...list: SbEntry[]) => act(() => { const was = contexts.value; contexts.value = tree(at); keepOnHome(list); contexts.value = was; });
const saved = (ws: string) => (JSON.parse(localStorage.getItem(keptKey(ws)) ?? "{}") as { items?: { title: string }[] }).items?.map((i) => i.title);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  now.value = NOW; winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout();
  apps.value = [app(N, "Notes"), app(B, "Browser")]; pendingRequests.value = []; recents.value = []; toasts.value = []; sb.entries.value = [];
  contexts.value = tree(ME); labKeptOnHome.value = true;
  under = []; (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => under;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  endDrag();
  act(() => render(null, root)); root.remove();
  labKeptOnHome.value = false; presenting.value = false; contexts.value = null; apps.value = []; sb.entries.value = []; layout.value = emptyLayout(); toasts.value = [];
  vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals();
});

it("is kept from the row's menu and the command bar, stands before Right now, and is not repeated in Pick up", async () => {
  sb.entries.value = [note("a"), note("b"), note("w", { state: { loading: true } })];
  show();
  expect(section()).toBeNull();
  const menu = document.createElement("div"); document.body.appendChild(menu);
  act(() => render(h(EntryMenu, { m: { e: note("a"), x: 0, y: 0 }, onClose: () => act(() => render(null, menu)), onSnooze: () => undefined }), menu));
  await press(item("Keep on Home"));
  menu.remove();
  expect(titles()).toEqual(["Note a"]);
  expect(section()?.querySelector(".home-row-sub")?.textContent).toBe("Notes");
  expect([...root.querySelectorAll<HTMLElement>("[data-home]")].map((s) => s.dataset.home)).toEqual(["kept", "now", "recent", "apps"]);
  expect(titles("recent")).toEqual(["Note b"]);
  expect(homeMenuFor(note("a"))?.words).toBe("Take off Home");
  act(() => { sb.entries.value = [note("a"), note("b", { selected: true })]; });
  expect(KEPT_PALETTE_COMMANDS[0]).toMatchObject({ title: "Keep Note b on Home" });
  act(() => { KEPT_COMMANDS["home.keep"]?.(); });
  expect(titles()).toEqual(["Note b", "Note a"]);
  expect(KEPT_PALETTE_COMMANDS[0]?.title).toBe("Take Note b off Home");
  expect(homeMenuFor(tab("p", { private: true }))).toBeNull();
});

it("shows five, and the rest behind a button", async () => {
  keep(ME, ...["a", "b", "c", "d", "e", "f", "g"].map((i) => note(i)));
  show();
  expect(rows()).toHaveLength(5);
  const more = must([...root.querySelectorAll<HTMLButtonElement>("[data-home=kept] button")].find((b) => b.textContent === "Show 2 more"));
  await press(more);
  expect(rows()).toHaveLength(7);
  expect(more.getAttribute("aria-expanded")).toBe("true");
});

it("the keyboard moves a row with Alt and an arrow: it is said, the row keeps the focus, and it stays after a restart", async () => {
  keep(ME, note("a"), note("b"), note("c"));
  show();
  act(() => rows()[2]?.focus());
  key(must(rows()[2]), "ArrowUp", { altKey: true });
  await act(async () => { await Promise.resolve(); });
  expect(titles()).toEqual(["Note a", "Note c", "Note b"]);
  expect(politeText.value).toBe("Moved Note c up, 2 of 3");
  expect(document.activeElement).toBe(rows()[1]);
  key(must(rows()[0]), "ArrowUp", { altKey: true });
  await act(async () => { await Promise.resolve(); });
  expect(politeText.value).toBe("Note a is already first");
  act(() => { contexts.value = tree(ME); }); // read again from what was saved
  expect(titles()).toEqual(["Note a", "Note c", "Note b"]);
});

it("the menu writes a line in the row, moves it, and takes it off with an Undo", async () => {
  keep(ME, note("a"), note("b"));
  show();
  openMenu(rows()[0]);
  await press(item("Add a line…"));
  const field = () => must(root.querySelector<HTMLInputElement>(".hk-line"));
  expect([document.activeElement, field().maxLength]).toEqual([field(), 80]);
  field().value = "For Friday";
  key(field(), "Enter");
  expect(rows()[0]?.querySelector(".home-row-sub")?.textContent).toBe("For Friday");
  expect(document.activeElement).toBe(rows()[0]);
  openMenu(rows()[0]);
  await press(item("Change the line…"));
  field().value = "Something else";
  key(field(), "Escape");
  expect(rows()[0]?.querySelector(".home-row-sub")?.textContent).toBe("For Friday");
  await press(root.querySelector('[aria-label="More for Note a"]'));
  await press(item("Move down"));
  expect(titles()).toEqual(["Note b", "Note a"]);
  toasts.value = [];
  openMenu(rows()[1]);
  await press(item("Take off Home"));
  expect([titles(), saved("local:me")]).toEqual([["Note b"], ["Note b"]]);
  act(() => toasts.value.at(-1)?.onAction?.());
  expect(titles()).toEqual(["Note b", "Note a"]);
  expect(rows()[1]?.querySelector(".home-row-sub")?.textContent).toBe("For Friday");
});

it("a row here opens as the sidebar opens it; one its app has no more can be taken off", async () => {
  keep(ME, note("a"), note("gone"));
  sb.entries.value = [note("a", { subtitle: "live" })];
  show();
  await press(rows()[0]);
  expect(sb.command).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a", subtitle: "live" }), "activate");
  toasts.value = [];
  sb.command.mockResolvedValueOnce({ opened: false });
  await press(rows()[1]);
  expect(toasts.value.at(-1)).toMatchObject({ text: "Notes can't find this any more.", action: "Take off Home" });
  act(() => toasts.value.at(-1)?.onAction?.());
  expect(titles()).toEqual(["Note a"]);
});

it("a thing of another workspace says which, is in that workspace's own file, and opens there", async () => {
  keep(ACME, note("plan"), tab("site"), { appId: T, id: "s1", kind: "session", title: "Build" });
  keep(ME, note("mine"));
  show();
  expect(titles()).toEqual(["Note mine", "Note plan", "Page site", "Build"]);
  expect(rows().map((r) => r.querySelector(".hk-where")?.textContent ?? "")).toEqual(["", "Acme", "Acme", "Acme"]);
  expect([saved("local:me"), saved("acc/ws")]).toEqual([["Note mine"], ["Note plan", "Page site", "Build"]]);
  const beside = () => { const i = layout.value.items.find(isOtherItem); return i && parseOther(i.params); };
  await press(rows()[1]);
  expect(beside()).toEqual({ context: ACME, app: N, view: "main", params: { noteId: "plan" } });
  act(() => { layout.value = emptyLayout(); });
  await press(rows()[2]);
  expect(beside()).toMatchObject({ context: ACME, app: B, params: { url: "https://site.test/" } });
  act(() => { layout.value = emptyLayout(); });
  // A terminal has no address to open by: go there, and open the row once it is listed.
  await press(rows()[3]);
  expect(sb.go).toHaveBeenCalledWith(ACME);
  expect(sb.command).not.toHaveBeenCalled();
  sb.entries.value = [{ appId: T, id: "s1", kind: "session", title: "Build" }];
  await vi.waitFor(() => expect(sb.command).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), "activate"));
});

it("a dragged row is kept where the page says so, over the slots that would open it", () => {
  const over = (type: string) => act(() => { const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 400, clientY: 200 }); document.body.dispatchEvent(ev); });
  sb.entries.value = [note("a"), note("b")];
  show();
  expect(root.querySelector(".hk-drop")).toBeNull();
  const drop = (e: SbEntry, find: () => Element | null) => {
    act(() => startDrag(e, new MouseEvent("dragstart") as DragEvent));
    over("dragover");
    const place = must(find());
    expect(place.textContent).toContain("Drop to keep on Home");
    under = [must(root.querySelector('[data-drop="stage"]')), place];
    over("dragover");
    expect(place.hasAttribute("data-hot")).toBe(true);
    over("drop");
  };
  drop(note("a"), () => root.querySelector(".hk-drop"));
  drop(note("b"), section);
  expect(titles()).toEqual(["Note b", "Note a"]);
  expect(layout.value.items).toEqual([]);
  act(() => startDrag(tab("p", { private: true }), new MouseEvent("dragstart") as DragEvent));
  expect(section()?.textContent).not.toContain("Drop to keep");
});

it("nothing is shown while presenting, locked out by the lab, and nothing kept is lost by it", () => {
  keep(ME, note("a"));
  show();
  act(() => { presenting.value = true; });
  expect(section()).toBeNull();
  expect([root.textContent?.includes("Note a"), homeMenuFor(note("b"))]).toEqual([false, null]);
  act(() => { presenting.value = false; labKeptOnHome.value = false; });
  expect(section()).toBeNull();
  act(() => { labKeptOnHome.value = true; });
  expect(titles()).toEqual(["Note a"]);
});

it("another window's change shows, a newer file is left as it is, and a signed out account's things go", () => {
  keep(ACME, note("plan"));
  keep(ME, note("mine"));
  show();
  const mine = keptKey("local:me"), theirs = keptKey("acc/ws");
  localStorage.setItem(mine, (localStorage.getItem(mine) ?? "").replace("Note mine", "Renamed"));
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: mine })); });
  expect(titles()).toEqual(["Renamed", "Note plan"]);
  const newer = JSON.stringify({ v: 2, items: [] });
  localStorage.setItem(mine, newer);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: mine })); keepOnHome([note("x")]); });
  expect(localStorage.getItem(mine)).toBe(newer);
  act(() => { contexts.value = null; }); // a load that failed forgets nothing
  expect(localStorage.getItem(theirs)).not.toBeNull();
  act(() => { contexts.value = tree(ME, "signed_out"); });
  expect([localStorage.getItem(theirs), localStorage.getItem(mine), keptOnHome.value.length]).toEqual([null, newer, 0]);
});
