// "Move and split parts of a note" (labs): the parts of a note, moving them, and the notes they become.
import { describe, expect, it } from "vitest";
import { extractTags, findNoteByTitle, extractWikiLinks, view } from "../src/core";
import { headingsOf } from "../src/outline/headings";
import { changeOf, canArrange, doneWords, drop, endOf, keepHere, moveBy, moveLevel, moveTo, partText, placeWords, placesFor, readParts, rowsOf, takeOut, topCount, write, writeSplit, type Doc } from "../src/parts/model";
import { foldBook, foldsOf, hiding, holding, holdsWords, withFolds } from "../src/parts/folds";

const NOTE = "# Open studio\n\nWelcome.\n\n## Plan\nSome words.\n\n### Rooms\n- [ ] Chairs\n\n### Light\n- [x] Lamps\n- [ ] Bulbs\n\n## Costs\n\nBread 140.\n\n## Thanks\nEveryone.\n";
const at = (d: Doc, title: string) => d.parts.findIndex((p) => p.title === title);
const titles = (d: Doc) => d.parts.map((p) => p.title);
const text = (d: Doc) => write(d).text;

/** The same numbers every time: a failure can be run again. */
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
function anyNote(rnd: () => number): string {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T, eol = pick(["\n", "\r\n"]);
  let out = pick(["", "", "Some words first", "# The note's own title", `\n\n# Title${eol}${eol}Intro`]);
  if (out) out += eol.repeat(1 + Math.floor(rnd() * 3));
  const n = 1 + Math.floor(rnd() * 9), base = out.includes("# T") ? 2 : 1;
  for (let i = 0; i < n; i++) {
    out += `${pick(["", "", " "])}${"#".repeat(Math.min(6, base + Math.floor(rnd() * 5)))} ${pick(["Costs", "Rooms", "قائمة", "予算", "**Bold** #tag", "[Link](https://a.b)", "🎉 Party", "Costs ##"])} ${i}`;
    const lines = Math.floor(rnd() * 4);
    for (let k = 0; k < lines; k++) out += eol + pick(["Words.", "- [ ] A to-do", "- [x] Done", "", "  ", "Trailing  ", `\`\`\`${eol}# not a heading${eol}\`\`\``, "| a | b |", "    indented"]);
    if (i < n - 1) out += eol.repeat(1 + Math.floor(rnd() * 4));
    else out += pick(["", eol, eol + eol, `${eol}  ${eol}`, "  ", `${eol}\`\`\`${eol}# never closed`]);
  }
  return out;
}

describe("reading", () => {
  it("the note's title and what is before the first part stay at the top; code is not cut", () => {
    const d = readParts("# Log\n\nIntro\n\n## One\n```\n# no\n```\n## Two\n");
    expect(d.lead.body).toBe("# Log\n\nIntro");
    expect(titles(d)).toEqual(["One", "Two"]);
    expect(titles(readParts("Words\n\n# Monday\n# Tuesday"))).toEqual(["Monday", "Tuesday"]);
    expect(canArrange("# One")).toBe(false); expect(canArrange("")).toBe(false); expect(canArrange("# One\n## Two")).toBe(true);
  });
  it("counts words and open to-dos with everything under a part", () => {
    const d = readParts(NOTE), rows = rowsOf(d.parts);
    expect(rows.map((r) => [r.depth, r.end, r.pos, r.size, r.open])).toEqual([[0, 3, 1, 3, 2], [1, 2, 1, 2, 1], [1, 3, 2, 2, 1], [0, 4, 2, 3, 0], [0, 5, 3, 3, 0]]);
    expect(rows[0]?.words).toBe((rows[1]?.words ?? 0) + (rows[2]?.words ?? 0) + 2);
    expect(d.parts[1]?.first).toBe("Chairs");
  });
  it("any note, taken apart and put together, is the same text", () => {
    const rnd = random(7);
    for (let n = 0; n < 1500; n++) { const t = anyNote(rnd); expect(text(readParts(t))).toBe(t); }
  });
});

describe("moving", () => {
  it("a part goes with everything under it, past the whole of its neighbour", () => {
    const d = readParts(NOTE), up = moveBy(d.parts, at(d, "Costs"), -1);
    expect(text({ ...d, parts: up?.parts ?? [] })).toBe("# Open studio\n\nWelcome.\n\n## Costs\n\nBread 140.\n\n## Plan\nSome words.\n\n### Rooms\n- [ ] Chairs\n\n### Light\n- [x] Lamps\n- [ ] Bulbs\n\n## Thanks\nEveryone.\n");
    const down = moveBy(d.parts, at(d, "Plan"), 1);
    expect(titles({ ...d, parts: down?.parts ?? [] })).toEqual(["Costs", "Plan", "Rooms", "Light", "Thanks"]);
    expect(moveBy(d.parts, 0, -1)).toBeNull();
    expect(placeWords(down?.parts ?? [], down?.at ?? 0)).toBe("after “Costs”");
  });
  it("a deeper part goes out of the one it is under into the next", () => {
    const d = readParts(NOTE), out = moveBy(d.parts, at(d, "Light"), 1);
    expect(titles({ ...d, parts: out?.parts ?? [] })).toEqual(["Plan", "Rooms", "Costs", "Light", "Thanks"]);
    expect(placeWords(out?.parts ?? [], out?.at ?? 0)).toBe("first under “Costs”");
  });
  it("up then down, and down then up, give back the exact text, over many notes, also when the note is read again between", () => {
    const rnd = random(11);
    let tried = 0;
    for (let n = 0; n < 1500; n++) {
      const t = anyNote(rnd), d = readParts(t), i = Math.floor(rnd() * d.parts.length);
      for (const by of [-1, 1] as const) {
        const there = moveBy(d.parts, i, by);
        if (!there) continue;
        tried++;
        const between = text({ ...d, parts: there.parts });
        expect(text({ ...d, parts: moveBy(there.parts, there.at, by === 1 ? -1 : 1)?.parts ?? [] })).toBe(t);
        if (t.includes("never closed")) continue;
        const again = readParts(between);
        // The first of several parts can be read as the note's title once it stands alone: then it is no part to move.
        if (again.parts.length !== d.parts.length) continue;
        expect(text({ ...again, parts: moveBy(again.parts, there.at, by === 1 ? -1 : 1)?.parts ?? [] })).toBe(t);
      }
    }
    expect(tried).toBeGreaterThan(1000);
  });
  it("any place, the long way or in one go, keeps every heading, every line and the end of the note", () => {
    const rnd = random(23);
    for (let n = 0; n < 1000; n++) {
      const t = anyNote(rnd), d = readParts(t), i = Math.floor(rnd() * d.parts.length), places = placesFor(d.parts, i), to = places[Math.floor(rnd() * places.length)] ?? i;
      const there = moveTo(d.parts, i, to);
      expect(there === null).toBe(to === i);
      if (!there) continue;
      const now = text({ ...d, parts: there.parts });
      if (!t.includes("never closed")) {
        expect(now.split("\n").map((l) => l.trimEnd()).sort()).toEqual(t.split("\n").map((l) => l.trimEnd()).sort());
        expect(/\s*$/.exec(now)?.[0].includes("\n")).toBe(/\s*$/.exec(t)?.[0].includes("\n"));
      }
      expect(headingsOf(now).map((h) => h.title).slice(-d.parts.length)).toEqual(there.parts.map((p) => p.title));
      expect(there.parts.slice(there.at, there.at + endOf(d.parts, i) - i).map((p) => p.id)).toEqual(d.parts.slice(i, endOf(d.parts, i)).map((p) => p.id));
      const [from, home] = [placesFor(there.parts, there.at), moveTo(there.parts, there.at, placesFor(there.parts, there.at)[places.indexOf(i)] ?? -1)];
      expect(from.length).toBe(places.length);
      expect(text({ ...d, parts: home?.parts ?? [] })).toBe(t);
    }
  });
  it("a code block that never ends does not swallow what comes after it now", () => {
    const d = readParts("# A\nx\n\n# B\n```\ncode"), up = moveBy(d.parts, 1, -1);
    expect(text({ ...d, parts: up?.parts ?? [] })).toBe("# B\n```\ncode\n```\n\n# A\nx");
  });
});

describe("levels", () => {
  it("in puts a part under the one before it with its own parts; out brings the same text back", () => {
    const d = readParts("# T\n\n## A\n## B\n### b\n## C\n"), inn = moveLevel(d.parts, 1, "in");
    expect(text({ ...d, parts: inn?.parts ?? [] })).toBe("# T\n\n## A\n### B\n#### b\n## C\n");
    expect(text({ ...d, parts: moveLevel(inn?.parts ?? [], 1, "out")?.parts ?? [] })).toBe("# T\n\n## A\n## B\n### b\n## C\n");
    expect(moveLevel(d.parts, 0, "in")).toBeNull(); expect(moveLevel(d.parts, 0, "out")).toBeNull();
  });
  it("out goes after what its parent still holds, so nothing else changes what it is under", () => {
    const d = readParts(NOTE), out = moveLevel(d.parts, at(d, "Rooms"), "out");
    expect(text({ ...d, parts: out?.parts ?? [] })).toContain("Some words.\n\n### Light\n- [x] Lamps\n- [ ] Bulbs\n\n## Rooms\n- [ ] Chairs\n\n## Costs");
    expect(out?.at).toBe(2);
  });
  it("goes no deeper than headings go", () => {
    expect(moveLevel(readParts("# A\n# B\n###### b").parts, 1, "in")).toBeNull();
  });
});

describe("a part as its own note", () => {
  it("is titled with the heading, its parts move up, its tags go along, and a line with a link stays", () => {
    const d = readParts("# Log #team\n\n## A\nx\n## Budget\nMoney #cost\n### Food\n- [ ] Bread\n\n## C\n"), w = write({ ...d, parts: takeOut(d.parts, 1) });
    expect(w.text).toBe("# Log #team\n\n## A\nx\n\n[[Budget]]\n\n## C\n");
    expect(w.notes).toMatchObject([{ name: "Budget", text: "# Budget\nMoney #cost\n## Food\n- [ ] Bread", open: 1 }]);
    expect(extractTags(w.notes[0]?.text ?? "")).toEqual(["cost"]);
    expect(text({ ...d, parts: keepHere(takeOut(d.parts, 1), 1) })).toBe(text(d));
  });
  it("the link finds the new note: a taken name gets a number, marks and links in a heading are not lost", () => {
    for (const head of ["Budget", "**Bold** plan", "[Contract](https://a.b/c) and [[Maya]]", "x".repeat(200), "[ ]", "C# | notes"]) {
      const d = readParts(`# A\n# ${head}\nwords\n`), w = write({ ...d, parts: takeOut(d.parts, 1) }, ["budget", "Budget (2)"]);
      const made = w.notes.map((n, i) => view({ id: `n${i}`, text: n.text, pinned: false, createdAt: 1, updatedAt: 1 }));
      expect(findNoteByTitle(made, extractWikiLinks(w.text)[0] ?? "")?.id).toBe("n0");
      expect(w.notes[0]?.text).toContain("words");
    }
    const d = readParts("# A\n# See [Contract](https://a.b/c)\nwords");
    expect(write({ ...d, parts: takeOut(d.parts, 1) }).notes[0]?.text).toBe("# See Contract\n\nSee [Contract](https://a.b/c)\n\nwords");
    expect(write({ ...readParts("# A\n# Budget"), parts: takeOut(readParts("# A\n# Budget").parts, 1) }, ["BUDGET"]).text).toBe("# A\n\n[[Budget (2)]]");
  });
  it("a heading too long for a title, or with signs a link cannot hold, is still in the note whole", () => {
    const long = `What we agreed with the harbour office about the ramp, the lights and who pays 🎉 ${"and more ".repeat(6)}at the end`;
    for (const head of [long, "Costs | 2026 [draft]", `${"x".repeat(71)}🎉 party`]) {
      const d = readParts(`# A\n## ${head}\nwords\n`), made = write({ ...d, parts: takeOut(d.parts, 0) }).notes[0];
      expect(made?.text).toContain(head);
      expect(made?.text).toContain("words");
      expect(made?.name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
  it("a part taken out of one that is then taken out itself leaves its link there", () => {
    const d = readParts(NOTE), w = write({ ...d, parts: takeOut(takeOut(d.parts, 1), 0) });
    expect(w.notes.map((n) => n.name)).toEqual(["Plan", "Rooms"]);
    expect(w.notes[0]?.text).toBe("# Plan\nSome words.\n\n[[Rooms]]\n\n## Light\n- [x] Lamps\n- [ ] Bulbs");
    expect(doneWords(d, d, w.notes)).toBe("Made “Plan” and “Rooms” their own notes, with links here.");
  });
  it("nothing goes under a part that left", () => {
    const d = readParts("# T\n## A\n### a\n## B\n## C\n### c\n"), parts = takeOut(d.parts, 2), i = parts.findIndex((p) => p.title === "a");
    const down = moveBy(parts, i, 1);
    expect(down?.parts.map((p) => p.title)).toEqual(["A", "B", "C", "a", "c"]);
    expect(moveLevel(parts, 3, "in")).toBeNull();
  });
});

describe("splitting and deleting", () => {
  it("every part of the top level becomes a note, and the note a list of links", () => {
    const d = readParts(NOTE), w = writeSplit(d);
    expect(topCount(d.parts)).toBe(3);
    expect(w.text).toBe("# Open studio\n\nWelcome.\n\n- [[Plan]]\n- [[Costs]]\n- [[Thanks]]\n");
    expect(w.notes.map((n) => n.name)).toEqual(["Plan", "Costs", "Thanks"]);
    expect(w.notes[0]?.text).toContain("## Rooms");
  });
  it("a note without words at its top gets a title that is not one of its parts", () => {
    expect(writeSplit(readParts("# Mon\r\na\r\n# Tue\r\nb\r\n# Wed\r\nc")).text).toBe("# Mon and 2 more\r\n\r\n- [[Mon]]\r\n- [[Tue]]\r\n- [[Wed]]");
    expect(writeSplit(readParts("# Mon\na\n# Tue")).text).toBe("# Mon and Tue\n\n- [[Mon]]\n- [[Tue]]");
  });
  it("no words are lost: each line is in one of the notes", () => {
    const rnd = random(31);
    for (let n = 0; n < 400; n++) {
      const t = anyNote(rnd), w = writeSplit(readParts(t)), all = [w.text, ...w.notes.map((x) => x.text)].join("\n");
      for (const line of t.split(/\r?\n/)) if (line.trim() && !/^\s?#/.test(line)) expect(all).toContain(line.trim());
    }
  });
  it("deleting takes what is under a part and leaves the end of the note as it was", () => {
    const d = readParts(NOTE);
    expect(text(drop(d, 0))).toBe("# Open studio\n\nWelcome.\n\n## Costs\n\nBread 140.\n\n## Thanks\nEveryone.\n");
    expect(text(drop(d, 4)).endsWith("Bread 140.\n")).toBe(true);
    expect(text(drop(readParts("# A"), 0))).toBe("# A");
    expect(text(drop({ lead: { body: "", gap: "" }, parts: readParts("# A\n# B").parts.slice(1), eol: "\n" }, 0))).toBe("");
    expect(partText(d, 0)).toBe("## Plan\nSome words.\n\n### Rooms\n- [ ] Chairs\n\n### Light\n- [x] Lamps\n- [ ] Bulbs");
  });
  it("5,000 parts stay quick", () => {
    const d = readParts(Array.from({ length: 5000 }, (_x, i) => `## Part ${i}\nwords\n`).join("\n")), began = performance.now();
    const there = moveTo(d.parts, 4999, 0);
    expect(there?.at).toBe(0);
    expect(titles({ ...d, parts: there?.parts ?? [] })[0]).toBe("Part 4999");
    expect(performance.now() - began).toBeLessThan(3000);
  });
});

describe("the change to the text", () => {
  it("is the smallest one, and never cuts a character in two", () => {
    for (const [a, b] of [["one two three", "one 2 three"], ["a🎉b", "a🎈b"], ["", "x"], ["x", ""], ["same", "same"], ["aa", "aaa"]] as const) {
      const c = changeOf(a, b);
      expect(a.slice(0, c.from) + c.insert + a.slice(c.to)).toBe(b);
      expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(c.insert)).toBe(false);
    }
  });
});

describe("folds", () => {
  it("a heading with something under it folds; the note's title and an empty one do not", () => {
    const folds = foldsOf(`${NOTE}\n## Empty\n\n## Thanks\nAgain`);
    expect(folds.map((f) => [f.key, f.line, f.end])).toEqual([["Plan", 4, 14], ["Rooms", 7, 10], ["Light", 10, 14], ["Costs", 14, 18], ["Thanks", 18, 21], ["Thanks#2", 23, 25]]);
    expect(holdsWords(NOTE, foldsOf(NOTE)[0] as never)).toContain("2 open to-dos");
  });
  it("knows which hide a line, and which hold the words looked for", () => {
    const folds = foldsOf(NOTE), closed = new Set(["Plan", "Light", "Costs"]);
    expect(hiding(folds, closed, 11).map((f) => f.key)).toEqual(["Plan", "Light"]);
    expect(hiding(folds, closed, 4)).toEqual([]);
    expect(holding(NOTE, folds, closed, ["BREAD"]).map((f) => f.key)).toEqual(["Costs"]);
    expect(holding(NOTE, folds, closed, [" "])).toEqual([]);
  });
  it("keeps the folds of a note, reads bad storage as none, and lets the oldest go", () => {
    expect(foldBook(null)).toEqual({}); expect(foldBook({ a: 1, b: { keys: [1, "x"] }, c: { keys: [] } })).toEqual({ b: { keys: ["x"], at: 0 } });
    let book = {}; for (let i = 0; i < 310; i++) book = withFolds(book, `n${i}`, ["x"], i);
    expect(Object.keys(book)).toHaveLength(300); expect(Object.keys(book)).not.toContain("n0");
    expect(Object.keys(withFolds(book, "n309", [], 400))).toHaveLength(299);
  });
});
