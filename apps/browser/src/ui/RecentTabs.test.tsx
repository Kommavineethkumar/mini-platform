import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { RecentTabs } from "./RecentTabs";
import type { Tab } from "../core/types";

const tab = (id: string, url: string, title = ""): Tab => ({ id, url, title, lastActive: 0 } as Tab);
let root: HTMLElement | undefined;
const show = (rows: Tab[], index: number, onPick = vi.fn()) => {
  root = document.createElement("div"); document.body.appendChild(root);
  render(h(RecentTabs, { rows, index, onPick }), root);
  return { onPick, options: [...root.querySelectorAll<HTMLElement>('[role="option"]')] };
};
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; });

it("marks only the highlighted row as selected", () => {
  const { options } = show([tab("a", "https://a.example/", "A"), tab("b", "https://b.example/", "B")], 1);
  expect(options.map(o => o.getAttribute("aria-selected"))).toEqual(["false", "true"]);
});

it("shows the title and the site, and drops the site when it only repeats the title", () => {
  const { options } = show([tab("a", "https://a.example/page", "Intro"), tab("b", "https://b.example/", "b.example")], 0);
  expect(options[0]?.textContent).toContain("Intro");
  expect(options[0]?.textContent).toContain("a.example");
  expect(options[1]?.querySelector(".br-recent-host")).toBeNull();
});

it("tells the owner which row was clicked", () => {
  const { options, onPick } = show([tab("a", "https://a.example/", "A"), tab("b", "https://b.example/", "B")], 0);
  options[1]?.click();
  expect(onPick).toHaveBeenCalledWith("b");
});

it("announces the highlighted tab in a live line, because focus never moves into the list", () => {
  const rows = [tab("a", "https://a.example/", "Alpha"), tab("b", "https://b.example/", "Beta"), tab("c", "https://c.example/", "Gamma")];
  show(rows, 1);
  const live = () => root?.querySelector('[role="status"]');
  expect(live()?.getAttribute("aria-live")).toBe("polite");
  expect(live()?.textContent).toBe("Beta, 2 of 3");
  if (root) render(h(RecentTabs, { rows, index: 2, onPick: vi.fn() }), root);
  expect(live()?.textContent).toBe("Gamma, 3 of 3");
});
