// @vitest-environment happy-dom
// Agent presence in the sidebar (TAB-22): a chat whose run is going carries the step as a live line under its title and the run
// is not drawn twice; a run that waits on the person wears the "Needs you" ring; a run drawn alone leads with its chat.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { DEFAULT_ROW_SHOW } from "../../state/rowFacts";
import { rowShow } from "../../state/sidebar";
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

afterEach(() => { act(() => render(null, root)); rowShow.value = DEFAULT_ROW_SHOW; vi.clearAllMocks(); });

it("puts the step the run is on under the chat's title, once", () => {
  draw({ entry: chat, children: [{ entry: run(), children: [] }] });
  expect(rows()).toHaveLength(1);
  const row = first();
  expect(row.classList.contains("sb-live-row")).toBe(true);
  expect(row.querySelector(".sb-two .t")?.textContent).toBe("Ring buffers");
  expect(row.querySelector(".sb-live")?.textContent).toBe("Comparing 212 rows…");
  expect(row.classList.contains("needs")).toBe(false);
  expect(row.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("Comparing 212 rows…");
  // The run's spinner stays on the row that carries it; a waiting run has none.
  expect(row.querySelector(".sb-right .mini-spin")).not.toBeNull();
  draw({ entry: chat, children: [{ entry: waits(), children: [] }] });
  expect(root.querySelector(".sb-right .mini-spin")).toBeNull();
});

it("keeps the chat's other children as rows of their own", () => {
  const tab: SbEntry = { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Fares", url: "https://fares.example/", parentId: "c1" };
  draw({ entry: chat, children: [{ entry: tab, children: [] }, { entry: run(), children: [] }] });
  expect(rows().map((r) => r.dataset.entry?.split("\u001f")[1])).toEqual(["c1", "t1"]);
  expect(root.querySelector(".sb-disc")).not.toBeNull();
});

it("rings a row whose run waits on the person, and says so", () => {
  draw({ entry: chat, children: [{ entry: waits(), children: [] }] });
  const row = first();
  expect(row.classList.contains("needs")).toBe(true);
  expect(row.querySelector(".sb-live")?.textContent).toBe("Needs your approval");
  expect(row.querySelector(".sb-r")?.getAttribute("aria-label")).toMatch(/needs you$/);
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

it("leads a run drawn alone with its chat and puts the step under it", () => {
  draw({ entry: run(), children: [] });
  const row = first();
  expect(row.querySelector(".sb-two .t")?.textContent).toBe("Ring buffers");
  expect(row.querySelector(".sb-live")?.textContent).toBe("Comparing 212 rows…");
  // The subtitle is the first line now, so it is not drawn again as the detail.
  rowShow.value = { ...DEFAULT_ROW_SHOW, detail: true };
  draw({ entry: run(), children: [] });
  expect(root.querySelector(".sb-sub")).toBeNull();
  draw({ entry: waits(), children: [] });
  expect(first().classList.contains("needs")).toBe(true);
});

it("leaves ordinary rows, interrupted runs and redacted runs as they were", () => {
  draw({ entry: { ...chat, state: {} }, children: [] });
  expect(root.querySelector(".sb-live")).toBeNull();
  draw({ entry: run({ title: "Interrupted", state: { unread: true } }), children: [] });
  expect(root.querySelector(".sb-live")).toBeNull();
  expect(first().querySelector(".t")?.textContent).toBe("Interrupted");
  draw({ entry: run({ title: "Private run", subtitle: undefined, redacted: true }), children: [] });
  expect(root.querySelector(".sb-live")).toBeNull();
});
