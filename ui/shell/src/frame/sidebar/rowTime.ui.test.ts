// @vitest-environment happy-dom
// A row that takes place at a set time says when in its tooltip and its name, from the sidebar's own clock, and only such a row
// is drawn again as the clock ticks.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { InboxList } from "./Inbox";
import { apps, sessions } from "../../state/store";
import { EntryRow } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const T = new Date(2026, 11, 24, 10, 0).getTime(), MIN = 60_000;
const row = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.creative", id, kind: "item", title: id, subtitle: "Meeting", ...extra });
let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  apps.value = [{ id: "dev.mini.creative", enabled: true, manifest: { name: "Creative", capabilities: [] } } as never];
  sessions.value = []; now.value = T;
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarEntries.value = []; });

it("keeps the words true, and leaves rows without a time alone", () => {
  const timed = { entry: row("Standup", { time: { start: T + 5 * MIN, end: T + 20 * MIN } }), children: [] };
  const plain = { entry: row("Ideas"), children: [] };
  act(() => render(h("div", null, h(EntryRow, { node: timed, onMenu: () => {} }), h(EntryRow, { node: plain, onMenu: () => {} })), root));
  const said = () => [...root.querySelectorAll<HTMLElement>("button.sb-r")].map((b) => [b.title, b.getAttribute("aria-label")]);
  expect(said()).toEqual([["Standup\nIn 5 min · Meeting", "Standup, In 5 min · Meeting"], ["Ideas\nMeeting", "Ideas, Meeting"]]);

  const drawn: string[] = [];
  const before = options.diffed;
  options.diffed = (v: VNode) => { const n = (v.props as { node?: { entry: SbEntry } } | null)?.node; if (n && typeof v.type === "function") drawn.push(n.entry.id); before?.(v); };
  try { act(() => { now.value = T + 8 * MIN; }); } finally { options.diffed = before; }
  expect(said()[0]).toEqual(["Standup\nOn now · 12 min left · Meeting", "Standup, On now · 12 min left · Meeting"]);
  expect(drawn).toContain("Standup");
  expect(drawn).not.toContain("Ideas");

  act(() => { now.value = T + 20 * MIN; });
  expect(said()[0]).toEqual(["Standup\nMeeting", "Standup, Meeting"]);
});

it("says the same in the Inbox layout", () => {
  sidebarEntries.value = [row("Standup", { time: { start: T - 3 * MIN, end: T + 12 * MIN } })];
  act(() => render(h(InboxList, { onMenu: () => {} }), root));
  expect(root.querySelector(".sb-inbox-text small")?.textContent).toBe("On now · 12 min left · Meeting");
  expect(root.querySelector('[aria-label="Standup, On now · 12 min left · Meeting"]')).not.toBeNull();
});
