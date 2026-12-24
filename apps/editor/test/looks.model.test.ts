import { describe, expect, it } from "vitest";
import { collapse, diffLines } from "../src/diff";
import * as m from "../src/looks/model";

const ADA = { id: "u-ada", name: "Ada Park" }, SAM = { id: "u-sam", name: "Sam Reyes" }, LEE = { id: "u-lee", name: "Lee Wood" };
const ID = "c0000000001", DAY = 86_400_000, NOW = 1_800_000_000_000;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const rowsFor = (change: (l: string[]) => void, n = 40) => { const was = lines(n), now = [...was]; change(now); return collapse(diffLines(was.join("\n"), now.join("\n"))); };
const two = rowsFor((l) => { l[4] = "line five"; l.splice(29, 1, "new a", "new b"); });
const change = (over: Partial<m.ChangeValue> = {}): m.ChangeValue => ({ t: "change", v: 1, path: "src/cart.js", n: 1, words: "", to: [], parts: m.partsOf(two), from: "commit", by: SAM, at: NOW, shared: NOW, ...over });
const entry = (id: string, value: unknown, by: string, over: object = {}) => ({ id, value, by, at: NOW, seq: 1, ...over });
const answer = (who: typeof ADA, says: m.Says, c = change(), over: Partial<m.AnswerValue> = {}) => entry(m.answerKey(ID, who.id), { t: "answer", v: 1, n: c.n, of: m.hashOf(c.parts), says, line: "", by: who, at: NOW, ...over }, who.id);
const read = (entries: ReturnType<typeof entry>[], me = ADA.id) => m.changesOf(entries, me);

describe("the lines that are shared", () => {
  it("are the changed parts with three lines around, and read back as Diff drew them", () => {
    const parts = m.partsOf(two);
    expect(parts.map((p) => [p.a, p.b, p.text.split("\n").length])).toEqual([[2, 2, 8], [27, 27, 9]]);
    const back = m.rowsOf(parts), had = two.at(-1)?.kind === "gap" ? two.slice(0, -1) : two;
    expect(back).toEqual(had);
  });
  it("keep what was left out when the file is read again, and leave out what was not there before", () => {
    const [first, second] = m.partsOf(two) as [m.Part, m.Part], had: m.Choice = { ...m.choiceFor([first, second], null), out: new Set([1]) }, moved = { ...second, a: second.a + 3, b: second.b + 3 };
    const outOf = (parts: m.Part[], from = had) => { const c = m.choiceFor(parts, from); return [[...c.out], c.other]; };
    expect(outOf([first, second], null as never)).toEqual([[], false]);
    // Further down, or with another before it: still the one that was left out.
    expect(outOf([first, moved])).toEqual([[1], false]);
    expect(outOf([second])).toEqual([[0], false]);
    expect(outOf([{ a: 1, b: 1, text: "+new" }, first, moved])).toEqual([[0, 2], true]);
    // Its own words changed: nobody has seen those.
    expect(outOf([first, { ...second, text: `${second.text}\n+more` }])).toEqual([[1], true]);
    // Two that read the same: by their order, and all out once it cannot be told which one was left out.
    const twin = { a: 60, b: 60, text: first.text }, twins: m.Choice = { ...m.choiceFor([first, twin], null), out: new Set([1]) };
    expect(outOf([first, twin], twins)).toEqual([[1], false]);
    expect(outOf([twin], twins)).toEqual([[0], true]);
    expect(outOf([twin], m.choiceFor([first, twin], null))).toEqual([[], false]);
    expect(outOf([first, twin], m.choiceFor([first], null))).toEqual([[0, 1], true]);
  });
  it("start the next version without what the last one left out", () => {
    const [first, second] = m.partsOf(two) as [m.Part, m.Part], was = { parts: [first], left: 1 }, more = { a: 90, b: 90, text: "+new" };
    const outOf = (parts: m.Part[], left: string[] | null, from = was) => { const c = m.nextChoice(parts, from, left); return c && [[...c.out], c.other]; };
    // Nothing was left out, or there is no version yet: nothing to go by.
    expect(outOf([first, second], null, { parts: [first, second], left: 0 })).toBeNull();
    expect(m.nextChoice([first], null, null)).toBeNull();
    // Known here: that one stays out, and what is new since is chosen.
    expect(outOf([first, second, more], [second.text])).toEqual([[1], false]);
    // Its words changed, or it was shared from another computer: only what was in the last version is chosen.
    expect(outOf([first, { ...second, text: `${second.text}\n+more` }], [second.text])).toEqual([[1], true]);
    expect(outOf([first, second, more], null)).toEqual([[1, 2], true]);
    // One of two that read the same: which one cannot be told.
    expect(outOf([first, { ...first, a: 60, b: 60 }], [first.text])).toEqual([[0, 1], true]);
  });
  it("say whether the saved file still has the lines from before", () => {
    const was = lines(20).join("\n"), parts = (now: string, from = was) => m.partsOf(collapse(diffLines(from, now))), changed = was.replace("line 9\n", "nine\n");
    expect(m.standsOn(parts(changed), was)).toBe(true);
    expect(m.standsOn(parts(changed), changed)).toBe(false);
    // Lines that were only added at the end leave the ones above as they were.
    expect(m.standsOn(parts(`${was}\nmore`), was)).toBe(true);
    expect(m.standsOn(parts(`${was}\nmore`), `${was}\nmore`)).toBe(false);
    expect([m.standsOn(parts("a\nb", ""), ""), m.standsOn(parts("a\nb", ""), "a\nb")]).toEqual([true, false]);
  });
  it("say where they are, how many they are, and whether one looks like a key", () => {
    const [first, second] = m.partsOf(two).map(m.aboutPart);
    expect(first).toEqual({ where: "Line 5", first: "line 5", added: 1, removed: 1, secret: false });
    expect(second).toMatchObject({ where: "Lines 30–31", added: 2, removed: 1 });
    expect(m.sharedWords(m.partsOf(two))).toBe("5 changed lines, with up to three lines around each");
    const key = m.partsOf(rowsFor((l) => { l[8] = "password = hunter2hunter2"; }));
    expect(key.map(m.aboutPart)[0]?.secret).toBe(true);
    // One that stands beside the change is shared too.
    expect(m.partsOf(collapse(diffLines("api_key = abcdef123456\none", "api_key = abcdef123456\ntwo"))).map(m.aboutPart)[0]?.secret).toBe(true);
  });
  it("work for a new file, an emptied one, a deletion at the top, and nothing", () => {
    for (const [a, b] of [["", "one\ntwo"], ["one\ntwo", ""], ["gone\nkeep", "keep"], ["a\nb", "a\nb\nc"]] as const) {
      const rows = collapse(diffLines(a, b)), parts = m.partsOf(rows);
      expect(m.rowsOf(parts)).toEqual(rows);
      expect(m.problemWith(m.changeKey(ID), change({ parts }))).toBeNull();
    }
    expect(m.partsOf([])).toEqual([]);
    expect(m.partsOf(collapse(diffLines("same", "same")))).toEqual([]);
  });
  it("begin a new part where the numbers jump without a gap, as in a patch", () => {
    const parts = m.partsOf([{ kind: "add", b: 3, text: "x" }, { kind: "ctx", a: 90, b: 91, text: "y" }, { kind: "del", a: 91, text: "z" }]);
    expect(parts).toEqual([{ a: 1, b: 3, text: "+x" }, { a: 90, b: 91, text: " y\n-z" }]);
  });
  it("are refused when they are too many, with words that say what to do", () => {
    const big = change({ parts: m.partsOf(collapse(diffLines("", Array.from({ length: 3000 }, (_, i) => `a line of some length, number ${i}`).join("\n")))) });
    expect(m.tooMuch(big, true)).toMatch(/^This is \d+ KB, and 60 KB can be shared at once\. Choose fewer changed parts\.$/);
    expect(m.tooMuch(big, false)).toContain("Share a smaller change.");
    expect(m.tooMuch(change(), true)).toBeNull();
    expect(m.tooMuch(change({ parts: m.partsOf(collapse(diffLines("", Array.from({ length: 8100 }, () => "x").join("\n")))) }), true)).toContain("too many lines");
  });
});

describe("what a teammate wrote is checked", () => {
  const ok = (v: unknown, id = m.changeKey(ID)) => m.problemWith(id, v) === null;
  it("takes a change, with a field it does not know, and refuses what is not one", () => {
    expect(ok({ ...change(), later: true })).toBe(true);
    for (const bad of [null, "x", { ...change(), v: 2 }, change({ path: "../x" }), change({ path: ".env" }), change({ path: "/etc/passwd" }), change({ parts: [] }), change({ n: 0 }), change({ n: 1.5 }), change({ words: "x".repeat(1_001) }),
      change({ parts: [{ a: 1, b: 1, text: "no sign" }] }), change({ parts: [{ a: 1, b: 1, text: "+a\r+b" }] }), change({ parts: [{ a: 1, b: 1, text: "+a\nb" }] }), change({ parts: [{ a: 5, b: 5, text: " a\n-b" }, { a: 5, b: 9, text: "-b" }] }),
      change({ to: [{ id: "", name: "x" }] }), change({ by: { id: "u", name: 3 as unknown as string } }), change({ shared: Number.NaN })]) expect(ok(bad), JSON.stringify(bad)?.slice(0, 80)).toBe(false);
    expect(ok(change(), "c.short")).toBe(false);
    expect(ok(change(), `${m.changeKey(ID)}.more`)).toBe(false);
    expect(ok(change({ parts: [], closed: NOW }))).toBe(true);
  });
  it("does not hold up on a very long hostile value", () => {
    const at = performance.now();
    m.problemWith(m.changeKey(ID), change({ parts: [{ a: 1, b: 1, text: `+${"\n+".repeat(30_000)}` }] }));
    expect(performance.now() - at).toBeLessThan(500);
  });
  it("counts an entry only when its writer is the person it names", () => {
    expect(read([entry(m.changeKey(ID), change(), LEE.id)])).toEqual([]);
    const c = entry(m.changeKey(ID), change(), SAM.id);
    expect(read([c, { ...answer(ADA, "good"), by: LEE.id }])[0]?.answers).toEqual([]);
    expect(m.problemWith(m.answerKey(ID, LEE.id), answer(ADA, "good").value)).toBe("not an answer");
    // Nobody answers their own question.
    expect(read([c, answer(SAM, "good")])[0]?.answers).toEqual([]);
  });
  it("shows letters that hide or turn the text around by their number", () => {
    expect(m.visible("if (a) {\u202e } // ok\u200b\tx")).toBe("if (a) {⟨U+202E⟩ } // ok⟨U+200B⟩\tx");
  });
});

describe("who has looked", () => {
  const one = entry(m.changeKey(ID), change({ to: [ADA] }), SAM.id);
  it("waits for those who were named, or for everyone when nobody was", () => {
    const [named] = read([one]), [all] = read([entry(m.changeKey(ID), change(), SAM.id)]);
    if (!named || !all) throw new Error("no change");
    expect([m.waits(named, ADA.id), m.waits(named, LEE.id), m.waits(named, SAM.id)]).toEqual([true, false, false]);
    expect([m.waits(all, ADA.id), m.waits(all, LEE.id), m.waits(all, SAM.id)]).toEqual([true, true, false]);
    expect(m.answerWords(named)).toBe("Nobody has looked yet");
  });
  it("counts an answer for the version it is about, and never for other lines under the same number", () => {
    const [c] = read([one, answer(ADA, "good"), answer(LEE, "changes", change(), { line: "Round  it\nup" })]);
    expect(c && m.answerWords(c)).toBe("Needs changes: Lee Wood. Looks good: you");
    expect(c?.answers.find((x) => x.by.id === LEE.id)?.line).toBe("Round it up");
    const v2 = change({ to: [ADA], n: 2, parts: m.partsOf(rowsFor((l) => { l[4] = "line 5 again"; })) });
    const [next] = read([entry(m.changeKey(ID), v2, SAM.id), answer(ADA, "good")]);
    expect(next?.answers[0]).toMatchObject({ n: 1, now: false });
    expect(next && m.waits(next, ADA.id)).toBe(true);
    expect(next && m.answerWords(next)).toBe("Nobody has looked at version 2 yet");
    const [swapped] = read([entry(m.changeKey(ID), { ...v2, n: 1 }, SAM.id), answer(ADA, "good")]);
    expect(swapped?.answers[0]?.now).toBe(false);
  });
  it("puts what waits for me first and what is closed last", () => {
    const at = (id: string, over: Partial<m.ChangeValue>, by = SAM) => entry(m.changeKey(id), change({ by, ...over }), by.id);
    const list = read([at("closed00001", { closed: NOW, parts: [] }), at("mine0000001", {}, ADA), at("everyone001", {}), at("forlee00001", { to: [LEE] }), at("forme000001", { to: [ADA] })]);
    expect(list.map((c) => c.id)).toEqual(["forme000001", "everyone001", "forlee00001", "mine0000001", "closed00001"]);
  });
  it("keeps a comment with its line, and apart when that line is gone", () => {
    const c = change(), note = (over: Partial<m.NoteValue>, id = "n0000000001") => entry(m.noteKey(ID, id), { t: "note", v: 1, n: 1, of: m.hashOf(c.parts), side: "b", line: 5, quote: "line five", text: "Why?", by: ADA, at: NOW, ...over }, ADA.id);
    const [x] = read([one, note({}), note({ line: 900 }, "n0000000002"), note({ side: "a", line: 5 }, "n0000000003"), note({ n: 9 }, "n0000000004")]), rows = m.rowsOf(c.parts);
    expect(x?.notes.map((n) => m.placed(n, rows))).toEqual([true, false, true, false]);
  });
  it("says what is new to a screen reader, and nothing about what this person did", () => {
    const was = read([one], ADA.id);
    expect(m.newsOf([], was, ADA.id)).toBe("Sam Reyes asks you to look at a change to cart.js");
    expect(m.newsOf(was, read([entry(m.changeKey(ID), change({ to: [ADA], n: 2 }), SAM.id)]), ADA.id)).toBe("Sam Reyes shared version 2 of cart.js");
    expect(m.newsOf(was, read([one, answer(ADA, "good")]), ADA.id)).toBe("");
    expect(m.newsOf(read([one], SAM.id), read([one, answer(ADA, "changes")], SAM.id), SAM.id)).toBe("Ada Park says cart.js needs changes");
  });
});

it("takes out what was closed over a month ago and what belongs to nothing", () => {
  const old = NOW - 40 * DAY;
  const entries = [entry(m.changeKey(ID), change({ closed: old, parts: [] }), SAM.id, { at: old }), answer(ADA, "good"), entry(m.changeKey("fresh000001"), change({ closed: NOW, parts: [] }), SAM.id), entry(m.changeKey("open0000001"), change({ shared: old }), SAM.id, { at: old }), entry(m.noteKey("gone0000001", "n0000000001"), {}, ADA.id, { at: old })];
  expect(m.outdated(entries, NOW)).toEqual([m.changeKey(ID), m.answerKey(ID, ADA.id), m.noteKey("gone0000001", "n0000000001")]);
});
it("knows a link to a change from any other", () => {
  expect(m.linkedChange(m.linkKey(ID))).toBe(ID);
  for (const k of ["comment:c0000000001", "change:", "change:../x", "src/cart.js"]) expect(m.linkedChange(k)).toBeNull();
});
