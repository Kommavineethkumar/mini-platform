// @vitest-environment happy-dom
// Flows TAB-33 and TAB-11 in the sidebar: today's closed tabs in the Earlier fold (Thread's Day and Tabs lenses, the Browser and
// Day layouts) and the Tabs filter, each reopening through the Browser; the time ribbon scrubbed by keys and by pointer, the
// list showing what was open at that hour, Restore, "Reopen this hour" and Escape back to now. Pure part: state/sidebarHistory.test.ts.
// Closed tabs are behind the "Closed tabs in the sidebar" lab (labs.closedtabs, off by default): most of this file runs with it
// on; the last block checks that with it off none of them shows anywhere while the ribbon scrub still works from live tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { politeText, resetAnnouncements } from "../../state/announce";
import { apps, contexts, focusedId, layout, toasts } from "../../state/store";
import { closedRows, entries, folded, lensByApp, now, seedSidebar, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { labClosedTabs } from "../../state/labSignals";
import { ThreadList, tabTools } from "./Thread";
import { ArcList } from "./Arc";
import { DayList } from "./Day";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
const cmd = vi.mocked(sidebarCommand);

const at = (hour: number, minute = 0) => new Date(2026, 10, 10, hour, minute).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, openedAt: at(9), lastActiveAt: at(14, 30), ...extra });
const closedTab = (id: string, opened: number, closedAt: number, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: "browser", id: `closed:${id}`, kind: "tab", title: id, subtitle: "Closed", url: `https://${id.toLowerCase().replace(/\s+/g, "")}.example/`, openedAt: opened, lastActiveAt: closedAt, actions: [{ id: "reopen", label: "Reopen tab" }], ...extra });

let root: HTMLElement;
beforeEach(() => {
  tabTools.from = 0; // these tests are about the filter and sort themselves, on short lists
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  // Seeding (as the first load does) also forgets rows an earlier test hid while reopening them.
  seedSidebar({ entries: [
    tab("Docs", { group: { id: "g", title: "Project" }, state: { active: true }, openedAt: at(10, 30), lastActiveAt: at(14, 50) }),
    tab("Mail", { openedAt: at(8), lastActiveAt: at(9, 15) }),
    closedTab("Bulk indexing tips", at(10, 5), at(11, 2), { group: { id: "g", title: "Project" } }),
    closedTab("ES bulk API errors", at(9, 40), at(10, 31)),
    closedTab("Yesterday", at(9), at(9) - 86_400_000),
  ] }, "w");
  lensByApp.value = {}; folded.value = new Set();
  now.value = at(15, 0);
  labClosedTabs.value = true;
  cmd.mockClear();
});
afterEach(() => { tabTools.from = 8; act(() => render(null, root)); root.remove(); labClosedTabs.value = false; });

const list = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
const byLabel = (start: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith(start));
const closedTitles = () => [...root.querySelectorAll(".sb-closed .t")].map((el) => el.textContent);
const liveTitles = () => [...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
const ribbon = () => root.querySelector<HTMLElement>(".th-ribbon[role='slider']");
const ribbonWords = () => root.querySelector(".th-ribbon")?.previousElementSibling?.textContent;
const key = (el: Element | null, k: string) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("closed tabs stay off the live list", () => {
  it("entries leaves them out; closedRows has them, after the same privacy step", () => {
    expect(entries.value.map((e) => e.id)).toEqual(["Docs", "Mail"]);
    expect(closedRows.value.map((e) => e.title)).toEqual(["Bulk indexing tips", "ES bulk API errors", "Yesterday"]);
  });
});

describe("TAB-33: the Earlier fold lists today's closed tabs", () => {
  it("Day lens: the fold counts them, and opened lists them newest first under Closed today", () => {
    list();
    const fold = byLabel("Earlier today");
    expect(fold?.getAttribute("aria-label")).toBe("Earlier today, 2 closed");
    expect(closedTitles()).toEqual([]);
    act(() => fold?.click());
    expect(root.querySelector(".sb-closed-list .sb-sechead")?.textContent).toBe("Closed today");
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
    expect(byLabel("Reopen Bulk indexing tips")?.getAttribute("aria-label")).toBe("Reopen Bulk indexing tips, closed at 11:02 AM");
    // Never drawn as an open tab: no row of the live list, no bead, no Tidy input.
    expect(liveTitles()).not.toContain("Bulk indexing tips");
  });

  it("a click reopens it through the Browser, and the row leaves at once", () => {
    folded.value = new Set(["open:thread:earlier"]);
    list();
    act(() => byLabel("Reopen ES bulk API errors")?.click());
    expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "closed:ES bulk API errors" }), "activate");
    expect(closedTitles()).toEqual(["Bulk indexing tips"]);
  });

  it("Tabs lens: in its Earlier fold, and the filter finds them after the open tabs", () => {
    lensByApp.value = { browser: "tabs" };
    folded.value = new Set(["open:thread:earlier"]);
    list();
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
    expect(byLabel("Earlier today")?.getAttribute("aria-label")).toBe("Earlier today, 1 item, 2 closed");
    const field = root.querySelector<HTMLInputElement>(".sb-filter input");
    act(() => { if (field) { field.value = "bulk"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect(liveTitles()).toEqual([]);
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
    expect(root.querySelector(".sb-filter-n")?.textContent).toBe("2 of 4 tabs match");
    // Enter in the field reopens the first match when it is a closed tab.
    key(field, "Enter");
    expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "closed:Bulk indexing tips" }), "activate");
  });

  it("the Browser and Day layouts fold them in too", () => {
    folded.value = new Set();
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(byLabel("Earlier today")?.getAttribute("aria-label")).toBe("Earlier today, 3 tabs");
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
    act(() => render(null, root));
    act(() => render(h(DayList, { onMenu: vi.fn() }), root));
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
  });
});

describe("TAB-11: scrubbing the time ribbon", () => {
  beforeEach(() => { folded.value = new Set(["open:thread:ribbon"]); });

  it("is a slider over today's hours, at now until moved", () => {
    list();
    const r = ribbon();
    expect(r?.getAttribute("aria-label")).toBe("Go back through today");
    expect(r?.getAttribute("tabindex")).toBe("0");
    expect(r?.getAttribute("aria-valuemax")).toBe("6"); // 9 AM to 3 PM
    expect(r?.getAttribute("aria-valuenow")).toBe("6");
    expect(r?.getAttribute("aria-valuetext")).toBe("Now, 3:00");
    expect(root.querySelector(".th-hour")).toBeNull();
  });

  it("arrow keys go back an hour at a time, and the list shows what was open then", () => {
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft"); // 10 AM
    const r = ribbon();
    expect(r?.getAttribute("aria-valuenow")).toBe("1");
    expect(r?.getAttribute("aria-valuetext")).toBe("10 AM, 4 tabs open, 2 closed since");
    expect(root.querySelector(".th-hour-h")?.textContent).toContain("Open at 10:00 AM");
    expect(liveTitles()).toEqual(["Docs", "Mail"]);
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
    expect(byLabel("Restore Bulk indexing tips")).toBeDefined();
    // The beads, the fold and Later step aside while an hour is shown.
    expect(root.querySelector(".th-earlier")).toBeNull();
    key(ribbon(), "ArrowLeft"); // 9 AM: Docs was not open yet, nothing was closed yet that was open then except ES bulk API errors
    expect(liveTitles()).toEqual(["Mail"]);
    expect(closedTitles()).toEqual(["ES bulk API errors"]);
  });

  it("Restore reopens one; Reopen this hour reopens every closed tab of the hour in one command and comes back to now", () => {
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft");
    act(() => byLabel("Restore ES bulk API errors")?.click());
    expect(cmd).toHaveBeenLastCalledWith(expect.objectContaining({ id: "closed:ES bulk API errors" }), "activate");
    expect(closedTitles()).toEqual(["Bulk indexing tips"]);
    sidebarEntries.value = [...sidebarEntries.value]; // the optimistic hide holds until the Browser republishes
    act(() => byLabel("Reopen this hour")?.click());
    expect(cmd).toHaveBeenLastCalledWith(expect.objectContaining({ id: "closed:Bulk indexing tips" }), "activate", {});
    expect(root.querySelector(".th-hour")).toBeNull();
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("6");
  });

  it("Reopen this hour sends every id of the hour with the first", () => {
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft");
    act(() => byLabel("Reopen this hour")?.click());
    expect(cmd).toHaveBeenCalledTimes(1);
    expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "closed:Bulk indexing tips" }), "activate", { ids: ["closed:Bulk indexing tips", "closed:ES bulk API errors"] });
  });

  it.each([
    [{ ok: true, ids: ["opened-a", "opened-b"] }, "Reopened 2 tabs from 10 AM."],
    [{ ok: true, ids: ["opened-a"] }, "Reopened 1 of 2 tabs from 10 AM. The rest could not be confirmed."],
    [null, "Could not confirm which tabs reopened. Check your open tabs."],
    [{ ok: false, ids: ["opened-a"] }, "Could not confirm which tabs reopened. Check your open tabs."],
    [{ ok: true, ids: ["closed:Bulk indexing tips"] }, "Could not confirm which tabs reopened. Check your open tabs."],
    [{ ok: true, ids: ["opened-a", "opened-a"] }, "Could not confirm which tabs reopened. Check your open tabs."],
    [{ ok: true, ids: ["opened-a", "opened-b", "opened-c"] }, "Could not confirm which tabs reopened. Check your open tabs."],
  ])("reports only a confirmed, current batch restore result (%j)", async (receipt, message) => {
    toasts.value = [];
    let release: (value: unknown) => void = () => {};
    cmd.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft");
    await act(async () => { await Promise.resolve(); });
    resetAnnouncements();
    act(() => byLabel("Reopen this hour")?.click());
    expect(root.querySelector(".th-hour")).toBeNull();
    expect(cmd).toHaveBeenCalledTimes(1);
    expect(toasts.value.map((t) => t.text)).toEqual([]);
    await act(async () => { await Promise.resolve(); });
    expect(politeText.value).not.toMatch(/reopen/i);
    await act(async () => { release(receipt); });
    expect(toasts.value.map((t) => t.text)).toEqual([message]);
    expect(politeText.value).toBe(message);
    expect(cmd).toHaveBeenCalledTimes(1);
  });

  it("does not announce a batch restore after its history view was replaced", async () => {
    toasts.value = [];
    let release: (value: unknown) => void = () => {};
    cmd.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft");
    act(() => byLabel("Reopen this hour")?.click());
    act(() => render(null, root));
    list();
    await act(async () => { release({ ok: true, ids: ["opened-a", "opened-b"] }); });
    expect(toasts.value.map((t) => t.text)).toEqual([]);
    expect(cmd).toHaveBeenCalledTimes(1);
  });

  it("does not report a delayed batch restore after changing workspaces and returning", async () => {
    const context = contexts.peek();
    const swap = (workspace: string) => { contexts.value = { local: [], accounts: [], active: { workspace } }; };
    toasts.value = [];
    let release: (value: unknown) => void = () => {};
    cmd.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    try {
      act(() => swap("w"));
      list();
      for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft");
      act(() => byLabel("Reopen this hour")?.click());
      act(() => swap("different"));
      act(() => swap("w"));
      await act(async () => { release({ ok: true, ids: ["opened-a", "opened-b"] }); });
      expect(toasts.value.map((t) => t.text)).toEqual([]);
      expect(cmd).toHaveBeenCalledTimes(1);
    } finally { act(() => { contexts.value = context; }); }
  });

  it("Escape comes back to now from the ribbon and from a row of the hour; End does too", () => {
    list();
    key(ribbon(), "Home");
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("0");
    key(ribbon(), "Escape");
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("6");
    expect(root.querySelector(".th-hour")).toBeNull();
    key(ribbon(), "Home");
    const row = root.querySelector(".th-hour .sb-closed .sb-r");
    expect(row).not.toBeNull();
    key(row, "Escape");
    expect(root.querySelector(".th-hour")).toBeNull();
    key(ribbon(), "PageDown");
    key(ribbon(), "End");
    expect(root.querySelector(".th-hour")).toBeNull();
  });

  it("an hour with nothing open says so, and Back to now leaves it", () => {
    seedSidebar({ entries: [tab("Late", { openedAt: at(14), lastActiveAt: at(9, 5) })] }, "w");
    list();
    key(ribbon(), "Home"); // 9 AM
    expect(root.querySelector(".th-hour .sb-empty")?.textContent).toBe("No tabs were open at 9 AM.");
    expect(byLabel("Reopen this hour")).toBeUndefined();
    act(() => byLabel("Back to now")?.click());
    expect(root.querySelector(".th-hour")).toBeNull();
  });

  it("can be dragged with the pointer", () => {
    list();
    const r = ribbon();
    if (!r) throw new Error("no ribbon");
    r.getBoundingClientRect = () => ({ left: 100, width: 140, top: 0, height: 40, right: 240, bottom: 40, x: 100, y: 0, toJSON: () => ({}) });
    const ptr = (type: string, x: number) => act(() => { r.dispatchEvent(new PointerEvent(type, { clientX: x, button: 0, pointerId: 1, bubbles: true })); });
    ptr("pointerdown", 105); // the first column: 9 AM
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("0");
    ptr("pointermove", 125); // 10 AM
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("1");
    ptr("pointerup", 125);
    ptr("pointermove", 230); // not dragging any more
    expect(ribbon()?.getAttribute("aria-valuenow")).toBe("1");
    ptr("pointerdown", 239); // the last column is now
    expect(root.querySelector(".th-hour")).toBeNull();
  });

  it("closing the ribbon, or another lens, comes back to now", () => {
    list();
    key(ribbon(), "ArrowLeft");
    expect(root.querySelector(".th-hour")).not.toBeNull();
    act(() => root.querySelector<HTMLButtonElement>(".th-now")?.click());
    expect(ribbon()).toBeNull();
    act(() => root.querySelector<HTMLButtonElement>(".th-now")?.click());
    expect(root.querySelector(".th-hour")).toBeNull();
    key(ribbon(), "ArrowLeft");
    expect(root.querySelector(".th-hour")).not.toBeNull();
    act(() => { lensByApp.value = { browser: "stacks" }; });
    act(() => { lensByApp.value = { browser: "day" }; });
    expect(root.querySelector(".th-hour")).toBeNull();
    expect(ribbon()?.getAttribute("aria-valuetext")).toBe("Now, 3:00");
  });
});

describe("with the Closed tabs lab off (labs.closedtabs, the default)", () => {
  beforeEach(() => { labClosedTabs.value = false; });

  it("closedRows is empty even when a Browser still sends closed: rows, and entries still leaves them out", () => {
    expect(entries.value.map((e) => e.id)).toEqual(["Docs", "Mail"]);
    expect(closedRows.value).toEqual([]);
    act(() => { labClosedTabs.value = true; });
    expect(closedRows.value).toHaveLength(3);
  });

  it("Day lens: no closed rows, no Closed today, and the ribbon counts only live tabs", () => {
    folded.value = new Set(["open:thread:ribbon", "open:thread:earlier"]);
    list();
    expect(closedTitles()).toEqual([]);
    expect(root.querySelector(".sb-closed-list")).toBeNull();
    expect(root.textContent).not.toContain("Closed today");
    expect([...root.querySelectorAll("button")].some((b) => /closed/.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
    expect(ribbonWords()).toBe("Tabs touched today by hour: 9 AM 1, 10 AM 0, 11 AM 0, 12 PM 0, 1 PM 0, 2 PM 1, 3 PM 0");
  });

  it("the ribbon still scrubs (TAB-11), from live tabs only: no closed since, no Restore, no Reopen this hour", () => {
    folded.value = new Set(["open:thread:ribbon"]);
    list();
    for (let i = 0; i < 5; i++) key(ribbon(), "ArrowLeft"); // 10 AM
    expect(ribbon()?.getAttribute("aria-valuetext")).toBe("10 AM, 2 tabs open");
    expect(root.querySelector(".th-hour-h")?.textContent).toContain("Open at 10:00 AM");
    expect(liveTitles()).toEqual(["Docs", "Mail"]);
    expect(closedTitles()).toEqual([]);
    expect(byLabel("Restore")).toBeUndefined();
    expect(byLabel("Reopen this hour")).toBeUndefined();
    key(ribbon(), "Escape");
    expect(root.querySelector(".th-hour")).toBeNull();
    expect(cmd).not.toHaveBeenCalled();
  });

  it("Tabs lens: the fold and the filter leave closed tabs out", () => {
    lensByApp.value = { browser: "tabs" };
    folded.value = new Set(["open:thread:earlier"]);
    list();
    expect(closedTitles()).toEqual([]);
    expect(byLabel("Earlier today")?.getAttribute("aria-label")).toBe("Earlier today, 1 item");
    const field = root.querySelector<HTMLInputElement>(".sb-filter input");
    act(() => { if (field) { field.value = "bulk"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect(closedTitles()).toEqual([]);
    expect(root.querySelector(".sb-filter-n")?.textContent).not.toContain("4");
  });

  it("the Browser and Day layouts show none, and turning the lab on brings them back", () => {
    act(() => render(h(ArcList, { onMenu: vi.fn() }), root));
    expect(byLabel("Earlier today")?.getAttribute("aria-label")).toBe("Earlier today, 1 tab");
    expect(closedTitles()).toEqual([]);
    act(() => render(null, root));
    act(() => render(h(DayList, { onMenu: vi.fn() }), root));
    expect(closedTitles()).toEqual([]);
    expect(root.textContent).not.toContain("closed");
    act(() => { labClosedTabs.value = true; });
    expect(closedTitles()).toEqual(["Bulk indexing tips", "ES bulk API errors"]);
  });
});
