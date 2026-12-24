// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): "float back the moment something you are doing makes them
// relevant". A Markdown file open in the Editor that links to a sunk tab's page makes it relevant, focused or beside you, as a
// note does; only Bring back moves it, with Undo. And Not now on one reason lets the next one speak: the note in front set
// aside, the file beside you is offered. Pure rules: state/gravityFront.test.ts.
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
const EDITOR = "dev.mini.editor";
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
    { id: EDITOR, enabled: true, scope: { kind: "local" }, manifest: { name: "Editor", capabilities: [] } },
  ] as never;
  layout.value = { mode: 3, items: [
    { id: "browser-view", appId: BROWSER, viewId: "main", slot: "pane" },
    { id: "editor-view", appId: EDITOR, viewId: "main", slot: "pane" },
    { id: "notes-view", appId: NOTES, viewId: "main", slot: "pane" },
  ] };
  focusedId.value = "editor-view";
  // Today is open now; Bulk API and Weather were left alone for days, so both sink in Most used.
  sidebarEntries.value = [
    tab("Today", { lastActiveAt: at(14, 40), state: { active: true } }),
    tab("Bulk", { title: "Elasticsearch bulk API", url: "https://www.elastic.co/guide/bulk", lastActiveAt: at(10) - 4 * DAY }),
    tab("Weather", { url: "https://weather.example/today", lastActiveAt: at(10) - 6 * DAY }),
  ];
  lensByApp.value = { [BROWSER]: "tabs", [NOTES]: "tabs", [EDITOR]: "tabs" }; folded.value = new Set();
  now.value = at(15, 0);
  labGravity.value = true;
  setTabsSort("weight");
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearFrontNotes(); vi.useRealTimers(); vi.resetAllMocks(); });

const offer = () => root.querySelector<HTMLElement>('.th-resurface[role="group"]');
const button = (name: string) => [...(offer()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name);
const later = () => root.querySelector<HTMLButtonElement>(".th-later .th-pill");
const design = { id: "docs/audit design.md", title: "audit design.md", pages: ["https://elastic.co/guide/bulk"], tabs: [] };
const reading = { id: "n_1", title: "Weather reading", pages: ["https://weather.example/today"], tabs: [] };

describe("a file open in the Editor makes a sunk tab relevant (lab on, Most used)", () => {
  it("offers the tab the focused file cites, named by the file, and moves nothing until pressed", () => {
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => render(h(Both, {}), root));
    const g = offer();
    expect(g?.getAttribute("aria-label")).toBe("Tabs in Later related to audit design.md");
    expect(g?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to audit design.md.");
    expect([...(g?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Elasticsearch bulk APIcited in audit design.md"]);
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
    act(() => button("Bring back")?.click());
    const key = keyOf({ appId: BROWSER, id: "Bulk" });
    expect(gravityWeights.value[key]).toBeDefined();
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Brought “Elasticsearch bulk API” back from Later.");
    act(() => t?.onAction?.());
    expect(gravityWeights.value[key]).toBeUndefined();
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
  });

  it("offers it beside you, as open in another pane, when the Browser has the focus", () => {
    act(() => { focusedId.value = "browser-view"; });
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => render(h(Both, {}), root));
    expect(offer()?.querySelector(".th-rs-t")?.textContent).toBe("“Elasticsearch bulk API” moved to Later and is related to audit design.md, which is open in another pane.");
  });

  it("offers nothing once the file is closed, or with the lab off", () => {
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => render(h(Both, {}), root));
    expect(offer()).not.toBeNull();
    act(() => noteFront("editor-view", null, EDITOR));
    expect(offer()).toBeNull();
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => { labGravity.value = false; });
    expect(offer()).toBeNull();
  });
});

describe("Not now lets the next reason speak (lab on, Most used)", () => {
  it("after Not now on the file in front, offers the note beside it, and after that nothing", () => {
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => noteFront("notes-view", reading));
    act(() => render(h(Both, {}), root));
    expect(offer()?.getAttribute("aria-label")).toBe("Tabs in Later related to audit design.md");
    act(() => button("Not now")?.click());
    expect(offer()?.querySelector(".th-rs-t")?.textContent).toBe("“Weather” moved to Later and is related to Weather reading, which is open in another pane.");
    // Nothing moved: both tabs are still in Later until a press.
    expect(later()?.getAttribute("aria-label")).toBe("Later, 2 tabs not opened lately");
    expect(localStorage.getItem(STORE)).toBeNull();
    act(() => button("Not now")?.click());
    expect(offer()).toBeNull();
  });

  it("the file set aside stays aside while the focus moves; the note beside is a new offer", () => {
    act(() => noteFront("editor-view", design, EDITOR));
    act(() => render(h(Both, {}), root));
    act(() => button("Not now")?.click());
    expect(offer()).toBeNull();
    act(() => { focusedId.value = "browser-view"; });
    expect(offer()).toBeNull();
    act(() => noteFront("notes-view", reading));
    expect(offer()?.getAttribute("aria-label")).toBe("Tabs in Later related to Weather reading");
  });
});
