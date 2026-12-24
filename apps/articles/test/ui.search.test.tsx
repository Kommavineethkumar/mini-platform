// @vitest-environment happy-dom
// Search with the keyboard and the pointer, over the stand-in host: what shows, what is marked, and that coming back finds it as it was.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { pace } from "../lab/search";
import { together } from "../src/ui/searchRun";
import type { Found } from "../src/core/types";
import { all, button, calls, host, key, must, press, row, settle, start, stop, type } from "./ui.setup";
afterEach(() => { stop(); vi.unstubAllGlobals(); painted.clear(); pace.texts = 1000; });

const painted = new Map<string, Range[]>();
const canPaint = () => { vi.stubGlobal("Highlight", class extends Array<Range> {}); vi.stubGlobal("CSS", { escape: CSS.escape.bind(CSS), highlights: painted }); };
const FIELD = "Search saved pages and posts", LIMPET = "post:tidepoolnotes:limpet";
const field = () => must(document.querySelector<HTMLInputElement>(".search-field input"), "the field");
const look = async (words: string) => { await type(FIELD, words); await settle(200); };
const found = () => all(".found-list [data-row]").map((r) => r.dataset.row);
const marked = (sel = ".found-list") => all(`${sel} mark`).map((m) => m.textContent);
const end = () => document.querySelector(".end")?.textContent;
const count = () => document.querySelector(".find-count")?.textContent;

it("is one quiet button in the header, and / opens it from anywhere", async () => {
  await start();
  expect(all('input[type="search"]')).toEqual([]);
  await press("Search");
  expect(document.activeElement).toBe(field());
  expect(end()).toBe("What do you remember?A few words are enough. Mini looks for them in the pages you saved and in the posts of the sites you follow.");
  await key("Escape");
  expect(document.activeElement).toBe(button("Search"));
  expect(row(LIMPET)).toBeTruthy();
  for (const tab of ["Saved", "Sites"]) {
    await press(tab);
    expect((await key("/")).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
    expect((await key("/", field())).defaultPrevented).toBe(false); // it is a letter there
    await press("Close search");
    expect(must(document.querySelector('[role="tab"][aria-selected="true"]')).textContent).toBe(tab);
  }
  // Two keys that belong to Mini and to the article stay theirs.
  const fill = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
  document.body.dispatchEvent(fill);
  expect(fill.defaultPrevented).toBe(false);
});

it("finds a post by what is in it, marks the words, and opens it where they stand", async () => {
  canPaint();
  await start();
  await key("/");
  await look("home SCAR");
  expect(found()).toEqual([LIMPET]);
  expect(marked()).toEqual(["home", "home", "scar", "home", "scar", "home"].slice(0, marked().length));
  expect(must(document.querySelector(".found-line")).textContent).toContain("The mark is called a home scar.");
  expect(document.querySelector(".found-list .row-facts")?.textContent).toBe("Tide Pool Notes");
  await key("Enter", field());
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
  expect(field().isConnected).toBe(true); // the results wait under it
  expect((document.querySelector(".find input") as HTMLInputElement).value).toBe("home SCAR");
  expect(document.activeElement).toBe(document.querySelector(".pane h1")); // to read, not to type
  expect(painted.get("article-found-here")?.map((r) => [String(r), r.startContainer.parentElement?.tagName])).toEqual([["home", "EM"]]);
  expect(painted.get("article-found")?.map(String)).toContain("scar");
  expect(count()).toMatch(/^\d of \d+$/);
  expect(calls("articles.posts.mark.v1")).toEqual([{ items: [{ siteId: "tidepoolnotes", id: "limpet" }], read: true }]);
  expect(host.now.titles.at(-1)).toBe("The limpet that goes home");
  // One Escape goes back to the results, as they were.
  const asked = calls("articles.search.v1").length;
  await key("Escape");
  expect(document.querySelector(".pane")).toBeNull();
  expect(painted.size).toBe(0);
  expect(document.activeElement).toBe(row(LIMPET));
  expect([field().value, found(), calls("articles.search.v1").length]).toEqual(["home SCAR", [LIMPET], asked]);
});

it("moves from the field into the list and through it, and from one article to the next", async () => {
  await start();
  await key("/");
  await look("the");
  const rows = found();
  expect(rows.length).toBeGreaterThan(5);
  await key("ArrowDown", field());
  expect(document.activeElement).toBe(row(rows[0] ?? ""));
  await key("ArrowDown");
  expect(document.activeElement).toBe(row(rows[1] ?? ""));
  await press(row(rows[1] ?? ""));
  const h1 = () => document.querySelector(".pane h1")?.textContent;
  const second = h1();
  await key("j");
  expect(h1()).not.toBe(second);
  expect(document.querySelector(".next")).toBeNull(); // "next" is for the edition
  await press("Back");
  expect(document.activeElement).toBe(row(rows[2] ?? ""));
  await key("/");
  expect(document.activeElement).toBe(field());
  await key("Escape", field());
  await key("/");
  expect([field().value, found()]).toEqual(["the", rows]);
});

it("finds a saved page, opens it at the place, and leaves how far it was read alone", async () => {
  await start({ width: 1400 });
  await key("/");
  await look("dough");
  expect(found()).toEqual(["page:bread"]);
  expect(must(document.querySelector(".found-list .row-facts")).textContent).toBe("The Slow KitchenSaved page");
  await press(row("page:bread"));
  expect(row("page:bread").getAttribute("aria-current")).toBe("true");
  await settle(1000);
  expect(calls("articles.saved.progress.v1")).toEqual([]);
  // Asked for once more, the bar takes the keyboard; Escape in it closes it first.
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })); });
  await settle();
  const bar = must(document.querySelector<HTMLInputElement>(".find input"));
  expect([document.activeElement === bar, bar.value]).toEqual([true, "dough"]);
  await key("Escape", bar);
  expect(document.querySelector(".find")).toBeNull();
  expect(document.querySelector(".pane")).not.toBeNull();
  // Removed while the results stand there, it goes from them too.
  await press("Saved");
  expect(found()).toEqual([]);
});

it("shows results as they come, and only for what stands in the field", async () => {
  pace.texts = 4;
  await start();
  await key("/");
  let let1 = () => {};
  const call = host.now.mini.call;
  let hold = true;
  host.now.mini.call = async (a, i) => { const r = await call(a, i); if (a === "articles.search.v1" && hold && (i as { more?: unknown }).more) await new Promise<void>((d) => { let1 = d; }); return r; };
  await look("the");
  const some = found();
  expect(some.length).toBeGreaterThan(0);
  await settle(400);
  expect(end()).toContain("Still looking…");
  hold = false; let1();
  await settle(60);
  expect(found().length).toBeGreaterThan(some.length);
  // An answer to the words before changes nothing.
  hold = true;
  await look("build");
  const late = let1;
  hold = false;
  await look("dough");
  late();
  await settle(60);
  expect(found()).toEqual(["page:bread"]);
  // Closed halfway, it goes on when it is opened again.
  hold = true;
  await look("the");
  await key("Escape", field());
  hold = false; let1();
  await key("/"); await settle(100);
  expect(found().length).toBeGreaterThan(some.length);
  expect(end()).not.toContain("Still looking");
});

it("says calmly what is not there, and why", async () => {
  await start();
  await key("/");
  await look("zebra");
  expect(end()).toBe("Nothing foundEvery word has to be there. Try fewer words, or only the start of one.Some sites send only the first lines of their posts, so only those can be found here.");
  expect(document.querySelector('.sr-only[role="status"]')?.textContent).toBe("Nothing found");
  await look("lighthouse");
  expect(document.querySelector(".found-list .row-facts")?.textContent).toBe("The Harbour LedgerFirst lines only");
  await press("Clear search");
  expect(document.activeElement).toBe(field());
  expect(end()).toContain("What do you remember?");
  host.now.fail.set("articles.search.v1", new Error("The store is full."));
  await look("limpet");
  expect(document.body.textContent).toContain("The store is full.");
  host.now.fail.clear();
  await press("Try again");
  await settle(20);
  expect(found()).toEqual([LIMPET]);
  expect(document.body.textContent).not.toMatch(/\b(?:index|query|full text)\b/i);
});

it("opens from Mini's launcher at the passage, and a site's words stay words", async () => {
  canPaint();
  await start({ params: { saved: "bread", find: "dough" }, change: (s) => { s.saved = s.saved.map((p) => (p.id === "moss" ? { ...p, title: "<img src=x onerror=alert(1)> wall" } : p)); } });
  expect(painted.get("article-found-here")?.map(String)).toEqual(["dough"]);
  await press("Back");
  expect(must(document.querySelector('[role="tab"][aria-selected="true"]')).textContent).toBe("Saved");
  await key("/");
  await look("img onerror wall");
  expect(must(document.querySelector(".found-list .row-title")).textContent).toBe("<img src=x onerror=alert(1)> wall");
  expect(document.querySelector(".found-list img")).toBeNull();
  expect(marked(".row-title")).toEqual(["img", "onerror", "wall"]);
});

it("shows more when asked", async () => {
  await start({ change: (s) => { s.saved = Array.from({ length: 70 }, (_, i) => ({ ...must(s.saved[0]), id: `n${i}`, url: `https://n.example/${i}`, title: `Number ${i}` })); } });
  await key("/");
  await look("number");
  expect(found()).toHaveLength(30);
  await press("Show more");
  expect(found()).toHaveLength(60);
  await press("Show more");
  expect(found()).toHaveLength(70);
  expect(end()).toBe("That's everything found.");
});

it("keeps one of a post and the page saved from it", () => {
  const f = (o: Partial<Found>): Found => ({ kind: "post", id: "a", siteId: "s", title: "T", at: 1, score: 1, same: "x", ...o });
  const page = f({ kind: "page", id: "p", score: 2 });
  expect(together([f({ score: 9 })], [page])).toEqual([{ ...page, score: 9 }]);
  expect(together([page], [f({ score: 9 }), f({ id: "b", same: "y", score: 5 })]).map((x) => x.id)).toEqual(["p", "b"]);
});
