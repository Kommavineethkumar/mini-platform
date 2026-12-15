// @vitest-environment happy-dom
// Row details on the collapsed rail: its three marks (unread dot, speaker, Agent mark) follow the same toggles as the rows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, hideSidebarOnCollapse, sidebarCollapsed, sidebarSheet, winW } from "../state/store";
import { rowShow, sidebarEntries } from "../state/sidebar";
import { DEFAULT_ROW_SHOW } from "../state/rowFacts";
import { must } from "../testSupport";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
const btn = () => { const b = root.querySelector<HTMLButtonElement>('.sidebar.rail [aria-label^="Rail tab"]'); if (!b) throw new Error("no rail button"); return b; };
const marks = () => ({ dot: !!btn().querySelector(".dot"), speaker: !!btn().querySelector(".sb-meta"), agent: !!btn().querySelector(".sb-fb") });
const show = (next: Partial<typeof DEFAULT_ROW_SHOW>) => act(() => { rowShow.value = { ...DEFAULT_ROW_SHOW, ...next }; });

beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [] } } as never];
  hideSidebarOnCollapse.value = false; winW.value = 1000; sidebarCollapsed.value = false; sidebarSheet.value = false;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [{ appId: "browser", id: "a", kind: "tab", title: "Rail tab", state: { active: true, unread: true, audible: true, agent: true } }];
  rowShow.value = DEFAULT_ROW_SHOW;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); rowShow.value = DEFAULT_ROW_SHOW; sidebarEntries.value = []; sidebarSheet.value = false; vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("with the defaults the rail shows the dot, the speaker and the Agent mark", () => {
  expect(marks()).toEqual({ dot: true, speaker: true, agent: true });
});

it("each toggle removes its own mark from the open rail and nothing else", () => {
  show({ unread: false });
  expect(marks()).toEqual({ dot: false, speaker: true, agent: true });
  show({ audio: false });
  expect(marks()).toEqual({ dot: true, speaker: false, agent: true });
  show({ agent: false });
  expect(marks()).toEqual({ dot: true, speaker: true, agent: false });
});

it("the rail button's name says what its marks show, and only that", () => {
  expect(btn().getAttribute("aria-label")).toBe("Rail tab, agent, playing audio, unread");
  for (const sel of [".dot", ".sb-meta"]) expect(must(btn().querySelector(sel), sel).getAttribute("aria-hidden")).toBe("true");
  show({ unread: false, audio: false, agent: false });
  expect(btn().getAttribute("aria-label")).toBe("Rail tab");
  expect(marks()).toEqual({ dot: false, speaker: false, agent: false });
});
