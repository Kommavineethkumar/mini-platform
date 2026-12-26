// @vitest-environment happy-dom
// The rows of the open apps (OpenApps.tsx): in the Browser layout with their items under them, in the other layouts above the list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { idleApps, openRows, resetOpenAppsForTest, wireOpenApps } from "../../state/openApps";
import { parked } from "../../state/frames";
import { setUnsaved } from "../../state/unsaved";
import { apps, badges, boot, focusedId, layout, openView, toasts, winH } from "../../state/store";
import { launcher } from "../../state/launcher";
import { folded, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";
import { Sidebar } from "../Sidebar";
import { ArcList } from "./Arc";
import { sidebarCommand } from "./commands";
import { OpenAppsAbove } from "./OpenApps";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const board = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "canvas", id, kind: "item", title: id, ...extra });
let root: HTMLElement;
const rows = () => [...root.querySelectorAll<HTMLElement>(".sb-openapp")].map((r) => r.dataset.openApp);
const row = (id: string) => root.querySelector<HTMLElement>(`[data-open-app="${id}"]`)!;
const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  resetOpenAppsForTest();
  boot.value = { state: "ready" } as never;
  apps.value = [app("notes", "Notes"), app("canvas", "Canvas"), app("builder", "Builder"), app("agent", "Agent")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null; badges.value = {};
  sidebarEntries.value = []; folded.value = new Set();
  now.value = new Date(2026, 10, 10, 15, 0).getTime();
  wireOpenApps();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  resetOpenAppsForTest(); sidebarLayout.value = "browser"; layout.value = { mode: 1, items: [] }; toasts.value = [];
  vi.unstubAllGlobals(); vi.resetAllMocks();
});
const open = (...ids: string[]) => { for (const appId of ids) openView({ appId }); };

describe("in the Browser layout", () => {
  it("has a row for every open app, and a press goes back to one", () => {
    open("notes", "canvas", "builder");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(rows()).toEqual(["notes", "canvas", "builder"]);
    expect(row("builder").querySelector(".sb-r")?.getAttribute("aria-current")).toBe("true");
    press(row("notes").querySelector(".sb-r"));
    expect(layout.value.items.map((i) => i.appId)).toEqual(["notes"]);
    expect(rows()).toEqual(["notes", "canvas", "builder"]);
    expect(row("notes").querySelector(".sb-r")?.getAttribute("aria-current")).toBe("true");
  });

  it("a middle press on a row closes that app, as on its icon, and another button does not", () => {
    open("notes", "canvas");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    const middle = (button: number) => act(() => { row("notes").querySelector(".sb-r")?.dispatchEvent(new MouseEvent("auxclick", { button, bubbles: true, cancelable: true })); });
    middle(2); expect(rows()).toEqual(["notes", "canvas"]);
    middle(1); expect(rows()).toEqual(["canvas"]);
    expect(toasts.value.at(-1)?.action).toBe("Undo");
  });

  it("lists an app's other rows over its tabs, so a changed page is not below a long list of them", () => {
    const tab = (id: string): SbEntry => ({ ...board(id), appId: "notes", kind: "tab" });
    sidebarEntries.value = [tab("Tab one"), tab("Tab two"), { ...board("Ferry timetable", { state: { unread: true }, subtitle: "Now says 06:20" }), appId: "notes", private: true }];
    open("notes");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    const names = [...root.querySelectorAll(".sb-item .sb-r")].map((r) => r.getAttribute("aria-label"));
    expect(names.slice(1)).toEqual(["Ferry timetable, Now says 06:20, unread", "Tab one", "Tab two"]);
  });

  it("opens out the app on screen and folds the others to one line with a count", () => {
    sidebarEntries.value = [board("Roadmap"), board("Ideas"), { ...board("Trip"), appId: "notes" }];
    open("canvas", "notes");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(root.querySelector('[aria-label="Trip"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Roadmap"]')).toBeNull();
    expect(row("canvas").querySelector(".sb-r")?.getAttribute("aria-label")).toBe("Canvas, 2 items");
    // Looking inside does not leave the app in front.
    press(root.querySelector('[aria-label="Unfold Canvas"]'));
    expect(root.querySelector('[aria-label="Roadmap"]')).not.toBeNull();
    expect(layout.value.items[0]?.appId).toBe("notes");
    // How many rows it draws, so a long list gives up its room first and a short one never keeps more than it uses (openApps.css).
    expect(root.querySelector<HTMLElement>(".sb-appitems")?.style.getPropertyValue("--rows")).toBe("2");
    press(root.querySelector('[aria-label="Roadmap"]'));
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Roadmap" }), "activate");
  });

  describe("a press anywhere on a row", () => {
    const main = (id: string) => must(row(id).querySelector<HTMLElement>(".sb-r"), `the row of ${id}`);
    const arrow = (id: string) => must(row(id).querySelector<HTMLElement>(".sb-disc"), `the triangle of ${id}`);
    const isOpen = (id: string) => arrow(id).getAttribute("aria-expanded") === "true";
    const front = () => layout.value.items[0]?.appId;
    beforeEach(() => {
      sidebarEntries.value = [board("Roadmap"), board("Ideas"), { ...board("Trip"), appId: "notes" }];
      open("builder", "canvas", "notes");
      act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    });

    it("opens and folds the list of the app in front, and says so to a screen reader", () => {
      expect(main("notes").getAttribute("aria-expanded")).toBe("true");
      press(main("notes"));
      expect(isOpen("notes")).toBe(false);
      expect(main("notes").getAttribute("aria-expanded")).toBe("false");
      expect(root.querySelector('[aria-label="Trip"]')).toBeNull();
      expect(front()).toBe("notes");
      press(main("notes"));
      expect(isOpen("notes")).toBe(true);
    });

    it("goes to an app that is not in front, in one press, with its list open even when it was folded", () => {
      expect(main("canvas").hasAttribute("aria-expanded")).toBe(false); // there it goes to the app; the arrow looks inside
      press(main("canvas"));
      expect(front()).toBe("canvas");
      expect(isOpen("canvas")).toBe(true);
      press(main("canvas"));
      press(main("notes"));
      press(main("canvas"));
      expect(front()).toBe("canvas");
      expect(isOpen("canvas")).toBe(true);
    });

    it("keeps what was last chosen wherever the app is next, and on this device", () => {
      press(arrow("canvas")); // looked inside while away
      press(main("canvas"));
      press(main("canvas")); // folded in front
      press(main("notes"));
      expect(isOpen("canvas")).toBe(false);
      expect(JSON.parse(localStorage.getItem("mini.sidebar.folded") ?? "[]")).toContain("app:canvas");
      press(arrow("canvas"));
      act(() => open("canvas")); // back by another way than its row
      expect(isOpen("canvas")).toBe(true);
    });

    it("does not fold the list it has just opened on the second press of a double click", () => {
      const click = (detail: number) => act(() => { main("canvas").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })); });
      click(1);
      click(2);
      expect(front()).toBe("canvas");
      expect(isOpen("canvas")).toBe(true);
      click(1);
      click(2); // in front already: two presses, folded and open again
      expect(isOpen("canvas")).toBe(true);
      click(1);
      expect(isOpen("canvas")).toBe(false);
    });

    it("hears a press while the app, just started, has no rows for a moment", () => {
      const all = sidebarEntries.value;
      press(main("canvas"));
      act(() => { sidebarEntries.value = all.filter((e) => e.appId !== "canvas"); });
      press(main("canvas"));
      act(() => { sidebarEntries.value = all; });
      expect(isOpen("canvas")).toBe(false);
    });

    it("still opens beside with Alt, and an app with no list only comes to the front", () => {
      act(() => { main("notes").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true })); });
      expect(isOpen("notes")).toBe(true);
      press(main("builder"));
      expect(front()).toBe("builder");
      expect(main("builder").hasAttribute("aria-expanded")).toBe(false);
      press(main("builder"));
      expect(front()).toBe("builder");
    });
  });

  it("has one mark for a folded app: a run that waits, stopped or goes, and none once the list shows it", () => {
    const chat: SbEntry = { appId: "agent", id: "c", kind: "chat", title: "Paint quotes" };
    const run = (state: SbEntry["state"]): SbEntry => ({ appId: "agent", id: "run:r", kind: "run", title: "Step", subtitle: "Paint quotes", parentId: "c", state });
    const marks = () => [...row("agent").querySelectorAll<HTMLElement>(".sb-run, .sb-dot")].map((m) => m.dataset.run ?? "dot");
    const name = () => row("agent").querySelector(".sb-r")?.getAttribute("aria-label");
    sidebarEntries.value = [chat, run({ agent: true, loading: true })];
    open("agent", "notes");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(marks()).toEqual(["working"]);
    expect(name()).toBe("Agent, 1 chat, working"); // the run is its chat's mark, not one more thing in the count
    act(() => { sidebarEntries.value = [chat, run({ agent: true })]; });
    expect(marks()).toEqual(["needs"]);
    expect(name()).toBe("Agent, 1 chat, needs you");
    act(() => { sidebarEntries.value = [chat, run({ unread: true })]; });
    expect(marks()).toEqual(["stopped"]);
    expect(name()).toBe("Agent, 1 chat, stopped");
    press(root.querySelector('[aria-label="Unfold Agent"]'));
    expect(marks()).toEqual([]);
    expect(root.querySelectorAll('.sb-appitems .sb-run[data-run="stopped"]')).toHaveLength(1);
  });

  it("shows its buttons while the pointer is on the row, and the plus of the app in front all the time", () => {
    apps.value = apps.value.map((x) => (x.id === "canvas" || x.id === "builder" ? { ...x, manifest: { ...x.manifest, capabilities: [{ id: "shell.sidebar", reason: "r", create: "New one" }] } } : x)) as never;
    open("builder", "canvas");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    for (const id of ["builder", "canvas"]) {
      // quiet.css brings a control marked data-rest="hover" out only inside a data-rest-scope.
      for (const b of row(id).querySelectorAll('[data-rest="hover"]')) expect(b.closest("[data-rest-scope]")).toBe(row(id));
      expect(row(id).querySelector(`[aria-label^="Close"]`)?.getAttribute("data-rest")).toBe("hover");
    }
    expect(row("builder").querySelector('[aria-label="New one"]')?.getAttribute("data-rest")).toBe("hover");
    expect(row("canvas").querySelector('[aria-label="New one"]')?.hasAttribute("data-rest")).toBe(false);
  });

  it("says on a folded app that one of its items has something new", () => {
    sidebarEntries.value = [board("Roadmap", { state: { unread: true } }), { ...board("Trip"), appId: "notes" }];
    open("canvas", "notes");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(row("canvas").querySelector(".sb-dot")).not.toBeNull();
    expect(row("canvas").querySelector(".sb-r")?.getAttribute("aria-label")).toBe("Canvas, 1 item, needs attention");
    press(root.querySelector('[aria-label="Unfold Canvas"]')); // open, the item says it itself
    expect(row("canvas").querySelector(".sb-dot")).toBeNull();
  });

  it("marks the item that is showing, not its app as well", () => {
    sidebarEntries.value = [board("Roadmap", { state: { active: true } }), board("Ideas")];
    open("canvas");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect([...root.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("aria-label"))).toEqual(["Roadmap"]);
    press(root.querySelector('[aria-label="Fold Canvas"]'));
    expect([...root.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("aria-label"))).toEqual(["Canvas, 2 items, in front"]);
  });

  it("keeps the items of an app that is not open in a section of their own", () => {
    sidebarEntries.value = [board("Roadmap")];
    open("notes");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(rows()).toEqual(["notes"]);
    expect(root.querySelector('[aria-label="Roadmap"]')).not.toBeNull();
  });

  it("folds a long list of open items, of an app on screen and of one that is not, and keeps the one on screen in sight", () => {
    const many = Array.from({ length: 9 }, (_, i) => board(`B${i}`, { state: { active: true }, ownerInstance: `v${i}`, lastActiveAt: now.value - i * 60_000 }));
    const shown = () => many.map((e) => e.title).filter((t) => root.querySelector(`[aria-label="${t}"]`));
    sidebarEntries.value = many;
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(shown()).toEqual(["B0", "B1", "B2", "B3", "B4"]);
    act(() => open("canvas"));
    act(() => { sidebarEntries.value = many.map((e, i) => (i === 8 ? { ...e, ownerInstance: layout.value.items[0]?.id } : e)); });
    expect(shown()).toEqual(["B0", "B1", "B2", "B3", "B8"]);
  });

  it("closes an app from its row", () => {
    open("notes", "canvas");
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    press(root.querySelector('[aria-label="Close Canvas"]'));
    expect(rows()).toEqual(["notes"]);
    expect(layout.value.items.map((i) => i.appId)).toEqual(["notes"]);
  });

  it("puts the ones left alone longest behind More when many are open, never one that waits for the person", () => {
    const many = Array.from({ length: 10 }, (_, i) => `a${i}`);
    apps.value = many.map((id) => app(id, id));
    open(...many);
    badges.value = { a0: "1" } as never;
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(rows()).toEqual(["a0", "a5", "a6", "a7", "a8", "a9"]);
    press(root.querySelector('[aria-label="More, 4 apps"]'));
    expect(rows()).toHaveLength(10);
  });
});

describe("in the other layouts", () => {
  it("stands above the list, and only when there is somewhere to go", () => {
    sidebarLayout.value = "thread";
    open("notes");
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(root.querySelector(".sb-openapps")).toBeNull();
    act(() => open("canvas"));
    expect(rows()).toEqual(["notes", "canvas"]);
    press(row("notes").querySelector(".sb-r"));
    expect(layout.value.items.map((i) => i.appId)).toEqual(["notes"]);
    expect(row("notes").querySelector(".sb-r")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("marks an app whose run goes on, once: on its row, or on its icon while it has no row", () => {
    sidebarLayout.value = "thread";
    const run = (state: SbEntry["state"]): SbEntry => ({ appId: "agent", id: "run:r", kind: "run", title: "Step", subtitle: "Paint quotes", parentId: "c", state });
    const chat: SbEntry = { appId: "agent", id: "c", kind: "chat", title: "Paint quotes" };
    const icon = () => must(root.querySelector<HTMLElement>('.app-btn[data-app-id="agent"]'), "the Agent's icon");
    const mark = (el: Element) => el.querySelector<HTMLElement>(".sb-run")?.dataset.run ?? null;
    sidebarEntries.value = [chat, run({ agent: true, loading: true })];
    apps.value = apps.value.map((x) => ({ ...x, manifest: { ...x.manifest, entry: { ui: "ui/index.html" } } })) as never;
    launcher.togglePin("agent", []);
    open("notes", "canvas");
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(mark(icon())).toBe("working");
    expect(icon().getAttribute("aria-label")).toBe("Agent, working");
    act(() => { sidebarEntries.value = [chat, run({ agent: true })]; });
    expect(icon().getAttribute("aria-label")).toBe("Agent, needs you");
    act(() => open("agent", "notes"));
    expect(mark(icon())).toBeNull();
    expect(mark(row("agent"))).toBe("needs");
    launcher.togglePin("agent", ["agent"]);
  });

  it("says how many rows it draws, and keeps the app in front in sight once the rows scroll", () => {
    sidebarLayout.value = "thread";
    open("canvas", "builder", "agent", "notes");
    act(() => render(h(Sidebar, { sheet: true }), root));
    const box = root.querySelector<HTMLElement>(".sb-openapps");
    if (!box) throw new Error("no open apps");
    // openApps.css: the box gives up height to the list, down to two of these.
    expect(box.style.getPropertyValue("--rows")).toBe("4");
    // Room for two of the four: rows of 40 in a box from 0 to 80.
    const span = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 200, width: 200, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
    box.getBoundingClientRect = () => span(0, 80);
    for (const [i, id] of ["canvas", "builder", "agent", "notes"].entries()) row(id).getBoundingClientRect = () => span(i * 40 - box.scrollTop, (i + 1) * 40 - box.scrollTop);
    press(row("agent").querySelector(".sb-r"));
    expect(box.scrollTop).toBe(40);
    press(row("canvas").querySelector(".sb-r"));
    expect(box.scrollTop).toBe(0);
  });
});

describe("many open apps above a list", () => {
  const many = ["notes", "canvas", "builder", "agent", "files", "vault", "board"];
  const tile = (id: string) => root.querySelector<HTMLElement>(`.sb-opentile[data-open-app="${id}"] .sb-r`);
  const ways = () => root.querySelector<HTMLElement>(".sb-openways");
  const height = winH.peek();
  beforeEach(() => {
    winH.value = 820; // room for four rows
    sidebarLayout.value = "thread";
    apps.value = many.map((id) => app(id, id === "notes" ? "Notes" : id));
  });
  afterEach(() => { winH.value = height; });
  const draw = () => act(() => render(h(Sidebar, { sheet: true }), root));

  it("stand side by side as icons, every one of them, named and marked", () => {
    open(...many);
    badges.value = { canvas: "1" } as never;
    draw();
    expect(rows()).toEqual(many);
    expect(root.querySelectorAll(".sb-opentile")).toHaveLength(many.length);
    expect(root.querySelector('[aria-label^="More,"]')).toBeNull();
    expect(tile("board")?.getAttribute("aria-label")).toBe("board, in front");
    expect(tile("board")?.getAttribute("aria-pressed")).toBe("true");
    expect(tile("canvas")?.getAttribute("aria-label")).toBe("canvas, needs attention");
    press(tile("notes"));
    expect(layout.value.items.map((i) => i.appId)).toEqual(["notes"]);
  });

  it("are rows again as soon as there is room for them", () => {
    open(...many.slice(0, 4));
    draw();
    expect(root.querySelector(".sb-opentile")).toBeNull();
    expect(ways()).toBeNull();
    act(() => open("files"));
    expect(root.querySelectorAll(".sb-opentile")).toHaveLength(5);
    press(root.querySelector('[aria-label="Open apps"] .sb-openways'));
    expect(root.querySelector(".sb-opentile")).toBeNull();
    expect(row("notes").querySelector(".t")?.textContent).toBe("Notes");
    expect(ways()?.getAttribute("aria-label")).toBe("Show icons only");
    expect(folded.value.has("open:openapps:names")).toBe(true); // kept on this device with the folds
    press(ways());
    expect(root.querySelectorAll(".sb-opentile")).toHaveLength(5);
  });

  it("close with a middle press, and from their menu, which also has the plus of a row", () => {
    apps.value = apps.value.map((x) => (x.id === "canvas" ? { ...x, manifest: { ...x.manifest, capabilities: [{ id: "shell.sidebar", reason: "r", create: "New board" }] } } : x)) as never;
    open(...many);
    draw();
    act(() => { tile("vault")?.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 })); });
    expect(rows()).toEqual(many.filter((id) => id !== "vault"));
    act(() => { tile("canvas")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items().some((m) => m.textContent?.includes("New board"))).toBe(true);
    press(items().find((m) => m.textContent?.includes("Close canvas")));
    expect(rows()).toEqual(many.filter((id) => id !== "vault" && id !== "canvas"));
  });

  it("are walked by the arrows as they stand, and on into the heading and the list", () => {
    sidebarEntries.value = [board("Roadmap")];
    open(...many);
    draw();
    // Four to a line.
    many.forEach((id, i) => {
      const left = (i % 4) * 40, top = Math.floor(i / 4) * 40, el = tile(id);
      if (el) el.getBoundingClientRect = () => ({ left, right: left + 38, top, bottom: top + 38, width: 38, height: 38, x: left, y: top, toJSON: () => ({}) });
    });
    const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    tile("notes")?.focus();
    key("ArrowRight");
    expect(document.activeElement).toBe(tile("canvas"));
    key("ArrowDown");
    expect(document.activeElement).toBe(tile("vault"));
    key("ArrowDown");
    expect(document.activeElement?.closest(".sb-scroll")).not.toBeNull();
    tile("canvas")?.focus();
    key("ArrowUp");
    expect(document.activeElement?.classList.contains("sb-sechead")).toBe(true);
    key("ArrowDown");
    expect(document.activeElement).toBe(tile("notes"));
  });
});

describe("the heading's menu", () => {
  const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const item = (words: string) => must(items().find((el) => el.textContent?.startsWith(words)), words);
  const ask = () => act(() => { must(root.querySelector(".sb-openhead"), "heading").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 })); });

  it("closes the apps that are not on screen in one go, and Undo brings their rows back in their places", () => {
    open("notes", "canvas", "builder");
    act(() => render(h(OpenAppsAbove, {}), root));
    expect(root.querySelector('[aria-label="More for open apps"]')).not.toBeNull();
    ask();
    press(item("Close the 2 apps not on screen"));
    expect(openRows.value.map((r) => r.appId)).toEqual(["builder"]);
    expect(toasts.value.at(-1)?.text).toBe("Closed 2 apps.");
    act(() => toasts.value.at(-1)?.onAction?.());
    expect(openRows.value.map((r) => r.appId)).toEqual(["notes", "canvas", "builder"]);
  });

  it("leaves out an app with something new, and has no close row when nothing can go", () => {
    badges.value = { notes: 2 };
    open("notes", "canvas", "builder");
    act(() => render(h(OpenAppsAbove, {}), root));
    expect(root.querySelector('[aria-label="More for open apps"]')).toBeNull(); // one app: its own row closes it
    ask();
    expect(items().map((el) => el.textContent)).toContain("Close the app not on screen");
    press(item("Close the app"));
    expect(openRows.value.map((r) => r.appId)).toEqual(["notes", "builder"]);
    ask();
    expect(items().some((el) => el.textContent?.startsWith("Close"))).toBe(false);
    press(item("Collapse"));
    expect(rows()).toEqual([]);
  });

  it("leaves out an app with unsaved changes", () => {
    open("notes", "canvas", "builder");
    parked.value = [{ item: { id: "n1", appId: "notes", viewId: "main", slot: "pane" } as never, lastActive: 5 }];
    act(() => { setUnsaved("n1", true); });
    expect(idleApps.value).toEqual(["canvas"]);
    act(() => { setUnsaved("n1", false); });
    expect(idleApps.value).toEqual(["notes", "canvas"]);
    parked.value = [];
  });
});
