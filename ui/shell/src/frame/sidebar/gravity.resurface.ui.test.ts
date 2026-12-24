// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): sunk tabs related to the row in front are offered back in the
// Tabs lens's Most used sort, with the reason, and only the person's press brings them back (with Undo). Pure relation rules:
// state/gravityResurface.test.ts; sinking and floating: gravity.ui.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { entries, folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { gravityWeights, resetGravityForTest, setTabsSort } from "../../state/gravity";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const DAY = 24 * 3_600_000;
const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const STORE = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at(15, 0) });
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  // Spec is open now and was opened from Old; Old and Older were left alone for days, so both sink in Most used.
  sidebarEntries.value = [
    tab("Spec", { lastActiveAt: at(14, 40), state: { active: true }, from: [{ rel: "opened", id: "Old" }] }),
    tab("Old", { lastActiveAt: at(10) - 4 * DAY }),
    tab("Older", { lastActiveAt: at(10) - 6 * DAY }),
  ];
  lensByApp.value = { browser: "tabs" }; folded.value = new Set();
  now.value = at(15, 0);
  labGravity.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.resetAllMocks(); });

const offer = () => root.querySelector<HTMLElement>('.th-resurface[role="group"]');
const button = (name: string) => [...(offer()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name);
const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
const titles = () => [...root.querySelectorAll<HTMLElement>(".th-list > .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);

describe("related sunk tabs (lab on, Most used)", () => {
  it("is not offered in Recent, nor with the lab off", () => {
    act(() => render(h(Both, {}), root));
    expect(offer()).toBeNull();
    setTabsSort("weight");
    act(() => { labGravity.value = false; });
    expect(offer()).toBeNull();
  });

  it("offers the sunk tab the row in front came from, with why, and moves nothing until pressed", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    const g = offer();
    expect(g?.getAttribute("aria-label")).toBe("Tabs in Later related to Spec");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("“Old” moved to Later and is related to Spec.");
    expect([...(g?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Oldopened Spec"]);
    // Only Old is offered: Older is not related. Both are still in Later, and nothing was written.
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
    expect(button("Bring back")?.getAttribute("aria-label")).toBe("Bring back Old");
  });

  it("brings it back on the press, with a cue and a toast whose Undo puts it back in Later", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    act(() => button("Bring back")?.click());
    expect(offer()).toBeNull();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 1 tab not opened lately");
    expect(titles()).toContain("Old");
    expect(gravityWeights.value[keyOf({ appId: "browser", id: "Old" })]).toBeDefined();
    expect(root.querySelector(".th-float")).not.toBeNull();
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Brought “Old” back from Later.");
    expect(t?.action).toBe("Undo");
    act(() => t?.onAction?.());
    expect(gravityWeights.value[keyOf({ appId: "browser", id: "Old" })]).toBeUndefined();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
  });

  it("keeps a visit made since when Undo is pressed", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    act(() => button("Bring back")?.click());
    const t = toasts.value.at(-1);
    // The person visits Old after bringing it back: its weight changes, so Undo leaves it up.
    const key = keyOf({ appId: "browser", id: "Old" });
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    stored.w[key] = [5, at(15, 1)];
    localStorage.setItem(STORE, JSON.stringify(stored));
    act(() => t?.onAction?.());
    expect(JSON.parse(localStorage.getItem(STORE) ?? "{}").w[key]).toEqual([5, at(15, 1)]);
  });

  it("Undo after the lab was switched off writes nothing", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    act(() => button("Bring back")?.click());
    const t = toasts.value.at(-1);
    const before = localStorage.getItem(STORE);
    expect(before).not.toBeNull();
    act(() => { labGravity.value = false; });
    act(() => t?.onAction?.());
    expect(localStorage.getItem(STORE)).toBe(before);
  });

  it("Not now hides this offer for the session and leaves the tab in Later", async () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    const notNow = button("Not now");
    notNow?.focus();
    act(() => notNow?.click());
    expect(offer()).toBeNull();
    // The pressed button is gone: the keyboard is on a row of the list, not lost on the page.
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement?.classList.contains("sb-r")).toBe(true);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
    // A different relation is a new offer.
    act(() => {
      sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Older" ? { ...e, from: [{ rel: "opened", id: "Spec" }] } : e));
    });
    expect(offer()?.querySelector(".th-rs-t")?.textContent).toBe("2 tabs that moved to Later are related to Spec.");
  });

  it("never offers a private tab", () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Old" ? { ...e, private: true } : e));
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    expect(entries.value.some((e) => e.id === "Old")).toBe(true);
    expect(offer()).toBeNull();
  });
});
