// @vitest-environment happy-dom
// Highlights over the stand-in host: made with the pointer or H, shown wherever the article is opened, changed, removed, listed, sent.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { withHighlights } from "../lab/marked";
import { chipPlace } from "../src/ui/ArticleHighlights";
import { articleId } from "../src/core/highlights";
import { forgetWhole } from "../src/ui/whole";
import { all, button, calls, host, key, must, press, root, row, settle, start, stop, type } from "./ui.setup";

const painted = new Map<string, Range[]>();
const LINE = new DOMRect(100, 300, 200, 20);
beforeEach(() => {
  vi.stubGlobal("Highlight", class extends Array<Range> {});
  vi.stubGlobal("CSS", { escape: CSS.escape.bind(CSS), highlights: painted });
  // happy-dom lays nothing out: every range is one line at the same place.
  Range.prototype.getClientRects = () => [LINE] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => LINE;
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 500, 700);
});
afterEach(() => { window.getSelection()?.removeAllRanges(); stop(); vi.unstubAllGlobals(); painted.clear(); forgetWhole(); });

/** Selects from the first letter of `from` to the last of `to`, wherever their nodes are. */
const select = async (from: string, to = from) => {
  const find = (words: string) => { const w = document.createTreeWalker(must(document.querySelector(".art")), NodeFilter.SHOW_TEXT); for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { const at = n.data.indexOf(words); if (at >= 0) return { n, at }; } throw new Error(`no "${words}"`); };
  const a = find(from), b = find(to), r = document.createRange();
  r.setStart(a.n, a.at); r.setEnd(b.n, b.at + to.length);
  await act(async () => { const s = must(window.getSelection()); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("selectionchange")); });
  await settle(30);
};
const marks = (c = "yellow") => (painted.get(`article-mark-${c}`) ?? []).map((r) => r.toString());
const menuItem = (name: string) => must(all('[role^="menuitem"]').find((m) => (m.getAttribute("aria-label") ?? m.textContent)?.startsWith(name)), name);
const stops = () => all(".mark-stop");
const limpet = async () => { await press(row("post:tidepoolnotes:limpet")); await settle(30); };
const chip = () => document.querySelector(".mark-chip");
const open = async () => { await start(); await limpet(); };

it("marks the chosen words with the control or with H, across bold and paragraphs, and leaves the article as it was", async () => {
  await open();
  const before = must(document.querySelector(".art")).outerHTML;
  await select("and went home.", "That night the tide");
  expect(chip()?.getAttribute("aria-label")).toBe("Chosen words");
  await press(must(document.querySelector<HTMLElement>(".mark-go")));
  expect(marks()).toEqual(["and went home. That night the tide"]);
  expect(chip()).toBeNull();
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);
  await select("tap it, it becomes more stuck.", "Then a neighbour");
  expect((await key("h", must(document.querySelector(".pane .scroll")))).defaultPrevented).toBe(true);
  expect(marks()).toHaveLength(2);
  expect(marks()[0]).toMatch(/^tap it, .* moved\.Then a neighbour$/);
  expect(must(document.querySelector(".art")).outerHTML).toBe(before);
  expect(calls("articles.highlight.add.v1")[0]).toMatchObject({ url: "https://tidepoolnotes.example/limpet", title: "The limpet that goes home", site: "Tide Pool Notes", fromPost: { siteId: "tidepoolnotes", id: "limpet" }, highlight: { text: "and went home. That night the tide" } });
});
it("takes the words that the pointer cut whole, whichever way it was drawn, and leaves a choice made with the keyboard", async () => {
  await open();
  const picked = () => must(window.getSelection()), letGo = () => act(async () => { document.querySelector(".art-body")?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 })); });
  await select("d went home.", "That night the ti");
  expect(picked().toString()).toBe("d went home. That night the ti");
  await letGo();
  expect(picked().toString()).toBe("and went home. That night the tide");
  const { startContainer: a, startOffset: at, endContainer: b, endOffset: end } = picked().getRangeAt(0);
  picked().setBaseAndExtent(b, end - 1, a, at + 1);
  await letGo();
  expect(picked().toString()).toBe("and went home. That night the tide");
  expect(picked().anchorNode).toBe(b);
  await key("h", must(document.querySelector(".pane .scroll")));
  expect(marks()).toEqual(["and went home. That night the tide"]);
});
it("keeps words that stand 40 letters from an emoji, half of which the host does not take", async () => {
  await start({ change: (s) => { s.bodies.limpet = `<p>\u{1f41a}${"a".repeat(39)} the tide came ${"b".repeat(39)}\u{1f41a} and went.</p>`; } });
  await limpet();
  await select("the tide came");
  await key("h", must(document.querySelector(".pane .scroll")));
  const { highlight } = calls("articles.highlight.add.v1")[0] as { highlight: { text: string; before: string; after: string } };
  expect(highlight).toMatchObject({ text: "the tide came", before: "a".repeat(39), after: "b".repeat(39) });
});
it("asks for words when none are chosen, and leaves other fields and keys alone", async () => {
  await open();
  await key("h", must(document.querySelector(".pane .scroll")));
  expect(document.body.textContent).toContain("Choose some words in the article first.");
  await select("Orla Fennimore"); // the byline is not the article
  expect(chip()).toBeNull();
  expect(calls("articles.highlight.add.v1")).toEqual([]);
});
it("shows it in the post, in its saved copy and in the page saved again", async () => {
  await open();
  await select("It is a cone"); await key("h");
  await press("Save"); await settle(60);
  await press("Back");
  const saved = must(host.now.data.saved.find((p) => p.url.endsWith("/limpet")));
  // The stand-in host names pages in its own way; the real one gives a page the id of its address, which is what highlights go by.
  await press(button("Saved")); await press(row(`page:${saved.id}`)); await settle(30);
  expect(marks()).toEqual(["It is a cone"]);
  await press("Back");
  expect(painted.size).toBe(0);
});
it("a press on a mark offers colours, copy, a note and remove with undo; a link inside one still opens", async () => {
  const copied: string[] = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  await open();
  await select("there is a page on mapping a rock"); await key("h");
  const at = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 150, clientY: 310 })); });
  await at(must(document.querySelector(".art-body a"))); await settle();
  expect(host.now.opened).toHaveLength(1);
  expect(document.querySelector(".mini-menu")).toBeNull();
  await at(must(document.querySelector(".art-body p"))); await settle();
  expect(all('[role^="menuitem"]').map((m) => m.getAttribute("aria-label") ?? m.textContent)).toEqual(["Yellow", "Blue", "Pink", "Green", "Copy", "Add a note", "Remove highlight"]);
  expect(menuItem("Yellow").getAttribute("aria-checked")).toBe("true");
  await press(menuItem("Blue"));
  expect([marks(), marks("blue").length]).toEqual([[], 1]);
  await press(must(stops()[0])); await press(menuItem("Copy"));
  expect(copied).toEqual(["there is a page on mapping a rock"]);
  await press(must(stops()[0])); await press(menuItem("Add a note"));
  const box = must(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea'));
  await act(async () => { box.value = "For Mira"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Save note");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(must(stops()[0]).getAttribute("aria-label")).toBe("there is a page on mapping a rock, with a note");
  await press(must(stops()[0]));
  expect(document.querySelector(".mark-note")?.textContent).toBe("For Mira");
  await press(menuItem("Remove highlight"));
  expect(marks("blue")).toEqual([]);
  await press("Undo");
  expect(marks("blue")).toHaveLength(1);
});
it("marking over a mark makes them one, and keeps the note", async () => {
  await start({ change: withHighlights }); await limpet();
  expect(stops()).toHaveLength(3);
  await select("Each shell", "A tight fit keeps water in"); await key("h");
  expect(stops()).toHaveLength(3);
  expect(marks("blue")[0]).toMatch(/^Each shell .* A tight fit keeps water in$/);
  expect(stops().some((s) => s.getAttribute("aria-label")?.endsWith("with a note"))).toBe(true);
});
it("the keyboard reaches each mark: one stop, then the arrows, and Enter opens the same menu", async () => {
  await start({ change: withHighlights }); await limpet();
  expect(stops().map((s) => s.tabIndex)).toEqual([0, -1, -1]);
  must(stops()[0]).focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(stops()[1]);
  await press(must(stops()[1]));
  expect(menuItem("Green").getAttribute("aria-checked")).toBe("true");
  await key("Escape");
  expect(document.querySelector(".mini-menu")).toBeNull();
  expect(document.activeElement).toBe(stops()[1]);
  expect(document.querySelector(".pane")).not.toBeNull();
});
it("lists them under Saved by article, and opens each at its passage", async () => {
  await start({ change: withHighlights, params: { tab: "saved" } });
  expect(document.querySelector(".to-marks")?.textContent).toBe("Highlights5 in 3 articles");
  await press("Highlights");
  expect(all(".marks-title").map((t) => t.textContent)).toEqual(["The limpet that goes home", "குடை மறந்த நாள்", "A wobbly chair is telling you something"]);
  expect(document.activeElement?.textContent).toBe("Highlights");
  await press(row("mark:h1")); await settle(40); await settle(40);
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
  expect((document.activeElement as HTMLElement).dataset.mark).toBe("h1");
  expect(painted.get("article-mark-lit")?.map(String)).toEqual([expect.stringMatching(/^A tight fit/)]);
  await press("Back");
  expect(document.querySelector(".marks")).not.toBeNull();
  await key("Escape");
  expect(document.querySelector(".marks")).toBeNull();
  expect(document.querySelector(".to-marks")).not.toBeNull();
});
it("is reached from the article's menu and by its address, and says when there are none", async () => {
  await start({ change: withHighlights }); await limpet();
  await press("More for this article"); await press(menuItem("Highlights"));
  expect(document.querySelector(".marks")).not.toBeNull();
  stop();
  await start({ params: { highlights: true } });
  expect(document.body.textContent).toContain("No highlights yet");
  stop();
  await start({ params: { tab: "saved" } });
  expect(document.querySelector(".to-marks")).toBeNull();
});
it("keeps the words when the passage, or the whole article, is gone", async () => {
  await start({ width: 1000, params: { highlights: true }, change: (s) => { withHighlights(s); s.bodies.limpet = "<p>All of it was written anew, and nothing of what stood here before is left in it.</p>"; s.posts = s.posts.filter((p) => p.id !== "chair"); } });
  await press(row("mark:h0")); await settle(40);
  expect(document.body.textContent).toContain("These words are not in the article any more.");
  expect(must(row("mark:h0").closest(".mark-row")).textContent).toContain("Not in the article any more");
  expect(stops()).toEqual([]);
  await press(row("mark:h4"));
  expect(host.now.opened).toEqual(["https://smallrepairs.example/chair"]);
  expect(document.body.textContent).toContain("The text is not kept here any more, so its page was opened.");
});
it("gets the whole post when the passage is in the part that is not here", async () => {
  await start();
  await press(row("post:harbourledger:ledger-0"));
  await press("Get the whole post"); await settle(20);
  const last = must(all(".art-body p").at(-1)).textContent ?? "", words = last.slice(0, 40);
  await select(words); await key("h");
  expect(marks()).toEqual([words]);
  const id = must(stops()[0]).dataset.mark;
  await press("Back"); forgetWhole();
  await press(button("Saved")); await press("Highlights"); await press(row(`mark:${id}`)); await settle(40); await settle(40);
  expect(marks()).toEqual([words]);
  expect(document.body.textContent).not.toContain("not in the article any more");
});
it("hands an article's highlights to Notes on a press, with its title and address", async () => {
  await start({ change: withHighlights, params: { highlights: true } });
  await press("More for The limpet that goes home");
  expect(host.now.shared).toEqual([]);
  await press(menuItem("Save to Notes"));
  expect(host.now.shared).toEqual([{ intent: "share.text", to: "dev.mini.notes", data: { title: "The limpet that goes home", sourceTitle: "The limpet that goes home", url: "https://tidepoolnotes.example/limpet", app: "Articles", kind: "clip", text: expect.stringMatching(/^That night the tide .*\n\nIt does not go back .*\n\nA tight fit .*\n\nMy note: Tell Mira about this one/) } }]);
});
it("says when Notes is not there, and when a highlight could not be kept", async () => {
  await start({ change: withHighlights, params: { highlights: true }, host: (f) => { (f.mini.intents as { send: unknown }).send = async () => ({ ok: false, handler: null, status: "none" }); f.fail.set("articles.highlight.remove.v1", new Error("The disk is full.")); } });
  await press("More for The limpet that goes home"); await press(menuItem("Save to Notes"));
  expect(document.body.textContent).toContain("Add Notes from the Library, then try again.");
  await press(must(row("mark:h0").closest(".mark-row")?.querySelector<HTMLElement>(".row-end button"))); await press(menuItem("Remove highlight"));
  expect(document.body.textContent).toContain("Could not remove the highlight.");
  expect(row("mark:h0")).toBeTruthy();
});
it("the control goes where Mini's own card does not, and stays in sight", () => {
  const view = new DOMRect(0, 50, 500, 800), line = (y: number) => new DOMRect(100, y, 200, 20);
  expect(chipPlace(line(200), line(240), view, 850)).toEqual({ x: 100, y: 158 }); // the card fits under the words
  expect(chipPlace(line(600), line(640), view, 850)).toEqual({ x: 124, y: 668 }); // it does not: it goes over them
  const tall = chipPlace(line(20), line(900), view, 850);
  expect(tall.y).toBeLessThan(850 - 34);
  expect(root.isConnected).toBe(true);
});
it("draws boxes behind the words where the engine cannot paint", async () => {
  vi.stubGlobal("CSS", { escape: CSS.escape.bind(CSS) });
  await start({ change: withHighlights }); await limpet();
  expect(all(".mark-box").map((b) => b.dataset.color)).toEqual(["yellow", "green", "blue"]);
});

it("opened from Notes at one highlight, it goes to its article and passage; one that is gone says so", async () => {
  const id = must(articleId("https://tidepoolnotes.example/limpet"));
  await start({ params: { article: id, highlight: "h1", url: "https://tidepoolnotes.example/limpet", quote: "A tight fit" }, change: withHighlights }); for (let i = 0; i < 6; i++) await settle(40);
  expect(must(document.querySelector(".art")).textContent).toContain("A tight fit keeps water in");
  expect((document.activeElement as HTMLElement).dataset.mark).toBe("h1");
  expect(painted.get("article-mark-lit")?.map(String)).toEqual([expect.stringMatching(/^A tight fit/)]);
  stop();
  await start({ params: { article: id, highlight: "h99" }, change: withHighlights }); await settle(40);
  expect(document.body.textContent).toContain("This highlight is not here any more.");
  expect(document.querySelector(".art")).toBeNull();
});
it("saves all of them, or those a search shows, as one file", async () => {
  const files: Blob[] = [], names: string[] = [];
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: (b: Blob) => { files.push(b); return "blob:x"; }, revokeObjectURL: () => {} }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await start({ params: { highlights: true }, change: (s) => {
    withHighlights(s);
    const [first] = Object.values(s.marks ?? {}) as { items: object[] }[];
    if (first) first.items = [...first.items, ...Array.from({ length: 5 }, (_, i) => ({ ...first.items[0], id: `x${i}`, text: `More words ${i}`, place: 9000 + i }))];
  } });
  await press("Save all as a file");
  const text = await must(files[0]).text();
  expect(names[0]).toMatch(/^highlights-\d{4}-\d\d-\d\d\.md$/);
  expect(text).toContain("10 highlights in 3 articles"); expect(text).toContain("My note: Tell Mira about this one"); expect(text).toContain("<https://tidepoolnotes.example/limpet>");
  expect(document.body.textContent).toContain("Saved 10 highlights as");
  await type("Search highlights", "glue"); await press("Save this one as a file");
  const one = await must(files[1]).text();
  expect(one).toContain("1 highlight in 1 article"); expect(one).toContain("> New glue does not hold on to old glue."); expect(one).not.toContain("limpet");
  click.mockRestore();
});
