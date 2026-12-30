// @vitest-environment happy-dom
// What needs you, first (lab `labs.attention`) in the sidebar: the Tabs lens and the Stacks layout put rows that wait on the
// person first, then finished rows nobody has looked at, then rows still working; a latched row keeps its Unread dot after
// its app dropped the mark; and nothing moves while the pointer is on the list. Pure rules: state/attention.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { ATTENTION_KEY, ATTENTION_RELEASE_MS, __resetAttentionForTests, wireAttention } from "../../state/attentionStore";
import { labAttention } from "../../state/labSignals";
import { chosenPile, folded, lensByApp, now, sidebarEntries, sidebarLoaded } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, pendingRequests } from "../../state/store";
import { useAttentionHold } from "./attentionHold";
import { sbDrag } from "./dnd";
import { StacksList } from "./Stacks";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const AGENT = "agent", BROWSER = "browser";
const at = (hour: number, minute = 0) => new Date(2026, 11, 10, hour, minute).getTime();
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [] } });
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...extra });
const chat = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: id, ...extra });
const waitingRun = (id: string, parentId: string, lastActiveAt: number): SbEntry => ({ appId: AGENT, id: `run:${id}`, kind: "run", title: "Needs your approval", parentId, lastActiveAt, state: { agent: true } });

/** The sidebar's list element with the hold on it, as frame/Sidebar.tsx wires it, around one layout's list. */
function List({ stacks }: { stacks: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useAttentionHold(ref);
  return h("nav", { ref, class: "sb-scroll" }, stacks ? h(StacksList, { onMenu: vi.fn() }) : h(ThreadList, { onMenu: vi.fn() }));
}

// Reading is in front; Deploy waits on an approval (its run is the mark on its row, not a row more); Done finished with nobody looking (latched below); Plan is still working.
const rows = (): SbEntry[] => [
  tab("Reading", { lastActiveAt: at(14, 50), state: { active: true } }),
  tab("News", { lastActiveAt: at(14) }),
  chat("Plan", { lastActiveAt: at(13), state: { agent: true } }),
  chat("Deploy", { lastActiveAt: at(13, 30), state: { agent: true, unread: true } }),
  waitingRun("r1", "Deploy", at(13, 30)),
  chat("Done", { lastActiveAt: at(12), state: { unread: false } }),
];
const latch = (...keys: string[]) => localStorage.setItem(ATTENTION_KEY, JSON.stringify({ v: 1, working: {}, unseen: Object.fromEntries(keys.map((k) => [k, at(12, 30)])), read: {} }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ now: at(15) });
  // The window is behind another one throughout: nothing here is "seen".
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  localStorage.clear();
  __resetAttentionForTests();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent")] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: BROWSER, viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  pendingRequests.value = [];
  lensByApp.value = { [BROWSER]: "tabs" }; folded.value = new Set(); chosenPile.value = null;
  now.value = at(15);
  sbDrag.value = null;
  sidebarLoaded.value = true;
  latch(keyOf(chat("Done")));
  sidebarEntries.value = rows();
  labAttention.value = false;
  wireAttention();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labAttention.value = false; sidebarEntries.value = []; sidebarLoaded.value = false; sbDrag.value = null;
  __resetAttentionForTests();
  vi.restoreAllMocks(); vi.useRealTimers();
});

const nav = () => root.querySelector<HTMLElement>("nav") as HTMLElement;
const titles = () => [...root.querySelectorAll<HTMLElement>(".th-list > .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
const item = (e: SbEntry) => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.dataset.entry === keyOf(e));
const piles = () => [...root.querySelectorAll<HTMLElement>(".sb-pilerow .nm")].map((el) => el.textContent);
const TODAY = ["Reading", "News", "Deploy", "Plan", "Done"];

describe("the Tabs lens", () => {
  it("keeps today's order with the lab off, and draws no mark the app did not publish", () => {
    act(() => render(h(List, { stacks: false }), root));
    expect(titles()).toEqual(TODAY);
    expect(item(chat("Done"))?.querySelector(".sb-dot")).toBeNull();
  });

  it("draws needs, then unseen, then working, then the rest in today's order", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    expect(titles()).toEqual(["Deploy", "Done", "Plan", "Reading", "News"]);
    act(() => { labAttention.value = false; });
    expect(titles()).toEqual(TODAY);
  });

  it("shows the Unread dot on a latched row though its app published unread: false", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const done = item(chat("Done"));
    expect(done?.querySelector('.sb-dot[aria-label="Unread"]')).not.toBeNull();
    expect(done?.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("unread");
    expect(item(tab("News"))?.querySelector(".sb-dot")).toBeNull();
  });

  it("brings a row that waits back out of Earlier today", () => {
    sidebarEntries.value = [tab("Reading", { lastActiveAt: at(14, 50), state: { active: true } }), tab("Morning", { lastActiveAt: at(9) }), tab("Asking", { lastActiveAt: at(8), state: { badge: "asking" }, subtitle: "news.example is asking to use your camera" })];
    act(() => render(h(List, { stacks: false }), root));
    expect(titles()).toEqual(["Reading"]);
    act(() => { labAttention.value = true; });
    expect(titles()).toEqual(["Asking", "Reading"]);
  });

  it("does not move a row that starts working while the pointer is on the list, until the pointer has left", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const before = titles();
    act(() => { nav().dispatchEvent(new Event("pointerenter")); });
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(titles()).toEqual(before);
    act(() => { nav().dispatchEvent(new Event("pointerleave")); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS - 1); });
    expect(titles()).toEqual(before);
    act(() => { vi.advanceTimersByTime(1); });
    expect(titles()).toEqual(["Deploy", "Done", "News", "Plan", "Reading"]);
  });

  it("holds the order for the focus inside the list and for a row being dragged too", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const before = titles();
    const working = () => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); };
    act(() => { nav().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    act(working);
    // Focus moving between two rows of the list is not leaving it.
    act(() => { nav().dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: nav().querySelector(".sb-r") })); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS * 2); });
    expect(titles()).toEqual(before);
    // A drag starts before the focus leaves: still held, until the drag ends.
    act(() => { sbDrag.value = rows()[0] ?? null; });
    act(() => { nav().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS * 2); });
    expect(titles()).toEqual(before);
    act(() => { sbDrag.value = null; });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    expect(titles()).not.toEqual(before);
    expect(titles().indexOf("News")).toBeLessThan(titles().indexOf("Plan"));
  });

  it("lets go when the focused row is closed: no focusout is sent for a row that is gone", async () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const before = titles();
    act(() => { item(tab("Reading"))?.querySelector<HTMLElement>(".sb-r")?.focus(); });
    expect(nav().contains(document.activeElement)).toBe(true);
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(titles()).toEqual(before);
    // The focused row closes. Its element leaves the document, and the focus with it.
    act(() => { sidebarEntries.value = rows().filter((e) => e.id !== "Reading").map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(nav().contains(document.activeElement)).toBe(false);
    // The list's change is reported after the render, not inside it.
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(titles()).toEqual(before.filter((t) => t !== "Reading"));
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    expect(titles()).toEqual(["Deploy", "Done", "News", "Plan"]);
  });

  it("lets go of a pointer left parked on the list when another window takes the keyboard, and holds again when the person is back", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const before = titles();
    const working = (id: string) => rows().map((e) => (e.id === id ? { ...e, state: { agent: true, loading: true } } : e));
    act(() => { nav().dispatchEvent(new Event("pointerenter")); });
    // `document.hasFocus()` is false here: the person went to another window, the pointer stayed where it was.
    act(() => { window.dispatchEvent(new Event("blur")); });
    act(() => { sidebarEntries.value = working("News"); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS - 1); });
    expect(titles()).toEqual(before);
    act(() => { vi.advanceTimersByTime(1); });
    const away = ["Deploy", "Done", "News", "Plan", "Reading"];
    expect(titles()).toEqual(away);
    // Back, moving the pointer that never left: held again.
    act(() => { nav().dispatchEvent(new Event("pointermove")); });
    act(() => { sidebarEntries.value = rows(); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS * 2); });
    expect(titles()).toEqual(away);
    act(() => { nav().dispatchEvent(new Event("pointerleave")); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    // News stopped working with nobody looking: it is latched, the newest of the unseen rows.
    expect(titles()).toEqual(["Deploy", "News", "Done", "Plan", "Reading"]);
  });

  it("keeps holding when the keyboard goes into an app's frame, and settles at once when the window is hidden", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    const before = titles();
    act(() => { nav().dispatchEvent(new Event("pointerenter")); });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("blur")); });
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS * 2); });
    expect(titles()).toEqual(before);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(titles()).toEqual(["Deploy", "Done", "News", "Plan", "Reading"]);
    // Shown again with the pointer still there: held.
    hidden.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { sidebarEntries.value = rows(); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS * 2); });
    expect(titles()).toEqual(["Deploy", "Done", "News", "Plan", "Reading"]);
  });

  it("keeps a newer list's hold when another list's release timer ends", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h("div", null, h(List, { key: "rail", stacks: false }), h(List, { key: "sheet", stacks: false })), root));
    const lists = root.querySelectorAll<HTMLElement>("nav");
    const rail = lists[0], sheet = lists[1];
    if (!rail || !sheet) throw new Error("Expected both sidebar lists");
    const railTitles = () => [...rail.querySelectorAll<HTMLElement>(".th-list > .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
    const before = railTitles();
    expect(before).toEqual(["Deploy", "Done", "Plan", "Reading", "News"]);
    act(() => { sheet.dispatchEvent(new Event("pointerenter")); sheet.dispatchEvent(new Event("pointerleave")); });
    act(() => { rail.dispatchEvent(new Event("pointerenter")); });
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(railTitles()).toEqual(before);
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    expect(railTitles()).toEqual(before);
    act(() => { rail.dispatchEvent(new Event("pointerleave")); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    expect(railTitles()).toEqual(["Deploy", "Done", "News", "Plan", "Reading"]);
  });

  it("keeps the current list's hold when the other mounted list closes", () => {
    act(() => { labAttention.value = true; });
    const mount = (both: boolean) => act(() => render(h("div", null, h(List, { key: "rail", stacks: false }), both ? h(List, { key: "sheet", stacks: false }) : null), root));
    mount(true);
    const rail = nav();
    const railTitles = () => [...rail.querySelectorAll<HTMLElement>(".th-list > .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
    const before = railTitles();
    expect(before).toEqual(["Deploy", "Done", "Plan", "Reading", "News"]);
    act(() => { rail.dispatchEvent(new Event("pointerenter")); });
    mount(false);
    expect(nav()).toBe(rail);
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(railTitles()).toEqual(before);
    act(() => { labAttention.value = false; });
    expect(railTitles()).toEqual(TODAY);
  });

  it("stops holding when the lab is turned off with the pointer still on the list", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: false }), root));
    act(() => { nav().dispatchEvent(new Event("pointerenter")); });
    act(() => { labAttention.value = false; });
    expect(titles()).toEqual(TODAY);
    act(() => { labAttention.value = true; });
    act(() => { sidebarEntries.value = rows().map((e) => (e.id === "News" ? { ...e, state: { agent: true, loading: true } } : e)); });
    expect(titles().indexOf("News")).toBeLessThan(titles().indexOf("Reading"));
  });
});

describe("the Stacks lens", () => {
  it("puts the stack whose row waits first, and loose rows that call for the person before the others", () => {
    lensByApp.value = { [BROWSER]: "stacks" };
    const trip = { id: "g2", title: "Trip" }, bank = { id: "g3", title: "Bank" };
    sidebarEntries.value = [
      tab("Reading", { lastActiveAt: at(14, 50), state: { active: true } }),
      tab("News", { lastActiveAt: at(14, 40) }),
      tab("Flights", { group: trip, lastActiveAt: at(14) }),
      tab("Statement", { group: bank, lastActiveAt: at(12) }),
      tab("Login", { group: bank, lastActiveAt: at(11), state: { badge: "asking" }, subtitle: "bank.example is asking to use your camera" }),
      tab("Upload", { lastActiveAt: at(10), state: { badge: "asking" }, subtitle: "files.example is asking to use your microphone" }),
    ];
    const heads = () => [...root.querySelectorAll<HTMLElement>(".th-ghead")].map((el) => el.getAttribute("aria-label")?.split(",")[0]);
    act(() => render(h(List, { stacks: false }), root));
    const loose = () => [...root.querySelectorAll<HTMLElement>(".th-tray .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
    expect(heads()).toEqual(["Trip", "Bank"]);
    expect(loose()).toEqual(["Reading", "News", "Upload"]);
    act(() => { labAttention.value = true; });
    expect(heads()).toEqual(["Bank", "Trip"]);
    expect(loose()).toEqual(["Upload", "Reading", "News"]);
  });
});

describe("the Stacks layout", () => {
  const research = { id: "g1", title: "Research" }, trip = { id: "g2", title: "Trip" }, bank = { id: "g3", title: "Bank" };
  beforeEach(() => {
    sidebarEntries.value = [
      tab("Paper", { group: research, state: { active: true }, lastActiveAt: at(14, 50) }),
      tab("Flights", { group: trip, lastActiveAt: at(14) }),
      tab("Hotels", { group: trip, lastActiveAt: at(13) }),
      tab("Statement", { group: bank, lastActiveAt: at(12) }),
      tab("Login", { group: bank, lastActiveAt: at(11), state: { badge: "asking" }, subtitle: "bank.example is asking to use your camera" }),
    ];
  });

  it("lists the pile holding a row that waits first, and that row first inside its pile", () => {
    act(() => render(h(List, { stacks: true }), root));
    expect(piles()).toEqual(["Trip", "Bank"]);
    act(() => { labAttention.value = true; });
    expect(piles()).toEqual(["Bank", "Trip"]);
    act(() => { chosenPile.value = "g:browser:g3"; });
    expect([...root.querySelectorAll<HTMLElement>(".sb-onscreen .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent)).toEqual(["Login", "Statement"]);
    act(() => { labAttention.value = false; });
    expect([...root.querySelectorAll<HTMLElement>(".sb-onscreen .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent)).toEqual(["Statement", "Login"]);
  });

  it("lists the pile holding a waiting run first", () => {
    sidebarEntries.value = [...sidebarEntries.value.filter((e) => e.id !== "Login"), chat("Deploy", { state: { agent: true } }), waitingRun("r1", "Deploy", at(13, 30))];
    act(() => render(h(List, { stacks: true }), root));
    expect(piles()).toEqual(["Trip", "Bank", "Chats and runs"]);
    act(() => { labAttention.value = true; });
    expect(piles()).toEqual(["Chats and runs", "Trip", "Bank"]);
  });

  it("holds the piles' order while the pointer is on the list", () => {
    act(() => { labAttention.value = true; });
    act(() => render(h(List, { stacks: true }), root));
    expect(piles()).toEqual(["Bank", "Trip"]);
    act(() => { nav().dispatchEvent(new Event("pointerenter")); });
    act(() => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Login" ? tab("Login", { group: bank, lastActiveAt: at(11) }) : e.id === "Flights" ? { ...e, state: { badge: "asking" } } : e)); });
    expect(piles()).toEqual(["Bank", "Trip"]);
    act(() => { nav().dispatchEvent(new Event("pointerleave")); });
    act(() => { vi.advanceTimersByTime(ATTENTION_RELEASE_MS); });
    expect(piles()).toEqual(["Trip", "Bank"]);
  });
});
