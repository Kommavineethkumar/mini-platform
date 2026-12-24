// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub row 12): the recorder (state/gravity.ts) and the Tabs lens's sort and weight cue
// (Thread.tsx), sinking into Later and floating back. With the lab off nothing is recorded and the lens is as it always was.
// Pure weights: state/gravityModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { entries, folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { CUE_MS, floated, gravityTick, gravityWeights, resetGravityForTest, setTabsSort, tabsSortPref, weightOf } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { keyOf, serializeWeights, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList, tabTools } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const k = (id: string) => keyOf({ appId: "browser", id });
const STORE = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
  tabTools.from = 0; // these tests are about the filter and sort themselves, on short lists
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [
    tab("Docs", { lastActiveAt: at(14, 50) }),
    tab("Spec", { lastActiveAt: at(14, 40), state: { active: true } }),
    tab("Mail", { lastActiveAt: at(14, 30) }),
    tab("Bank", { lastActiveAt: at(14, 20), private: true }),
    tab("Pinned", { lastActiveAt: at(14, 10), pinned: true }),
  ];
  lensByApp.value = { browser: "tabs" }; folded.value = new Set();
  now.value = at(15, 0);
});
afterEach(() => { tabTools.from = 8; act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

/** Focus `id` (its app's active row, so the sidebar marks it selected). */
const focus = (id: string) => {
  sidebarEntries.value = sidebarEntries.value.map((e) => ({ ...e, state: { ...e.state, active: e.id === id } }));
};
/** Keep the current focus for `minutes`, stepping every 15 s like the recorder's clock. */
const dwell = (from: number, minutes: number) => { for (let t = from; t <= from + minutes * 60_000; t += 15_000) gravityTick(t, entries.value); };
const entryOf = (id: string): SbEntry => { const e = entries.value.find((x) => x.id === id); if (!e) throw new Error(`no entry ${id}`); return e; };
const titles = () => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
const sortGroup = () => root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Sort tabs"]');
const sortRadio = (label: string) => [...(sortGroup()?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((r) => r.textContent === label);

describe("with the lab off", () => {
  it("records nothing and lists the Tabs lens as today, with no sort control or cue", () => {
    act(() => render(h(Both, {}), root));
    const before = titles();
    expect(before).toEqual(["Spec", "Docs", "Mail", "Bank"]);
    dwell(at(15, 0), 10);
    focus("Mail"); dwell(at(15, 10), 10);
    expect(localStorage.getItem(STORE)).toBeNull();
    expect(gravityWeights.value).toEqual({});
    // A weight left over from an earlier time with the lab on, and a stored "Most used", change nothing.
    localStorage.setItem(STORE, JSON.stringify(serializeWeights({ [k("Mail")]: { w: 9, at: at(15, 0) } })));
    resetGravityForTest();
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    focus("Spec");
    act(() => { now.value = at(15, 1); });
    expect(titles()).toEqual(before);
    expect(sortGroup()).toBeNull();
    expect(root.querySelector(".th-weight")).toBeNull();
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labGravity.value = true; });

  it("accrues weight from visits and dwell and keeps it on this device", () => {
    focus("Mail");
    dwell(at(15, 0), 10);
    // One visit plus dwell capped at 15 minutes per visit: 10 minutes is 2 more.
    expect(weightOf(entryOf("Mail"), at(15, 10))).toBeCloseTo(3, 1);
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    expect(Object.keys(stored.w)).toEqual([k("Mail")]);
    // A flick to another tab counts nothing.
    focus("Docs"); gravityTick(at(15, 10), entries.value);
    focus("Mail"); gravityTick(at(15, 10) + 1_000, entries.value);
    expect(gravityWeights.value[k("Docs")]).toBeUndefined();
  });

  it("fades over time", () => {
    focus("Mail");
    dwell(at(15, 0), 5);
    const e = entryOf("Mail");
    const fresh = weightOf(e, at(15, 5));
    expect(weightOf(e, at(15, 5) + 2 * 24 * 3_600_000)).toBeCloseTo(fresh / 2);
  });

  it("never records a private or pinned tab, and forgets a tab that turns private", () => {
    focus("Bank"); dwell(at(15, 0), 5);
    focus("Pinned"); dwell(at(15, 5), 5);
    expect(gravityWeights.value).toEqual({});
    focus("Docs"); dwell(at(15, 10), 5);
    expect(gravityWeights.value[k("Docs")]).toBeDefined();
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Docs" ? { ...e, private: true } : e));
    gravityTick(at(15, 16), entries.value);
    expect(gravityWeights.value[k("Docs")]).toBeUndefined();
    expect(localStorage.getItem(STORE)).not.toContain("Docs");
  });

  it("sorts the Tabs lens by weight behind a labelled control, with no marks on the rows", () => {
    localStorage.setItem(STORE, JSON.stringify(serializeWeights({ [k("Mail")]: { w: 6, at: at(15, 0) }, [k("Docs")]: { w: 1, at: at(15, 0) } })));
    resetGravityForTest();
    act(() => render(h(Both, {}), root));
    expect(sortGroup()).not.toBeNull();
    expect(sortRadio("Recent")?.getAttribute("aria-checked")).toBe("true");
    expect(titles()).toEqual(["Spec", "Docs", "Mail", "Bank"]);
    // How much a tab is used orders the list only when the person asks for that. No row carries a mark or a word for it.
    const mailRow = [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.querySelector(".t")?.textContent === "Mail");
    expect(mailRow?.querySelector(".th-weight")).toBeNull();
    expect(mailRow?.querySelector(".sb-r")?.getAttribute("aria-label")).not.toContain("weight");

    act(() => sortRadio("Most used")?.click());
    expect(tabsSortPref.value).toBe("weight");
    expect(sortRadio("Most used")?.getAttribute("aria-checked")).toBe("true");
    // Heaviest first; equal (no) weight keeps the newest-first order. The pinned tab stays in the favourites, not the list.
    expect(titles()).toEqual(["Mail", "Docs", "Spec", "Bank"]);
    // Arrow keys move the choice back.
    act(() => { sortGroup()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(tabsSortPref.value).toBe("recent");
    expect(titles()).toEqual(["Spec", "Docs", "Mail", "Bank"]);
  });
});

describe("sinking into Later and floating back (lab on)", () => {
  const DAY = 24 * 3_600_000;
  beforeEach(() => {
    labGravity.value = true;
    // Spec is open now; Docs was yesterday; Old and Older were left alone for days; the pinned tab is older still.
    sidebarEntries.value = [
      tab("Spec", { lastActiveAt: at(14, 40), state: { active: true } }),
      tab("Docs", { lastActiveAt: at(14, 50) - DAY }),
      tab("Old", { lastActiveAt: at(10) - 4 * DAY }),
      tab("Older", { lastActiveAt: at(10) - 6 * DAY }),
      tab("Pinned", { lastActiveAt: at(10) - 9 * DAY, pinned: true }),
    ];
  });
  const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
  const rowOf = (title: string) => [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.querySelector(".t")?.textContent === title);

  it("leaves Recent as it was, and in Most used gathers light, long-untouched tabs under a collapsed Later with its count", () => {
    act(() => render(h(Both, {}), root));
    // Recent: nothing sinks and there is no Later (nothing is snoozed).
    expect(later()).toBeNull();
    act(() => { root.querySelector<HTMLButtonElement>(".th-list .sb-r[aria-expanded]")?.click(); });
    expect(titles()).toEqual(["Spec", "Docs", "Old", "Older"]);
    act(() => { root.querySelector<HTMLButtonElement>(".th-list .sb-r[aria-expanded]")?.click(); });

    act(() => sortRadio("Most used")?.click());
    expect(titles()).toEqual(["Spec"]);
    const pill = later();
    // A disclosure button: its name says what it holds and how many; it starts folded.
    expect(pill?.tagName).toBe("BUTTON");
    expect(pill?.getAttribute("aria-expanded")).toBe("false");
    expect(pill?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(pill?.querySelector(".sb-meta")?.textContent).toBe("2");
    act(() => pill?.click());
    expect(pill?.getAttribute("aria-expanded")).toBe("true");
    const sunk = [...root.querySelectorAll<HTMLElement>(".th-later .sb-item[data-entry]")];
    expect(sunk.map((el) => el.querySelector(".t")?.textContent)).toEqual(["Old", "Older"]);
    expect(sunk[0]?.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("last opened 4 days ago");
    // Nothing was closed, and the pinned tab never sinks (it keeps its place in the favourites).
    expect(entries.value.map((e) => e.id)).toContain("Old");
    expect(sunk.some((el) => el.textContent?.includes("Pinned"))).toBe(false);
    // Filtering still finds a sunk tab.
    act(() => {
      const f = root.querySelector<HTMLInputElement>('input[aria-label="Filter tabs"]');
      if (f) { f.value = "old"; f.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    // Out of every row the lens holds: Spec, Docs (folded into Earlier, searched too since TAB-14) and the two sunk tabs.
    expect(root.querySelector('.sb-sechead[role="status"]')?.textContent).toBe("2 of 4 tabs match");
  });

  it("floats a sunk tab back up when it is opened: focused at once, then its visit counts", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    act(() => focus("Old"));
    expect(titles()[0]).toBe("Old");
    expect(later()?.getAttribute("aria-label")).toBe("Later, 1 tab not opened lately");
    gravityTick(at(15, 0), entries.value);
    gravityTick(at(15, 0) + 5_000, entries.value);
    act(() => focus("Spec"));
    gravityTick(at(15, 1), entries.value);
    act(() => { now.value = at(15, 2); });
    expect(weightOf(entryOf("Old"), at(15, 2))).toBeGreaterThanOrEqual(1);
    expect(titles()).toEqual(["Old", "Spec"]);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 1 tab not opened lately");
  });

  it("lifts a tab you keep returning to, with a brief cue in Most used only", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => render(h(Both, {}), root));
      const bounce = (from: number) => {
        act(() => focus("Docs")); gravityTick(from, entries.value); gravityTick(from + 5_000, entries.value);
        act(() => focus("Spec")); gravityTick(from + 30_000, entries.value);
      };
      bounce(at(15, 0)); bounce(at(15, 2));
      expect(floated.value.size).toBe(0);
      const before = weightOf(entryOf("Docs"), at(15, 4));
      bounce(at(15, 4));
      expect(floated.value.has(k("Docs"))).toBe(true);
      // The third return within ten minutes adds the boost on top of the visit.
      expect(weightOf(entryOf("Docs"), at(15, 5)) - before).toBeGreaterThan(2.9);
      // Recent stays calm: no cue.
      act(() => { now.value = at(15, 5); });
      expect(root.querySelector(".th-float")).toBeNull();
      act(() => sortRadio("Most used")?.click());
      expect(titles()[0]).toBe("Docs");
      expect(rowOf("Docs")?.querySelector(".th-float")?.getAttribute("aria-hidden")).toBe("true");
      expect(rowOf("Docs")?.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("moved back up");
      // (Not the Tabs filter's count line, which is a polite status of its own just above.)
      expect(root.querySelector('.sr-only[role="status"]:not(.sb-filter-n)')?.textContent).toBe("Docs moved back up");
      act(() => { vi.advanceTimersByTime(CUE_MS); });
      expect(floated.value.size).toBe(0);
      expect(root.querySelector(".th-float")).toBeNull();
      expect(titles()[0]).toBe("Docs");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a tab on screen in another pane (lab on): anything in a pane stays full", () => {
  const DAY = 24 * 3_600_000;
  const HOUR = 3_600_000;
  beforeEach(() => {
    labGravity.value = true;
    // Two Browser panes: Spec in the left one (focused), Ref beside it in the right one, open for reference.
    layout.value = { mode: 2, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }, { id: "browser-2", appId: "browser", viewId: "main", slot: "pane" }] };
    focusedId.value = "browser-view";
    sidebarEntries.value = [
      tab("Spec", { lastActiveAt: at(14, 40), ownerInstance: "browser-view", state: { active: true } }),
      tab("Ref", { lastActiveAt: at(10) - 6 * DAY, ownerInstance: "browser-2", state: { active: true } }),
      tab("Side", { lastActiveAt: at(10) - 6 * DAY, ownerInstance: "browser-2" }),
      tab("Old", { lastActiveAt: at(10) - 6 * DAY, ownerInstance: "browser-view" }),
    ];
  });
  /** Keep this layout for `days`, stepping every hour like a window left open (the recorder also ticks on every change). */
  const keep = (from: number, days: number) => { for (let t = from; t <= from + days * DAY; t += HOUR) gravityTick(t, entries.value); };
  const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
  const sunkTitles = () => [...root.querySelectorAll<HTMLElement>(".th-later .sb-item[data-entry] .t")].map((el) => el.textContent);

  it("keeps the weight of the tab beside the work while the focused one is timed as usual", () => {
    localStorage.setItem(STORE, JSON.stringify(serializeWeights({ [k("Ref")]: { w: 3, at: at(15, 0) } })));
    resetGravityForTest();
    keep(at(15, 0), 4);
    // Four days on screen: still 3 (two half-lives would have left 0.75).
    expect(weightOf(entryOf("Ref"), at(15, 0) + 4 * DAY)).toBeCloseTo(3, 2);
    // Spec, the focused tab, carries its own visit and dwell.
    expect(weightOf(entryOf("Spec"), at(15, 0) + 4 * DAY)).toBeGreaterThan(1);
    // Off screen it fades again from the moment it left.
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Ref" ? { ...e, state: { active: false } } : e.id === "Side" ? { ...e, state: { active: true } } : e));
    gravityTick(at(15, 0) + 4 * DAY + HOUR, entries.value);
    expect(weightOf(entryOf("Ref"), at(15, 0) + 6 * DAY)).toBeCloseTo(1.5, 1);
  });

  it("never sinks a tab that was on screen beside the work, even after it leaves the screen, while an untouched one sinks", () => {
    setTabsSort("weight");
    keep(at(15, 0), 0.5);
    // Ref goes back behind Side in the right pane; it was on screen moments ago, so it stays on the list. Old was never seen.
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Ref" ? { ...e, state: { active: false } } : e.id === "Side" ? { ...e, state: { active: true } } : e));
    gravityTick(at(15, 0) + 13 * HOUR, entries.value);
    act(() => { now.value = at(15, 0) + 13 * HOUR; });
    act(() => render(h(Both, {}), root));
    expect(later()?.getAttribute("aria-label")).toBe("Later, 1 tab not opened lately");
    act(() => later()?.click());
    expect(sunkTitles()).toEqual(["Old"]);
    // Nothing was added to its weight: only that it was seen.
    expect(weightOf(entryOf("Ref"), at(15, 0) + 13 * HOUR)).toBe(0);
    // Three days later with nothing touched it sinks like any other light tab.
    act(() => { now.value = at(15, 0) + 13 * HOUR + 3 * DAY; });
    expect(sunkTitles()).toContain("Ref");
  });

  it("holds nothing while the window is hidden, with one pane, or with the lab off", () => {
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try { keep(at(15, 0), 0.1); } finally { hidden.mockRestore(); }
    expect(gravityWeights.value[k("Ref")]).toBeUndefined();
    layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] };
    keep(at(16, 0), 0.1);
    expect(gravityWeights.value[k("Ref")]).toBeUndefined();
    layout.value = { mode: 2, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }, { id: "browser-2", appId: "browser", viewId: "main", slot: "pane" }] };
    labGravity.value = false;
    localStorage.clear(); resetGravityForTest();
    keep(at(17, 0), 0.1);
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it("never holds a private or pinned tab on screen", () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Ref" ? { ...e, private: true } : e));
    keep(at(15, 0), 0.1);
    expect(gravityWeights.value[k("Ref")]).toBeUndefined();
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Ref" ? { ...e, private: undefined, pinned: true } : e));
    keep(at(16, 0), 0.1);
    expect(gravityWeights.value[k("Ref")]).toBeUndefined();
  });
});
