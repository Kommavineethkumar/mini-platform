// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): tabs that sank into Later since the person last looked are named
// once in the Tabs lens's Most used sort, with why, and only a press brings them back (with Undo), shows them or leaves them.
// Pure rules: state/gravitySank.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { gravityWeights, resetGravityForTest, setTabsSort } from "../../state/gravity";
import { resetSankSeenForTest } from "../../state/gravitySank";
import { labGravity, resetLabsForTest } from "../../state/labs";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const DAY = 24 * 3_600_000;
const at = (hour: number, minute = 0) => new Date(2026, 11, 9, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const SEEN = "mini.sidebar.gravity.sankSeen";
const WEIGHTS = "mini.sidebar.gravity";
const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at(15, 0) });
  localStorage.clear();
  resetLabsForTest();
  resetGravityForTest();
  resetSankSeenForTest();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  // Spec is open now; Old and Older were left alone for days and are not related to it, so both sink in Most used.
  sidebarEntries.value = [
    tab("Spec", { lastActiveAt: at(14, 40), state: { active: true } }),
    tab("Old", { lastActiveAt: at(10) - 4 * DAY }),
    tab("Older", { lastActiveAt: at(10) - 6 * DAY }),
  ];
  lensByApp.value = { browser: "tabs" }; folded.value = new Set();
  now.value = at(15, 0);
  labGravity.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.resetAllMocks(); });

const notice = () => root.querySelector<HTMLElement>('.th-sank[role="group"]');
const button = (name: string) => [...(notice()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name);
const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
const titles = () => [...root.querySelectorAll<HTMLElement>(".th-list > .sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

describe("what sank (lab on, Most used)", () => {
  it("says nothing in Recent, nor with the lab off", () => {
    act(() => render(h(Both, {}), root));
    expect(notice()).toBeNull();
    setTabsSort("weight");
    act(() => { labGravity.value = false; });
    expect(notice()).toBeNull();
  });

  it("names what sank and why, and moves or writes nothing until pressed", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    const g = notice();
    expect(g?.getAttribute("aria-label")).toBe("2 tabs moved to Later");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("2 tabs moved to Later. You had not opened them for 4 days or more, and nothing was closed.");
    expect([...(g?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Old4 d agolast opened 4 days ago", "Older6 d agolast opened 6 days ago"]);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(SEEN)).toBeNull();
    expect(localStorage.getItem(WEIGHTS)).toBeNull();
    expect(button("Bring back")?.getAttribute("aria-label")).toBe("Bring back 2 tabs");
    expect(button("Leave them")?.getAttribute("aria-label")).toBe("Leave them in Later");
  });

  it("brings them back on the press, and Undo puts them back in Later without naming them again", () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    act(() => button("Bring back")?.click());
    expect(notice()).toBeNull();
    expect(later()).toBeNull();
    expect(titles()).toEqual(expect.arrayContaining(["Old", "Older"]));
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Brought 2 tabs back from Later.");
    expect(t?.action).toBe("Undo");
    act(() => t?.onAction?.());
    expect(gravityWeights.value[keyOf({ appId: "browser", id: "Old" })]).toBeUndefined();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(notice()).toBeNull();
  });

  it("Show opens Later at the first tab that sank", async () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    act(() => button("Show")?.click());
    expect(notice()).toBeNull();
    expect(later()?.getAttribute("aria-expanded")).toBe("true");
    await frame();
    expect(document.activeElement?.closest<HTMLElement>(".sb-item")?.dataset.entry).toBe(keyOf({ appId: "browser", id: "Old" }));
    expect(localStorage.getItem(WEIGHTS)).toBeNull();
  });

  it("Leave them keeps them in Later; a tab that sinks later is named on its own", async () => {
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    const leave = button("Leave them");
    leave?.focus();
    act(() => leave?.click());
    expect(notice()).toBeNull();
    await frame();
    expect(document.activeElement?.classList.contains("sb-r")).toBe(true);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(WEIGHTS)).toBeNull();
    act(() => { sidebarEntries.value = [...sidebarEntries.value, tab("Third", { lastActiveAt: at(9) - 3 * DAY })]; });
    expect(notice()?.querySelector(".th-rs-t")?.textContent).toBe("“Third” moved to Later. You had not opened it for 3 days, and nothing was closed.");
  });

  it("steps aside while a related offer is up", () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Spec" ? { ...e, from: [{ rel: "opened", id: "Old" }] } : e));
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    expect(root.querySelector(".th-resurface")).not.toBeNull();
    expect(notice()).toBeNull();
  });

  it("never names a private tab", () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "Old" ? { ...e, private: true } : e));
    setTabsSort("weight");
    act(() => render(h(Both, {}), root));
    expect(notice()?.querySelector(".th-rs-t")?.textContent).toBe("“Older” moved to Later. You had not opened it for 6 days, and nothing was closed.");
    act(() => button("Leave it")?.click());
    expect(Object.keys(JSON.parse(localStorage.getItem(SEEN) ?? "{}"))).toEqual([keyOf({ appId: "browser", id: "Older" })]);
  });
});
