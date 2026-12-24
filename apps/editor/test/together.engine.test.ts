import { ChangeSet, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { arrived, between, bytesOf, caughtUp, copyAt, lean, onScreen, received, split, typed, unsent } from "../src/together/copy";
import { changeOf, HEAD, partId, partsOf, PLACES, placeId, readHead, STEP_BYTES } from "../src/together/model";
import { Person, random, Space, Time } from "./together.net";

const doc = (s: string) => Text.of(s.split("\n"));
const put = (t: Text, from: number, to: number, insert: string) => ChangeSet.of({ from, to, insert }, t.length);
const WORDS = ["a", "be", " ", "\n", "sea\n", "é", "日本", "😀", "x = 1;\n", "\n\n", "{}"];

/** One random edit: mostly typing, now and then something taken out or put in place of something. */
function scribble(p: Person, rnd: () => number): void {
  const len = p.doc.length, from = Math.floor(rnd() * (len + 1)), kind = rnd();
  const to = kind < 0.65 ? from : Math.min(len, from + Math.floor(rnd() * 12));
  const insert = kind > 0.85 ? "" : (WORDS[Math.floor(rnd() * WORDS.length)] ?? "");
  if (from !== to || insert) p.type(from, to, insert);
}
const same = (space: Space) => { const texts = space.people.map((p) => p.text); expect(new Set(texts).size, texts.join("\n---\n").slice(0, 600)).toBe(1); for (const p of space.people) expect(unsent(p.state)).toBeNull(); return texts[0] ?? ""; };

describe("one person's copy", () => {
  it("moves what is unsent over a teammate's step, and both end with the same text", () => {
    const base = doc("one two three");
    const mine = typed(copyAt(base, 0), put(base, 4, 7, "2"));
    const theirs = put(base, 0, 0, "zero ");
    const r = received(mine, theirs);
    expect(r.changes.apply(onScreen(mine)).eq(onScreen(r.copy))).toBe(true);
    expect(onScreen(r.copy).toString()).toBe("zero one 2 three");
    expect(r.copy.v).toBe(1);
    const sent = { ...r.copy, sent: r.copy.waiting, waiting: null };
    expect(arrived(sent)).toMatchObject({ v: 2, sent: null, waiting: null });
    expect(arrived(sent).base.toString()).toBe("zero one 2 three");
  });
  it("puts what arrived first before one's own in the same place", () => {
    const base = doc("ab"), mine = typed(copyAt(base, 0), put(base, 1, 1, "MINE"));
    expect(onScreen(received(mine, put(base, 1, 1, "first")).copy).toString()).toBe("afirstMINEb");
  });
  it("cuts a large change into steps that fit and do the same", () => {
    const rnd = random(5), base = doc("line\n".repeat(400));
    const big = Array.from({ length: 6_000 }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join("");
    let whole = ChangeSet.of([{ from: 3, to: 9, insert: doc("small") }, { from: 20, to: 900, insert: doc(`${"\u0001".repeat(9_000)}${big}`) }, { from: 1_500, to: 1_501 }, { from: 1_600, insert: doc(big) }], base.length);
    const goal = whole.apply(base).toString();
    let text = base, steps = 0;
    for (;;) {
      const [one, rest] = split(whole, STEP_BYTES);
      expect(bytesOf(one.toJSON())).toBeLessThan(STEP_BYTES + 1_000);
      // A half of a letter outside the first plane would not survive the way there.
      expect(JSON.stringify(one.toJSON())).not.toMatch(/\\ud[89a-f]/i);
      text = one.apply(text); steps++;
      if (!rest) break;
      whole = rest;
    }
    expect(steps).toBeGreaterThan(4);
    expect(text.toString()).toBe(goal);
  });
  it("finds only the lines that differ between two texts", () => {
    const rnd = random(9);
    for (let i = 0; i < 300; i++) {
      const lines = Array.from({ length: Math.floor(rnd() * 8) }, () => ["", "a", "bb", "c c"][Math.floor(rnd() * 4)] ?? "");
      const next = lines.flatMap((l) => (rnd() < 0.2 ? [] : rnd() < 0.2 ? [l, "new"] : rnd() < 0.1 ? [`${l}!`] : [l]));
      const a = Text.of(lines.length ? lines : [""]), b = Text.of(next.length ? next : [""]);
      expect(between(a, b).apply(a).eq(b)).toBe(true);
    }
    const a = doc(Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n")), b = doc(a.toString().replace("line 40\n", "line forty\n").replace("line 400\n", ""));
    const all = ChangeSet.of({ from: 0, to: a.length, insert: b }, a.length);
    expect(bytesOf(lean(all, a, b).toJSON())).toBeLessThan(100);
    expect(lean(all, a, b).apply(a).eq(b)).toBe(true);
  });
  it("never sends half of an emoji where one takes the place of another", () => {
    const half = /\\ud[89a-f]/i;
    for (const [from, to] of [["a 😀 b", "a 😃 b"], ["😀😀", "😃😀"], ["😀😀", "😀😃😄"], ["😀\nx\n😀", "😃\ny\n🙃"], ["𝑥", "🎉"], ["\u{1f600}", "\u{1fa00}"]] as const) {
      const a = doc(from), b = doc(to), step = between(a, b);
      expect(JSON.stringify(step.toJSON()), `${from} to ${to}`).not.toMatch(half);
      expect(step.apply(a).eq(b)).toBe(true);
      expect(changeOf(step.toJSON(), a)?.apply(a).eq(b)).toBe(true);
    }
    // The browser tells of the same edit as a change of the second half.
    const a = doc("one 😀 two"), b = doc("one 😃 two"), step = lean(put(a, 5, 6, "😃".slice(1)), a, b);
    expect(step.toJSON()).toEqual([4, [2, "😃"], 4]);
    // An ordinary edit is left as it is.
    const plain = put(a, 6, 6, "!");
    expect(lean(plain, a, plain.apply(a))).toBe(plain);
  });
  it("puts words aside only when their place changed too", () => {
    const base = doc("one\ntwo\nthree\n"), mine = typed(copyAt(base, 3), put(base, 7, 7, " and a half"));
    const far = caughtUp(mine, doc("zero\none\ntwo\nthree\n"), 900, false);
    expect(far.aside).toBeNull();
    expect(onScreen(far.copy).toString()).toBe("zero\none\ntwo and a half\nthree\n");
    expect(far.changes.apply(onScreen(mine)).eq(onScreen(far.copy))).toBe(true);
    const near = caughtUp(typed(copyAt(base, 3), put(base, 5, 6, "WWW")), doc("one\n2\nthree\n"), 900, false);
    expect(near.aside).toBe("WWW");
    expect(onScreen(near.copy).toString()).toBe("one\n2\nthree\n");
    expect(near.copy.waiting).toBeNull();
  });
  it("does not add a step twice that the new text has already", () => {
    const base = doc("one"), c = { ...typed(copyAt(base, 3), put(base, 3, 3, "!")), };
    const onWay = { ...c, sent: c.waiting, waiting: null };
    expect(onScreen(caughtUp(onWay, doc("one!\nmore"), 900, true).copy).toString()).toBe("one!\nmore");
  });
});

describe("what a step may be", () => {
  const base = doc("hello\nworld");
  it.each([["nothing", undefined], ["words", "x"], ["another length", [3]], ["a line break in a line", [[0, "a\nb"], 11]], ["a carriage return", [[0, "a\rb"], 11]], ["figures below zero", [-1, 12]], ["things for lines", [[0, {}], 11]], ["a very long text", [[0, "x".repeat(1_000_001)], 11]]])("refuses %s", (_what, d) => { expect(changeOf(d, base)).toBeNull(); });
  it("takes an ordinary one", () => { expect(changeOf([5, [0, "", "x"], 6], base)?.apply(base).toString()).toBe("hello\nx\nworld"); });
  it("cuts a text into parts and back", () => {
    const text = "😀日\n\"quoted\"\\".repeat(20_000), parts = partsOf(text);
    expect(parts?.join("")).toBe(text);
    for (const p of parts ?? []) expect(JSON.stringify(p)).not.toMatch(/\\ud[89a-f]/i);
    expect(partsOf("")).toEqual([""]);
    expect(partsOf("\n".repeat(900_000))).toBeNull();
  });
});

describe("several people in one text", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])("ends with one text whatever the order, the delays and the lost answers (seed %i)", async (seed) => {
    const rnd = random(seed), time = new Time(), space = new Space(time, rnd, { delay: 20 + seed * 25, lost: 0.12 });
    space.start("const a = 1;\nif (a) {\n  go(a);\n}\n");
    for (const n of ["asha", "ben", "vic"]) new Person(space, n);
    for (let i = 0; i < 260; i++) {
      const p = space.people[Math.floor(rnd() * space.people.length)] as Person, what = rnd();
      if (what < 0.03 && p.line) { p.drop(); time.after(500 + rnd() * 4_000, () => p.back()); }
      else if (what < 0.06) { p.composing = true; time.after(rnd() * 900, () => { p.composing = false; p.engine.wake(); }); }
      else scribble(p, rnd);
      await time.pass(rnd() * 160);
    }
    await time.pass(120_000);
    same(space);
    // Somebody who comes now has the same.
    const late = new Person(space, "late");
    await time.pass(2_000);
    expect(late.text).toBe(space.people[0]?.text);
  });

  it("keeps the space small over a long time, and who comes late reads the last snapshot", async () => {
    const rnd = random(77), time = new Time(), space = new Space(time, rnd, { delay: 12, lost: 0.03 });
    space.start("start\n");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    for (let i = 0; i < 1_100; i++) { scribble(rnd() < 0.5 ? asha : ben, rnd); await time.pass(230); if (space.rows.size > PLACES + 70) throw new Error("too many entries"); }
    await time.pass(20_000);
    same(space);
    const head = readHead(space.rows.get(HEAD)?.value);
    expect(asha.state.v).toBeGreaterThan(PLACES + 200);
    expect(head?.v).toBeGreaterThan(asha.state.v - 260);
    const late = new Person(space, "late");
    expect(late.state.v).toBe(asha.state.v); // the snapshot, and the steps since
    await time.pass(1_000);
    expect(late.text).toBe(asha.text);
    late.type(0, 0, "late here\n");
    await time.pass(3_000);
    same(space);
  }, 20_000);

  it("goes on when the one who was writing the snapshot is gone", async () => {
    const rnd = random(21), time = new Time(), space = new Space(time, rnd, { delay: 10 });
    space.start("start\n");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    for (let round = 0; round < 3; round++) {
      const head = readHead(space.rows.get(HEAD)?.value);
      space.put(HEAD, { ...head, claim: { v: asha.state.v + [0, 390, 100_000][round], c: "gone0000" } }, null);
      for (let i = 0; i < PLACES + 20; i++) { (i % 2 ? asha : ben).type(0, 0, "x"); await time.pass(240); }
      await time.pass(40_000);
      expect(same(space)).toMatch(new RegExp(`^x{${(round + 1) * (PLACES + 20)}}start\n$`));
      expect(readHead(space.rows.get(HEAD)?.value)?.claim).toBeUndefined();
    }
  }, 20_000);

  it("brings back who was away for longer than the steps are kept, with what they typed", async () => {
    const rnd = random(3), time = new Time(), space = new Space(time, rnd, { delay: 8 });
    space.start("top\nmiddle\nend\n");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    ben.drop();
    ben.type(3, 3, " from Ben");
    for (let i = 0; i < PLACES + 60; i++) { asha.type(asha.doc.length, asha.doc.length, `${i}\n`); await time.pass(260); }
    expect(ben.text).toBe("top from Ben\nmiddle\nend\n");
    ben.back();
    await time.pass(5_000);
    expect(same(space)).toMatch(/^top from Ben\nmiddle\nend\n0\n1\n/);
    expect(ben.engine.aside).toBeNull();
    // Away again; this time the line he types in is changed by her too.
    ben.drop();
    ben.type(4, 10, "MIDDLE of Ben");
    asha.type(17, 17, "xx");
    for (let i = 0; i < PLACES + 60; i++) { asha.type(asha.doc.length, asha.doc.length, "."); await time.pass(260); }
    const text = ben.text;
    ben.back();
    await time.pass(5_000);
    same(space);
    expect(text).not.toBe(ben.text);
  }, 20_000);

  it("knows a step whose answer was lost, also when a snapshot has swallowed it", async () => {
    const time = new Time(), space = new Space(time, () => 0.5, { delay: 10 });
    space.start("a\n");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    ben.type(0, 0, "Ben ");
    await time.pass(206); // written, and he is gone before he hears of it
    expect(space.writes.at(-1)).toBe(placeId(0));
    ben.drop();
    for (let i = 0; i < PLACES + 60; i++) { asha.type(asha.doc.length, asha.doc.length, "."); await time.pass(260); }
    ben.back();
    await time.pass(3_000);
    expect(same(space).match(/Ben /g)).toHaveLength(1);
  }, 20_000);

  it("sends a large paste in several steps, and empties them once a snapshot has them", async () => {
    const time = new Time(), space = new Space(time, () => 0.3, { delay: 10 });
    space.start("");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    const paste = "some line of code();\n".repeat(9_000);
    for (let i = 0; i < 9; i++) {
      asha.type(0, asha.doc.length, paste);
      ben.type(ben.doc.length, ben.doc.length, "!");
      await time.pass(15_000);
      expect(space.bytes()).toBeLessThan(3_500_000);
    }
    expect(same(space).length).toBeGreaterThan(paste.length);
  }, 20_000);

  it("does nothing while letters are composed, then takes everything", async () => {
    const time = new Time(), space = new Space(time);
    space.start("ab");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    asha.composing = true;
    asha.type(1, 1, "に");
    ben.type(0, 0, "Ben ");
    await time.pass(2_000);
    expect(asha.text).toBe("aにb");
    asha.composing = false; asha.engine.wake();
    await time.pass(1_000);
    expect(same(space)).toBe("Ben aにb");
  });

  it("leaves out a step that fits nothing, everybody alike, and writes over what is no step", async () => {
    const time = new Time(), space = new Space(time);
    space.start("safe\n");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    space.put(placeId(0), { t: "step", n: 0, c: "hostile0", i: 1, d: [[99, "<img>"]] }, null);
    space.put(placeId(1), { t: "step", n: 1, c: "asha0000", i: 1, d: "no" }, null);
    space.put(placeId(2), "nonsense", null);
    asha.type(0, 0, "A");
    await time.pass(3_000);
    expect(same(space)).toBe("Asafe\n");
    space.put(placeId(asha.state.v), { t: "step", n: 9_999, c: "hostile0", i: 1, d: [6] }, null);
    ben.type(0, 0, "B");
    await time.pass(30_000);
    expect(same(space)).toBe("BAsafe\n");
    space.put(partId(1, 0), { t: "part", v: 50_000, x: "wrong" }, null);
    space.put(HEAD, { t: "head", v: 90_000, bank: 1, n: 1, len: 5, seen: {} }, null);
    await time.pass(3_000);
    expect(asha.text).toBe("BAsafe\n"); // a text that does not fit its own head is not taken
  });

  it("says when it is over, and keeps the text and what was typed", async () => {
    const time = new Time(), space = new Space(time);
    space.start("bye");
    const [, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    ben.type(3, 3, "!");
    space.empty();
    await time.pass(1_000);
    expect(ben.engine.ended).toBe(true);
    expect(ben.text).toBe("bye!");
    expect(space.rows.size).toBe(0);
  });

  it("stops saying that typing is refused once it goes through", async () => {
    const time = new Time(), space = new Space(time);
    space.start("one two");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")], write = asha.write;
    asha.write = async () => "refused";
    asha.type(0, 0, "zero ");
    await time.pass(60_000);
    expect(asha.engine.problem).toBe("refused");
    asha.write = write;
    await time.pass(10_000);
    expect(ben.text).toBe("zero one two");
    expect(asha.engine.problem).toBeNull();
  });

  it("follows a caret through the steps since", async () => {
    const time = new Time(), space = new Space(time);
    space.start("one two");
    const [asha, ben] = [new Person(space, "asha"), new Person(space, "ben")];
    ben.type(4, 4, "and ");
    await time.pass(1_000);
    expect(asha.engine.placeNow(4, 0, ben.engine.me)).toBe(8);
    expect(asha.engine.placeNow(4, 0, "someone0")).toBe(4);
    expect(asha.engine.placeNow(7, 0, "someone0")).toBe(11);
    expect(asha.engine.placeNow(1, 99, "someone0")).toBeNull();
    expect(asha.engine.placeNow(9_999, 1, "someone0")).toBe(11);
  });
});
