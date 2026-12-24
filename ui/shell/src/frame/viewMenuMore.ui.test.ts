// @vitest-environment happy-dom
// Round two hundred and eleven: a pane's View options menu keeps inside SIMPLE_FIRST's budget of about 10 rows. With a split
// pane open and the labs' rows added it ran to 12 or 13 rows; now the rows that place the view and Close stay, and the
// less-used rows wait behind one More… row, which shows them in place and puts the keyboard on the first of them. Every row
// stays reachable; a short menu is as before. Pressing More… opens, strikes, restores or grants nothing.
// The declutter pass (frame/menuFold.ts) keeps at most 9 rows before More…: a split's Move left and Move right wait behind it too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { PaneMenu, VIEW_MENU_BUDGET, VIEW_MENU_MORE, ViewActions, viewMenuFolds } from "./ViewActions";
import { paneTouchFor, paneTrustFor, paneTrustLines } from "./PaneTouch";
import { discussionSheet } from "../state/itemDiscussions";
import { sharedForgot, sharedInfos, sharedRef, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, layout, peerWindows, winW } from "../state/store";
import { labChromeOnDemand, labPaper, labTouch, resetLabsForTest } from "../state/labs";
import { borrowed } from "../state/paperRoomsStore";
import type { ViewItem } from "../state/layout";

vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));

const APP = "dev.mini.notes";
const ACTIONS = [{ id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }];
const pane = (id: string, appId = APP): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const NOW = Date.now();
const line: HostTrustLine = {
  id: "rule:n1", ref: { store: "rule", id: "n1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW, expiresAt: NOW + 86_400_000, endsWith: "time", revocable: "now", status: "active",
} as HostTrustLine;

let root: HTMLElement;
let savedApps: typeof apps.value, savedLayout: typeof layout.value, savedW: number;
let onClose: ReturnType<typeof vi.fn>;

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const menu = () => must(document.querySelector<HTMLElement>('[role="menu"][aria-label="View options"]'));
/** A row's own words, without its muted second line. */
const words = (b: HTMLElement) => [...must(b.querySelector(".t")).childNodes].filter((n) => !(n instanceof Element && n.classList.contains("mi-sub"))).map((n) => n.textContent).join("").trim();
const rows = () => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')].map(words);
const row = (text: string) => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => words(b) === text);
const open = (item: ViewItem) => act(() => render(h(PaneMenu, { item, x: 0, y: 0, onClose }), root));

/** The rows that wait behind More… with every lab on, in the order they show. */
const REST = ["Move left", "Move right", "Move to Studio", "Lend or copy this pane…", "Lent and copied panes", "Hide the top bar…", "What Notes can touch", "What you've allowed in Notes", "Move to workspace…"];

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  savedApps = apps.peek(); savedLayout = layout.peek(); savedW = winW.peek();
  apps.value = [{ id: APP, manifest: { id: APP, name: "Notes", actions: ACTIONS, views: [{ id: "main", title: "Notes", slots: ["pane", "dock", "full-page", "sidebar-panel"] }] } } as never];
  winW.value = 1600;
  layout.value = { mode: 2, items: [pane("v1"), pane("v2", "dev.mini.mail")] } as never;
  paneTrustLines.value = [line];
  peerWindows.value = [{ windowId: "w2", title: "Studio", hidden: false } as never];
  onClose = vi.fn();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = savedApps; layout.value = savedLayout; winW.value = savedW;
  paneTrustLines.value = null; peerWindows.value = []; borrowed.value = new Map();
  paneTouchFor.value = null; paneTrustFor.value = null;
  resetLabsForTest();
});

describe("the View options menu keeps inside its budget", () => {
  it("folds only past the budget, and only when more than one row would wait", () => {
    expect(VIEW_MENU_BUDGET).toBe(10);
    expect(viewMenuFolds(9, 4)).toBe(true);
    expect(viewMenuFolds(6, 4)).toBe(false); // 10 rows: inside the budget
    expect(viewMenuFolds(10, 1)).toBe(false); // one row behind More… saves nothing
  });

  it("with a split pane and every lab on, shows the rows that place the view and Close, then More…, inside 10 rows", () => {
    labTouch.value = true; labPaper.value = true; labChromeOnDemand.value = true;
    open(pane("v1"));
    expect(rows()).toEqual([
      "Open as full page", "Open beside", "Dock at the bottom", "Show in sidebar panel", "Open in new window",
      VIEW_MENU_MORE, "Close view", "Close and stop the app",
    ]);
    expect(rows().length).toBeLessThanOrEqual(VIEW_MENU_BUDGET);
    for (const r of REST) expect(row(r)).toBeUndefined();
  });

  it("More… shows every waiting row in place, keeps the menu open and puts the keyboard on the first of them", () => {
    labTouch.value = true; labPaper.value = true; labChromeOnDemand.value = true;
    open(pane("v1"));
    act(() => must(row(VIEW_MENU_MORE)).click());
    expect(onClose).not.toHaveBeenCalled();
    expect(row(VIEW_MENU_MORE)).toBeUndefined();
    const all = rows();
    expect(all.slice(5, 5 + REST.length)).toEqual(REST);
    expect(all.slice(-2)).toEqual(["Close view", "Close and stop the app"]);
    expect(document.activeElement).toBe(row("Move left"));
  });

  it("every moved row still works behind More…: Trust ledger for Notes opens the ledger's sheet over the pane", () => {
    labTouch.value = true; labPaper.value = true; labChromeOnDemand.value = true;
    open(pane("v1"));
    act(() => must(row(VIEW_MENU_MORE)).click());
    act(() => must(row("What you've allowed in Notes")).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(paneTrustFor.value).toEqual({ appId: APP });
    expect(paneTouchFor.value).toBeNull();
  });

  it("lands on the first row that shows when no other window is open and the view is not split", () => {
    labTouch.value = true; labPaper.value = true; labChromeOnDemand.value = true;
    peerWindows.value = [];
    layout.value = { mode: 1, items: [pane("v1")] } as never;
    open(pane("v1"));
    act(() => must(row(VIEW_MENU_MORE)).click());
    expect(document.activeElement).toBe(row("Lend or copy this pane…"));
  });

  it("folds two rows when only the default lab adds one, for a view with every place to go", () => {
    labTouch.value = true; labPaper.value = false; labChromeOnDemand.value = false;
    peerWindows.value = [];
    paneTrustLines.value = null;
    open(pane("v1"));
    // 7 rows that place or close the view + Move left, Move right, What Notes can touch and Move to workspace… = 11: past the budget.
    expect(rows()).toEqual([
      "Open as full page", "Open beside", "Dock at the bottom", "Show in sidebar panel", "Open in new window",
      VIEW_MENU_MORE, "Close view", "Close and stop the app",
    ]);
    act(() => must(row(VIEW_MENU_MORE)).click());
    expect(rows().slice(5, 9)).toEqual(["Move left", "Move right", "What Notes can touch", "Move to workspace…"]);
    expect(document.activeElement).toBe(row("Move left"));
  });

  it("is as before when it fits: a split pane with fewer places to go, or a view alone on the stage", () => {
    labTouch.value = true; labPaper.value = false; labChromeOnDemand.value = false;
    peerWindows.value = [];
    paneTrustLines.value = null;
    apps.value = [{ id: APP, manifest: { id: APP, name: "Notes", actions: ACTIONS, views: [{ id: "main", title: "Notes", slots: ["pane", "dock"] }] } } as never];
    open(pane("v1"));
    expect(row(VIEW_MENU_MORE)).toBeUndefined();
    expect(rows()).toEqual(["Open beside", "Dock at the bottom", "Open in new window", "Move left", "Move right", "What Notes can touch", "Move to workspace…", "Close view", "Close and stop the app"]);
    act(() => render(null, root));
    labPaper.value = true; labChromeOnDemand.value = true;
    layout.value = { mode: 1, items: [pane("v1")] } as never;
    open(pane("v1"));
    expect(row(VIEW_MENU_MORE)).toBeUndefined();
    expect(rows()).toEqual(["Open beside", "Dock at the bottom", "Open in new window", "Lend or copy this pane…", "Lent and copied panes", "Hide the top bar…", "What Notes can touch", "Move to workspace…", "Close view", "Close and stop the app"]);
  });

  it("puts Discuss and Hand to a teammate… first for an item the team can open, inside the budget, and what does not fit behind More…", () => {
    labTouch.value = true; labPaper.value = true; labChromeOnDemand.value = true;
    const saved = contexts.peek(), team = { account: "acc", org: "org", workspace: "acc/ws" };
    contexts.value = { active: team, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
    sharedSaid("v1", { appId: APP, viewId: "main", key: "n1", title: "Plan", bound: team as never });
    const view = must(sharedViews.value.get("v1"));
    try {
      open(pane("v1"));
      expect(rows()[0]).toBe("Open as full page"); // nothing on offer yet
      act(() => render(null, root));
      sharedInfos.value = new Map([[sharedRef(view.scope.key, APP, "n1"), { available: true, comments: 0, unread: 0, resolved: false }]]);
      open(pane("v1"));
      expect(rows().slice(0, 3)).toEqual(["Discuss", "Hand to a teammate…", "Open as full page"]);
      expect(rows()).toHaveLength(VIEW_MENU_BUDGET);
      act(() => must(row("Hand to a teammate…")).click());
      expect(discussionSheet.value).toMatchObject({ mode: "item", hand: true, item: { key: "n1", title: "Plan" } });
      act(() => render(null, root));
      // One more place to go (a docked view under two columns): only one of the two still fits.
      layout.value = { mode: 2, items: [pane("v2", "dev.mini.mail"), pane("v3", "dev.mini.mail"), { ...pane("v1"), slot: "dock" }] } as never;
      open({ ...pane("v1"), slot: "dock" } as ViewItem);
      expect(rows()).toHaveLength(VIEW_MENU_BUDGET);
      expect(rows()[0]).toBe("Discuss");
      expect(row("Hand to a teammate…")).toBeUndefined();
      act(() => must(row(VIEW_MENU_MORE)).click());
      expect(document.activeElement).toBe(row("Hand to a teammate…"));
    } finally { sharedForgot("v1"); sharedInfos.value = new Map(); discussionSheet.value = null; contexts.value = saved; }
  });

  it("with every lab off the menu is as it was", () => {
    labTouch.value = false; labPaper.value = false; labChromeOnDemand.value = false;
    peerWindows.value = [];
    open(pane("v1"));
    expect(row(VIEW_MENU_MORE)).toBeUndefined();
    expect(rows()).toEqual(["Open as full page", "Open beside", "Dock at the bottom", "Show in sidebar panel", "Open in new window", "Move left", "Move right", "Move to workspace…", "Close view", "Close and stop the app"]);
  });
});

it("names View options a menu button that says whether its menu is open", () => {
  act(() => render(h(ViewActions, { item: pane("v1") }), root));
  const btn = must(root.querySelector<HTMLButtonElement>('button[aria-label="View options"]'));
  expect(btn.getAttribute("aria-haspopup")).toBe("menu");
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  act(() => btn.click());
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  expect(menu()).toBeTruthy();
});
