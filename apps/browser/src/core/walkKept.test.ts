import { describe, expect, it } from "vitest";
import { linksIn } from "../../../teamboard/src/links";
import { stepsOf } from "../../../teamboard/src/steps";
import { INLINE_RE } from "../../../notes/src/inline";
import { KEPT_MAX, pagesNote, pagesTask, pagesTaskTitle, teamPlan, teamWords, walkTitle, withStep, type KeptPage } from "./walkKept";
import type { TeamRow } from "./teamPages";

const page = (n: number, title = `Page ${n}`): KeptPage => ({ url: `https://a.example/${n}`, title });
const all = (...steps: { url: unknown; title: unknown }[]) => steps.reduce<readonly KeptPage[]>(withStep, []);

describe("the list of pages shown", () => {
  it("has each address once, where it was first shown, under its latest title", () => {
    expect(all(page(1), page(2), page(1, "One, renamed"), page(3))).toEqual([page(1, "One, renamed"), page(2), page(3)]);
    const same = all(page(1)); expect(withStep(same, page(1))).toBe(same);
  });
  it("cleans an address again and takes in web pages only", () => {
    expect(all({ url: "https://me:pw@a.example/x?id=7&access_token=abc", title: "X" })).toEqual([{ url: "https://a.example/x?id=7", title: "X" }]);
    expect(all({ url: "javascript:alert(1)", title: "x" }, { url: "file:///etc/passwd", title: "x" }, { url: 7, title: "x" })).toEqual([]);
  });
  it("makes a title one plain line, and names the site when there is none", () => {
    expect(all({ url: "https://a.example/", title: "One\n\u202e two\u0007" }, { url: "https://b.example/", title: null }).map((p) => p.title)).toEqual(["One two", "b.example"]);
  });
  it("holds a hundred, and still takes a new title for one it has", () => {
    const full = all(...Array.from({ length: KEPT_MAX + 5 }, (_, i) => page(i)));
    expect(full).toHaveLength(KEPT_MAX); expect(full[0]).toEqual(page(0)); expect(withStep(full, page(0, "New"))[0]?.title).toBe("New");
  });
});

const hostile: KeptPage = { url: "https://a.example/a_(b)?q=*x*", title: "[Bug](https://evil.example) `rm` **now** [[Note]] #tag" };
describe("a note", () => {
  it("is a list of links in order, which Notes reads as those links and nothing else", () => {
    const text = pagesNote([page(1), hostile]) ?? "";
    expect(text.split("\n")[0]).toBe("1. [Page 1](https://a.example/1)");
    const found = [...text.matchAll(INLINE_RE)];
    // Group 6 of Notes' own grammar is a link's address. Every mark found in the note is one of the two links.
    expect(found.map((m) => m[6])).toEqual(["https://a.example/1", "https://a.example/a%5F%28b%29?q=%2Ax%2A"]);
  });
  it("is refused rather than cut when it is more than Notes takes", () => {
    expect(pagesNote(Array.from({ length: 60 }, (_, i) => ({ url: `https://a.example/${i}${"x".repeat(1900)}`, title: "t" })))).toBeNull();
  });
  it("is named after the walkthrough, with the presenter when known", () => {
    const at = new Date(2026, 11, 24, 14, 5).getTime();
    expect(walkTitle(at, "Asha\n", "en-GB")).toBe("Walkthrough, 24 Dec 2026, 14:05, by Asha"); expect(walkTitle(at, "", "en-GB")).toBe("Walkthrough, 24 Dec 2026, 14:05");
  });
});

describe("a task", () => {
  it("has a step to tick for each page, whose link Board can open under its title", () => {
    const { notes, steps } = pagesTask([page(1), hostile, page(3, "Long ".repeat(40).trim())]);
    expect(notes.split("\n")[0]).toBe("- [ ] [Page 1](https://a.example/1)");
    expect(stepsOf(notes)).toHaveLength(3);
    const links = linksIn(notes);
    expect(links.map((l) => l.href)).toContain("https://a.example/1");
    expect(links.find((l) => l.href.includes("a%5F"))?.name).toBe(steps[1]?.title);
    expect(links.at(-1)?.name).toBe(steps[2]?.title); expect(steps[2]?.title.endsWith("…")).toBe(true);
  });
  it("says when the pages are more than one task holds, and cuts none", () => {
    const many = pagesTask(Array.from({ length: 100 }, (_, i) => ({ url: `https://a.example/${i}/${"x".repeat(100)}`, title: "t" })));
    expect(many.fits).toBe(false); expect(many.steps).toHaveLength(100); expect(pagesTask([page(1)]).fits).toBe(true);
  });
  it("falls back to its own title when the person left none", () => { expect(pagesTaskTitle(" \n", "Walkthrough")).toBe("Walkthrough"); expect(pagesTaskTitle("Read\nthese", "W")).toBe("Read these"); });
});

describe("the team's reading list", () => {
  const row = (url: string): TeamRow => ({ v: 1, id: "p:abcd", url, title: "T", at: 1, by: { id: "u", name: "U" }, mine: false, read: false, readers: [], pending: false });
  it("is given what its own rules allow, each page once, and not what it has", () => {
    const plan = teamPlan([page(1), page(2), { url: "https://a.example/2#part", title: "Again" }, { url: "http://localhost:3000/", title: "Mine" }], [row("https://a.example/1")]);
    expect(plan.offers.map((o) => o.url)).toEqual(["https://a.example/2"]); expect(plan).toMatchObject({ had: 1, left: 1 });
  });
  it("says what went, what was there and what did not go", () => {
    expect(teamWords({ added: 2, had: 1, pending: false, failed: [] })).toEqual({ said: "Added 2 pages to the team reading list. 1 page was already there.", sorry: "" });
    expect(teamWords({ added: 0, had: 0, pending: false, failed: [{ title: "A", why: "That page was not added. Check your connection, then try again." }, { title: "B", why: "That page was not added. Check your connection, then try again." }] }))
      .toEqual({ said: "", sorry: "2 pages were not added: “A”, “B”. Check your connection, then try again." });
  });
});
