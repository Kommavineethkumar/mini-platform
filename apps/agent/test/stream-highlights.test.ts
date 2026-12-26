// Gathered highlights landing in Stream: a note the Browser's rail sends to Notes reads back as passages in their colours,
// with the page and its address, from the note's own text. Anything else stays a plain entry.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toEntry } from "../src/core/stream/entries";
import { colorWords, highlightNote, MAX_PASSAGES, NOTE_MARKS } from "../src/core/stream/highlights";

const Y = NOTE_MARKS.yellow, B = NOTE_MARKS.blue, P = NOTE_MARKS.pink, G = NOTE_MARKS.green;
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const note = (text: string) => must(toEntry({ id: "n_1", text, createdAt: 1, updatedAt: 1 }));
/** What Notes keeps for the rail's "Send all highlights to Notes" (title line, the rail's text, the citation footer). */
const pageNote = (body: string) => `Highlights: Walden\n\n${body}\n\n#highlights\n\n> — Source: [Walden](https://b.example/walden) · via Browser`;

describe("a note of highlights", () => {
  it("keeps the same colour marks as the Browser writes", () => {
    const browser = readFileSync("../browser/src/core/highlights.ts", "utf8");
    const line = browser.split("\n").find((l) => l.startsWith("export const NOTE_MARKS"));
    const agent = readFileSync("src/core/stream/highlights.ts", "utf8").split("\n").find((l) => l.startsWith("export const NOTE_MARKS"));
    expect(line).toBeTruthy();
    expect(line).toBe(agent);
  });

  it("reads one page's passages in their colours, with thoughts and paragraphs, under the cited page", () => {
    const e = note(pageNote(`> ${Y} live deliberately.\n\nThe point of the book.\n\n> ${P} I went to the woods\n>\n> because I wished\n\n> ${G} Time`));
    expect(highlightNote(e)).toEqual({
      heading: "Highlights: Walden",
      more: 0,
      pages: [{ title: "Walden", url: "https://b.example/walden", passages: [
        { text: "live deliberately.", color: "yellow", thought: "The point of the book." },
        { text: "I went to the woods\n\nbecause I wished", color: "pink" },
        { text: "Time", color: "green" },
      ] }],
    });
  });

  it("reads several pages from All reading, each under its own title and address", () => {
    const text = [
      "Highlights: writer", "", "## Durable queues", "https://a.example/q", "",
      `> ${B} A ring buffer keeps latency flat.`, "", "For the audit writer #queue", "", "## Walden", "https://b.example/walden", "",
      `> ${Y} Time`, "", "#highlights", "", "> — Source: Browser",
    ].join("\n");
    const h = must(highlightNote(note(text)));
    expect(h.heading).toBe("Highlights: writer");
    expect(h.pages.map((p) => [p.title, p.url, p.passages.map((x) => [x.text, x.color, x.thought])])).toEqual([
      ["Durable queues", "https://a.example/q", [["A ring buffer keeps latency flat.", "blue", "For the audit writer #queue"]]],
      ["Walden", "https://b.example/walden", [["Time", "yellow", undefined]]],
    ]);
  });

  it("keeps developer page titles ending in hash marks exactly as All reading writes them", () => {
    // Browser's pageHeading writes these titles literally after ##, followed by the page address.
    const titles = ["C#", "F#", "Release ##", "Durable queues"];
    const text = [
      "Highlights: reading", "",
      ...titles.flatMap((title, i) => ["## " + title, "https://fixture.invalid/page-" + i, "", `> ${Y} Passage ${i}`, ""]),
      "#highlights", "", "> — Source: Browser",
    ].join("\n");
    const h = must(highlightNote(note(text)));
    expect(h.pages.map((p) => p.title)).toEqual(titles);
    expect(h.pages.map((p) => p.url)).toEqual(titles.map((_, i) => "https://fixture.invalid/page-" + i));
    expect(h.pages.map((p) => p.passages[0]?.text)).toEqual(titles.map((_, i) => "Passage " + i));
  });

  it("reads an older note with no marks, its passages without a colour", () => {
    const h = must(highlightNote(note(pageNote("> live deliberately."))));
    expect(h.pages[0]?.passages).toEqual([{ text: "live deliberately." }]);
    expect(colorWords(undefined)).toBe("Highlight");
    expect(colorWords("pink")).toBe("Pink highlight");
  });

  it("is not one unless the Browser sent it with the tag last and a passage in it", () => {
    expect(highlightNote(note(`> ${Y} quoted\n\n#highlights`))).toBeNull(); // not cited as from the Browser
    expect(highlightNote(note(`Highlights: x\n\n> ${Y} q\n\n#highlights\n\n> — Source: [x](https://a.example) · via Lasso`))).toBeNull();
    expect(highlightNote(note(`Highlights: x\n\n> ${Y} q\n\n#highlights and more\n\n> — Source: Browser`))).toBeNull();
    expect(highlightNote(note("Highlights: x\n\nJust a thought\n\n#highlights\n\n> — Source: Browser"))).toBeNull();
    // edited in Notes so that text stands where the rail writes none: shown as written
    expect(highlightNote(note(`Highlights: x\n\nA line I added\n\n> ${Y} q\n\n#highlights\n\n> — Source: Browser`))).toBeNull();
    expect(highlightNote(note(pageNote(`> ${Y}`)))).toBeNull();
  });

  it("draws at most a set number of passages and counts the rest", () => {
    const body = Array.from({ length: MAX_PASSAGES + 3 }, (_, i) => `> ${G} passage ${i}`).join("\n\n");
    const h = must(highlightNote(note(pageNote(body))));
    expect(h.pages[0]?.passages).toHaveLength(MAX_PASSAGES);
    expect(h.more).toBe(3);
  });

  it("never takes an address that is not a web page", () => {
    const text = (addr: string) => ["## Odd", addr, "", `> ${Y} q`, "", "#highlights", "", "> — Source: Browser"].join("\n");
    expect(highlightNote(note(text("javascript:alert(1)")))).toBeNull();
    const h = must(highlightNote(note(text(""))));
    expect(h.pages[0]).toEqual({ title: "Odd", passages: [{ text: "q", color: "yellow" }] });
  });
});
