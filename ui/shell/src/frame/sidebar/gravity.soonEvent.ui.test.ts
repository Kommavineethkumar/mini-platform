// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity, "Relevance signal needs care (opened note, agent run,
// calendar)"): with Schedule open and an event on now or starting soon whose notes link to a sunk tab's page, the Tabs lens's
// Most used sort offers that tab back with the reason and when the event is, and only the press of Bring back moves it, with
// Undo. Pure rules: state/gravitySoon.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { gravityWeights, resetGravityForTest, setTabsSort } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { clearFrontNotes, noteFront } from "../../state/gravityFront";
import { clearSoonEvents, scheduleSoon } from "../../state/gravitySoon";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { markReady, registerFrame } from "../bridge";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const SCHEDULE = "dev.mini.schedule";
const DAY = 24 * 3_600_000;
const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...extra });
const STORE = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
let reg: { unregister(): void } | null = null;
const openSchedule = () => {
  const win = { postMessage: () => {} } as unknown as Window;
  const r = registerFrame({ itemId: "schedule-view", appId: SCHEDULE, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
  markReady(r.ctx);
  reg = r;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at(14, 55) });
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
  clearFrontNotes();
  clearSoonEvents();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [
    { id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } },
    { id: NOTES, enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [] } },
    { id: SCHEDULE, enabled: true, scope: { kind: "local" }, manifest: { name: "Schedule", capabilities: [] } },
  ] as never;
  layout.value = { mode: 2, items: [{ id: "browser-view", appId: BROWSER, viewId: "main", slot: "pane" }, { id: "schedule-view", appId: SCHEDULE, viewId: "main", slot: "pane" }, { id: "notes-view", appId: NOTES, viewId: "main", slot: "dock" }] };
  focusedId.value = "browser-view";
  // Today is open now; Bulk API and Weather were left alone for days, so both sink in Most used.
  sidebarEntries.value = [
    tab("Today", { lastActiveAt: at(14, 40), state: { active: true } }),
    tab("Bulk", { title: "Elasticsearch bulk API", url: "https://www.elastic.co/guide/bulk", lastActiveAt: at(10) - 4 * DAY }),
    tab("Weather", { url: "https://weather.example/today", lastActiveAt: at(10) - 6 * DAY }),
  ];
  lensByApp.value = { [BROWSER]: "tabs", [NOTES]: "tabs", [SCHEDULE]: "tabs" }; folded.value = new Set();
  now.value = at(14, 55);
  labGravity.value = true;
  setTabsSort("weight");
  openSchedule();
});
afterEach(() => { act(() => render(null, root)); root.remove(); reg?.unregister(); reg = null; clearSoonEvents(); clearFrontNotes(); vi.useRealTimers(); vi.resetAllMocks(); });

const offer = () => root.querySelector<HTMLElement>('.th-resurface[role="group"]');
const button = (name: string) => [...(offer()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name);
const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
const review = { id: "ev_1@2026-12-09", title: "Audit design review", start: at(15), end: at(15, 30), pages: ["https://elastic.co/guide/bulk"] };

describe("an event on now or soon makes a sunk tab relevant (lab on, Most used)", () => {
  it("offers the tab its notes link to, with why and when, and moves nothing until pressed", () => {
    act(() => scheduleSoon("schedule-view", [review]));
    act(() => render(h(Both, {}), root));
    const g = offer();
    expect(g?.getAttribute("aria-label")).toBe("Tabs in Later related to Audit design review");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to Audit design review, which starts in 5 min.");
    expect([...(g?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Elasticsearch bulk APIlinked in Audit design review"]);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it("says it is on now once it starts, and goes when it ends", () => {
    act(() => scheduleSoon("schedule-view", [review]));
    act(() => render(h(Both, {}), root));
    act(() => { vi.setSystemTime(at(15, 10)); now.value = at(15, 10); });
    expect(offer()?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to Audit design review, which is on now.");
    act(() => { vi.setSystemTime(at(15, 30)); now.value = at(15, 30); });
    expect(offer()).toBeNull();
  });

  it("brings it back only on the press, with Undo", () => {
    act(() => scheduleSoon("schedule-view", [review]));
    act(() => render(h(Both, {}), root));
    act(() => button("Bring back")?.click());
    const key = keyOf({ appId: BROWSER, id: "Bulk" });
    expect(gravityWeights.value[key]).toBeDefined();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 1 tab not opened lately");
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Brought “Elasticsearch bulk API” back from Later.");
    act(() => t?.onAction?.());
    expect(gravityWeights.value[key]).toBeUndefined();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
  });

  it("Not now holds for this event; the note in front still comes first", () => {
    act(() => scheduleSoon("schedule-view", [review]));
    act(() => render(h(Both, {}), root));
    act(() => button("Not now")?.click());
    expect(offer()).toBeNull();
    act(() => { focusedId.value = "notes-view"; layout.value = { ...layout.value, items: layout.value.items.map((i) => (i.id === "notes-view" ? { ...i, slot: "pane" } : i)) }; });
    act(() => noteFront("notes-view", { id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: [] }));
    expect(offer()?.getAttribute("aria-label")).toBe("Tabs in Later related to ADMP audit design");
  });

  it("offers nothing once Schedule is gone, or with the lab off", () => {
    act(() => scheduleSoon("schedule-view", [review]));
    act(() => render(h(Both, {}), root));
    expect(offer()).not.toBeNull();
    act(() => { labGravity.value = false; });
    expect(offer()).toBeNull();
    act(() => { labGravity.value = true; setTabsSort("weight"); });
    reg?.unregister(); reg = null;
    act(() => { now.value = at(14, 56); });
    expect(offer()).toBeNull();
  });
});
