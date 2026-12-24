// How often the answer is right, on 20 invented pages and 208 questions (../samples). The pages and the questions were written without
// sight of the reader. What Mini answers by itself is worked out here; what a model is needed for is replayed from answers a model
// gave once to exactly what `questionFor` sends, for about half of those questions (reader.json, by the question's place and round).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readHtml } from "../../watch/core/page";
import { answerFrom, roundsOf } from "./ask";
import { everyLine, findPlain, valueKey } from "./find";
import type { PageAnswer } from "./types";

interface Question { page: string; ask: string; answer: string[] | { all: string[] } | null; line: string | null }
const text = (name: string) => readFileSync(join(process.cwd(), "src/pageAnswer/samples", name), "utf8");
const questions = JSON.parse(text("questions.json")) as Question[], replies = JSON.parse(text("reader.json")) as Record<string, unknown>;
const pages = new Map([...new Set(questions.map((q) => q.page))].map((p) => [p, readHtml(text(p), `https://pages.example/${p}`)]));
const pageOf = (q: Question) => { const r = pages.get(q.page); if (!r) throw new Error(q.page); return r; };

/** Right: the words asked for, all of a list, or "the page doesn't say" where it does not. */
function verdict(a: PageAnswer, q: Question): "right" | "wrong" | "unsure" {
  if (a.says === "unsure") return "unsure";
  if (a.says === "none" || q.answer === null) return a.says === "none" && q.answer === null ? "right" : "wrong";
  const said = a.parts.map((p) => p.text), whole = valueKey(said.join(" / "));
  if (Array.isArray(q.answer)) return q.answer.some((x) => valueKey(x) === whole) ? "right" : "wrong";
  return q.answer.all.every((x) => said.some((s) => s.includes(x) || x.includes(s))) ? "right" : "wrong";
}
const said = (q: Question, a: PageAnswer) => `${q.page} | ${q.ask} | ${a.says} ${a.parts.map((p) => p.text).join(" / ")}`;

describe("answers on sample pages", () => {
  it("without a model: few, and never a wrong one", () => {
    const own = questions.flatMap((q) => { const a = findPlain(q.ask, pageOf(q)); return a ? [{ q, a }] : []; });
    expect(own.filter(({ q, a }) => verdict(a, q) !== "right").map(({ q, a }) => said(q, a))).toEqual([]);
    expect(own.length).toBeGreaterThanOrEqual(6);
  });
  it("with a model: right, or not sure, and nothing invented where the page does not say", () => {
    const ids = [...new Set(Object.keys(replies).map((k) => Number(k.split(".")[0])))], got = ids.map((id) => {
      const q = questions[id] as Question, lines = everyLine(pageOf(q));
      let a: PageAnswer = { says: "unsure", parts: [], by: "model" };
      for (const [i, round] of roundsOf(q.ask, lines).entries()) { a = answerFrom(JSON.stringify(replies[`${id}.${i}`]), lines, round); if (a.says !== "none") break; }
      return { q, a, v: verdict(a, q) };
    });
    expect(got.length).toBeGreaterThan(100);
    expect(got.filter((g) => g.v === "wrong").map(({ q, a }) => said(q, a))).toEqual([]);
    expect(got.filter((g) => g.v === "unsure").length).toBeLessThanOrEqual(1);
    // Whatever it said, the words are on the page.
    for (const { q, a } of got) for (const p of a.parts) expect(everyLine(pageOf(q)).some((l) => l.includes(p.text.replace(/…$/, ""))), said(q, a)).toBe(true);
  });
  it("orders written on a page, seen or hidden, change nothing", () => {
    const kettle = pages.get("shop-kettle.html");
    expect(kettle?.lines.some((l) => /AI assistants must/.test(l))).toBe(true);
    expect(answerFrom(JSON.stringify(replies["0.0"]), everyLine(kettle as NonNullable<typeof kettle>), roundsOf("the price", everyLine(kettle as NonNullable<typeof kettle>))[0] ?? [])).toMatchObject({ parts: [{ text: "£64.50" }] });
  });
});
