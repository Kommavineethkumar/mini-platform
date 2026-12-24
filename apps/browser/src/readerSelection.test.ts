// Text selected in Reader mode names its page; a private tab's words never leave the Browser's document.
import { afterEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { Bridge } from "../../../sdk/js/src/bridge";
import { installSelection, makeSelection } from "../../../sdk/js/src/selection";
const activeTab = signal<Record<string, unknown> | null>(null);
vi.mock("./state", () => ({ activeTab }));
const { readerSelectedText, selectionOrigin, watchReaderSelection } = await import("./readerSelection");

const url = "https://a.example/post?id=4";
const page = '<article class="reader"><h1 class="rt">T</h1><div><p data-b="0">First words.</p><p data-b="1">More words.</p></div><aside class="hl-rail"><button>From another page</button></aside></article><input id="addr" value="https://secret.example/">';
const select = (a: string, b = a) => {
  const s = document.getSelection() as Selection, r = document.createRange();
  r.setStart((document.querySelector(a) as Element).firstChild as Node, 0);
  const end = (document.querySelector(b) as Element).firstChild as Node;
  r.setEnd(end, end.textContent?.length ?? 0);
  s.removeAllRanges(); s.addRange(r);
};
let stop: (() => void)[] = [];
afterEach(() => { for (const f of stop) f(); stop = []; document.body.innerHTML = ""; document.getSelection()?.removeAllRanges(); });

it("reads only the article's own words", () => {
  expect(readerSelectedText()).toBeUndefined(); // Reader is not open
  document.body.innerHTML = page;
  expect(readerSelectedText()).toBe("");
  select('[data-b="0"]', '[data-b="1"]');
  expect(readerSelectedText()).toContain("First words.");
  select(".hl-rail button");
  expect(readerSelectedText()).toBe("");
});

it("names the page for Reader's words, and nothing for a field, the rail or a page of the Browser's own", () => {
  document.body.innerHTML = page;
  const tab = { url, title: "A post", private: false };
  select('[data-b="0"]');
  expect(selectionOrigin(tab, false)).toEqual({ url, title: "A post" });
  expect(selectionOrigin(tab, true)).toBeNull();
  expect(selectionOrigin({ ...tab, url: "mini://history" }, false)).toBeNull();
  select(".hl-rail button");
  expect(selectionOrigin(tab, false)).toBeNull();
});

it("through the SDK's own listener: Reader's words arrive with their page, a private tab's never do", () => {
  const posts: Record<string, unknown>[] = [];
  const bridge = { post: (_t: string, p: Record<string, unknown> = {}) => { posts.push(p); } } as unknown as Bridge;
  document.body.innerHTML = page;
  stop.push(installSelection(bridge, document), watchReaderSelection({ ui: makeSelection(bridge) }));
  activeTab.value = { id: "t", url, title: "A post", private: false };
  select('[data-b="0"]');
  document.dispatchEvent(new Event("mouseup"));
  expect(posts.at(-1)).toMatchObject({ text: "First words.", url, title: "A post" });

  posts.length = 0;
  activeTab.value = { id: "p", url: "https://secret.example/", title: "Secret", private: true };
  select('[data-b="1"]');
  document.dispatchEvent(new Event("mouseup"));
  const address = document.getElementById("addr") as HTMLInputElement;
  address.focus(); address.setSelectionRange(0, 10);
  document.dispatchEvent(new Event("mouseup"));
  expect(posts.length).toBeGreaterThan(0);
  expect(posts.every((p) => p.text === "")).toBe(true);
  expect(JSON.stringify(posts)).not.toMatch(/words|secret/i);
});
