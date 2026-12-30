// @vitest-environment happy-dom
// Widgets on Home (labs.keptOnHome): kept from the sidebar's menu and the gallery, up to three under "Kept on Home", moved by the menu
// and the keyboard, taken off with Undo; watched only while they can be seen; and gone while someone else may be looking.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree, InstalledApp, WidgetState } from "@mini/types";
import { api } from "../api/client";
import { politeText } from "../state/announce";
import { presenting } from "../state/audience";
import { homeWidgetMenu, homeWidgets, keepWidget, loadHomeWidgets } from "../state/homeWidgetsStore";
import { labKeptOnHome } from "../state/labSignals";
import { columns, emptyLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { apps, contexts, eventTaps, layout, pendingRequests, recents, toasts, winW } from "../state/store";
import { sidebarWidgets, widgetStates } from "../state/widgets";
import { instanceKey } from "../state/widgetsModel";
import { must } from "../testSupport";
import { Panes } from "./Panes";
import { SidebarWidgets } from "./sidebar/Widgets";
import { GalleryGrid } from "../pages/widgets/Gallery";
import { galleryWidgets } from "../state/widgetsModel";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const app = (id: string, name: string, title: string, x: Record<string, unknown> = {}): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", category: "productivity", entry: { ui: "index.html", worker: "w.js" }, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }],
    widgets: [{ id: "w", title, action: "x.read", sizes: ["s", "m"], placements: ["sidebar"], ...x }], actions: [{ id: "x.read", title: "x", sideEffect: "none", handler: "worker" }, { id: "x.tick", title: "x", sideEffect: "none", handler: "worker" }] },
}) as unknown as InstalledApp;
const FOCUS = app("dev.test.focus", "Focus", "Focus minutes"), HABITS = app("dev.test.habits", "Habits", "Today's habits"), BUILD = app("dev.test.build", "Builds", "Releases"), MORE = app("dev.test.more", "More", "One more");
const ME = { workspace: "local:me" }, ACME = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (active: ContextsTree["active"], status = "online") => ({ active, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", status, user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Acme", role: "member", projects: [] }] }] }] }) as unknown as ContextsTree;
const ref = (a: InstalledApp) => ({ app: a.id, widget: "w" });
const put = (a: InstalledApp, data: unknown, x: Partial<WidgetState> = {}) => {
  const key = instanceKey(a.id, "w");
  widgetStates.value = { ...widgetStates.value, [key]: { key, appId: a.id, widget: "w", status: "ok", data, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...x } as WidgetState };
};

let root: HTMLElement, side: HTMLElement, stored: Record<string, unknown>;
const spies = () => ({ watch: vi.mocked(api.widgetWatch), invoke: vi.mocked(api.invoke) });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const show = () => act(() => render(h(Panes, {}), root));
const section = () => root.querySelector<HTMLElement>("[data-home=kept]");
const cards = () => [...root.querySelectorAll<HTMLElement>(".hkw")];
const titles = () => [...root.querySelectorAll<HTMLButtonElement>(".hkw-open")].map((b) => b.textContent);
const opener = (i: number) => must(root.querySelectorAll<HTMLButtonElement>(".hkw-open")[i]);
const item = (text: string) => must([...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.querySelector(".t")?.textContent === text), text);
const press = (el: Element | null | undefined) => act(async () => { (must(el, "control") as HTMLElement).click(); });
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: true, bubbles: true, cancelable: true })); });
const menuOf = (i: number) => act(() => { opener(i).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })); });
const keep = (...list: InstalledApp[]) => act(() => { for (const a of list) keepWidget(ref(a)); });
const see = (state: string) => act(() => { Object.defineProperty(document, "visibilityState", { value: state, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });

beforeEach(async () => {
  localStorage.clear();
  stored = {};
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => stored);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { stored = { ...stored, ...s }; return {} as never; });
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation(async (a, w) => widgetStates.peek()[instanceKey(a, w)] as WidgetState);
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {}, invocation: "i" } as never);
  winW.value = 1600; layoutMode.value = "shell"; layout.value = emptyLayout(); pendingRequests.value = []; recents.value = []; toasts.value = []; sidebarWidgets.value = [];
  apps.value = [FOCUS, HABITS, BUILD, MORE]; widgetStates.value = {}; contexts.value = tree(ME); labKeptOnHome.value = true;
  put(FOCUS, { kind: "metric", value: 45, unit: "min" });
  put(HABITS, { kind: "list", subtitle: "left", value: 2, items: [{ id: "1", title: "Water the plants", action: { id: "x.tick", label: "Done" } }, { id: "2", title: "Stretch" }] });
  put(BUILD, { kind: "metric", value: 7 });
  root = document.body.appendChild(document.createElement("div")); side = document.body.appendChild(document.createElement("div"));
  await loadHomeWidgets();
});
afterEach(async () => {
  act(() => { render(null, root); render(null, side); }); root.remove(); side.remove();
  see("visible");
  await settle();
  labKeptOnHome.value = false; presenting.value = false; contexts.value = null; apps.value = []; layout.value = emptyLayout(); toasts.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("is kept from the sidebar's menu, saved for this workspace only, and shows with no rows above it", async () => {
  sidebarWidgets.value = [{ id: "a", app: FOCUS.id, widget: "w", size: "m" }];
  show();
  expect(section()).toBeNull();
  act(() => render(h(SidebarWidgets, {}), side));
  await press(side.querySelector(".sw-more"));
  await press(item("Keep on Home"));
  await settle();
  expect(titles()).toEqual(["Focus minutes"]);
  expect([section()?.querySelector(".home-list"), section()?.textContent]).toEqual([null, expect.stringContaining("45")]);
  expect(stored).toEqual({ "home.widgets": { "local:me": { items: [{ id: expect.any(String), app: FOCUS.id, widget: "w" }] } } });
  await press(side.querySelector(".sw-more"));
  expect(item("Take off Home")).toBeTruthy();
  act(() => { contexts.value = tree(ACME); });
  expect(section()).toBeNull();
  act(() => { contexts.value = tree(ME); });
  expect(titles()).toEqual(["Focus minutes"]);
});

it("the gallery keeps one on Home and takes it off, and does not offer it with the lab off", async () => {
  const listed = [{ key: `${FOCUS.id}/w`, appId: FOCUS.id, appName: "Focus", id: "w", title: "Focus minutes", sizes: ["s"], placements: ["dashboard"] }];
  act(() => render(h(GalleryGrid, { widgets: galleryWidgets([FOCUS] as never, listed as never, []), tree: undefined, toast: () => undefined }), side));
  show();
  await press(side.querySelector('[aria-label="Add Focus minutes"]'));
  await press(item("Keep on Home"));
  expect(titles()).toEqual(["Focus minutes"]);
  await press(side.querySelector('[aria-label="More for Focus minutes"]'));
  await press(item("Take off Home"));
  await settle();
  expect([section(), stored["home.widgets"]]).toEqual([null, {}]);
  act(() => { labKeptOnHome.value = false; });
  expect(side.textContent).toContain("Add to Dashboard"); // the one place left
});

it("holds three, in the order they were put there, and says so when it is full", async () => {
  keep(FOCUS, HABITS, BUILD);
  show();
  expect(titles()).toEqual(["Focus minutes", "Today's habits", "Releases"]);
  expect(homeWidgetMenu(ref(MORE))).toMatchObject({ words: "Keep on Home", why: "Home holds at most 3 widgets." });
  keep(MORE);
  expect(cards()).toHaveLength(3);
  expect(toasts.value.at(-1)?.text).toBe("Home holds at most 3 widgets.");
  expect([...root.querySelectorAll("button")].some((b) => /add/i.test(b.textContent ?? ""))).toBe(false);
});

it("Alt with the left and right arrows moves a card: it is said, the card keeps the focus, and nothing is asked again", async () => {
  keep(FOCUS, HABITS);
  show();
  await settle();
  spies().watch.mockClear();
  act(() => opener(1).focus());
  key(opener(1), "ArrowLeft");
  await settle();
  expect(titles()).toEqual(["Today's habits", "Focus minutes"]);
  expect(document.activeElement).toBe(opener(0));
  expect(politeText.value).toBe("Moved Today's habits left, 1 of 2");
  key(opener(0), "ArrowLeft");
  await settle();
  expect(politeText.value).toBe("Today's habits is already first");
  expect(spies().watch).not.toHaveBeenCalled();
});

it("the menu moves a card and takes it off, with an Undo that puts it back in its place", async () => {
  keep(FOCUS, HABITS, BUILD);
  show();
  menuOf(0);
  await press(item("Move right"));
  expect(titles()).toEqual(["Today's habits", "Focus minutes", "Releases"]);
  await press(root.querySelector('[aria-label="More for Focus minutes"]'));
  await press(item("Take off Home"));
  expect(titles()).toEqual(["Today's habits", "Releases"]);
  act(() => toasts.value.at(-1)?.onAction?.());
  expect(titles()).toEqual(["Today's habits", "Focus minutes", "Releases"]);
});

it("a card opens its app, and a button in it runs without opening anything", async () => {
  keep(HABITS);
  show();
  expect(cards()[0]?.querySelector(".home-card-n")?.textContent).toBe("2 left");
  await press(cards()[0]?.querySelector("[data-wact]"));
  await settle();
  expect(spies().invoke).toHaveBeenCalledWith(expect.objectContaining({ action: "x.tick" }));
  expect(columns(layout.value)).toEqual([]);
  await press(opener(0));
  expect(columns(layout.value).map((c) => c.appId)).toEqual([HABITS.id]);
});

it("a list pasted into a card's box is asked about and added one by one, as in the sidebar", async () => {
  put(HABITS, { kind: "list", items: [{ id: "1", title: "Stretch" }], add: { id: "x.tick", label: "Add a habit", field: "title" } });
  keep(HABITS);
  show();
  const box = must(cards()[0]?.querySelector<HTMLInputElement>("input"), "the box");
  const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "Milk\nBread\nEggs", types: ["text/plain"] } });
  await act(async () => { box.dispatchEvent(paste); });
  expect(paste.defaultPrevented).toBe(true);
  await press([...must(cards()[0]).querySelectorAll("button")].find((b) => /^Add 3/.test(b.textContent ?? "")));
  await settle();
  expect(spies().invoke.mock.calls.map(([r]) => (r.input as { title?: string }).title)).toEqual(["Milk", "Bread", "Eggs"]);
  expect(toasts.value.at(-1)?.text).toBe("3 added");
});

it("is watched only while it can be seen, by a holder of its own", async () => {
  keep(FOCUS);
  show();
  await settle();
  expect(spies().watch).toHaveBeenLastCalledWith("home", [{ app: FOCUS.id, widget: "w", input: undefined }]);
  see("hidden");
  await settle();
  expect(spies().watch).toHaveBeenLastCalledWith("home", []);
  see("visible");
  await settle();
  expect(spies().watch.mock.lastCall?.[1]).toHaveLength(1);
  act(() => render(null, root));
  await settle();
  expect(spies().watch).toHaveBeenLastCalledWith("home", []);
});

it("an app that is off says so, and a widget whose app is gone leaves the page and keeps its place", async () => {
  keep(FOCUS, BUILD);
  show();
  act(() => put(FOCUS, null, { status: "off", reason: "disabled" }));
  expect(cards()[0]?.textContent).toContain("Focus minutes is paused while Focus is off.");
  expect(cards()[0]?.textContent).toContain("Turn on");
  act(() => { apps.value = [HABITS, BUILD, MORE]; });
  expect(titles()).toEqual(["Releases"]);
  act(() => { apps.value = [FOCUS, HABITS, BUILD, MORE]; });
  expect(titles()).toEqual(["Focus minutes", "Releases"]);
});

it("is off the page while presenting and with the lab off, and is not offered then", async () => {
  keep(FOCUS);
  show();
  act(() => { presenting.value = true; });
  expect([section(), homeWidgetMenu(ref(BUILD)), root.textContent?.includes("Focus minutes")]).toEqual([null, null, false]);
  act(() => { presenting.value = false; labKeptOnHome.value = false; });
  expect([section(), homeWidgetMenu(ref(BUILD))]).toEqual([null, null]);
  act(() => { labKeptOnHome.value = true; });
  expect(titles()).toEqual(["Focus minutes"]);
});

it("follows another window, and drops the list of an account that signed out", async () => {
  show();
  stored = { "home.widgets": { "local:me": { items: [{ id: "x", ...ref(BUILD) }] }, "acc/ws": { account: "acc", items: [{ id: "y", ...ref(FOCUS) }] } } };
  for (const tap of eventTaps) tap({ type: "settings.changed", at: 1, keys: ["home.widgets"] } as never);
  await settle();
  expect(titles()).toEqual(["Releases"]);
  act(() => { contexts.value = tree(ME, "signed_out"); });
  await settle();
  expect(Object.keys(stored["home.widgets"] as object)).toEqual(["local:me"]);
  expect(homeWidgets.value).toHaveLength(1);
});

it("a change that was not saved is taken back, and said", async () => {
  show();
  vi.mocked(api.saveCoreSettings).mockRejectedValueOnce(new Error("no"));
  keep(FOCUS);
  await settle();
  expect(titles()).toEqual([]);
  expect(toasts.value.at(-1)?.text).toContain("no");
});
