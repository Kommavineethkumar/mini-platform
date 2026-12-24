// @vitest-environment happy-dom
// Links become cards (linkCards.ts): which pastes and drops are links, what each card says, and what is never taken.
import { describe, expect, it } from "vitest";
import { linkCards, linksIn, linkText, mayTake, pastedLinks, readDrop, TAB_MIME, titleFromUrl, wordsCard, type Carried } from "../src/linkCards";
import { validShape, type BoxShape } from "../src/model";

const carried = (data: Record<string, string>): Carried => ({ types: Object.keys(data), getData: (t) => data[t] ?? "" });
const WIKI = "https://en.wikipedia.org/wiki/Cell_biology";

describe("a paste", () => {
  it("is links when every line is an address, each once and cleaned", () => {
    expect(linksIn(WIKI)).toEqual([{ url: WIKI }]);
    expect(linksIn(`\n ${WIKI}#History \r\n\r\nhttps://me:pw@tideline.example/a?utm_source=x&q=1&token=s\n${WIKI}\n`)).toEqual([{ url: WIKI }, { url: "https://tideline.example/a?q=1" }]);
  });

  it("is not links when anything else is in it", () => {
    for (const text of ["", "   ", "see https://tideline.example", `${WIKI}\nand this`, "- https://tideline.example", "mailto:me@tideline.example", "file:///Users/me/a.pdf", "javascript:alert(1)", "https://", "tideline.example"]) expect(linksIn(text)).toBeNull();
  });

  it("takes the titles the copy gives, from its HTML or Firefox's pairs", () => {
    expect(pastedLinks(carried({ "text/plain": WIKI, "text/html": `<a href="${WIKI}"><b>Cell</b>\n biology basics</a>` }))).toEqual([{ url: WIKI, title: "Cell biology basics" }]);
    expect(pastedLinks(carried({ "text/plain": WIKI, "text/html": `<a href="${WIKI}">${WIKI}</a>` }))).toEqual([{ url: WIKI }]);
    expect(pastedLinks(carried({ "text/plain": WIKI, "text/x-moz-url": `${WIKI}\nCell biology` }))).toEqual([{ url: WIKI, title: "Cell biology" }]);
    expect(pastedLinks(carried({ "text/plain": "words" }))).toBeNull();
  });
});

describe("what a card says", () => {
  it("reads a title out of an address that has one, and none out of an id", () => {
    expect(titleFromUrl(WIKI)).toBe("Cell biology");
    expect(titleFromUrl("https://tideline.example/journal/how-we-roast-8f3a9c21d0/")).toBe("How we roast");
    expect(titleFromUrl("https://tideline.example/caf%C3%A9-notes.html")).toBe("Café notes");
    expect(titleFromUrl("https://tideline.example/guides/cold-brew/index.html")).toBe("Cold brew");
    for (const url of ["https://tideline.example/", "https://video.example/watch?v=dQw4w9WgXcQ", "https://tideline.example/a/81273", "https://docs.example/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit", "https://x.example/%E0%A4%A"]) expect(titleFromUrl(url)).toBeNull();
  });

  it("is the title and the site, or the site and the path", () => {
    expect(linkText(WIKI, "Cell biology")).toBe("Cell biology\nen.wikipedia.org");
    expect(linkText("https://www.tideline.example/", undefined)).toBe("tideline.example");
    expect(linkText("https://video.example/watch?v=dQw4w9WgXcQ", undefined)).toBe("video.example\n/watch?v=dQw4w9WgXcQ");
  });

  it("is one sticky per link with its source, in rows that do not overlap", () => {
    const { doc, top } = linkCards([{ url: WIKI }, { url: "https://tideline.example/a", title: "Beans" }, ...Array.from({ length: 5 }, (_, i) => ({ url: `https://tideline.example/${i}` }))]);
    expect(top).toHaveLength(7);
    const cards = top.map((id) => doc.get(id) as BoxShape);
    for (const id of top) expect(validShape(id, doc.get(id))).toBeNull();
    expect(cards[0]).toMatchObject({ kind: "sticky", text: "Cell biology\nen.wikipedia.org", source: { kind: "page", url: WIKI, title: "Cell biology" } });
    expect(cards[1]).toMatchObject({ text: "Beans\ntideline.example", source: { title: "Beans" } });
    for (const [i, a] of cards.entries()) for (const b of cards.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
  });
});

describe("a drop", () => {
  it("takes a tab with its title, and never a private one", () => {
    const tab = { appId: "dev.mini.browser", tabId: "t1", url: WIKI, title: "Cell biology - Wikipedia", sourceInstance: "i" };
    expect(readDrop(carried({ [TAB_MIME]: JSON.stringify(tab), "text/plain": WIKI, "text/uri-list": WIKI }))).toEqual({ links: [{ url: WIKI, title: "Cell biology - Wikipedia" }] });
    const secret = carried({ [TAB_MIME]: JSON.stringify({ ...tab, url: "", title: "" }) });
    expect(mayTake(secret.types)).toBe(false);
    expect(readDrop(secret)).toBeNull();
    // Even one that says there is an address but names none.
    expect(readDrop(carried({ [TAB_MIME]: JSON.stringify({ ...tab, url: "", title: "" }), "text/uri-list": "" }))).toBeNull();
    expect(readDrop(carried({ [TAB_MIME]: "{", "text/uri-list": WIKI }))).toBeNull();
  });

  it("takes a link, with its own words as the title", () => {
    expect(readDrop(carried({ "text/uri-list": `# a comment\r\n${WIKI}`, "text/plain": WIKI, "text/html": `<a href="${WIKI}">Cells</a>` }))).toEqual({ links: [{ url: WIKI, title: "Cells" }] });
    expect(readDrop(carried({ "text/uri-list": WIKI, "text/plain": "Cells", "text/html": `<a href="${WIKI}">Cells</a>` }))).toEqual({ links: [{ url: WIKI, title: "Cells" }] });
  });

  it("takes words, with the page they came from only when the drag names it", () => {
    expect(readDrop(carried({ "text/plain": "Cells are the unit of life", "text/html": "<i>Cells</i>" }))).toEqual({ words: "Cells are the unit of life", source: null });
    expect(readDrop(carried({ "text/plain": "Cells are the unit of life", "text/uri-list": WIKI }))).toEqual({ words: "Cells are the unit of life", source: { kind: "page", url: WIKI, quote: "Cells are the unit of life" } });
  });

  it("leaves files, downloads and addresses on this computer alone", () => {
    expect(mayTake(["Files", "text/plain"])).toBe(false);
    expect(readDrop(carried({ "text/uri-list": "file:///Users/me/a.pdf", "text/plain": "/Users/me/a.pdf" }))).toBeNull();
    expect(mayTake(["text/uri-list", "text/plain", "application/x-mini-download"])).toBe(false);
    expect(mayTake(["text/x-mini-queue"])).toBe(false);
    expect(readDrop(carried({ "text/plain": "  \n " }))).toBeNull();
  });

  it("puts words on a sticky with the place on its last line, and refuses more than a shape holds", () => {
    const made = wordsCard("ATP\n\n\n\nis energy", { kind: "page", url: WIKI, title: "Cell biology" }, { fill: "progress", stroke: "none" });
    expect(made === "long" ? null : [...made.doc.values()][0]).toMatchObject({ text: "ATP\n\nis energy\n\nCell biology · en.wikipedia.org", source: { url: WIKI } });
    expect(wordsCard("a".repeat(4001), null, { fill: "progress", stroke: "none" })).toBe("long");
  });
});
