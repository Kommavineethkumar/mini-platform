// @vitest-environment happy-dom
// A Browser tab dropped on a chat (src/ui/pageDrop.ts): read once by its id as the "@" pick reads it, or kept as a link when the
// list does not offer the tab, and never sent. The view says it takes pages only while a message box can be written in.
import { afterEach, expect, it, vi } from "vitest";
import type { MiniPages, PagesTaken } from "@mini/sdk";
import type { OpenTab, PagePick } from "../src/ui/composerAdd";
import { attachPages, watchPageDrops, type PageDropController } from "../src/ui/pageDrop";

const SRC = { kind: "page", label: "This page", action: "browser.read.v1" } as unknown as ReturnType<PageDropController["attachSources"]>[number];
const OPEN: OpenTab = { id: "t1", title: "Morning news", host: "news.example" };
function make(tabs: OpenTab[] = [OPEN]) {
  const subs = new Set<() => void>(), links: PagePick[] = [];
  const read = vi.fn(async () => {});
  const c: PageDropController = {
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    openTabs: async () => tabs, attachSources: () => [SRC], attachTabGroup: read, attachLink: (p) => { links.push(p); },
  };
  return { c, links, read, change: () => { for (const s of subs) s(); } };
}
const compose = (attrs = "") => { document.body.innerHTML = `<div data-mini-region="composer"><textarea ${attrs}></textarea></div>`; };
const later = () => new Promise((r) => setTimeout(r, 5));
afterEach(() => { document.body.innerHTML = ""; });

it("reads an open tab by its id, with the title the list gives it", async () => {
  compose();
  const m = make();
  expect(await attachPages(m.c, [{ url: "https://news.example/a", title: "x", tabId: "t1" }])).toEqual({ ok: true });
  expect(m.read).toHaveBeenCalledExactlyOnceWith(SRC, [{ id: "t1", title: "Morning news" }]);
  expect(m.links).toEqual([]);
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});
it("keeps a tab the list does not offer (asleep, snoozed) as a link, without waking it", async () => {
  compose();
  const m = make([]);
  expect(await attachPages(m.c, [{ url: "https://news.example/a", title: "News", tabId: "t9" }])).toEqual({ ok: true });
  expect(m.read).not.toHaveBeenCalled();
  expect(m.links).toMatchObject([{ url: "https://news.example/a", title: "News", host: "news.example" }]);
});
it("refuses in words with no chat, a locked box, or an address too long to carry", async () => {
  const m = make([]);
  const pages = [{ url: "https://news.example/a" }];
  expect(await attachPages(m.c, pages)).toEqual({ ok: false, reason: "Open a chat first, then attach the page." });
  compose("readonly");
  expect(await attachPages(m.c, pages)).toEqual({ ok: false, reason: "This chat cannot be written in now, so the page was not attached." });
  compose();
  expect(await attachPages(m.c, [{ url: `https://news.example/${"a".repeat(900)}` }])).toEqual({ ok: false, reason: "That address is too long to attach." });
  expect(m.links).toEqual([]);
});
it("says it takes pages only while a message box can be written in", async () => {
  const said: unknown[] = [], m = make();
  let take: ((t: PagesTaken) => unknown) | undefined;
  const api: MiniPages = { into: (w) => { said.push(w); }, onTake: (fn) => { take = fn; return () => { take = undefined; }; } };
  const stop = watchPageDrops(m.c, api);
  expect(said.at(-1)).toBeNull();
  compose(); m.change(); await later();
  expect(said.at(-1)).toBe("chat");
  expect(await take?.({ pages: [{ url: "https://news.example/a", tabId: "t1" }] })).toEqual({ ok: true });
  compose("disabled"); m.change(); await later();
  expect(said.at(-1)).toBeNull();
  stop();
  expect(take).toBeUndefined();
  expect(watchPageDrops(m.c, undefined)).toBeTypeOf("function");
});
