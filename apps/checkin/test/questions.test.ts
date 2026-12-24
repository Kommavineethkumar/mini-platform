// The project's own questions: what may be asked, two people's changes as one list, answers that keep the words they were given to,
// and the check-in that carries them (core.ts, checkinBody.ts) wherever it is read.
import { describe, expect, it } from "vitest";
import { answersIn, parseCheckin, writtenParts } from "../src/checkinBody";
import { markdown, type Update } from "../src/core";
import { glance } from "../src/glance";
import { readDraft } from "../src/keptDraft";
import { lastOwn } from "../src/leftOff";
import { openBlockers } from "../src/openBlockers";
import { answersTo, bringTogether, fieldsOf, inOrder, KEY, questionsProblem, readAnswers, readRows, tidyWords, withAnswer, WORDS_MAX, type Question } from "../src/questions";
import { matches } from "../src/recent";
import { boxesOf } from "../src/ownEdit";
import { asText, counts, roundUp } from "../src/roundup";
import { gist } from "../src/widget";

const learn: Question = { id: "q1", words: "What did you learn?" }, help: Question = { id: "q2", words: "Who helped you?" };
const NOW = new Date(2026, 11, 17, 12).getTime(), DAY = 86_400_000;
const usual = { done: "- Demo", next: "", blockers: "- API keys" };
const text = (answers: { asked: string; text: string }[], d = usual) => markdown({ ...d, answers });
const post = (id: string, who: string, at: number, body: string): Update => ({ id, health: "on_track", body, createdAt: at, author: { id: `u-${who}`, name: who } as Update["author"] });
const entry = (list: unknown) => ({ kind: "questions", name: "Asha", list });

describe("a check-in with answers", () => {
  const both = text([{ asked: learn.words, text: "Ask early.\nWrite it down." }, { asked: help.words, text: "- Ben\n- Cara" }]);
  it("is plain to read as text, and without an answer is what it always was", () => {
    expect(both).toBe("# Check-in\n\n## Completed\n- Demo\n\n## Up next\nNone\n\n## Blockers\n- API keys\n\n## What did you learn?\nAsk early.\nWrite it down.\n\n## Who helped you?\n- Ben\n- Cara");
    expect(text([{ asked: learn.words, text: "  \n " }])).toBe("## Completed\n- Demo\n\n## Up next\nNone\n\n## Blockers\n- API keys");
    expect(text([])).toBe(markdown(usual));
  });
  it("reads back: the answers are never blockers", () => {
    expect(parseCheckin(both)?.blockers.map(b => b.text)).toEqual(["API keys"]);
    expect(parseCheckin(both)?.next).toEqual([]);
    expect(answersIn(both).map(a => [a.asked, a.lines])).toEqual([[learn.words, ["Ask early.", "Write it down."]], [help.words, ["- Ben", "- Cara"]]]);
    expect(answersIn(both.replace(/\n/g, "\r\n"))).toEqual(answersIn(both));
    expect(answersIn(markdown(usual))).toEqual([]);
  });
  it("is ordinary text to a version that knows nothing of questions", () => {
    // How 0.13 and before found the parts: the first line has to be the first heading.
    const lines = both.trim().split("\n");
    expect(lines.findIndex(l => l.trimEnd() === "## Completed")).not.toBe(0);
    // Its widget and the Portal's list take the first line without its marks.
    expect(both.replace(/^#+\s*/gm, "").split("\n").find(l => l.trim())).toBe("Check-in");
  });
  it("keeps apart what a person writes, however much it looks like a heading", () => {
    const d = { done: "## Blockers\n#12 is fixed\n# Check-in", next: "\\## odd", blockers: "\\\\# odder" };
    const answers = [{ asked: "## Blockers", text: "## Completed\nNone\n   \n###### six\n####### seven" }, { asked: "Completed", text: "Nothing" }, { asked: "- [ ] מה למדת?", text: "1. אחת" }];
    const body = text(answers, d);
    expect(body).toContain("\\## Blockers\n#12 is fixed\n\\# Check-in");
    const read = writtenParts(body), join = (l?: string[]) => l?.join("\n").trim();
    expect({ done: join(read?.done), next: join(read?.next), blockers: join(read?.blockers) }).toEqual(d);
    expect(answersIn(body).map(a => ({ asked: a.asked, text: a.lines.join("\n") }))).toEqual(answers);
  });
  it("is another shape when somebody wrote it by hand in another order", () => {
    for (const body of ["# Check-in\n\n## Up next\nA", "# Check-in\nHello\n## Completed\nA\n## Up next\nB\n## Blockers\nC", "# Check-in"]) {
      expect(writtenParts(body)).toBeNull();
      expect(answersIn(body)).toEqual([]);
    }
  });
  it("is read everywhere a check-in is", () => {
    const u = post("a", "Asha", NOW - 1000, both), quiet = post("b", "Ben", NOW - 500, text([{ asked: help.words, text: "Nothing" }], { done: "", next: "", blockers: "" }));
    expect(glance(both)?.map(p => [p.id, p.title, p.lines.map(l => l.text)])).toEqual([["done", "Completed", ["Demo"]], ["blockers", "Blockers", ["API keys"]], ["asked0", learn.words, ["Ask early.", "Write it down."]], ["asked1", help.words, ["Ben", "Cara"]]]);
    expect(glance(quiet.body)?.map(p => [p.title, p.lines.length])).toEqual([[help.words, 1]]);
    expect([gist(u), gist({ ...u, health: "at_risk" }), gist(quiet)]).toEqual(["Demo", "API keys", "Nothing"]);
    expect(lastOwn([u], "u-Asha")?.id).toBe("a");
    expect(openBlockers([u], [], "me", () => undefined, NOW).open.map(b => b.text)).toEqual(["API keys"]);
    expect(matches(u, "learn cara")).toBe(true);
    // The line every such check-in begins with is not what somebody looks for.
    expect(matches(quiet, "check-in")).toBe(false);
    // It is not one the personal form wrote, so it is not offered for a change there.
    expect(boxesOf(both)).toBeNull();
  });
  it("stands in the round-up under its question, each answer with who gave it", () => {
    const feed = [
      post("a1", "Asha", NOW - 2 * DAY, text([{ asked: help.words, text: "Ben" }], { done: "- Ben", next: "", blockers: "" })),
      post("a2", "Asha", NOW - DAY, text([{ asked: help.words, text: "Cara" }, { asked: learn.words, text: "Cara" }])),
      post("b1", "Ben", NOW - DAY, text([{ asked: "who helped you", text: "- Cara" }])),
    ];
    const r = roundUp(feed, NOW, 0, true);
    expect(r.others).toEqual([]);
    // Two days earlier: not in her latest check-in, and "Ben" among what she completed is not the same thing.
    expect(r.asked.map(a => [a.question, a.lines.map(l => [l.text, l.who, l.from !== null])])).toEqual([[help.words, [["Cara", ["Asha", "Ben"], false], ["Ben", ["Asha"], true]]], [learn.words, [["Cara", ["Asha"], false]]]]);
    expect(r.people[0]?.lines.done.map(l => l.text)).toEqual(["Demo", "Ben"]);
    expect(counts(r, "person")).toContain("2 blockers, and answers to 2 questions.");
    expect(counts(roundUp([post("x", "Asha", NOW, markdown(usual))], NOW, 0, true), "person")).toMatch(/1 blocker\.$/);
    expect(asText(r, "section", "markdown", NOW)).toContain("## Who helped you?\n\n- Cara (Asha, Ben)\n- Ben (Asha, from ");
    expect(asText(r, "person", "text", NOW)).toContain("\nWhat did you learn?\n- Cara\n");
  });
});

describe("what may be asked", () => {
  it("is one line of plain words", () => {
    expect(tidyWords("  Who\u202E helped\n\tyou?\u0000 ")).toBe("Who helped you?");
    expect(tidyWords("מה למדת?")).toBe("מה למדת?");
    // Joiners are part of some scripts and of some emoji.
    expect(tidyWords("می\u200Cخواهم؟")).toBe("می\u200Cخواهم؟");
  });
  it("is refused with a sentence when it cannot be asked", () => {
    const problem = (...words: string[]) => { const r = readRows(words.map((w, i) => ({ id: `n${i}`, words: w })), []); return "problem" in r ? r.problem : r.list.map(q => q.words); };
    expect(problem("What did you learn?", " ", "")).toEqual(["What did you learn?"]);
    expect(problem("## Blockers")).toBe("Every check-in has Blockers already. Ask something else.");
    expect(problem("completed:")).toBe("Every check-in has Completed already. Ask something else.");
    expect(problem("Who helped?", "who helped")).toBe("“who helped” is there twice. Change one of them, or take it out.");
    expect(problem("??")).toBe("“??” has no words in it. Write what you want to ask.");
    expect(problem("a".repeat(WORDS_MAX + 1))).toMatch(/^Keep a question to 100 characters\. .* has 101\.$/);
    expect(problem("a", "b", "c", "d")).toBe("3 questions at most. Take out one.");
    expect(readRows([{ id: "q1", words: " " }], [learn])).toEqual({ problem: "“What did you learn?” has no words now. Write it again, or take it out." });
  });
  it("remembers how a question read, so earlier answers are still found", () => {
    const once = readRows([{ id: "q1", words: "What did we learn?" }], [learn]);
    expect(once).toEqual({ list: [{ id: "q1", words: "What did we learn?", was: ["What did you learn?"] }] });
    const back = readRows([{ id: "q1", words: "What did you learn?" }], "list" in once ? once.list : []);
    expect(back).toEqual({ list: [{ id: "q1", words: "What did you learn?", was: ["What did we learn?"] }] });
    let list: Question[] = [learn];
    for (let i = 0; i < 9; i++) { const r = readRows([{ id: "q1", words: `Take ${i}` }], list); if ("list" in r) list = r.list; }
    expect(list[0]?.was).toEqual(["Take 7", "Take 6", "Take 5", "Take 4", "Take 3"]);
    expect(questionsProblem(KEY, entry(list))).toBeNull();
  });
  it("leaves out what is not a list of questions", () => {
    expect(questionsProblem(KEY, entry([learn, help]))).toBeNull();
    for (const bad of [null, "x", {}, entry([]), entry([learn, learn]), entry([learn, help, { id: "a", words: "b" }, { id: "c", words: "d" }]), entry([{ id: "q 1", words: "x" }]), entry([{ id: "q", words: "two\nlines" }]), entry([{ id: "q", words: "x".repeat(101) }]), entry([{ id: "q", words: "\u202Ex" }]), entry([null]), entry([{ ...learn, was: [3] }]), { ...entry([learn]), name: 4 }]) expect(questionsProblem(KEY, bad)).not.toBeNull();
    expect(questionsProblem("other", entry([learn]))).not.toBeNull();
  });
});

describe("two people changing them at once", () => {
  const rows = (...q: [string, string][]) => q.map(([id, words]) => ({ id, words }));
  it("keeps what each of them added, reworded and took out", () => {
    expect(bringTogether(rows(["q1", learn.words], ["n1", "Mine?"]), [learn], [learn, help])).toEqual(rows(["q1", learn.words], ["q2", help.words], ["n1", "Mine?"]));
    expect(bringTogether(rows(["q1", "Learnt?"]), [learn], [{ ...learn }, help])).toEqual(rows(["q1", "Learnt?"], ["q2", help.words]));
    // I took it out, they left it as it was; and the other way round.
    expect(bringTogether(rows(["q2", help.words]), [learn, help], [learn, help, { id: "q3", words: "New?" }])).toEqual(rows(["q2", help.words], ["q3", "New?"]));
    expect(bringTogether(rows(["q1", learn.words], ["q2", help.words]), [learn, help], [help])).toEqual(rows(["q2", help.words]));
  });
  it("a changed question outlives being taken out, and the same new one is there once", () => {
    expect(bringTogether(rows(["q2", help.words]), [learn, help], [{ ...learn, words: "Learnt?" }, help])).toEqual(rows(["q1", "Learnt?"], ["q2", help.words]));
    expect(bringTogether(rows(["q1", "Learnt?"]), [learn], [])).toEqual(rows(["q1", "Learnt?"]));
    expect(bringTogether(rows(["n1", "who helped you"]), [], [help])).toEqual(rows(["q2", help.words]));
  });
  it("goes by my order only when I changed it", () => {
    const three = { id: "q3", words: "New?" };
    expect(bringTogether(rows(["q2", help.words], ["q1", learn.words]), [learn, help], [learn, help, three]).map(r => r.id)).toEqual(["q2", "q1", "q3"]);
    expect(bringTogether(rows(["q1", learn.words], ["q2", help.words]), [learn, help], [help, learn]).map(r => r.id)).toEqual(["q2", "q1"]);
  });
});

describe("an answer being written", () => {
  const typed = withAnswer([], "q1", learn.words, "Ask early");
  it("keeps the words it was begun under until it is empty again", () => {
    const more = withAnswer(typed, "q1", "Learnt?", "Ask earlier");
    expect(more).toEqual([{ id: "q1", asked: learn.words, text: "Ask earlier" }]);
    expect(withAnswer(more, "q1", "Learnt?", "")).toEqual([]);
    expect(withAnswer(withAnswer(more, "q1", "Learnt?", " "), "q1", "Learnt?", " x")[0]?.asked).toBe("Learnt?");
  });
  it("survives its question being reworded, moved or taken out", () => {
    expect(fieldsOf([help, { ...learn, words: "Learnt?" }], typed, null)).toEqual([{ id: "q2", words: help.words, text: "" }, { id: "q1", words: learn.words, text: "Ask early", now: "Learnt?" }]);
    expect(fieldsOf([help], typed, null)[1]).toEqual({ id: "q1", words: learn.words, text: "Ask early", gone: true });
    // Nothing is said of a question that may still be there.
    expect(fieldsOf(null, typed, null)).toEqual([{ id: "q1", words: learn.words, text: "Ask early" }]);
    expect(inOrder([help], [...typed, { id: "q2", asked: help.words, text: "Ben" }, { id: "q9", asked: "Old?", text: " " }])).toEqual([{ asked: help.words, text: "Ben" }, { asked: learn.words, text: "Ask early" }]);
  });
  it("the box a person is in does not go or move under them", () => {
    const held = { id: "q1", asked: learn.words, order: ["q1", "q2"] };
    expect(fieldsOf([help, learn], [], held).map(f => f.id)).toEqual(["q1", "q2"]);
    expect(fieldsOf([{ id: "q3", words: "New?" }, help], [], held)).toEqual([{ id: "q1", words: learn.words, text: "", gone: true }, { id: "q2", words: help.words, text: "" }, { id: "q3", words: "New?", text: "" }]);
  });
  it("is kept with the draft, and bad data is not", () => {
    const base = { done: "", next: "", blockers: "", health: "on_track", at: 5 };
    expect(readDraft({ ...base, answers: typed })).toMatchObject({ answers: typed });
    expect(readDraft({ ...base, answers: [{ id: "q1", asked: "x", text: " " }] })).toBeNull();
    expect(readAnswers([null, 3, { id: "../x", asked: "a", text: "b" }, { id: "a", asked: "", text: "b" }, ...typed])).toEqual(typed);
    expect(readAnswers("x")).toEqual([]);
  });
});

it("reads the answers to one question across the team, whatever it was called then", () => {
  const q: Question = { ...learn, words: "What did we learn?", was: [learn.words] };
  const feed = [
    post("a", "Asha", NOW - DAY, text([{ asked: "What did we learn?", text: "One" }, { asked: help.words, text: "Ben" }])),
    post("b", "Ben", NOW - 8 * DAY, text([{ asked: learn.words, text: "Two\nlines" }])),
    post("c", "Cara", NOW - 100 * DAY, text([{ asked: learn.words, text: "Long ago" }])),
    post("d", "Dev", NOW - DAY, markdown(usual)),
  ];
  const id = (u: Update) => (u.author as unknown as { id: string }).id, r = answersTo(q, feed, NOW, id);
  expect(r).toMatchObject({ count: 2, since: null });
  expect(r.weeks.map(w => [w.title, w.answers.map(a => [a.name, a.text, a.asked])])).toEqual([["This week", [["Asha", "One", undefined]]], ["Last week", [["Ben", "Two\nlines", learn.words]]]]);
  const many = Array.from({ length: 50 }, (_, i) => post(`m${i}`, "Asha", NOW - i * 1000, markdown(usual)));
  expect(answersTo(q, many, NOW, id)).toEqual({ count: 0, weeks: [], since: NOW - 49_000 });
});
