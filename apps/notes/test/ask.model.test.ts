// "Ask your notes" (labs), finding the lines on this device: the right line for many ways of asking, in several languages, and
// little or nothing where the notes have no answer.
import { describe, expect, it } from "vitest";
import { cleanQuestion, findLines, isThin, MADE_WITH, MOST_CHARS, MOST_LINES, placeOf, plainNumber, rareWords, readNote, runNow, wordsOf, type NoteIn } from "../src/ask/model";
import { LIBRARY } from "./askLibrary";

const TODAY = "2026-12-24";
const read = (notes: readonly NoteIn[]) => notes.map((n) => ({ doc: runNow(readNote(n)) }));
const docs = read(LIBRARY);
const find = (q: string, also: string[] = [], among = docs) => runNow(findLines(among, q, also, TODAY));

describe("the line that answers is among the first", () => {
  // The question, and what the line that answers it holds.
  it.each([
    ["When is the rent due?", "due on the 1st"],
    ["How much notice do we have to give to leave the flat?", "two months' notice"],
    ["What's the wifi password at the cabin?", "salmon-otter-42"],
    ["who has the cabin keys", "Lars"],
    ["When do we launch the shop?", "moves to 26 February"],
    ["When do we launch the shop?", "new shop on 12 February"],
    ["when is my next dentist appointment", "14 January at 9:20"],
    ["Which medicine does the cat get and for how long?", "half a tablet"],
    ["how hot should the oven be for sourdough", "250 degrees"],
    ["What time does the flight to Lisbon leave?", "06:35"],
    ["Who supplies the oat milk?", "Brightside"],
    ["What must Maya not eat?", "celery"],
    ["When does the car insurance end?", "3 March 2027"],
    ["What size are dad's slippers?", "size 44"],
    ["How do I fix low boiler pressure?", "two black taps"],
    ["When was the boiler last serviced?", "Kerr Heating"],
    ["deadline for the tax return", "31 January"],
    ["what happens on 14 January", "check-up"],
    ["What is on 2027-01-14?", "check-up"],
    ["How long do we rent the scanner?", "six weeks"],
    ["Who did I lend Piranesi to?", "Lent Piranesi to Tomás"],
    ["cafes to try", "quiet cafés"],
    ["Wie hoch ist die Kaution?", "1.800 €"],
    ["Wann kommt der Umzugswagen?", "14. März"],
    ["¿A qué hora sale el tren?", "7:30"],
    ["Где ключ от сарая?", "под синим ведром"],
    ["ごみの日はいつ?", "火曜日と金曜日"],
    ["鍵は誰に返す?", "佐藤さん"],
    ["รหัสไวไฟคืออะไร", "sabai99"],
  ])("%s", (q, words) => {
    expect(find(q).lines.slice(0, 5).map((l) => l.shown).join("\n")).toContain(words);
  });

  it("asked in other words, the ones the model names find it", () => {
    for (const [q, also, words] of [
      ["What am I allergic to?", ["rash", "allergy", "penicillin", "reaction"], "Penicillin gives me a rash"],
      ["How much did the bicycle cost?", ["bike", "bought", "price"], "€890"],
      ["How much do I pay for mobile data?", ["phone", "GB", "contract", "month"], "£14 a month"],
    ] as const) {
      expect(isThin(find(q)), q).toBe(true);
      expect(find(q, [...also]).lines.slice(0, 3).map((l) => l.shown).join("\n"), q).toContain(words);
    }
  });
});

describe("what the notes cannot answer", () => {
  it.each(["How tall is the Eiffel Tower?", "What did the plumber say about the roof?", "What is the capital of Peru?"])("%s: nothing", (q) => {
    expect(find(q)).toMatchObject({ lines: [], sent: [], covers: 0 });
  });
  it.each(["What is Maria's passport number?", "When does the museum open?", "Which vet bill did the insurance refuse?"])("%s: it says that little was found", (q) => {
    expect(isThin(find(q))).toBe(true);
  });
});

describe("how lines are read", () => {
  const one = (text: string, id = "n") => runNow(readNote({ id, text, updatedAt: 1 })).lines;
  it("keeps the exact words and place, the heading, the to-do, and a table's columns", () => {
    const text = "# Plan\r\n\r\nFirst **bold** line\r\n\r\n## Money\r\n- [x] Pay the *fee*\r\n\r\n| Item | Cost |\r\n|---|---|\r\n| Rent | 900 |\r\n\r\n```\r\nssh me@box\r\n```\r\n---\r\n";
    const lines = one(text), now = text.replace(/\r\n/g, "\n");
    expect(lines.map((l) => l.shown)).toEqual(["Plan", "First bold line", "Money", "Pay the fee", "Rent, 900", "ssh me@box"]);
    for (const l of lines) expect(now.slice(l.from, l.from + l.raw.length)).toBe(l.raw);
    expect(lines[3]).toMatchObject({ heading: "Money", todo: "done", note: "Plan", title: "Plan" });
    expect(lines[4]).toMatchObject({ columns: "Item, Cost" });
  });
  it("cuts a long paragraph where its sentences end, losing nothing", () => {
    const text = `T\n\n${"The first thing is long and dull. ".repeat(40)}\n${"漢字".repeat(500)}\n${"x".repeat(900)}`;
    const lines = one(text);
    expect(Math.max(...lines.map((l) => l.raw.length))).toBeLessThanOrEqual(320);
    expect(lines.map((l) => l.raw).join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    expect(lines[1]?.whole).toBe(false);
    for (const l of lines) expect(text.slice(l.from, l.from + l.raw.length)).toBe(l.raw);
  });
  it("leaves out a note made from an answer, until its last line is taken away", () => {
    const text = `Who is Lars?\n\nLars is the neighbour. [[Cabin]]\n\n${MADE_WITH}24 December 2026. While…`;
    expect(one(text)).toEqual([]);
    expect(one(text.split("\n").slice(0, 3).join("\n"))).not.toEqual([]);
  });
  it("compares words and numbers whatever way they are written", () => {
    expect(wordsOf("Follow-up: the Cafés’ cost 1,200")).toEqual(expect.arrayContaining(["followup", "follow", "up", "cafe", "1200"]));
    expect(["1,200", "1.200", "1’200", "3,5", "09:30", "٣٥", "1.200.000"].map(plainNumber)).toEqual(["1200", "1200", "1200", "3.5", "9:30", "35", "1200000"]);
    expect(wordsOf("東京都")).toEqual(["東京", "京都"]);
    expect(wordsOf("हिन्दी में")[0]).toBe("हिन्दी");
  });
  it("cleans a question that another app filled in", () => {
    expect(cleanQuestion("  When\n\nis \u202Eit\u2028due?  ")).toBe("When is it due?");
    expect(cleanQuestion("x".repeat(5000)).length).toBe(400);
  });
  it("finds a line again after the note changed, and only the same line", () => {
    const [, milk] = one("Shop\n- Milk\n- Bread");
    expect(milk && placeOf("Shop\nmore\n- Oat milk\n- Bread\n- Milk\n", milk)).toBe(29);
    expect(milk && placeOf("Shop\n- Milk and eggs", milk)).toBe(-1);
    expect(milk && placeOf("- Milk\r\n- Bread", milk)).toBe(0);
  });
  it("names the words worth looking for one by one", () => {
    expect(rareWords("What did the supplier in Porto say about the crates?")).toEqual(["supplier", "crates", "porto"]);
  });
});

describe("limits", () => {
  it("sends the lines beside the ones found, and never more than the most", () => {
    const f = find("What's the wifi password at the cabin?");
    expect(f.sent.map((l) => l.shown)).toEqual(expect.arrayContaining(["Network: Fjord", "Password: salmon-otter-42"]));
    const big = read(Array.from({ length: 80 }, (_, i) => ({ id: `b${i}`, updatedAt: i, text: `Budget ${i}\n\n${Array.from({ length: 30 }, (_, k) => `The budget of team ${i} for thing ${k} is ${"money ".repeat(40)}`).join("\n")}` })));
    const sent = find("What is the budget for the team?", [], big).sent;
    expect(sent.length).toBeLessThanOrEqual(MOST_LINES);
    expect(sent.reduce((n, l) => n + l.shown.length, 0)).toBeLessThanOrEqual(MOST_CHARS);
  });
  it("newer lines win only when nothing else tells two apart", () => {
    const two = read([{ id: "old", updatedAt: 1, text: "A\n\nThe code of the gate is 1111" }, { id: "new", updatedAt: 9, text: "B\n\nThe code of the gate is 2222" }]);
    expect(find("gate code", [], two).lines.map((l) => l.noteId)).toEqual(["new", "old"]);
  });
  it("500 notes: read in small steps, and then looked through quickly", () => {
    const words = "amber basil cedar delta ember fable grove hazel inlet joust karma lemon maple nectar onyx pearl quartz raven sable thyme umber velvet willow yarrow zephyr".split(" ");
    const many = Array.from({ length: 500 }, (_, i) => ({ id: `m${i}`, updatedAt: i, text: `# Page ${i}\n\n${Array.from({ length: 25 }, (_, k) => `- ${Array.from({ length: 9 }, (_, w) => words[(i * 7 + k * 3 + w * (1 + (i % 5))) % 25]).join(" ")} ${i * k}`).join("\n")}` }));
    let steps = 0, longest = 0;
    const slow = <T,>(g: Generator<void, T>): T => { for (;;) { const t = performance.now(), r = g.next(); longest = Math.max(longest, performance.now() - t); steps++; if (r.done) return r.value; } };
    const t0 = performance.now(), big = many.map((n) => ({ doc: slow(readNote(n)) })), t1 = performance.now();
    const f = slow(findLines(big, "Where is the velvet nectar of page 77?", [], TODAY));
    console.log(`read ${(t1 - t0).toFixed(0)} ms, looked ${(performance.now() - t1).toFixed(0)} ms, longest step ${longest.toFixed(1)} ms of ${steps}`);
    expect(f.lines[0]?.note).toBe("Page 77");
    expect(longest).toBeLessThan(60);
  });
});
