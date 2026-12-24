// @vitest-environment happy-dom
// An app's long list in every layout: the pinned rows with their pin, the newest few, "More", and the way to the rest last.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { chosenPile, folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ArcList } from "./Arc";
import { DayList } from "./Day";
import { InboxList } from "./Inbox";
import { StacksList } from "./Stacks";
import { ThreadList } from "./Thread";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const NOW = new Date(2026, 10, 10, 15, 30).getTime(), MIN = 60_000;
const note = (id: string, ago: number, pinned = false): SbEntry =>
  ({ appId: "notes", id, kind: "item", title: id, lastActiveAt: NOW - ago * MIN, actions: [pinned ? { id: "unpin", label: "Unpin" } : { id: "pin", label: "Pin" }] });
/** As Notes sends them: the pinned one, last edited long before the others, then the newest, then the way to the rest. */
const NOTES = [note("Door codes", 25, true), ...Array.from({ length: 9 }, (_, i) => note(`Note ${i + 1}`, i + 1)), { appId: "notes", id: "all-notes", kind: "item" as const, title: "All notes" }];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "v", appId: "notes", viewId: "main", slot: "pane" }] }; focusedId.value = "v";
  sidebarEntries.value = NOTES; chosenPile.value = null; lensByApp.value = {}; folded.value = new Set();
  now.value = NOW;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

const words = () => [...root.querySelectorAll<HTMLElement>(".sb-r .t, .sb-inbox-open .sb-inbox-text > span:first-child")].map((el) => el.textContent);
const more = () => [...root.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((b) => b.getAttribute("aria-label")?.startsWith("More"));
const draw = (el: Parameters<typeof render>[0]) => act(() => render(el, root));
const onMenu = vi.fn();

describe("a list that stands under its app or group", () => {
  const FOLDED = ["Door codes", "Note 1", "Note 2", "Note 3", "Note 4", "More", "All notes"];
  const lists = { "Groups lens": () => { lensByApp.value = { notes: "stacks" }; return h(ThreadList, { onMenu }); }, "Day lens": () => { lensByApp.value = { notes: "day" }; return h(ThreadList, { onMenu }); }, "Browser layout": () => h(ArcList, { onMenu }), "Groups layout": () => h(StacksList, { onMenu }) };
  for (const [name, list] of Object.entries(lists)) {
    it(`${name}: keeps the pinned row and the newest, folds the rest, and ends with the way to all of them`, () => {
      draw(list());
      expect(words()).toEqual(FOLDED);
      expect(more()?.getAttribute("aria-label")).toBe("More, 5 items");
      act(() => more()?.click());
      expect(words()).toEqual([...FOLDED.slice(0, 6), "Note 5", "Note 6", "Note 7", "Note 8", "Note 9", "All notes"]);
    });
  }
  it("marks the pinned row with a pin, and only that one", () => {
    draw(h(StacksList, { onMenu }));
    expect([...root.querySelectorAll(".sb-pinned")].map((el) => el.closest(".sb-item")?.querySelector(".t")?.textContent)).toEqual(["Door codes"]);
  });
  it("opens all of them on a press, with nothing else on the row", () => {
    draw(h(StacksList, { onMenu }));
    const row = root.querySelector(".sb-allrow")!;
    expect(row.querySelectorAll("button")).toHaveLength(1);
    act(() => row.querySelector("button")!.click());
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "all-notes" }), "activate");
  });
});

describe("a list that goes by time", () => {
  for (const [name, list] of Object.entries({ "Day layout": DayList, "To do layout": InboxList })) {
    it(`${name}: shows the pinned row and the newest, and the others behind More`, () => {
      draw(h(list, { onMenu }));
      expect(words().sort()).toEqual(["Door codes", "More", "Note 1", "Note 2", "Note 3", "Note 4"]);
      act(() => more()?.click());
      expect(words()).toHaveLength(11);
      expect(words()).not.toContain("All notes");
    });
  }
  it("To do counts every open item once", () => {
    draw(h(InboxList, { onMenu }));
    expect(root.querySelector(".sb-inbox-title span")?.textContent).toBe("10");
    expect(root.querySelectorAll(".sb-pinned")).toHaveLength(1);
  });
});
