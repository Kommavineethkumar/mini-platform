import { describe, expect, it } from "vitest";
import { ABOUT_MAX, aboutChoices, aboutOf, aboutPicked, aboutQuestion, clipLine, sentencesOf } from "./laterAbout";
import type { Block } from "./reader";

const p = (text: string): Block => ({ t: "p", text });

describe("what a page is about, in its own words", () => {
  it("takes the first paragraph that says something, never the title, a credit, a date or a request to sign up", () => {
    const blocks: Block[] = [
      { t: "h", level: 1, text: "How tides work" }, p("How tides work."), p("Photo: Asha Rao for the Harbour Trust, taken last spring."), p("24 December 2026"), p("Subscribe to our newsletter to get stories like this one every week."),
      p("Twice a day the sea comes up the beach and goes away again. The moon does most of the work. Boats plan around it."),
    ];
    expect(aboutOf(blocks, "How tides work")).toBe("Twice a day the sea comes up the beach and goes away again. The moon does most of the work.");
  });
  it("is always a stretch of the page, cut between words when a sentence is very long", () => {
    const long = `${"The harbour office counted boats and wrote each of them down ".repeat(8)}today.`, line = aboutOf([p(long)]);
    expect(line.length).toBeLessThanOrEqual(ABOUT_MAX);
    expect(line.endsWith("\u2026")).toBe(true);
    expect(long.startsWith(line.slice(0, -1))).toBe(true);
    expect(clipLine("short")).toBe("short");
  });
  it("says nothing rather than something that is no sentence", () => {
    expect(aboutOf([p("Home"), p("Oslo, Norway and the islands around it in winter"), { t: "li", text: "A list of things that are said in full sentences.", ordered: false }])).toBe("");
    expect(aboutOf([])).toBe("");
  });
  it("does not end a sentence at a name or a short form, and reads Chinese and Japanese", () => {
    expect(sentencesOf("Dr. Lee met J. Smith at 5 p.m. sharp. They spoke.")).toEqual(["Dr. Lee met J. Smith at 5 p.m. sharp.", "They spoke."]);
    expect(sentencesOf("潮は一日に二度満ちる。月がその理由だ。")).toEqual(["潮は一日に二度満ちる。", "月がその理由だ。"]);
  });
});

describe("a reader that picks the line", () => {
  const blocks = [p("It was raining when I came to the harbour that morning. The tide tables of 1910 were wrong, and this is how we found out.")], choices = aboutChoices(blocks);
  it("answers with a number, so the words are the page's whatever it says", () => {
    expect(choices).toHaveLength(2);
    expect(JSON.parse(aboutQuestion("Tides", choices)).sentences[1]).toEqual({ n: 2, text: choices[1] });
    expect(aboutPicked({ text: '{"line": 2}' }, choices)).toBe(choices[1]);
    for (const no of ['{"line": null}', '{"line": 9}', "The page is about tides.", "", null, { text: 5 }]) expect(aboutPicked(no, choices)).toBe("");
  });
  it("offers a limited part of a very long page", () => {
    const many = aboutChoices(Array.from({ length: 900 }, (_, i) => p(`Sentence number ${i} says something of its own about the harbour.`)));
    expect(many.length).toBeLessThanOrEqual(24);
  });
});
