// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub row 12): the recorder (state/gravity.ts) and the Tabs lens's sort and weight cue
// (Thread.tsx). With the lab off nothing is recorded and the lens is as it always was. Pure weights: state/gravityModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { entries, folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { gravityTick, gravityWeights, resetGravityForTest, setTabsSort, tabsSortPref, weightOf } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { keyOf, serializeWeights, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const k = (id: string) => keyOf({ appId: "browser", id });
const STORE = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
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
afterEach(() => { act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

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
    // A weight left over from an earlier time with the lab on, and a stored "By weight", change nothing.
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

  it("sorts the Tabs lens by weight behind a labelled control, with a cue", () => {
    localStorage.setItem(STORE, JSON.stringify(serializeWeights({ [k("Mail")]: { w: 6, at: at(15, 0) }, [k("Docs")]: { w: 1, at: at(15, 0) } })));
    resetGravityForTest();
    act(() => render(h(Both, {}), root));
    expect(sortGroup()).not.toBeNull();
    expect(sortRadio("Recent")?.getAttribute("aria-checked")).toBe("true");
    expect(titles()).toEqual(["Spec", "Docs", "Mail", "Bank"]);
    // The cue is decorative; the row's label carries the words.
    const mailRow = [...root.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.querySelector(".t")?.textContent === "Mail");
    expect(mailRow?.querySelector(".th-weight")?.getAttribute("aria-hidden")).toBe("true");
    expect(mailRow?.querySelector(".th-weight")?.getAttribute("data-level")).toBe("3");
    expect(mailRow?.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("heavy weight");

    act(() => sortRadio("By weight")?.click());
    expect(tabsSortPref.value).toBe("weight");
    expect(sortRadio("By weight")?.getAttribute("aria-checked")).toBe("true");
    // Heaviest first; equal (no) weight keeps the newest-first order. The pinned tab stays in the favourites, not the list.
    expect(titles()).toEqual(["Mail", "Docs", "Spec", "Bank"]);
    // Arrow keys move the choice back.
    act(() => { sortGroup()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(tabsSortPref.value).toBe("recent");
    expect(titles()).toEqual(["Spec", "Docs", "Mail", "Bank"]);
  });
});
