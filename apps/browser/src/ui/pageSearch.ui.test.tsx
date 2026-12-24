// "/" and Find on the Browser's own pages go to the page's search box, and Escape in it clears what was typed.
import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, dispatch, mutateBookmarks, tabs } from "../state";

let root: HTMLElement;
afterEach(() => { render(null, root); document.body.innerHTML = ""; });
const open = async (url: string) => {
  await init(); await boot({ wipePrivate: false });
  // Bookmarks has a search once there is something to find.
  await mutateBookmarks((s) => ({ ...s, items: [{ id: "b1", url: "https://weather.example/", title: "Weather", folder: null, addedAt: 1 }] }));
  await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } }, { type: "open", id: `t-${url}`, url, now: Date.now() });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
  (document.activeElement as HTMLElement | null)?.blur();
};
const field = (label: string) => {
  const el = root.querySelector<HTMLInputElement>(`.int input[aria-label="${label}"]`);
  if (!el) throw new Error(`no ${label}`);
  return el;
};
const key = async (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => { target.dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); });
  return e;
};
const type = (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });

const PAGES = [["mini://history", "Search history"], ["mini://bookmarks", "Search bookmarks"], ["mini://newtab", "Search or enter address"]] as const;

it.each(PAGES)("Find on %s goes to its own search", async (url, label) => {
  await open(url);
  expect(document.activeElement).not.toBe(field(label));
  expect((await key(window, { key: "f", ctrlKey: true })).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field(label));
});

it.each(PAGES.slice(0, 2))("/ on %s goes to its search, and Escape there clears it", async (url, label) => {
  await open(url);
  expect(field(label).getAttribute("aria-keyshortcuts")).toBe("/");
  expect((await key(document.body, { key: "/" })).defaultPrevented).toBe(true);
  const box = field(label);
  expect(document.activeElement).toBe(box);
  await type(box, "weather");
  // Typed into the box, "/" is text.
  expect((await key(box, { key: "/" })).defaultPrevented).toBe(false);
  expect((await key(box, { key: "Escape" })).defaultPrevented).toBe(true);
  expect(box.value).toBe("");
  // Empty, Escape is left to whatever is behind it.
  expect((await key(box, { key: "Escape" })).defaultPrevented).toBe(false);
});

it("leaves both keys to a dialog in front of the page", async () => {
  await open("mini://bookmarks");
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("aria-modal", "true");
  await key(document.body, { key: "/" });
  await key(window, { key: "f", ctrlKey: true });
  expect(document.activeElement).not.toBe(field("Search bookmarks"));
});
