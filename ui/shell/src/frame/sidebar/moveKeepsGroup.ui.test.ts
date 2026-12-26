// @vitest-environment happy-dom
// Moving a tab in Thread's Tabs view, which draws no group headings: the tab changes place and keeps its group, by drag and by
// keyboard. In the Groups view, a drop under another group's heading joins that group, as the person sees.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, dragging, focusedId, layout } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";
import { ThreadList } from "./Thread";
import { sidebarCommand } from "./commands";
import { sbAnnounce, sbDrag } from "./dnd";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const B = "dev.mini.browser";
const TRIP = { id: "g1", title: "Trip" }, WORK = { id: "g2", title: "Work" };
const tab = (id: string, order: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, order, lastActiveAt: now.value, ...extra });
let root: HTMLElement;
const row = (id: string) => must(root.querySelector<HTMLElement>(`.sb-item[data-entry="${B}\u001f${id}"]`));
const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop" };
function drag(type: string, el: Element) {
  const ev = new Event(`on${type}` in el ? type : must(PASCAL[type]), { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clientY", { value: 0 });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: () => {}, getData: () => "", effectAllowed: "", dropEffect: "" } });
  act(() => { el.dispatchEvent(ev); });
}
const move = (from: string, to: string) => { drag("dragstart", row(from)); drag("dragover", row(to)); drag("drop", row(to)); };
const show = (lens: "tabs" | "stacks") => { lensByApp.value = { [B]: lens }; act(() => render(h(ThreadList, { onMenu: vi.fn() }), root)); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: B, viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  now.value = new Date(2026, 10, 10, 15, 0).getTime();
  folded.value = new Set();
  sidebarEntries.value = [tab("A", 0, { state: { active: true } }), tab("B", 1), tab("T1", 2, { group: TRIP }), tab("T2", 3, { group: TRIP }), tab("W", 4, { group: WORK })];
});
afterEach(() => { act(() => render(null, root)); root.remove(); sbDrag.value = null; dragging.value = null; sidebarEntries.value = []; vi.clearAllMocks(); });

it("a loose tab dropped among a group's rows in the Tabs view stays loose", async () => {
  show("tabs");
  move("A", "T2");
  expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "A" }), "move", { order: 3 });
  await Promise.resolve();
  expect(sbAnnounce.value).toBe("Moved A below T2.");
});

it("a grouped tab dropped among loose tabs or another group's in the Tabs view keeps its group", () => {
  show("tabs");
  move("T1", "W");
  expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "T1" }), "move", { order: 4 });
  move("W", "B");
  expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "W" }), "move", { order: 2 });
});

it("Alt+arrow and Space moves past another group's tab keep the group", () => {
  show("tabs");
  const btn = must(row("T1").querySelector<HTMLButtonElement>(".sb-r"));
  const key = (k: string, altKey = false) => act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey, bubbles: true, cancelable: true })); });
  key("ArrowUp", true);
  expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "T1" }), "move", { order: 1 });
  key(" "); key("End"); key("Enter");
  expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "T1" }), "move", { order: 4 });
});

it("in the Groups view, a drop under a group's heading joins it and says so", async () => {
  folded.value = new Set(["open:thread:grp:g:dev.mini.browser:g1", "open:thread:loose"]);
  show("stacks");
  move("B", "T1");
  expect(sidebarCommand).toHaveBeenLastCalledWith(expect.objectContaining({ id: "B" }), "move", { order: 2, groupId: "g1" });
  await Promise.resolve();
  expect(sbAnnounce.value).toBe("Moved B below T1, into Trip.");
});
