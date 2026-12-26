// @vitest-environment happy-dom
// A closed group in the sidebar's "Closed today" list: 2 or more closed tabs of one group are one row ("Trip · 3 tabs") that
// reopens them all with one `sidebar.activate`; an arrow lists the tabs so one can still be reopened alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { hideOptimistically } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { ClosedToday } from "./ClosedTabs";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../../state/sidebar", async (orig) => ({ ...(await orig<typeof import("../../state/sidebar")>()), hideOptimistically: vi.fn() }));

const at = (hour: number, minute = 0) => new Date(2026, 11, 16, hour, minute).getTime();
const closed = (id: string, hour: number, group?: SbEntry["group"]): SbEntry =>
  ({ appId: "browser", id: `closed:${id}`, kind: "tab", title: id, subtitle: "Closed", lastActiveAt: at(hour), ...(group ? { group } : {}) });
const trip = { id: "g1", title: "Trip", color: "teal" };
const LIST = [closed("Hotel", 14, trip), closed("Docs", 13), closed("Flights", 12, trip), closed("Map", 11, trip)];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.mocked(sidebarCommand).mockClear(); vi.mocked(hideOptimistically).mockClear(); });

const mount = (list: readonly SbEntry[]) => act(() => render(h(ClosedToday, { list }), root));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byLabel = (re: RegExp) => buttons().find((b) => re.test(b.getAttribute("aria-label") ?? ""));

describe("closed groups in the Closed today list", () => {
  it("shows one row for the group, with its name, tab count and time, among the loose tabs", () => {
    mount(LIST);
    const rows = [...root.querySelectorAll(".sb-closed-list .t")].map((el) => el.textContent);
    expect(rows).toEqual(["Trip · 3 tabs", "Docs"]);
    expect(byLabel(/^Reopen group Trip, 3 tabs, closed at 2:00 PM$/)).toBeTruthy();
  });

  it("pressing it sends one activate with every tab's id, and the rows leave at once", () => {
    mount(LIST);
    act(() => byLabel(/^Reopen group Trip/)?.click());
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(LIST[0], "activate", { ids: ["closed:Hotel", "closed:Flights", "closed:Map"] });
    expect(vi.mocked(hideOptimistically).mock.calls.map((c) => c[0])).toEqual([LIST[0], LIST[2], LIST[3]]);
  });

  it("an arrow lists the group's tabs, collapsed by default, and one of them reopens alone", () => {
    mount(LIST);
    const arrow = byLabel(/^Show tabs in Trip$/);
    expect(arrow?.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".sb-closed-members")).toBeNull();
    act(() => arrow?.click());
    expect(arrow?.getAttribute("aria-expanded")).toBe("true");
    expect([...root.querySelectorAll(".sb-closed-members .t")].map((el) => el.textContent)).toEqual(["Hotel", "Flights", "Map"]);
    act(() => byLabel(/^Reopen Flights,/)?.click());
    expect(sidebarCommand).toHaveBeenCalledWith(LIST[2], "activate");
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
  });

  it("leaves a group with a single closed tab as a normal tab row", () => {
    mount([closed("Hotel", 14, trip), closed("Docs", 13)]);
    expect([...root.querySelectorAll(".sb-closed-list .t")].map((el) => el.textContent)).toEqual(["Hotel", "Docs"]);
    expect(byLabel(/^Show tabs in/)).toBeUndefined();
  });

  it("names an unnamed group plainly", () => {
    mount([closed("A", 14, { id: "g2", title: " " }), closed("B", 13, { id: "g2", title: " " })]);
    expect(root.querySelector(".sb-closed-list .t")?.textContent).toBe("Group · 2 tabs");
  });

  it("draws nothing for an empty list", () => {
    mount([]);
    expect(root.querySelector(".sb-closed-list")).toBeNull();
  });
});
