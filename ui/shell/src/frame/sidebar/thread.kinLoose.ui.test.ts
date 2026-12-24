// @vitest-environment happy-dom
// Kin beside Tidy (kinLoose.tsx): under the loose tray of the default sidebar, each set of loose Browser tabs that came from
// one another gets "4 tabs from the Ring buffers thread" with Stack them and Not now. Nothing is grouped by looking; the
// stack is made only on the press, with Undo; Not now hides the line, with Undo; Tidy's prompt to the Agent carries the sets by
// tab id. With Kin off: nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinLoosePaletteCommands, kinStackTarget, runKinLooseCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { looseNotNow } from "./kinLoose";
import { closeTidy } from "./tidyApply";
import { StacksList } from "./Stacks";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const AG = "dev.mini.agent";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }, { id: "panel", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: T - 1000, openedAt: T - 90_000 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: T - 2000 }),
  tab("t3", { title: "Back pressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: T - 3000 }),
  tab("t9", { title: "Lunch menu", lastActiveAt: T - 4000 }),
  tab("g1", { title: "Grouped", group: { id: "g", title: "Mine" }, lastActiveAt: T - 5000 }),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(AG, "Agent"), app("editor", "Editor")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  toasts.value = [];
  looseNotNow.value = new Set();
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { closeTidy(); act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
const offers = () => [...root.querySelectorAll<HTMLElement>(".kin-loose > li")];
const btn = (el: Element, sel: string) => must(el.querySelector<HTMLButtonElement>(sel), sel);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("Kin beside Tidy, lab off", () => {
  it("offers nothing and Tidy's prompt says nothing of kin", () => {
    draw();
    expect(root.querySelector(".sb-loose")).not.toBeNull();
    expect(root.querySelector(".kin-loose")).toBeNull();
    act(() => btn(root, ".sb-tidy").click());
    act(() => btn(root, ".tidy-agent").click());
    const agent = must(layout.value.items.find((x) => x.appId === AG), "agent view");
    expect(String((agent.params as { prompt?: unknown } | undefined)?.prompt)).not.toContain("came from one another");
  });
});

describe("Kin beside Tidy, lab on", () => {
  beforeEach(() => { labKin.value = true; });

  it("names the set after where its thread starts and groups nothing by looking", () => {
    draw();
    const [o, ...rest] = offers();
    expect(rest).toEqual([]);
    expect(btn(o, ".t").textContent).toBe("3 tabs from the Ring buffers thread");
    expect(btn(o, ".kin-loose-stack").getAttribute("aria-label")).toBe("Group 3 tabs from the Ring buffers thread");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("pulls the thread from its words, and back", () => {
    draw();
    act(() => btn(must(offers()[0]), ".t").click());
    expect(kinShown.value).toBe(keyOf(must(ROWS[0])));
    expect(btn(must(offers()[0]), ".t").getAttribute("aria-pressed")).toBe("true");
    act(() => btn(must(offers()[0]), ".t").click());
    expect(kinShown.value).toBeNull();
  });

  it("stacks the set on the press, tab ids only, with Undo that the Browser checks", async () => {
    draw();
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
    act(() => btn(must(offers()[0]), ".kin-loose-stack").click());
    await flush();
    const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect((e as SbEntry).id).toBe("t1");
    expect(cmd).toBe("action");
    expect(extra).toEqual({ action: "kin:stack", with: ["t2", "t3"] });
    const t = must(toasts.value.at(-1), "toast");
    expect(t.text).toBe("Grouped 3 tabs from this thread.");
    expect(t.action).toBe("Undo");
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(t.onAction, "undo")());
    await flush();
    const [, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect(ucmd).toBe("action");
    expect(uextra).toEqual({ action: "kin:unstack:g_k", expect: ["t1", "t2", "t3"] });
  });

  it("says so when the Browser makes no stack, and leaves the offer", async () => {
    draw();
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    act(() => btn(must(offers()[0]), ".kin-loose-stack").click());
    await flush();
    expect(politeText.value).toBe("No group was made.");
    expect(offers()).toHaveLength(1);
  });

  it("Not now hides the offer for this session", async () => {
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    expect(offers()).toEqual([]);
    expect(politeText.value).toBe("Not now. 3 tabs from the Ring buffers thread stay ungrouped.");
    draw();
    expect(offers()).toEqual([]);
  });

  it("Not now toasts with Undo for ten seconds, naming no tab or thread", async () => {
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    const t = must(toasts.value.at(-1), "toast");
    expect([t.text, t.action, t.ttl]).toEqual(["Not now. These 3 tabs stay ungrouped.", "Undo", 10_000]);
    expect(t.undo).toBe(true);
    expect(t.text).not.toMatch(/Ring|Durable|Back pressure|Lunch|Grouped|Page /);
    expect(politeText.value).toBe("Not now. 3 tabs from the Ring buffers thread stay ungrouped.");
  });

  it("Undo on Not now's toast brings the line back and says so, sending nothing to the Browser", async () => {
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    expect(offers()).toEqual([]);
    const t = must(toasts.value.at(-1), "toast");
    act(() => must(t.onAction, "undo")());
    await flush();
    expect(offers()).toHaveLength(1);
    expect(btn(must(offers()[0]), ".t").textContent).toBe("3 tabs from the Ring buffers thread");
    expect(politeText.value).toBe("Offered again: Group 3 tabs from the Ring buffers thread.");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("Undo takes back only its own Not now", async () => {
    looseNotNow.value = new Set(["other"]);
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    expect(looseNotNow.value.size).toBe(2);
    act(() => must(must(toasts.value.at(-1), "toast").onAction, "undo")());
    await flush();
    expect([...looseNotNow.value]).toEqual(["other"]);
    expect(offers()).toHaveLength(1);
  });

  it("Undo does nothing with Kin off, or a second time", async () => {
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    const undo = must(must(toasts.value.at(-1), "toast").onAction, "undo");
    const hidden = looseNotNow.value;
    labKin.value = false;
    act(() => undo());
    await flush();
    expect(looseNotNow.value).toBe(hidden);
    expect(politeText.value).toBe("Not now. 3 tabs from the Ring buffers thread stay ungrouped.");
    labKin.value = true;
    act(() => undo());
    await flush();
    expect(politeText.value).toBe("Offered again: Group 3 tabs from the Ring buffers thread.");
    const shown = looseNotNow.value;
    politeText.value = "";
    act(() => undo());
    await flush();
    expect(looseNotNow.value).toBe(shown);
    expect(politeText.value).toBe("");
    expect(offers()).toHaveLength(1);
  });

  it("offers nothing for a thread through a private tab", () => {
    sidebarEntries.value = [tab("p", { private: true }), tab("a", { from: [{ rel: "opened", id: "p" }] }), tab("b", { from: [{ rel: "opened", id: "p" }] })];
    draw();
    expect(offers()).toEqual([]);
  });

  it("gives Tidy's prompt the set by tab id", () => {
    draw();
    act(() => btn(root, ".sb-tidy").click());
    act(() => btn(root, ".tidy-agent").click());
    const agent = must(layout.value.items.find((x) => x.appId === AG), "agent view");
    const prompt = String((agent.params as { prompt?: unknown } | undefined)?.prompt);
    expect(prompt).toContain("came from one another");
    expect(prompt).toContain("- tab ids t1, t2, t3");
  });

  it("shows in the Stacks layout too, as words with no thread to pull", () => {
    act(() => render(h(StacksList, { onMenu: vi.fn() }), root));
    const [o] = offers();
    expect(must(o).querySelector("button.t")).toBeNull();
    expect(must(o).querySelector("span.t")?.textContent).toBe("3 tabs from the Ring buffers thread");
    expect(must(o).querySelector(".kin-loose-stack")).not.toBeNull();
  });
});

describe("the palette", () => {
  const cmd = (name: string) => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === name), name);
  // One row per loose set, named by the set's key; these tests have one set (the Ring buffers thread).
  const rows = () => kinLoosePaletteCommands();
  const offered = () => rows().length > 0 && rows().every((r) => r.available());
  const title = () => must(rows()[0], "row").title;
  const run = () => act(() => { runKinLooseCommand(must(rows()[0], "row").name); });
  // The editor in front: no "Stack N tabs from this thread" for the tab in front, so the loose set is the palette's own row.
  beforeEach(() => { focusedId.value = "e"; });

  it("offers nothing with Kin off", () => {
    expect(rows()).toEqual([]);
    expect(ROOMS_PALETTE_COMMANDS.some((c) => c.name.startsWith("rooms.kinLoose"))).toBe(false);
  });

  it("offers the set the tray lists first, and stacks it with the tray's ids-only message and Undo", async () => {
    labKin.value = true;
    expect(offered()).toBe(true);
    expect(title()).toBe("Group 3 tabs from the Ring buffers thread");
    expect(kinStackTarget()).toBeNull();
    paletteOpen.value = true;
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_p", ids: ["t1", "t2", "t3"] });
    run();
    expect(paletteOpen.value).toBe(false);
    await flush();
    const [e, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect([(e as SbEntry).id, c, extra]).toEqual(["t1", "action", { action: "kin:stack", with: ["t2", "t3"] }]);
    expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|Back/);
    const t = must(toasts.value.at(-1), "toast");
    expect([t.text, t.action]).toEqual(["Grouped 3 tabs from this thread.", "Undo"]);
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(t.onAction, "undo")());
    await flush();
    const [, uc, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect([uc, uextra]).toEqual(["action", { action: "kin:unstack:g_p", expect: ["t1", "t2", "t3"] }]);
  });

  it("is not offered after Not now", () => {
    labKin.value = true;
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    expect(offered()).toBe(false);
  });

  it("is offered again after Undo on Not now", () => {
    labKin.value = true;
    draw();
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    expect(offered()).toBe(false);
    act(() => must(must(toasts.value.at(-1), "toast").onAction, "undo")());
    expect(offered()).toBe(true);
    expect(title()).toBe("Group 3 tabs from the Ring buffers thread");
  });

  it("is not offered for a thread through a private tab", () => {
    labKin.value = true;
    sidebarEntries.value = [tab("p", { private: true }), tab("a", { from: [{ rel: "opened", id: "p" }] }), tab("b", { from: [{ rel: "opened", id: "p" }] })];
    expect(offered()).toBe(false);
  });

  it("is not offered for fewer than two tabs that can stack", () => {
    labKin.value = true;
    sidebarEntries.value = [tab("t1", { title: "Ring buffers" }), tab("t2", { from: [{ rel: "opened", id: "t1" }], pinned: true }), tab("t9")];
    expect(offered()).toBe(false);
  });

  it("leaves the row to Stack N tabs from this thread when that gathers the same tabs", () => {
    labKin.value = true;
    focusedId.value = "b";
    // Different tabs: both rows, each with its own words.
    expect(must(kinStackTarget(), "front plan").tabs.map((x) => x.id)).toEqual(["t1", "t2"]);
    expect([cmd("rooms.kinStack").available(), offered()]).toEqual([true, true]);
    expect(title()).toBe("Group 3 tabs from the Ring buffers thread");
    // The same tabs: only Stack N tabs from this thread.
    sidebarEntries.value = [must(ROWS[0]), must(ROWS[1]), must(ROWS[3])];
    expect(must(kinStackTarget(), "front plan").tabs.map((x) => x.id)).toEqual(["t1", "t2"]);
    expect(cmd("rooms.kinStack").available()).toBe(true);
    expect(offered()).toBe(false);
  });

  it("is offered in the Rooms layout too", () => {
    labKin.value = true;
    setSidebarLayout("rooms", "window");
    expect(offered()).toBe(true);
    expect(title()).toBe("Group 3 tabs from the Ring buffers thread");
  });

  it("says so when the Browser makes no stack", async () => {
    labKin.value = true;
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    run();
    await flush();
    expect(politeText.value).toBe("No group was made.");
  });

  it("still runs the old name for the first set, for a menu or shortcut that sends it", async () => {
    labKin.value = true;
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_o", ids: ["t1", "t2", "t3"] });
    act(() => must(ROOMS_COMMANDS["rooms.kinLoose"], "rooms.kinLoose")());
    await flush();
    const [e, , extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect([(e as SbEntry).id, extra]).toEqual(["t1", { action: "kin:stack", with: ["t2", "t3"] }]);
  });
});
