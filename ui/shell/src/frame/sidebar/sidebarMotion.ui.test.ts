// @vitest-environment happy-dom
// The sidebar answers a press with motion and is otherwise still (sidebarMotion.ts): rows, folds, tiles, another view and the light of
// the view switch. What each one plays is the kit's and tested there; here is that the sidebar plays it, where and when.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts } from "@mini/kit";
import { apps, focusedId, layout, sidebarSheet, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, lensByApp, now, setLens, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

interface Played { el: HTMLElement; frames: Keyframe[]; cancel: () => void; onfinish: (() => void) | null; oncancel: (() => void) | null }
const at = (hour: number) => new Date(2026, 10, 10, hour).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: at(14), ...extra });
const trip = { id: "g", title: "Trip" };
const TABS = [tab("Docs"), tab("Spec"), tab("Sea", { group: trip }), tab("Sun", { group: trip }), tab("Mail")];

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
let played: Played[] = [];
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const a: Played = { el: this, frames, onfinish: null, oncancel: null, cancel: () => a.oncancel?.() };
    played.push(a);
    return a;
  };
  // happy-dom lays nothing out: every row and heading is 40 px tall, one under the other, and what holds them starts with its first.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const line = ".sb-item:not([data-exit]), .sb-secrow, .th-ghead, .sb-loose";
    const lines = [...document.querySelectorAll(line)];
    const i = lines.indexOf(this.matches(line) ? this : this.querySelector(line) ?? this.closest(line) ?? this);
    const top = Math.max(0, i) * 40;
    return { left: 0, top, right: 200, bottom: top + 40, width: 200, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }, { id: "notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "notes-view", appId: "notes", viewId: "main", slot: "pane" }] }; focusedId.value = "notes-view";
  winW.value = 1200; sidebarSheet.value = false; folded.value = new Set(); now.value = at(15);
  sidebarLayout.value = "browser";
  sidebarEntries.value = TABS;
  applyMotion("full");
  act(() => render(h(Sidebar, { sheet: false }), root));
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
  played = [];
});
afterEach(() => {
  clearGhosts();
  act(() => render(null, root)); root.remove(); document.body.innerHTML = "";
  sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; lensByApp.value = {};
  delete proto.animate;
  applyMotion("system");
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const set = (list: SbEntry[]) => act(() => { sidebarEntries.value = list; });
const without = (...ids: string[]) => TABS.filter((e) => !ids.includes(e.id));
const row = (title: string) => must([...root.querySelectorAll<HTMLElement>(".sb-item:not([data-exit])")].find((el) => el.querySelector(".t")?.textContent === title), title);
const of = (title: string) => played.filter((p) => p.el.classList.contains("sb-item") && !p.el.hasAttribute("data-exit") && p.el.querySelector(".t")?.textContent === title);
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); await act(async () => {}); };

describe("rows", () => {
  it("a tab that closes fades where it stood and the ones under it come up", () => {
    set(without("Spec"));
    expect([...root.querySelectorAll("[data-exit]")].map((n) => n.querySelector(".t")?.textContent)).toEqual(["Spec"]);
    expect(of("Docs")).toEqual([]);
    expect(of("Mail")[0]?.frames[0]).toEqual({ transform: "translate(0px, 40px)" });
  });
  it("a tab that opens settles in, and one that changes group travels", () => {
    set([...TABS, tab("New")]);
    expect(of("New")[0]?.frames[0]).toMatchObject({ opacity: 0 });
    played = [];
    set([...TABS.map((e) => (e.id === "Sea" ? tab("Sea") : e)), tab("New")]);
    expect(String(of("Sea")[0]?.frames[0]?.transform)).toMatch(/^translate/);
  });
  it("nothing moves for a change that came by itself, nor with motion off", () => {
    const t = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(t + 60_000);
    set(without("Spec"));
    expect(played).toEqual([]);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })); });
    applyMotion("off");
    set(TABS);
    expect(played).toEqual([]);
  });
});

describe("folds", () => {
  it("a group that folds lets what is under it come up, and what it opens drops in", async () => {
    const head = must(row("Trip").querySelector<HTMLElement>(".sb-r"), "group");
    await click(head);
    expect(root.textContent).not.toContain("Sun");
    expect(of("Mail")[0]?.frames[0]).toEqual({ transform: "translate(0px, 80px)" });
    played = [];
    await click(head);
    expect(of("Sun")[0]?.frames[0]).toMatchObject({ opacity: 0 });
    expect(of("Mail")[0]?.frames[0]).toEqual({ transform: "translate(0px, -80px)" });
  });
  it("reduced motion fades what opened and slides nothing", async () => {
    applyMotion("reduced");
    const head = must(row("Trip").querySelector<HTMLElement>(".sb-r"), "group");
    await click(head); await click(head);
    expect(of("Sun")[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(of("Mail")).toEqual([]);
  });
  it("a press on a row is no fold: it opens the tab and nothing is measured for it", async () => {
    await click(must(row("Docs").querySelector(".sb-r"), "Docs"));
    expect(played).toEqual([]);
  });
});

describe("another view", () => {
  it("settles the list as a whole, and the light of the switch goes to the view that was picked", async () => {
    act(() => { sidebarLayout.value = "thread"; setLens("notes", "tabs"); });
    const lens = must(root.querySelector<HTMLElement>(".th-lens"), "view switch");
    const buttons = [...lens.querySelectorAll<HTMLElement>('[role="radio"]')];
    buttons.forEach((b, i) => { Object.defineProperty(b, "offsetLeft", { value: i * 60 }); Object.defineProperty(b, "offsetWidth", { value: 50 }); });
    act(() => setLens("notes", "day"));
    played = [];
    await click(must(buttons[1], "Groups"));
    expect(played.filter((p) => p.el.matches("nav.sb-scroll"))).toHaveLength(1);
    expect(played.filter((p) => p.el.classList.contains("sb-item"))).toEqual([]);
    const light = must(played.find((p) => p.el.className === "th-glide"), "light");
    expect(light.frames).toEqual([{ left: "0px", width: "50px" }, { left: "60px", width: "50px" }]);
    expect(lens.hasAttribute("data-gliding")).toBe(true);
    light.onfinish?.();
    expect(lens.hasAttribute("data-gliding")).toBe(false);
    expect(lens.querySelector(".th-glide")).toBeNull();
  });
});

it("a mark on a row pops as it comes, and the ring of a page that loads does not", () => {
  const change = (state: SbEntry["state"]) => set(TABS.map((e) => (e.id === "Mail" ? { ...e, state } : e)));
  change({ unread: true });
  expect(played.map((p) => p.el.className)).toEqual(["sb-dot"]);
  played = [];
  change({ loading: true }); change({});
  expect(played).toEqual([]);
});
