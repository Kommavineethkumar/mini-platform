// @vitest-environment happy-dom
// What does not change the sidebar's rows does not draw them again: with hundreds of tabs that was most of the work of a badge, of
// each step of an agent and of a menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type VNode, h, options, render } from "preact";
import { act } from "preact/test-utils";
import { looseThreads } from "../state/kinLoose";
import { labKin, resetLabsForTest } from "../state/labs";
import { openRows } from "../state/openApps";
import { lensByApp, now, sidebarEntries, sidebarLayout } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, badges, focusedId, handleEvent, layout, titles, winW } from "../state/store";
import { must } from "../testSupport";
import { Sidebar } from "./Sidebar";
import { ThreadList } from "./sidebar/Thread";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/kinLoose", async (orig) => {
  const m = await orig<typeof import("../state/kinLoose")>();
  return { ...m, looseThreads: vi.fn(m.looseThreads) };
});

const T = 1_800_000_000_000, WEB = "dev.test.web", MAIL = "dev.test.mail";
const app = (id: string, name: string) => ({ id, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const tab = (i: number): SbEntry => ({ appId: WEB, id: `t${i}`, kind: "tab", title: `Page ${i}`, openedAt: T - i * 1000, lastActiveAt: T - i * 1000 });

let root: HTMLElement, rowsMade = 0;
const before = options.vnode;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetLabsForTest();
  winW.value = 1400; now.value = T; badges.value = {}; titles.value = {};
  apps.value = [app(WEB, "Web"), app(MAIL, "Mail")];
  layout.value = { mode: 1, items: [{ id: "w", appId: WEB, viewId: "main", slot: "pane" }] }; focusedId.value = "w";
  sidebarLayout.value = "thread"; lensByApp.value = { [WEB]: "tabs" };
  sidebarEntries.value = Array.from({ length: 40 }, (_, i) => tab(i));
  root = document.createElement("div"); document.body.appendChild(root);
  options.vnode = (v: VNode) => { if (typeof v.type !== "string" && v.props && typeof v.props === "object" && "node" in v.props && "sibs" in v.props) rowsMade++; before?.(v); };
});
afterEach(() => {
  options.vnode = before;
  act(() => render(null, root)); root.remove();
  sidebarEntries.value = []; apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; sidebarLayout.value = "browser"; badges.value = {};
  resetLabsForTest(); vi.unstubAllGlobals();
});
/** How many rows were made again by `f`. */
const made = (f: () => void): number => { rowsMade = 0; act(f); return rowsMade; };

it("a badge, a step of an agent and the sidebar's own menu leave the rows as they are", () => {
  expect(made(() => render(h(Sidebar, {}), root))).toBeGreaterThanOrEqual(40);
  const was = openRows.value;
  expect(made(() => handleEvent({ type: "badge", at: T, appId: MAIL, count: 3 }))).toBe(0);
  for (const text of ["Reading", "Writing"]) expect(made(() => handleEvent({ type: "island", at: T, appId: MAIL, state: "working", text }))).toBe(0);
  expect(openRows.value).toBe(was);
  expect(made(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Sidebar menu: layout"]')).click())).toBe(0);
  expect(document.querySelector('[role="menu"][aria-label="Sidebar"]')).not.toBeNull();
});

it("a badge of an open app still reaches its row, and a new title its tab", () => {
  act(() => render(h(Sidebar, {}), root));
  act(() => { badges.value = { [WEB]: 1 }; });
  expect(openRows.value.find((r) => r.appId === WEB)?.calls ?? true).toBe(true);
  const [first, ...rest] = sidebarEntries.value;
  expect(made(() => { sidebarEntries.value = [{ ...must(first), title: "Another page" }, ...rest]; })).toBeGreaterThan(0);
  expect(root.textContent).toContain("Another page");
});

it("the sets of loose tabs are worked out once for a drawing, not once for each line that asks", () => {
  labKin.value = true;
  lensByApp.value = { [WEB]: "stacks" };
  vi.mocked(looseThreads).mockClear();
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  expect(root.querySelector(".sb-loose")).not.toBeNull();
  expect(looseThreads).toHaveBeenCalledTimes(1);
  vi.mocked(looseThreads).mockClear();
  act(() => { sidebarEntries.value = sidebarEntries.value.slice(1); });
  expect(looseThreads).toHaveBeenCalledTimes(1);
});
