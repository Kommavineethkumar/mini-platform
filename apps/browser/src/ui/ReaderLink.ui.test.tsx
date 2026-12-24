// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_READER, ReaderView } from "./Reader";
import type { ReaderLinks } from "./ReaderLink";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const url = "https://other.org/page";
const article = { title: "Story", byline: "", siteName: "", url: "https://example.com/", text: "See the page now.", words: 4, minutes: 1,
  blocks: [{ t: "p" as const, text: "See the page now.", links: [{ start: 4, end: 12, url }] }] };
const show = (links?: ReaderLinks) => { act(() => render(<ReaderView article={article} prefs={DEFAULT_READER} links={links} />, root)); return root.querySelector<HTMLElement>('[role="link"]'); };
const press = (el: HTMLElement, e: Event) => act(() => { el.dispatchEvent(e); });

it("opens a link in this tab, behind it with the mod key or a middle click, and beside it with Option", () => {
  const links = { open: vi.fn(), background: vi.fn(), beside: vi.fn() };
  const el = show(links) as HTMLElement;
  expect(el.textContent).toBe("the page");
  expect(el.title).toBe(url);
  expect(el.hasAttribute("href")).toBe(false);
  press(el, new MouseEvent("click", { bubbles: true }));
  press(el, new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(links.open.mock.calls).toEqual([[url], [url]]);
  press(el, new MouseEvent("click", { bubbles: true, ctrlKey: true, metaKey: true }));
  press(el, new MouseEvent("auxclick", { bubbles: true, button: 1, cancelable: true }));
  expect(links.background.mock.calls).toEqual([[url], [url]]);
  press(el, new MouseEvent("click", { bubbles: true, altKey: true }));
  expect(links.beside.mock.calls).toEqual([[url]]);
});

it("keeps to this tab where there is no other way (a private tab), and shows only words with nowhere to open", () => {
  const open = vi.fn();
  press(show({ open }) as HTMLElement, new MouseEvent("click", { bubbles: true, ctrlKey: true, metaKey: true }));
  expect(open).toHaveBeenCalledWith(url);
  expect(show()).toBeNull();
  expect(root.querySelector("p")?.textContent).toBe("See the page now.");
});
