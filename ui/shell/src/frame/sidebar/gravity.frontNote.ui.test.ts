// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): "you open ADMP audit design, and Elasticsearch bulk API is
// cited in it". With a Notes pane focused on a note that links to a sunk tab's page, the Tabs lens's Most used sort offers that
// tab back with the reason, and only the press of Bring back moves it, with Undo. Pure rules: state/gravityFront.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { gravityWeights, resetGravityForTest, setTabsSort } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { clearFrontNotes, noteFront } from "../../state/gravityFront";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const DAY = 24 * 3_600_000;
const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...extra });
const STORE = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at(15, 0) });
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
  clearFrontNotes();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [
    { id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } },
    { id: NOTES, enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [] } },
  ] as never;
  layout.value = { mode: 2, items: [{ id: "browser-view", appId: BROWSER, viewId: "main", slot: "pane" }, { id: "notes-view", appId: NOTES, viewId: "main", slot: "pane" }] };
  focusedId.value = "notes-view";
  // Today is open now; Bulk API and Weather were left alone for days, so both sink in Most used.
  sidebarEntries.value = [
    tab("Today", { lastActiveAt: at(14, 40), state: { active: true } }),
    tab("Bulk", { title: "Elasticsearch bulk API", url: "https://www.elastic.co/guide/bulk", lastActiveAt: at(10) - 4 * DAY }),
    tab("Weather", { url: "https://weather.example/today", lastActiveAt: at(10) - 6 * DAY }),
  ];
  lensByApp.value = { [BROWSER]: "tabs", [NOTES]: "tabs" }; folded.value = new Set();
  now.value = at(15, 0);
  labGravity.value = true;
  setTabsSort("weight");
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearFrontNotes(); vi.useRealTimers(); vi.resetAllMocks(); });

const offer = () => root.querySelector<HTMLElement>('.th-resurface[role="group"]');
const button = (name: string) => [...(offer()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name);
const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
const audit = { id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: [] };

describe("the note in front makes a sunk tab relevant (lab on, Most used)", () => {
  it("offers the tab whose page the open note cites, with why, and moves nothing until pressed", () => {
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    const g = offer();
    expect(g?.getAttribute("aria-label")).toBe("Tabs in Later related to ADMP audit design");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to ADMP audit design.");
    expect([...(g?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Elasticsearch bulk APIcited in ADMP audit design"]);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it("brings it back only on the press, with Undo", () => {
    act(() => noteFront("notes-view", audit));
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

  it("offers nothing after the note closes", () => {
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    expect(offer()).not.toBeNull();
    act(() => noteFront("notes-view", null));
    expect(offer()).toBeNull();
  });

  it("Not now holds for this note; another note is a new offer", () => {
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    act(() => button("Not now")?.click());
    expect(offer()).toBeNull();
    act(() => noteFront("notes-view", { ...audit, id: "n_2", title: "Bulk import plan" }));
    expect(offer()?.getAttribute("aria-label")).toBe("Tabs in Later related to Bulk import plan");
  });

  it("is not offered with the lab off", () => {
    act(() => noteFront("notes-view", audit));
    act(() => { labGravity.value = false; });
    act(() => render(h(Both, {}), root));
    expect(offer()).toBeNull();
  });
});

describe("a note open beside the focused pane (lab on, Most used)", () => {
  beforeEach(() => { focusedId.value = "browser-view"; });

  it("offers the tab with the note named as open in another pane, and moves nothing until pressed", () => {
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    const g = offer();
    expect(g?.getAttribute("aria-label")).toBe("Tabs in Later related to ADMP audit design");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to ADMP audit design, which is open in another pane.");
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
    act(() => button("Bring back")?.click());
    const key = keyOf({ appId: BROWSER, id: "Bulk" });
    expect(gravityWeights.value[key]).toBeDefined();
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Brought “Elasticsearch bulk API” back from Later.");
    act(() => t?.onAction?.());
    expect(gravityWeights.value[key]).toBeUndefined();
  });

  it("offers nothing once the Notes pane leaves the screen, and again when it comes back", () => {
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    expect(offer()).not.toBeNull();
    act(() => { layout.value = { ...layout.value, mode: 1 }; });
    expect(offer()).toBeNull();
    act(() => { layout.value = { ...layout.value, mode: 2 }; });
    expect(offer()).not.toBeNull();
  });

  it("Not now on the note in front holds for it beside you too", () => {
    act(() => { focusedId.value = "notes-view"; });
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    act(() => button("Not now")?.click());
    act(() => { focusedId.value = "browser-view"; });
    expect(offer()).toBeNull();
  });

  it("gives way to the row in front's own relatives", () => {
    act(() => {
      sidebarEntries.value = [
        tab("Today", { lastActiveAt: at(14, 40), state: { active: true }, selected: true }),
        tab("Bulk", { title: "Elasticsearch bulk API", url: "https://www.elastic.co/guide/bulk", lastActiveAt: at(10) - 4 * DAY }),
        tab("Weather", { url: "https://weather.example/today", lastActiveAt: at(10) - 6 * DAY, from: [{ rel: "opened", id: "Today" }] }),
      ];
    });
    act(() => noteFront("notes-view", audit));
    act(() => render(h(Both, {}), root));
    expect(offer()?.getAttribute("aria-label")).toBe("Tabs in Later related to Today");
  });
});

