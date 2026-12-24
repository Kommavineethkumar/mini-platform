// @vitest-environment happy-dom
// "Dark page" in the page menu and in Site information: there only where it changes something, ticked while the page is dark.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const set = vi.fn();
vi.mock("../darkPages", () => ({ setSiteDark: (...a: unknown[]) => set(...a) }));
const { settings, tabs } = await import("../state");
const lab = await import("../darkPagesLab");
const { DarkPageItem, DarkPageSection } = await import("./DarkPageItem");

const root = document.createElement("div");
document.body.appendChild(root);
const done = vi.fn();
const tab = { id: "t1", url: "https://news.example/a", title: "News", private: false, agent: false } as never;
const draw = () => act(() => { render(<><DarkPageItem tab={tab} onDone={done} /><section><DarkPageSection tabId="t1" /></section></>, root); });
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')];
beforeEach(() => {
  set.mockReset().mockResolvedValue(undefined); done.mockReset();
  settings.value = { ...settings.value, labsDarkPages: true };
  tabs.value = { ...tabs.value, tabs: [tab] };
  lab.miniIsDark.value = true; lab.darkModes.value = { t1: "colours" }; lab.plainSites.value = {};
});
afterEach(() => { act(() => render(null, root)); settings.value = { ...settings.value, labsDarkPages: false }; });

it("is ticked on a page shown dark, and one press gives the site back", async () => {
  draw();
  const [row] = rows();
  expect([rows().length, row?.textContent, row?.getAttribute("aria-current")]).toEqual([2, "Dark page", "true"]);
  await act(async () => { row?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect([done.mock.calls.length, set.mock.calls]).toEqual([1, [["t1", false]]]);
});
it("is there without a tick on a site kept as it was made, and brings the dark back", async () => {
  lab.plainSites.value = { "news.example": true }; lab.darkModes.value = {};
  draw();
  expect(rows()[0]?.getAttribute("aria-current")).toBeNull();
  expect(root.querySelector("section")?.textContent).toContain("always shows as its site made it");
  await act(async () => { rows()[0]?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(set.mock.calls).toEqual([["t1", true]]);
});
it("on a page dark by itself there is nothing to press, only a word about it", () => {
  lab.darkModes.value = { t1: "own" };
  draw();
  expect(rows()).toEqual([]);
  expect(root.querySelector("section")?.textContent).toBe("This page has a dark look of its own.");
});
it("nothing shows with the switch off, while Mini is light, or on an Agent's or a private tab", () => {
  const none = () => { draw(); expect(root.textContent).toBe(""); act(() => render(null, root)); };
  lab.miniIsDark.value = false; none(); lab.miniIsDark.value = true;
  settings.value = { ...settings.value, labsDarkPages: false }; none(); settings.value = { ...settings.value, labsDarkPages: true };
  for (const k of ["private", "agent"]) {
    const other = { ...(tab as object), [k]: true } as never;
    tabs.value = { ...tabs.value, tabs: [other] };
    act(() => { render(<><DarkPageItem tab={other} onDone={done} /><DarkPageSection tabId="t1" /></>, root); });
    expect(root.textContent).toBe("");
  }
});
