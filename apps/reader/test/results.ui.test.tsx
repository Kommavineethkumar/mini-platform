// @vitest-environment happy-dom
// What Find lists beside the page: whole words with the match marked, a page named once, and the match Find is at.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sidebar, type SidebarProps } from "../src/Chrome";
import { resultWords } from "../src/view/resultRow";

const host = document.createElement("div");
beforeEach(() => { document.body.append(host); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); });
const any = { matchCase: false, wholeWord: false };
const marked = (snippet: string, query: string, opts = any) => { const { text, marks } = resultWords(snippet, query, opts); return { text, words: marks.map(([a, b]) => text.slice(a, b)) }; };

describe("a match's line", () => {
  it("starts and ends at whole words, with the match marked", () => {
    expect(marked("…etter lighting and a safe Crossing near the school. The council reviewed t…", "crossing"))
      .toEqual({ text: "…lighting and a safe Crossing near the school. The council reviewed…", words: ["Crossing"] });
    expect(marked("A crossing first", "crossing")).toEqual({ text: "A crossing first", words: ["crossing"] });
  });
  it("marks what was found: accents and spaces as Find reads them, and only whole words when asked", () => {
    expect(marked("un café et un cafe", "cafe").words).toEqual(["café", "cafe"]);
    expect(marked("arts and art", "art", { matchCase: false, wholeWord: true }).words).toEqual(["art"]);
  });
  it("never cuts into the match, a script without spaces, or a line it cannot mark", () => {
    expect(marked("…crossing the road…", "crossing the road")).toEqual({ text: "…crossing the road…", words: ["crossing the road"] });
    const run = `…${"川".repeat(40)}橋 と`;
    expect(marked(run, "橋").text).toBe(run);
    expect(marked("…etter lighting t…", "absent")).toEqual({ text: "…etter lighting t…", words: [] });
  });
});

describe("the Results panel", () => {
  const hits = [{ label: "1", snippet: "one bench" }, { label: "2", snippet: "a bench" }, { label: "2", snippet: "bench two" }];
  const props: SidebarProps<{ label: string; snippet: string }> = { tab: "results", onTab: () => {}, outline: [], chapter: null, hits, totalHits: 3, query: "bench", textReady: true, progress: "", onPage: () => {}, onHit: () => {}, onClose: () => {} };
  const draw = (p: Partial<typeof props> = {}) => act(async () => { render(<Sidebar {...props} {...p} />, host); });

  it("names a page once to the eye and each time to a screen reader, and marks where Find is", async () => {
    const seen = vi.fn();
    HTMLElement.prototype.scrollIntoView = seen;
    await draw({ currentHit: 1 });
    expect([...host.querySelectorAll(".results .pg")].map((e) => [e.textContent, e.classList.contains("sr")])).toEqual([["p. 1", false], ["p. 2", false], ["p. 2", true]]);
    expect([...host.querySelectorAll(".results mark")].map((e) => e.textContent)).toEqual(["bench", "bench", "bench"]);
    expect(host.querySelector(".results [aria-current]")?.textContent).toBe("p. 2a bench");
    seen.mockClear();
    await draw({ currentHit: 2 });
    expect(host.querySelector(".results [aria-current]")?.textContent).toBe("p. 2bench two");
    expect(host.querySelector<HTMLElement>(".results [aria-current]")?.tabIndex).toBe(0);
    expect(seen).toHaveBeenCalledTimes(1);
    await draw({ currentHit: 2 });
    expect(seen).toHaveBeenCalledTimes(1); // the list a person scrolled stays where they put it
  });
  it("says why a scan has nothing to find", async () => {
    await draw({ hits: [], totalHits: 0, noWords: "This PDF is a scan." });
    expect(host.querySelector(".side-body")?.textContent).toBe("This PDF is a scan.");
  });
});
