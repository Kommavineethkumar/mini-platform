import { describe, expect, it, vi } from "vitest";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import type { Block } from "./reader";

const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
import {
  articleText, contentWords, droppedOf, goalKeep, goalMatches, goalWords, ground, groundAnswer, indexOf, keptLine, localRewrite,
  mainPoints, makeRewrite, paragraphsOf, plainness, sentencesOf, splitSentences, withRestored,
} from "./rewrite";

// A recipe page in the shape the hub uses: a backstory, the ingredients and the steps, and some noise.
const BLOCKS: Block[] = [
  { t: "h", level: 1, text: "Slow-roast tomato pasta" },
  { t: "p", text: "It started in my grandmother's kitchen in Puglia, long before anyone owned a food blog. She never wrote anything down. Every summer the whole family gathered on the terrace to eat it." },
  { t: "h", level: 2, text: "Ingredients" },
  { t: "li", ordered: false, text: "600 g cherry tomatoes, 320 g spaghetti and 4 cloves of garlic." },
  { t: "li", ordered: false, text: "80 ml olive oil, 1 tsp chilli flakes and a handful of basil." },
  { t: "h", level: 2, text: "Method" },
  { t: "p", text: "Heat the oven to 160 °C. Toss the tomatoes, garlic, oil and chilli on a tray and roast them for 55 minutes. Boil the spaghetti in well-salted water for 9 minutes." },
  { t: "p", text: "Crush the roasted tomatoes into their oil and toss with the pasta and a ladle of pasta water. Finish with the basil and serve at once." },
  { t: "figure", text: "The finished pasta", alt: "" },
  { t: "p", text: "Do not skip the pasta water, because it makes the sauce glossy. Leftovers keep for three days in the fridge." },
];

const condenser = (answer: string | ((r: CondenseRequest) => string), fail?: Error) => {
  const text = vi.fn(async (r: CondenseRequest): Promise<CondenseResult> => {
    if (fail) throw fail;
    const t = typeof answer === "function" ? answer(r) : answer;
    return { text: t, level: r.level, words: t.split(/\s+/).length, sourceWords: r.text.split(/\s+/).length, unchanged: false };
  });
  return { text };
};

describe("sentences", () => {
  it("cuts text into trimmed sentences, keeping abbreviations and initials inside one", () => {
    const t = "Heat the oven, e.g. to 160 °C. Dr. Smith says J. Doe agrees! Done?";
    expect(splitSentences(t).map((r) => t.slice(r.start, r.end))).toEqual(["Heat the oven, e.g. to 160 °C.", "Dr. Smith says J. Doe agrees!", "Done?"]);
  });

  it("numbers the article's text blocks as paragraphs, keeps where each sentence sits, and leaves figures out", () => {
    const ss = sentencesOf(BLOCKS);
    expect(ss.some((s) => s.kind === "figure")).toBe(false);
    expect(ss[0]).toMatchObject({ block: 0, para: 1, kind: "h", text: "Slow-roast tomato pasta" });
    const heat = must(ss.find((s) => s.text.startsWith("Heat the oven")));
    expect(heat).toMatchObject({ block: 6, para: 7 });
    expect((BLOCKS[6] as { text: string }).text.slice(heat.start, heat.end)).toBe(heat.text);
    expect(articleText(BLOCKS)).not.toContain("The finished pasta");
  });

  it("reads content words without stop words, with light stems and numbers whole", () => {
    expect([...contentWords("The roasted tomatoes are roasting for 1,140 minutes")]).toEqual(["roast", "tomato", "1140", "minute"]);
    expect(contentWords("It isn't there and it won't be").has("not")).toBe(false);
  });

  it("splits a model's answer into paragraphs, list items and sentences, without markers", () => {
    expect(paragraphsOf("First one. Second one.\n\n- An item\n- **Bold** item\n\n## Head")).toEqual([["First one.", "Second one."], ["An item"], ["Bold item"], ["Head"]]);
  });
});

describe("grounding", () => {
  const ix = indexOf(sentencesOf(BLOCKS));
  const textOf = (ids: number[]) => ids.map((i) => ix.sentences[i].text);

  it("grounds a reworded sentence in the sentence it came from", () => {
    const g = ground("Roast the tomatoes, garlic, oil and chilli on a tray for 55 minutes.", ix);
    expect(g.ok).toBe(true);
    if (g.ok) expect(textOf(g.sources)).toEqual(["Toss the tomatoes, garlic, oil and chilli on a tray and roast them for 55 minutes."]);
  });

  it("won't ground a sentence that merges two of the page's sentences: no one sentence says it", () => {
    expect(ground("Heat the oven to 160 °C and boil the spaghetti in salted water for 9 minutes.", ix)).toEqual({ ok: false, why: "Not all of its words are in one sentence of the page." });
  });

  it("won't ground words the page doesn't have", () => {
    expect(ground("This dish won a national prize in Rome.", ix)).toMatchObject({ ok: false });
    expect(ground("Yes.", ix)).toMatchObject({ ok: false });
  });

  it("won't ground a changed number", () => {
    expect(ground("Heat the oven to 180 °C.", ix)).toEqual({ ok: false, why: "The page doesn't say 180 there." });
  });

  it("won't ground a sentence that drops or adds a not", () => {
    expect(ground("Skip the pasta water, because it makes the sauce glossy.", ix)).toMatchObject({ ok: false });
    expect(ground("Don't heat the oven to 160 °C.", ix)).toMatchObject({ ok: false });
    expect(ground("Don't skip the pasta water: it makes the sauce glossy.", ix)).toMatchObject({ ok: true });
  });
});

describe("grounding against a page of people and facts", () => {
  const people = indexOf(sentencesOf([{
    t: "p",
    text: "Alice Johnson founded Acme Robotics in Boston in 2015. Bob Smith joined Acme Robotics in 2016 as chief engineer. The robots were not approved for outdoor use.",
  }]));

  it.each([
    ["people swapped", "Bob Smith founded Acme Robotics in Boston in 2015."],
    ["an invented person", "Alice Johnson founded Acme Robotics in Boston in 2015 with Carol Diaz."],
    ["an invented city", "Alice Johnson founded Acme Robotics in Denver in 2015."],
    ["a changed verb", "Alice Johnson sold Acme Robotics in Boston in 2015."],
    ["two sentences merged into a false one", "Alice Johnson founded Acme Robotics in 2015 as chief engineer."],
  ])("is not grounded: %s", (_what, text) => {
    expect(ground(text, people)).toMatchObject({ ok: false });
  });

  it.each([
    ["a shortening", "Alice Johnson founded Acme Robotics in 2015.", 0],
    ["a reordering", "In 2016 Bob Smith joined Acme Robotics as chief engineer.", 1],
    ["a function word added", "The robots were also not approved for outdoor use.", 2],
  ])("stays grounded in its one page sentence: %s", (_what, text, src) => {
    expect(ground(text, people)).toEqual({ ok: true, sources: [src] });
  });
});

describe("rewrites made on this device", () => {
  it("shorter keeps about a third of the words, the page's own sentences in order, each grounded in itself", () => {
    const rw = localRewrite(BLOCKS, { mode: "shorter" });
    expect(rw.engine).toBe("local");
    expect(rw.unchecked).toEqual([]);
    expect(rw.words).toBeLessThan(rw.sourceWords);
    const all = rw.paragraphs.flatMap((p) => p.sentences);
    for (const s of all) expect(s.sources.map((i) => rw.sentences[i].text)).toEqual([s.text]);
    const ids = all.map((s) => s.sources[0]);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    expect(mainPoints(rw.sentences).size).toBeGreaterThan(0);
  });

  it("lists every sentence it left out as a dropped passage, and nothing it kept", () => {
    const rw = localRewrite(BLOCKS, { mode: "shorter" });
    const kept = new Set(rw.paragraphs.flatMap((p) => p.sentences.flatMap((s) => s.sources)));
    const dropped = new Set(rw.dropped.flatMap((d) => d.sentences));
    for (const s of rw.sentences) if (s.kind !== "h") expect(kept.has(s.id) !== dropped.has(s.id)).toBe(true);
    expect(rw.dropped.every((d) => d.why === "Not among the main points")).toBe(true);
  });

  it("for a goal keeps the sentences that mention its words, with the headings above them", () => {
    const rw = localRewrite(BLOCKS, { mode: "goal", goal: "how long to roast the tomatoes" });
    const text = rw.paragraphs.flatMap((p) => p.sentences.map((s) => s.text));
    expect(text).toContain("Toss the tomatoes, garlic, oil and chilli on a tray and roast them for 55 minutes.");
    expect(text).not.toContain("She never wrote anything down.");
    expect(rw.paragraphs.some((p) => p.heading)).toBe(true);
    expect(rw.dropped[0].why).toBe('Doesn\'t mention "how long to roast the tomatoes"');
  });

  it("says so when nothing matches the goal, and drops nothing", () => {
    const rw = localRewrite(BLOCKS, { mode: "goal", goal: "parking near the station" });
    expect(rw.nothing).toBe(true);
    expect(rw.paragraphs).toEqual([]);
    expect(rw.dropped).toEqual([]);
  });

  it("plainer keeps the plain sentences and says why it dropped the others", () => {
    expect(plainness("Heat the oven to 160 °C.").plain).toBe(true);
    expect(plainness("A sentence (with an aside; and another) that is long.").plain).toBe(false);
    const long = `Word ${"word ".repeat(29).trim()}`;
    const rw = localRewrite([{ t: "p", text: `Short and plain. ${long}.` }], { mode: "plainer" });
    expect(rw.paragraphs[0].sentences.map((s) => s.text)).toEqual(["Short and plain."]);
    expect(rw.dropped[0].why).toBe("A long sentence (30 words)");
  });

  it("matches goals by stems, and asks for two words once one would match most of the page", () => {
    const ss = sentencesOf(BLOCKS);
    expect(goalMatches(ss, goalWords("roasting"))).toEqual(ss.filter((s) => /roast/i.test(s.text) && s.kind !== "h").map((s) => s.id));
    expect(goalMatches(ss, new Set())).toEqual([]);
  });
});

describe("rewrites by the person's model", () => {
  it("asks for a short article through condense and grounds each sentence; what it can't ground is set apart, never shown", async () => {
    const c = condenser("Heat the oven to 160 °C. Roast the tomatoes, garlic, oil and chilli for 55 minutes. This pasta won a prize in Rome.\n\nFinish with the basil and serve at once.");
    const { rewrite: rw, modelFailed } = await makeRewrite(BLOCKS, { mode: "shorter" }, c);
    expect(modelFailed).toBeUndefined();
    expect(c.text).toHaveBeenCalledWith({ text: articleText(BLOCKS), level: "short", kind: "article" });
    expect(rw.engine).toBe("model");
    expect(rw.paragraphs.flatMap((p) => p.sentences.map((s) => s.text))).toEqual(["Heat the oven to 160 °C.", "Roast the tomatoes, garlic, oil and chilli for 55 minutes.", "Finish with the basil and serve at once."]);
    expect(rw.unchecked).toEqual([{ text: "This pasta won a prize in Rome.", why: "Not all of its words are in one sentence of the page." }]);
    expect(rw.dropped.some((d) => d.text.includes("She never wrote anything down."))).toBe(true);
  });

  it("falls back to this device, with a plain note, when the model's answer has nothing that grounds", async () => {
    for (const answer of ["", "Aliens landed in Rome and ate a prize.", "---"]) {
      const { rewrite: rw, modelFailed } = await makeRewrite(BLOCKS, { mode: "shorter" }, condenser(answer));
      expect(rw.engine).toBe("local");
      expect(rw.paragraphs.length).toBeGreaterThan(0);
      expect(rw.note).toBe("Your model's answer was not usable (its answer wasn't usable), so this keeps the page's own sentences, chosen on this device.");
      expect(modelFailed).toBe("its answer wasn't usable");
    }
  });

  it("never asks the model about a page with no sentences", async () => {
    const c = condenser("Anything.");
    const { rewrite: rw, modelFailed } = await makeRewrite([{ t: "figure", text: "A picture", alt: "" }], { mode: "shorter" }, c);
    expect(c.text).not.toHaveBeenCalled();
    expect(modelFailed).toBeUndefined();
    expect(rw.sentences).toEqual([]);
    expect(rw.paragraphs).toEqual([]);
  });

  it("sends a goal's matching passages as keep, and never the goal itself", async () => {
    const c = condenser((r) => (r.keep ?? []).join(" "));
    const { rewrite: rw } = await makeRewrite(BLOCKS, { mode: "goal", goal: "pasta water" }, c);
    const req = c.text.mock.calls[0][0];
    expect(req.keep).toEqual(goalKeep(sentencesOf(BLOCKS), "pasta water"));
    expect(req.keep?.length).toBeGreaterThan(0);
    expect(JSON.stringify(req)).not.toContain("\"pasta water\"");
    expect(req.text).toBe(articleText(BLOCKS));
    expect(rw.note).toMatch(/match your goal word for word/);
    expect(rw.unchecked).toEqual([]);
  });

  it("makes plainer, a local ask and a goal that matches nothing on this device, without a call", async () => {
    const c = condenser("unused");
    expect((await makeRewrite(BLOCKS, { mode: "plainer" }, c)).rewrite.engine).toBe("local");
    expect((await makeRewrite(BLOCKS, { mode: "shorter", local: true }, c)).rewrite.engine).toBe("local");
    expect((await makeRewrite(BLOCKS, { mode: "goal", goal: "zebra crossing" }, c)).rewrite.nothing).toBe(true);
    expect(c.text).not.toHaveBeenCalled();
    expect((await makeRewrite(BLOCKS, { mode: "shorter" }, null)).rewrite.note).toMatch(/No model is set up/);
  });

  it("falls back to this device when the model fails, and says why", async () => {
    const { rewrite: rw, modelFailed } = await makeRewrite(BLOCKS, { mode: "shorter" }, condenser("", new Error("no model is set up")));
    expect(modelFailed).toBe("no model is set up");
    expect(rw.engine).toBe("local");
    expect(rw.note).toMatch(/Your model couldn't do it \(no model is set up\)/);
  });

  it("calls a sentence that only echoes a heading a heading", () => {
    const rw = groundAnswer(BLOCKS, "Ingredients\n\n600 g cherry tomatoes, 320 g spaghetti and 4 cloves of garlic.", { mode: "shorter" });
    expect(rw.paragraphs[0].heading).toBe(true);
    expect(rw.paragraphs[1].heading).toBeUndefined();
  });
});

describe("dropped passages and restoring them", () => {
  const ss = sentencesOf(BLOCKS);
  it("groups consecutive left-out sentences of one block, never headings", () => {
    const used = new Set(ss.filter((s) => s.block === 6).map((s) => s.id));
    const d = droppedOf(ss, used, () => "why");
    expect(d.every((p) => p.sentences.every((i) => ss[i].kind !== "h"))).toBe(true);
    expect(d.every((p) => new Set(p.sentences.map((i) => ss[i].block)).size === 1)).toBe(true);
    expect(must(d.find((p) => p.block === 1)).sentences.length).toBe(3);
  });

  it("puts a restored passage back where it stood in the page, and counts its words", () => {
    const rw = localRewrite(BLOCKS, { mode: "goal", goal: "basil" });
    const first = rw.dropped[0];
    const items = withRestored(rw, new Set([first.id]));
    expect(items[0]).toEqual({ kind: "restored", passage: first });
    const last = rw.dropped[rw.dropped.length - 1];
    const end = withRestored(rw, new Set([last.id]));
    expect(end[end.length - 1]).toEqual({ kind: "restored", passage: last });
    expect(keptLine(rw, new Set())).toBe(`${rw.words} of ${rw.sourceWords} words`);
    expect(keptLine(rw, new Set([first.id]))).toBe(`${rw.words + first.words} of ${rw.sourceWords} words`);
  });

  it("splits a paragraph of the rewrite to put a passage back between its sentences", () => {
    const rw = groundAnswer(BLOCKS, "Heat the oven to 160 °C. Crush the roasted tomatoes into their oil and toss with the pasta.", { mode: "shorter" });
    expect(rw.paragraphs.length).toBe(1);
    const d = must(rw.dropped.find((p) => p.text.startsWith("Toss the tomatoes")));
    const items = withRestored(rw, new Set([d.id]));
    expect(items.map((it) => (it.kind === "para" ? it.para.sentences.map((s) => s.text.slice(0, 5)).join("|") : "restored"))).toEqual(["Heat ", "restored", "Crush"]);
  });
});
