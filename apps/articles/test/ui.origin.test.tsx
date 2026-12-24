// @vitest-environment happy-dom
// Words selected in an article say which page they are from; words selected anywhere else in Articles do not.
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { host, must, press, row, settle, start, stop } from "./ui.setup";
afterEach(() => { window.getSelection()?.removeAllRanges(); stop(); });

const node = (sel: string) => must(document.createTreeWalker(must(document.querySelector(sel), sel), NodeFilter.SHOW_TEXT).nextNode(), sel);
const select = (from: string, to = from) => { const r = document.createRange(); r.setStart(node(from), 0); const end = node(to); r.setEnd(end, (end as Text).length); const s = must(window.getSelection()); s.removeAllRanges(); s.addRange(r); };
const asked = (editable = false) => must(host.now.from.now, "the view's answer")({ editable });

it("a post and a saved page name their address and title", async () => {
  await start();
  expect(host.now.from.now).toBeNull();
  await press(row("post:tidepoolnotes:limpet"));
  select(".art-body p");
  expect(asked()).toEqual({ url: "https://tidepoolnotes.example/limpet", title: "The limpet that goes home" });
  select(".art h1", ".art-body strong");
  expect(asked()?.url).toBe("https://tidepoolnotes.example/limpet");
  stop();
  await start({ params: { saved: "bread" } });
  await settle();
  select(".art-body p");
  expect(asked()).toEqual({ url: "https://slowkitchen.example/bread", title: "Bread for people who are busy until Thursday" });
});
it("follows the reader to the next post, and stops when the article closes", async () => {
  await start();
  await press(row("post:tidepoolnotes:limpet"));
  await press(must(document.querySelector<HTMLElement>(".next-go")));
  select(".art-body p");
  expect(asked()).toEqual({ url: "https://mazhai.example/kudai", title: "குடை மறந்த நாள்" });
  await press("Back");
  expect(host.now.from.now).toBeNull();
});
it("says nothing for words that are not the article's, for a field, or without a selection", async () => {
  await start({ width: 1000 });
  await press(row("post:tidepoolnotes:limpet"));
  window.getSelection()?.removeAllRanges();
  expect(asked()).toBeNull();
  for (const [from, to] of [[".row-title"], [".next-t"], [".art-from"], [".art-body p", ".next-t"], [".row-title", ".art-body p"]] as const) { select(from as string, to); expect(asked(), `${from} ${to}`).toBeNull(); }
  select(".art-body p");
  expect(asked(true)).toBeNull();
});
it("gives only a web address, without what could carry a session", async () => {
  const at = async (url: string) => {
    await start({ change: (s) => { s.posts = s.posts.map((p) => (p.id === "limpet" ? { ...p, url } : p)); } });
    await press(row("post:tidepoolnotes:limpet"));
    select(".art-body p");
    const r = asked();
    stop();
    return r;
  };
  expect(await at("javascript:alert(1)")).toBeNull();
  expect(await at("")).toBeNull();
  expect((await at("https://a.example/p?id=4&utm_source=feed&token=abc#top"))?.url).toBe("https://a.example/p?id=4");
});
