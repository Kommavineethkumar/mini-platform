// @vitest-environment happy-dom
// The Tabs lens (the Classic sidebar's default list) has no group header rows, so a grouped tab names its group on its own row: the
// colour dot and the group's name. Without the name a person who made a group saw only a small dot and no way to tell it from a colour.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SIDEBAR_WIDTH_DEFAULT, apps, focusedId, layout, sidebarWidth } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: new Date(2026, 11, 9, 14, 50).getTime(), ...extra });
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [tab("Docs", { group: { id: "g1", title: "Alpha" } }), tab("Mail", { group: { id: "g1", title: "Alpha" } }), tab("Loose")];
  lensByApp.value = { browser: "tabs" }; folded.value = new Set();
  now.value = new Date(2026, 11, 9, 15, 0).getTime();
  sidebarWidth.value = SIDEBAR_WIDTH_DEFAULT;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

it("names a group on the first of its tabs in a row, marks each of them, and puts nothing on a loose tab", () => {
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  const names = [...root.querySelectorAll(".th-gname")].map((n) => n.textContent);
  expect(names).toEqual(["Alpha"]);
  // A square, so it is not taken for the round dot of something new. Each row still says its group to a screen reader.
  expect(root.querySelectorAll(".th-dot.sq")).toHaveLength(2);
  expect(root.querySelectorAll('button[aria-label*="in Alpha"]')).toHaveLength(2);
});

it("keeps the tab title first in a narrow sidebar: the name steps aside, the dot and the spoken group stay", () => {
  sidebarWidth.value = 200;
  act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
  expect(root.querySelectorAll(".th-gname")).toHaveLength(0);
  expect(root.querySelectorAll(".th-dot")).toHaveLength(2);
  expect(root.querySelector('button[aria-label*="in Alpha"]')).not.toBeNull();
  act(() => { sidebarWidth.value = 274; });
  expect(root.querySelectorAll(".th-gname")).toHaveLength(1);
});
