// @vitest-environment happy-dom
// Settings opened from a part's panel (Change it by pointing): the section list gives way to that part's rows across sections, each
// opening its section and row; Show all settings, or Escape inside the list, brings the whole list back; searching still searches.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SettingsPage } from "./index";
import { PARTS } from "../../frame/layoutEdit/partRegistry";
import { must } from "../../testSupport";

let root: HTMLElement;
const navigate = vi.fn();
const draw = (params: Record<string, unknown>) => act(() => render(h(SettingsPage, { params, navigate, toast: vi.fn() } as never), root));
const navRows = () => [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")];
const group = () => root.querySelector<HTMLElement>('.set-part[role="group"]');
const partRows = () => [...root.querySelectorAll<HTMLButtonElement>(".set-part [data-part-row]")];
const partRow = (id: string) => must(partRows().find((b) => b.dataset.partRow === id), `part row ${id}`);
const showAll = () => must([...root.querySelectorAll<HTMLButtonElement>(".set-part button")].find((b) => b.textContent?.includes("Show all settings")), "Show all settings");
const fromTopBar = { section: "appearance", row: "look", part: "shell.topband", partName: "Top bar", partAt: 1 };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });

it("lists only the part's rows, named by section, with the open row marked", () => {
  draw(fromTopBar);
  expect(navRows()).toHaveLength(0);
  const g = must(group(), "part group");
  expect(g).not.toBeNull();
  const head = must(document.getElementById(must(g.getAttribute("aria-labelledby"), "aria-labelledby")), "part heading");
  expect(head.textContent).toBe("Top bar");
  const want = must(PARTS["shell.topband"]).settings;
  expect(partRows().map((b) => b.dataset.partRow)).toEqual(want.map((s) => s.row));
  expect(g.textContent).toContain(`${want.length} settings style this part`);
  expect(partRow("look").textContent).toContain("Look");
  expect(partRow("look").textContent).toContain("Appearance");
  expect(partRow("my-layout").textContent).toContain("General");
  expect(partRow("look").getAttribute("aria-current")).toBe("true");
  expect(partRows().filter((b) => b.hasAttribute("aria-current"))).toHaveLength(1);
});

it("says once what it shows", async () => {
  vi.useFakeTimers();
  draw(fromTopBar);
  await act(async () => { vi.advanceTimersByTime(60); });
  const st = must(must(group(), "part group").querySelector('[role="status"]'), "status");
  expect(st.textContent).toBe(`Showing only the ${must(PARTS["shell.topband"]).settings.length} settings for Top bar.`);
});

it("a row opens its section and row, and the mark follows; a route with no part keeps the list", () => {
  draw(fromTopBar);
  act(() => partRow("my-layout").click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "general", row: "my-layout" });
  expect(partRow("my-layout").getAttribute("aria-current")).toBe("true");
  expect(partRow("look").hasAttribute("aria-current")).toBe(false);
  // The page's own navigate drops the part from the route; the list stays.
  draw({ section: "general", row: "my-layout" });
  expect(group()).not.toBeNull();
  expect(navRows()).toHaveLength(0);
});

it("Show all settings brings the whole list back and puts focus on the open section", () => {
  draw(fromTopBar);
  act(() => showAll().click());
  expect(group()).toBeNull();
  expect(navRows().length).toBeGreaterThanOrEqual(10);
  const cur = navRows().find((b) => b.getAttribute("aria-current") === "page");
  expect(cur?.textContent).toBe("Appearance");
  expect(document.activeElement).toBe(cur);
  // The same route drawn again does not bring it back; the part opened again from its panel (a new partAt) does.
  draw(fromTopBar);
  expect(group()).toBeNull();
  draw({ ...fromTopBar, partAt: 2 });
  expect(group()).not.toBeNull();
});

it("Escape inside the list shows all settings", () => {
  draw(fromTopBar);
  partRow("transparency").focus();
  act(() => { partRow("transparency").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(group()).toBeNull();
  expect(navRows().length).toBeGreaterThanOrEqual(10);
});

it("searching still searches, and clearing the search shows the part's rows again", async () => {
  draw(fromTopBar);
  const f = must(root.querySelector<HTMLInputElement>('input[aria-label="Search settings"]'), "search box");
  f.value = "recovery";
  await act(async () => { f.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(group()).toBeNull();
  expect(root.querySelectorAll('#set-hits [role="option"]').length).toBeGreaterThan(0);
  f.value = "";
  await act(async () => { f.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(group()).not.toBeNull();
});

it("a route with an unknown part, or none, shows every section as before", () => {
  draw({ section: "appearance", row: "theme", part: "shell.nowhere", partAt: 3 });
  expect(group()).toBeNull();
  expect(navRows().length).toBeGreaterThanOrEqual(10);
});
