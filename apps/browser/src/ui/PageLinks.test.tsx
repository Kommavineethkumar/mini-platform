// What links to this page (Labs): the list behind the count. Things by app, eight at rest, a press opens the thing in the app that was asked.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PageLinkGroup } from "../core/pageLinks";

const openPageLink = vi.fn();
vi.mock("../mini", () => ({ mini: { hostUrl: "http://127.0.0.1:1/" } }));
vi.mock("../pageLinks", () => ({ openPageLink }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));
vi.mock("../icons", () => ({ siteIcons: { value: {} } }));
const { PageLinksPanel, ROWS_AT_REST } = await import("./PageLinks");

const item = (id: string, over: object = {}) => ({ id, title: `Thing ${id}`, open: { view: "main", params: { id } }, pages: ["https://example.com/a"], ...over });
const group = (appName: string, n: number, over: object = {}): PageLinkGroup => ({ appId: `dev.mini.${appName.toLowerCase()}`, appName, items: Array.from({ length: n }, (_, i) => item(`${appName}-${i}`, over)) });
let root: HTMLDivElement;
let opener: HTMLButtonElement;
const show = async (groups: PageLinkGroup[], onClose: () => void = vi.fn(), from?: { appId: string; id: string }) => { await act(async () => { render(h(PageLinksPanel, { groups, from, x: 0, y: 0, onClose }), root); await new Promise((r) => setTimeout(r, 20)); }); return onClose; };
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
beforeEach(() => { openPageLink.mockReset(); opener = document.createElement("button"); root = document.createElement("div"); document.body.append(opener, root); opener.focus(); });
afterEach(() => { render(null, root); document.body.innerHTML = ""; });

it("names each app and says under each thing what it is, where, and when", async () => {
  await show([{ appId: "dev.mini.teamboard", appName: "Board", items: [item("t", { title: "Fix the form", kind: "Task", sub: "In progress", updatedAt: Date.now() - 120_000 })] }, group("Notes", 1)]);
  expect(menu()?.getAttribute("aria-label")).toBe("Links to this page");
  expect([...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["Board", "Notes"]);
  expect(rows()[0]?.textContent).toBe("Fix the form, Task · In progress · 2 min ago");
  expect(rows()[1]?.textContent).toBe("Thing Notes-0"); // nothing known: no empty line
});

it("opens the thing in the app that was asked, and closes", async () => {
  const onClose = await show([group("Notes", 2)]);
  await act(async () => { rows()[1]?.click(); });
  expect(openPageLink).toHaveBeenCalledExactlyOnceWith("dev.mini.notes", expect.objectContaining({ id: "Notes-1" }));
  expect(onClose).toHaveBeenCalled();
});

it("shows eight at rest, then the rest in place, with the keyboard on the first new row", async () => {
  await show([group("Board", 5), group("Notes", 18)]);
  expect(rows()).toHaveLength(ROWS_AT_REST + 1);
  const more = rows().at(-1);
  expect(more?.textContent).toBe("Show all 23");
  await act(async () => { more?.click(); });
  expect(rows()).toHaveLength(23);
  expect(document.activeElement).toBe(rows()[ROWS_AT_REST]);
  expect(menu()?.textContent).not.toContain("Show all");
});

it("never lets one app's many things hide another app's few", async () => {
  await show([group("Notes", 12), group("Board", 3)]);
  expect(rows().map((r) => r.textContent?.replace("Thing ", ""))).toEqual(["Notes-0", "Notes-1", "Notes-2", "Notes-3", "Notes-4", "Notes-5", "Board-0", "Board-1", "Show all 15"]);
  await act(async () => { rows().at(-1)?.click(); });
  expect(document.activeElement?.textContent).toBe("Thing Notes-6");
});

it("has no Show all when everything fits", async () => {
  await show([group("Notes", ROWS_AT_REST)]);
  expect(rows()).toHaveLength(ROWS_AT_REST);
});

it("is worked with the arrows and closed with Escape", async () => {
  const onClose = await show([group("Notes", 3)]);
  expect(document.activeElement).toBe(rows()[0]);
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  await key("End");
  expect(document.activeElement).toBe(rows()[2]);
  await key("Escape");
  expect(onClose).toHaveBeenCalled();
});

it("keeps its rows where they are while a later look finds others", async () => {
  await show([group("Notes", 2)]);
  await show([group("Board", 4)]);
  expect(rows()).toHaveLength(2);
});

it("closes with the page it is about, so it does not come back on the next one", async () => {
  const onClose = await show([group("Notes", 1)]);
  await act(async () => { render(null, root); });
  expect(onClose).toHaveBeenCalled();
});

it("puts the thing the tab was opened from first, and says so", async () => {
  const board = { appId: "dev.mini.board", appName: "Board", items: [item("t1"), item("t2", { kind: "Task", sub: "Done" })] };
  await show([group("Notes", 12), board], undefined, { appId: "dev.mini.board", id: "t2" });
  expect(rows().slice(0, 3).map((r) => r.textContent)).toEqual(["Thing t2, You came from here · Task · Done", "Thing t1", "Thing Notes-0"]);
  expect(rows().filter((r) => r.textContent?.includes("You came from here"))).toHaveLength(1);
});

it("says nothing of it when the row it was opened from is not one of these things", async () => {
  await show([group("Notes", 2)], undefined, { appId: "dev.mini.board", id: "Notes-1" });
  expect(rows().map((r) => r.textContent)).toEqual(["Thing Notes-0", "Thing Notes-1"]);
});
