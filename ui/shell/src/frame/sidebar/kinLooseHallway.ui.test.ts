// @vitest-environment happy-dom
// Kin, round seventy-four: the Rooms hallway draws the loose tray's offer lines ("4 tabs from the Ring buffers thread", with
// Stack them and Not now), the same component and the same sets the palette offers, up to three in the tray's order. Not now
// is one per session for the tray, the hallway and the palette alike. With Kin off: nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { kinLoosePaletteCommands, kinStackTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { looseNotNow } from "./kinLoose";
import { RoomsList } from "./Rooms";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
let at = 0;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => {
  at += 1;
  return { appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 90_000 + at, lastActiveAt: T - 10_000 + at, ownerInstance: "b", ...extra };
};
const from = (id: string) => ({ from: [{ rel: "opened" as const, id }] });
/** Four sets: Ring buffers (4 tabs), Durable queues (3), Back pressure (2), Lunch (2, the fourth). */
const sets = (): SbEntry[] => [
  tab("a1", { title: "Ring buffers" }), tab("a2", from("a1")), tab("a3", from("a2")), tab("a4", from("a1")),
  tab("b1", { title: "Durable queues" }), tab("b2", from("b1")), tab("b3", from("b1")),
  tab("c1", { title: "Back pressure" }), tab("c2", from("c1")),
  tab("d1", { title: "Lunch" }), tab("d2", from("d1")),
];
const WORDS = ["4 tabs from the Ring buffers thread", "3 tabs from the Durable queues thread", "2 tabs from the Back pressure thread"];

let root: HTMLElement;
let tray: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  tray = document.createElement("div");
  document.body.append(root, tray);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor")];
  sidebarEntries.value = sets();
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  // The editor in front: no "Stack N tabs from this thread" for the tab in front.
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "e";
  toasts.value = [];
  looseNotNow.value = new Set();
  resetLabsForTest();
  __resetRoomsForTests("");
  setSidebarLayout("rooms", "window");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => {
  act(() => { render(null, root); render(null, tray); });
  root.remove();
  tray.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});
const draw = () => act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));
const drawTray = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), tray));
const hall = () => must(root.querySelector<HTMLElement>(".rm-hall"), "hallway");
const offers = (el: Element = hall()) => [...el.querySelectorAll<HTMLElement>(".kin-loose > li")];
const words = (el?: Element) => offers(el).map((o) => o.querySelector(".t")?.textContent);
const btn = (el: Element, sel: string) => must(el.querySelector<HTMLButtonElement>(sel), sel);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const frame = () => act(async () => { await new Promise((r) => { requestAnimationFrame(() => r(null)); }); });
const titles = () => kinLoosePaletteCommands().map((r) => r.title);

describe("offer lines in the Rooms hallway, Kin off", () => {
  it("draws nothing, and the hallway is as before", () => {
    draw();
    expect(root.querySelector(".kin-loose")).toBeNull();
    expect(hall().querySelector(".rm-hall-head")).not.toBeNull();
    expect(hall().querySelectorAll("[data-entry]").length).toBe(11);
    expect(titles()).toEqual([]);
  });
});

describe("offer lines in the Rooms hallway, Kin on", () => {
  beforeEach(() => { labKin.value = true; });

  it("lists the tray's sets in the tray's order, at most three, under the hallway's bar", () => {
    draw();
    expect(words()).toEqual(WORDS);
    const list = must(hall().querySelector(".kin-loose"), "offer lines");
    expect(list.previousElementSibling?.classList.contains("rm-hall-head")).toBe(true);
    // The same sets as the default sidebar's tray and the palette, in the same order.
    setSidebarLayout("thread", "window");
    drawTray();
    expect(words(tray)).toEqual(WORDS);
    expect(titles()).toEqual(WORDS.map((w) => `Group ${w}`));
  });

  it("stays while the hallway is folded, as the tray's lines do", () => {
    draw();
    act(() => btn(hall(), ".rm-hall-head button").click());
    expect(hall().querySelectorAll("[data-entry]").length).toBe(0);
    expect(words()).toEqual(WORDS);
  });

  it("Stack them stacks only that set, tab ids only, with Undo, and the keyboard goes to the hallway's bar", async () => {
    draw();
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_h", ids: ["b1", "b2", "b3"] });
    const stack = btn(must(offers()[1]), ".kin-loose-stack");
    stack.focus();
    act(() => stack.click());
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls).toHaveLength(1);
    const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect([(e as SbEntry).id, cmd, extra]).toEqual(["b1", "action", { action: "kin:stack", with: ["b2", "b3"] }]);
    const t = must(toasts.value.at(-1), "toast");
    expect([t.text, t.action, t.ttl]).toEqual(["Grouped 3 tabs from this thread.", "Undo", 10_000]);
    await frame();
    expect(document.activeElement).toBe(btn(hall(), ".rm-hall-head button"));
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(t.onAction, "undo")());
    await flush();
    const [, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect([ucmd, uextra]).toEqual(["action", { action: "kin:unstack:g_h", expect: ["b1", "b2", "b3"] }]);
  });

  it("Not now in the hallway hides that set in the palette too, with Undo, and the keyboard goes to the next line", async () => {
    draw();
    act(() => btn(must(offers()[1]), ".kin-loose-not").click());
    await flush();
    expect(words()).toEqual([WORDS[0], WORDS[2]]);
    expect(titles()).toEqual([`Group ${WORDS[0]}`, `Group ${WORDS[2]}`]);
    expect(politeText.value).toBe("Not now. 3 tabs from the Durable queues thread stay ungrouped.");
    const t = must(toasts.value.at(-1), "toast");
    expect([t.text, t.action]).toEqual(["Not now. These 3 tabs stay ungrouped.", "Undo"]);
    await frame();
    expect(document.activeElement).toBe(btn(must(offers()[0]), ".kin-loose-stack"));
    act(() => must(t.onAction, "undo")());
    await flush();
    expect(words()).toEqual(WORDS);
    expect(titles()).toEqual(WORDS.map((w) => `Group ${w}`));
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("Not now on the last line moves the keyboard to the hallway's bar", async () => {
    sidebarEntries.value = sets().slice(0, 4);
    draw();
    expect(words()).toEqual([WORDS[0]]);
    act(() => btn(must(offers()[0]), ".kin-loose-not").click());
    await flush();
    expect(root.querySelector(".kin-loose")).toBeNull();
    await frame();
    expect(document.activeElement).toBe(btn(hall(), ".rm-hall-head button"));
  });

  it("Not now in the tray hides that set in the hallway too, and Undo brings it back in both", async () => {
    setSidebarLayout("thread", "window");
    drawTray();
    act(() => btn(must(offers(tray)[0]), ".kin-loose-not").click());
    await flush();
    expect(words(tray)).toEqual([WORDS[1], WORDS[2]]);
    setSidebarLayout("rooms", "window");
    draw();
    expect(words()).toEqual([WORDS[1], WORDS[2]]);
    act(() => must(must(toasts.value.at(-1), "toast").onAction, "undo")());
    await flush();
    expect(words()).toEqual(WORDS);
    expect(words(tray)).toEqual(WORDS);
  });

  it("pulls the thread from its words, and back", () => {
    draw();
    act(() => btn(must(offers()[0]), ".t").click());
    expect(kinShown.value).toBe(keyOf(must(sets()[0])));
    expect(btn(must(offers()[0]), ".t").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    act(() => btn(must(offers()[0]), ".t").click());
    expect(kinShown.value).toBeNull();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("offers nothing for a thread through a private tab", () => {
    sidebarEntries.value = [
      tab("p", { private: true }), tab("x", from("p")), tab("y", from("p")),
      tab("c1", { title: "Back pressure" }), tab("c2", from("c1")),
    ];
    draw();
    expect(words()).toEqual(["2 tabs from the Back pressure thread"]);
    expect(must(hall().querySelector(".kin-loose"), "offer lines").textContent).not.toMatch(/Page [pxy]/);
  });

  it("offers nothing for fewer than two tabs that can stack", () => {
    sidebarEntries.value = [tab("t1", { title: "Ring buffers" }), tab("t2", { ...from("t1"), pinned: true }), tab("t9")];
    draw();
    expect(root.querySelector(".kin-loose")).toBeNull();
  });

  it("leaves a set to Stack N tabs from this thread when that gathers the same tabs", () => {
    const ring = tab("t1", { title: "Ring buffers", state: { active: true } });
    sidebarEntries.value = [ring, tab("t2", from("t1")), tab("t9")];
    focusedId.value = "b";
    draw();
    expect(must(kinStackTarget(), "front plan").tabs.map((x) => x.id)).toEqual(["t1", "t2"]);
    expect(root.querySelector(".kin-loose")).toBeNull();
    focusedId.value = "e";
    draw();
    expect(words()).toEqual(["2 tabs from the Ring buffers thread"]);
  });

  it("draws no empty list when the hallway has no loose sets", () => {
    sidebarEntries.value = [tab("t1"), tab("t2"), tab("t3")];
    draw();
    expect(root.querySelector(".kin-loose")).toBeNull();
    expect(hall().querySelector("ul")).toBeNull();
    expect(hall().querySelectorAll("[data-entry]").length).toBe(3);
  });
});
