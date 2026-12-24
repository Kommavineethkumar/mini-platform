// @vitest-environment happy-dom
// Agent presence in the sidebar (TAB-22): a chat whose run is going keeps its one line and carries one small mark, the run is not
// drawn twice, and the step is in the tooltip and the spoken name; a run that waits, or stopped, has a mark of its own shape.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { DEFAULT_ROW_SHOW } from "../../state/rowFacts";
import { rowShow, sidebarEntries } from "../../state/sidebar";
import { apps } from "../../state/store";
import type { Node, SbEntry } from "../../state/sidebarModel";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ done: true })) }));

const AGENT = "dev.mini.agent";
const root = document.createElement("div");
document.body.appendChild(root);
const chat: SbEntry = { appId: AGENT, id: "c1", kind: "chat", title: "Ring buffers", state: { agent: true }, actions: [{ id: "archive", label: "Archive" }] };
const run = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: AGENT, id: "run:r1", kind: "run", title: "Comparing 212 rows…", subtitle: "Ring buffers", parentId: "c1",
  state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run", destructive: true }], ...extra,
});
const waits = () => run({ title: "Needs your approval", state: { agent: true } });
const draw = (node: Node, onMenu: (m: MenuAt) => void = () => {}) => act(() => render(h(EntryRow, { node, onMenu }), root));
const rows = () => [...root.querySelectorAll<HTMLElement>(".sb-item")];
const first = (): HTMLElement => { const r = root.querySelector<HTMLElement>(".sb-item"); if (!r) throw new Error("no row"); return r; };

afterEach(() => { act(() => render(null, root)); rowShow.value = DEFAULT_ROW_SHOW; sidebarEntries.value = []; apps.value = []; vi.clearAllMocks(); });

const mark = (el: HTMLElement = first()) => [...el.querySelectorAll<HTMLElement>(".sb-run")].map((m) => m.dataset.run);

it("marks a chat whose run is going, on its one line, and draws no second row", () => {
  draw({ entry: { ...chat, state: {} }, children: [] });
  const calm = first().querySelector(".sb-r")?.children.length;
  draw({ entry: chat, children: [{ entry: run(), children: [] }] });
  expect(rows()).toHaveLength(1);
  const row = first();
  expect(row.querySelector(".t")?.textContent).toBe("Ring buffers");
  expect(row.textContent).not.toContain("Comparing");
  // The same boxes as a row at rest: the name keeps its place, and the icon has no second mark on it.
  expect(row.querySelector(".sb-r")?.children.length).toBe(calm);
  expect(row.querySelector(".sb-fb")).toBeNull();
  expect(mark()).toEqual(["working"]);
  expect(row.querySelector(".sb-run .mini-spin")).not.toBeNull();
  expect(row.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("Comparing 212 rows…");
  expect(row.querySelector(".sb-r")?.getAttribute("title")).toBe("Ring buffers\nComparing 212 rows…");
});

it("finds the run of a chat in a list that does not nest", () => {
  apps.value = [{ id: AGENT, enabled: true, scope: { kind: "local" }, manifest: { id: AGENT, name: "Agent", capabilities: [] } }] as never;
  sidebarEntries.value = [chat, run()];
  draw({ entry: chat, children: [] });
  expect(mark()).toEqual(["working"]);
  act(() => { sidebarEntries.value = [chat, waits()]; });
  expect(mark()).toEqual(["needs"]);
  act(() => { sidebarEntries.value = [chat]; });
  expect(mark()).toEqual([]);
});

it("draws no turning ring when the person turned Activity off, and still says that a run waits", () => {
  rowShow.value = { ...DEFAULT_ROW_SHOW, activity: false };
  draw({ entry: chat, children: [{ entry: run(), children: [] }] });
  expect(mark()).toEqual([]);
  draw({ entry: chat, children: [{ entry: waits(), children: [] }] });
  expect(mark()).toEqual(["needs"]);
});

it("keeps the chat's other children as rows of their own", () => {
  const tab: SbEntry = { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Fares", url: "https://fares.example/", parentId: "c1" };
  draw({ entry: chat, children: [{ entry: tab, children: [] }, { entry: run(), children: [] }] });
  expect(rows().map((r) => r.dataset.entry?.split("\u001f")[1])).toEqual(["c1", "t1"]);
  expect(root.querySelector(".sb-disc")).not.toBeNull();
});

it("tells a run that waits on the person and one that stopped apart by shape and in words, with no dot beside them", () => {
  const unread = { ...chat, state: { agent: true, unread: true } };
  draw({ entry: unread, children: [{ entry: waits(), children: [] }] });
  expect(mark()).toEqual(["needs"]);
  const hand = first().querySelector(".sb-run svg")?.innerHTML;
  expect(first().querySelector(".mini-spin, .sb-dot")).toBeNull();
  expect(first().querySelector(".sb-r")?.getAttribute("aria-label")).toMatch(/Needs your approval, needs you$/);
  draw({ entry: { ...unread, state: { unread: true } }, children: [{ entry: run({ title: "Interrupted", state: { unread: true } }), children: [] }] });
  expect(rows()).toHaveLength(1);
  expect(mark()).toEqual(["stopped"]);
  expect(first().querySelector(".sb-run svg")?.innerHTML).not.toBe(hand);
  expect(first().querySelector(".mini-spin, .sb-dot")).toBeNull();
  expect(first().querySelector(".sb-r")?.getAttribute("aria-label")).toMatch(/Interrupted, stopped$/);
});

it("offers the run's own actions on the row that carries it", async () => {
  const onMenu = vi.fn();
  draw({ entry: chat, children: [{ entry: run(), children: [] }] }, onMenu);
  act(() => { first().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 4, clientY: 5 })); });
  const m = onMenu.mock.calls[0]?.[0] as MenuAt;
  expect(m.e.id).toBe("c1");
  expect(m.run?.id).toBe("run:r1");
  const onClose = vi.fn();
  act(() => render(h(EntryMenu, { m, onClose, onSnooze: () => {} }), root));
  const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  expect(items.map((i) => i.textContent?.trim())).toEqual(expect.arrayContaining(["Archive", "Stop run"]));
  await act(async () => { items.find((i) => i.textContent?.includes("Stop run"))?.click(); });
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "run:r1" }), "action", { action: "stop" });
});

it("names a run drawn alone by its chat", () => {
  draw({ entry: run(), children: [] });
  expect(first().querySelector(".t")?.textContent).toBe("Ring buffers");
  expect(mark()).toEqual(["working"]);
  // The subtitle is the name now, so it is not drawn again as the detail.
  rowShow.value = { ...DEFAULT_ROW_SHOW, detail: true };
  draw({ entry: run(), children: [] });
  expect(root.querySelector(".sb-sub")).toBeNull();
  draw({ entry: waits(), children: [] });
  expect(mark()).toEqual(["needs"]);
});

it("leaves ordinary rows and redacted runs as they were", () => {
  draw({ entry: { ...chat, state: {} }, children: [] });
  expect(mark()).toEqual([]);
  draw({ entry: run({ title: "Private run", subtitle: undefined, redacted: true }), children: [] });
  expect(first().querySelector(".t")?.textContent).toBe("Private run");
});
