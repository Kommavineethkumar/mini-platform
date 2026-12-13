// @vitest-environment happy-dom
// Kin, round one hundred and eighty-six (state/kinSeen.ts, state/roomsStore.ts `kinSeen`, `kinSeenNames`): a relative that has
// gone is called by the title it had when the sidebar last showed it, in a pulled thread, its Reopen and the row's mark, in the
// Rooms sidebar and in Thread + Lens. Before, a tab closed in the hallway read "A closed tab" and a shell that ended "A Terminal
// session that ended", with nothing to say which. Kept in memory only; never for a private row, never noted or shown while
// someone else may be looking, and let go with the lab off or on another workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinSeen, kinSeenNames, saveAsRoom } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { activeWorkspaceId, apps, contexts, focusedId, layout, toasts, winW } from "../../state/store";
import { sidebarCommand } from "./commands";
import { RoomsList } from "./Rooms";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const TERM = "dev.mini.terminal";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
const RING = tab("t1", { title: "Ring buffers", lastActiveAt: T - 1000 });
const QUEUES = tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: T - 2000 });
const LUNCH = tab("t9", { title: "Lunch menu", lastActiveAt: T - 4000 });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(TERM, "Terminal")];
  sidebarEntries.value = [];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 1, items: [v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  presenting.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); presenting.value = false; resetLabsForTest(); __resetRoomsForTests(""); });

const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId = B) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`), `row ${id}`);
const pull = (id: string) => act(() => { must(rowOf(id).querySelector(".sb-r"), "row button").dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
const items = () => [...root.querySelectorAll<HTMLElement>(".rm-kin-item")];
const markOf = (id: string) => rowOf(id).querySelector(".rm-kin-mark")?.getAttribute("title");
/** The sidebar shows `rows` (the Browser publishing them), as one change. */
const show = (rows: SbEntry[]) => act(() => { sidebarEntries.value = rows; });

describe("a relative that has gone keeps the name it had", () => {
  beforeEach(() => { labKin.value = true; });

  it("a tab closed in the hallway is named in the thread, its Reopen and the mark of the tab opened from it", () => {
    show([RING, QUEUES, LUNCH]);
    draw();
    show([QUEUES, LUNCH]); // Ring buffers is closed; Durable queues still names it as its opener.
    expect(markOf("t2")).toBe("Opened from Ring buffers");
    pull("t2");
    const [item] = items();
    expect(item?.querySelector(".t")?.textContent).toBe("Ring buffers");
    expect(item?.getAttribute("aria-label")).toBe("Ring buffers, opened it, closed");
    expect(item?.getAttribute("aria-disabled")).toBe("true");
    expect(root.querySelector(".rm-kin-head .t")?.textContent).toBe("Opened from Ring buffers");
    expect(root.querySelector(".rm-kin-reopen")?.getAttribute("aria-label")).toBe("Reopen Ring buffers");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("a tab never seen here is still a closed tab, and a title a room kept still wins", () => {
    show([tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t0" }], state: { active: true } })]);
    draw();
    expect(markOf("t2")).toBe("Opened from a closed tab");
    pull("t2");
    expect(items()[0]?.getAttribute("aria-label")).toBe("A closed tab, opened it, closed");

    // A room kept "Ring buffers" for t1: what the room remembers comes before a name noted here.
    layout.value = { mode: 1, items: [v("b", B)] };
    show([{ ...RING, ownerInstance: "b" }, QUEUES]);
    saveAsRoom({ name: "Research" });
    show([QUEUES]);
    act(() => { kinSeen.value = new Map([[K("t1"), "Something else"]]); });
    draw();
    expect(markOf("t2")).toBe("Opened from Ring buffers");
  });

  it("a Terminal session that ended is called by its title", () => {
    const shell: SbEntry = { appId: TERM, id: "z9", kind: "session", title: "zsh · mini", lastActiveAt: T - 500 };
    const page = tab("t5", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: TERM }], state: { active: true } });
    show([shell, page]);
    draw();
    show([page]);
    expect(markOf("t5")).toBe("Opened from zsh · mini");
    pull("t5");
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["zsh · mini, opened it, closed"]);
    // Its process is gone, so nothing offers to bring it back, as before.
    expect(root.querySelector(".rm-kin-reopen, .rm-kin-open, .rm-kin-beside")).toBeNull();
  });

  it("never names a private row: its own mark or its app's, and a row that turns private is forgotten", () => {
    apps.value = [app(B, "Browser"), app(TERM, "Terminal", true)];
    const shell: SbEntry = { appId: TERM, id: "z9", kind: "session", title: "ssh prod-db", lastActiveAt: T - 500 };
    show([RING, QUEUES, shell, tab("t5", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: TERM }] })]);
    expect(kinSeen.value.has(K("z9", TERM))).toBe(false);
    expect(kinSeen.value.get(K("t1"))).toBe("Ring buffers");
    show([{ ...RING, private: true }, QUEUES]);
    expect(kinSeen.value.has(K("t1"))).toBe(false);
    show([QUEUES]);
    draw();
    expect(markOf("t2")).toBe("Opened from a closed tab");
    expect(root.textContent).not.toContain("Ring buffers");
  });

  it("notes and shows nothing while Presenting, and keeps nothing on disk", () => {
    presenting.value = true;
    show([RING, QUEUES]);
    expect(kinSeen.value.size).toBe(0);
    presenting.value = false;
    show([{ ...RING, title: "Ring buffers" }, QUEUES]);
    expect(kinSeen.value.get(K("t1"))).toBe("Ring buffers");
    show([QUEUES]);
    presenting.value = true;
    expect(kinSeenNames.value).toBeUndefined();
    presenting.value = false;
    expect(kinSeenNames.value?.get(K("t1"))).toBe("Ring buffers");
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toContain("Ring buffers");
  });

  it("is let go when the lab is turned off or the workspace changes", () => {
    show([RING, QUEUES]);
    expect(kinSeen.value.size).toBe(2);
    labKin.value = false;
    expect(kinSeen.value.size).toBe(0);
    expect(kinSeenNames.value).toBeUndefined();
    show([QUEUES]); // Ring buffers closed while the lab was off: never noted.
    labKin.value = true;
    draw();
    expect(markOf("t2")).toBe("Opened from a closed tab");

    show([RING, QUEUES]);
    expect(kinSeen.value.size).toBe(2);
    const was = contexts.peek();
    try {
      act(() => { contexts.value = { active: { workspace: "ws-other" }, local: [], accounts: [] } as never; });
      expect(activeWorkspaceId.value).toBe("ws-other");
      expect(kinSeen.value.size).toBe(0);
    } finally {
      act(() => { contexts.value = was; });
    }
  });
});

describe("the same in Thread + Lens", () => {
  beforeEach(() => {
    lensByApp.value = { [B]: "tabs" };
    setSidebarLayout("thread", "window");
    labKin.value = true;
  });

  it("names the closed opener in the mark and the pulled thread", () => {
    act(() => render(h(ThreadList, { onMenu: () => {} }), root));
    show([RING, QUEUES, LUNCH]);
    show([QUEUES, LUNCH]);
    const row = rowOf("t2");
    expect(row.querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Opened from Ring buffers");
    pull("t2");
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened it, closed"]);
  });

  it("with the lab off nothing is noted and nothing is drawn", () => {
    labKin.value = false;
    act(() => render(h(ThreadList, { onMenu: () => {} }), root));
    show([RING, QUEUES]);
    show([QUEUES]);
    expect(kinSeen.value.size).toBe(0);
    expect(rowOf("t2").querySelector(".rm-kin-mark")).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
  });
});
