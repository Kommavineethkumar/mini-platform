// Warm-ups (Labs): the warm-up and answer entries, what counts, the cloud and the result card's words.
import { describe, expect, it } from "vitest";
import { validEntry } from "../src/model";
import {
  answerId, answerProblem, answersOf, cloudOf, deal, dealProblem, endOf, finishedWarm, GAMES, landedWarm, leanOf, newWarmup, nextDeal, penOf, penTurns, promptsFor, resultBody, resultCard,
  resultCardId, resultText, sprintGoal, sprintOf, tallyOf, TURN_MS, warmKey, warmOn, warmupLab, warmupOf, warmupProblem, WARMUP_ID, withMe, withMeText,
  type WarmAnswer, type Warmup,
} from "../src/warmup";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const KEY = "abc123xyz0";
const pair: Warmup = { t: "warmup", key: KEY, game: "pair", ask: "Coffee or tea?", options: ["Coffee", "Tea"], starts: 1000, ends: 31_000, by: me, at: 1000 };
const word: Warmup = { t: "warmup", key: KEY, game: "word", ask: "One word for your week", starts: 1000, ends: 61_000, by: me, at: 1000 };
const pick = (by: { id: string; name: string }, n: number, at = 2000): { id: string; value: WarmAnswer } => ({ id: answerId(KEY, by.id), value: { t: "warm", key: KEY, pick: n, by, at } });
const say = (by: { id: string; name: string }, w: string, at = 2000): { id: string; value: WarmAnswer } => ({ id: answerId(KEY, by.id), value: { t: "warm", key: KEY, word: w, by, at } });

describe("warm-up entries", () => {
  it("is off unless the switch is on", () => {
    expect(warmupLab({})).toBe(false);
    expect(warmupLab({ labsWarmups: true })).toBe(true);
    expect(warmupLab(null)).toBe(false);
  });

  it("keeps a warm-up only under its own place, and an answer only under its warm-up's key and its person", () => {
    expect(validEntry(WARMUP_ID, pair)).toBeNull();
    expect(validEntry("c1", pair)).not.toBeNull();
    expect(validEntry(WARMUP_ID, { t: "card", text: "x", lane: "ideas", by: me, at: 1 })).not.toBeNull();
    const a = pick(ben, 0);
    expect(validEntry(a.id, a.value)).toBeNull();
    expect(validEntry(answerId(KEY, "me"), a.value)).not.toBeNull();
    expect(validEntry(answerId("zzzzzz", "ben"), a.value)).not.toBeNull();
  });

  it("refuses a warm-up that is malformed", () => {
    expect(warmupProblem({ ...pair, extra: 1 })).not.toBeNull();
    expect(warmupProblem({ ...pair, options: ["Coffee"] })).toBe("Give 2 answers to pick from.");
    expect(warmupProblem({ ...pair, options: ["Coffee", " coffee "] })).toBe("Give each answer different words.");
    expect(warmupProblem({ ...word, options: [] })).not.toBeNull();
    expect(warmupProblem({ ...pair, ends: pair.starts })).not.toBeNull();
    expect(warmupProblem({ ...pair, ends: pair.starts + 16 * 60_000 })).not.toBeNull();
    expect(warmupProblem({ ...pair, ask: "  " })).not.toBeNull();
    expect(warmupProblem({ ...pair, key: "UPPER1" })).not.toBeNull();
    expect(warmupProblem({ ...pair, landed: false })).not.toBeNull();
    expect(warmupProblem(landedWarm(pair, 40_000) as unknown as Record<string, unknown>)).toBeNull();
  });

  it("takes a pick or a word, never both or neither", () => {
    expect(answerProblem({ t: "warm", key: KEY, pick: 1, by: me, at: 1 })).toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, word: "calm", by: me, at: 1 })).toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, pick: 0, word: "x", by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, pick: 9, by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, word: "two\nlines", by: me, at: 1 })).not.toBeNull();
  });
});

describe("counting", () => {
  it("reads the session's warm-up and is on only between its start and end", () => {
    expect(warmupOf([{ id: WARMUP_ID, value: pair }])).toEqual(pair);
    expect(warmupOf([])).toBeNull();
    expect(warmOn(pair, 999)).toBe(false);
    expect(warmOn(pair, 1000)).toBe(true);
    expect(warmOn(pair, 31_000)).toBe(false);
  });

  it("counts one answer per person, and nothing from another warm-up, someone else's place, or too late", () => {
    const stray = { id: answerId("other1", "asha"), value: { t: "warm", key: "other1", pick: 0, by: asha, at: 2000 } as WarmAnswer };
    const forged = { id: answerId(KEY, "ben"), value: { t: "warm", key: KEY, pick: 0, by: asha, at: 2000 } as WarmAnswer };
    const late = pick(asha, 0, 31_000 + 4000);
    const list = [pick(me, 0, 3000), pick(ben, 1, 2000), stray, forged, late];
    const got = answersOf(list, pair);
    expect(got.map((a) => a.by.id)).toEqual(["ben", "me"]);
    const t = tallyOf(pair, got);
    expect(t.counts).toEqual([1, 1]);
    expect(t.who).toEqual([["Rico"], ["Ben"]]);
    expect(leanOf(t)).toBe(0.5);
    expect(leanOf(tallyOf(pair, answersOf([pick(ben, 1)], pair)))).toBe(1);
    expect(leanOf(tallyOf(pair, []))).toBe(0.5);
  });

  it("gathers words into a cloud, the same word however it was typed", () => {
    const got = answersOf([say(me, "Calm", 2000), say(ben, " calm ", 3000), say(asha, "Busy", 2500)], word);
    expect(cloudOf(got)).toEqual([
      { word: "Calm", n: 2, who: ["Rico", "Ben"], at: 2000 },
      { word: "Busy", n: 1, who: ["Asha"], at: 2500 },
    ]);
    expect(withMe(got, "me")).toEqual(["Ben"]);
    expect(withMeText(word, got.find((a) => a.by.id === "asha"), [])).toBe('Nobody else has said "Busy" yet.');
  });

  it("says who picked the same as you", () => {
    const got = answersOf([pick(me, 0), pick(ben, 0, 2100), pick(asha, 1)], pair);
    expect(withMeText(pair, got.find((a) => a.by.id === "me"), withMe(got, "me"))).toBe("You and Ben picked Coffee.");
    expect(withMeText(pair, undefined, [])).toBe("");
  });
});

describe("the result", () => {
  it("puts the result in one line, the most picked first", () => {
    const got = answersOf([pick(me, 1), pick(ben, 1, 2100), pick(asha, 0)], pair);
    expect(resultText(pair, got)).toBe("Warm-up · Coffee or tea? Tea 2, Coffee 1");
    expect(resultText(pair, [])).toBe("Warm-up · Coffee or tea? Nobody picked an answer.");
    expect(resultText(word, answersOf([say(me, "Calm"), say(ben, "calm", 2100), say(asha, "Busy", 2050)], word))).toBe("Warm-up · One word for your week: Calm (2), Busy");
  });

  it("says what it came to without its name or question, for the folded panel", () => {
    expect(resultBody(pair, [pick(ben, 1).value])).toBe("Tea 1, Coffee 0");
  });

  it("becomes a card in the lane new ideas go to, under an id of its own warm-up", () => {
    const c = resultCard(pair, [], "meeting", me, 50_000);
    expect(c).toMatchObject({ t: "card", lane: "notes", by: me, at: 50_000 });
    expect(validEntry(resultCardId(KEY), c)).toBeNull();
    expect(resultCard(pair, [], "build", me, 1).lane).toBe("todo");
  });

  it("starts now for the game's time, and finishing early ends it now", () => {
    const w = newWarmup("poll", " How bold? ", ["Safe", " Bold ", ""], me, 10_000, "k0k0k0k0k0");
    expect(w).toMatchObject({ ask: "How bold?", options: ["Safe", "Bold"], starts: 10_000, ends: 55_000 });
    expect(warmupProblem(w as unknown as Record<string, unknown>)).toBeNull();
    expect(newWarmup("word", "One word", ["x"], me, 0, "k0k0k0k0k0").options).toBeUndefined();
    expect(finishedWarm(w, ben, 20_000)).toMatchObject({ ends: 20_000, by: ben });
    expect(finishedWarm(w, ben, 5000).ends).toBe(10_001);
  });

  it("makes keys a warm-up can be stored under", () => {
    for (const [a, b] of [[0, 0], [0.999999, 0.5], [0.123, 0.456]] as const) expect(warmupProblem({ ...pair, key: warmKey(a, b) })).toBeNull();
  });
});

describe("dealing", () => {
  it("deals the session kind's prompts first, and Shuffle goes round them all", () => {
    expect(deal("poll", "meeting", 0).ask).toBe("How much of this meeting do we need?");
    expect(deal("pair", "build", 0).ask).toBe("Ship today or polish tomorrow?");
    const all = promptsFor("pair", "brainstorm");
    expect(deal("pair", "brainstorm", all.length).ask).toBe(all[0]?.ask);
    for (const game of ["pair", "poll", "word"] as const) {
      for (const kind of ["meeting", "brainstorm", "build", "review"] as const) {
        for (const p of promptsFor(game, kind)) expect(dealProblem(game, p.ask, p.options)).toBeNull();
      }
    }
  });

  it("says why a changed prompt cannot start", () => {
    expect(dealProblem("pair", "Coffee or tea?", ["Coffee", ""])).toBe("Give 2 answers to pick from.");
    expect(dealProblem("poll", "", ["A", "B"])).toBe("Ask something in up to 120 characters.");
    expect(dealProblem("poll", "Which?", ["A", "B", "", ""])).toBeNull();
    // Every game can start: what the start itself fills in is no reason to hold it back.
    for (const game of GAMES) for (const p of promptsFor(game, "brainstorm")) expect(dealProblem(game, p.ask, p.options), game).toBeNull();
  });
});

describe("idea sprint", () => {
  const sprint: Warmup = { t: "warmup", key: KEY, game: "sprint", ask: "Ways to make Mondays better", goal: 10, starts: 1000, ends: 121_000, by: me, at: 1000 };
  const card = (id: string, text: string, by: { id: string; name: string }, at: number) => ({ id, value: { t: "card", text, lane: "ideas", by, at } });

  it("counts the cards written while it ran, from anyone, and nothing before it or its own result", () => {
    const list = [
      card("c0", "Old idea", ben, 500), card("c1", "Breakfast club", ben, 2000), card("c2", "No meetings", me, 3000),
      card("c3", "Walk and talk", ben, 4000), card(resultCardId(KEY), "Idea sprint · done", me, 5000), card("c4", "Too late", asha, 200_000),
    ];
    const got = answersOf(list, sprint);
    expect(got.map((a) => a.word)).toEqual(["Breakfast club", "No meetings", "Walk and talk"]);
    const s = sprintOf(sprint, got);
    expect(s.total).toBe(3);
    expect(s.people.map((p) => [p.person.name, p.n])).toEqual([["Ben", 2], ["Rico", 1]]);
  });

  it("sets a goal the room can reach, five ideas a person, between 10 and 100", () => {
    expect(sprintGoal(1)).toBe(10);
    expect(sprintGoal(3)).toBe(15);
    expect(sprintGoal(8)).toBe(40);
    expect(sprintGoal(50)).toBe(100);
    expect(newWarmup("sprint", "Names for this project", [], me, 5000, KEY, [ben, asha, ben]).goal).toBe(15);
  });

  it("says in the result how many ideas came, from how many people, and whether the goal was reached", () => {
    const got = answersOf([card("c1", "a", ben, 2000), card("c2", "b", me, 3000)], sprint);
    expect(resultText(sprint, got)).toBe("Idea sprint · Ways to make Mondays better: 2 ideas from 2 people, aiming for 10.");
    expect(resultText({ ...sprint, goal: 2 }, got)).toContain("goal of 2 reached");
    expect(resultText(sprint, [])).toBe("Idea sprint · Ways to make Mondays better: No ideas this time.");
  });

  it("keeps a goal only on a sprint", () => {
    expect(warmupProblem(sprint as unknown as Record<string, unknown>)).toBeNull();
    expect(warmupProblem({ ...sprint, goal: 0 })).not.toBeNull();
    expect(warmupProblem({ ...sprint, goal: 101 })).not.toBeNull();
    expect(warmupProblem({ ...sprint, goal: undefined })).not.toBeNull();
    expect(warmupProblem({ ...pair, goal: 10 })).not.toBeNull();
  });
});

describe("pass the pen", () => {
  const turns = [me, ben, asha];
  const pen: Warmup = { t: "warmup", key: KEY, game: "pen", ask: "Tell the story of a rainy Tuesday", turns, starts: 1000, ends: 1000 + 3 * TURN_MS, by: me, at: 1000 };
  const line = (by: { id: string; name: string }, n: number, text: string, at: number) => ({ id: answerId(KEY, by.id, n), value: { t: "warm", key: KEY, line: text, n, by, at } as WarmAnswer });

  it("goes round the starter first, then everyone else by name, twice for a small group", () => {
    expect(penTurns(me, [ben, asha]).map((p) => p.name)).toEqual(["Rico", "Asha", "Ben", "Rico", "Asha", "Ben"]);
    const many = ["Dee", "Cy", "Al", "Bo"].map((name) => ({ id: name.toLowerCase(), name }));
    expect(penTurns(me, [...many, me]).map((p) => p.name)).toEqual(["Rico", "Al", "Bo", "Cy", "Dee"]);
    const w = newWarmup("pen", "A story", [], me, 0, KEY, [ben]);
    expect(w.turns?.length).toBe(4);
    expect(w.ends).toBe(4 * TURN_MS);
  });

  it("passes the pen as soon as a line comes, and by itself when a turn runs out", () => {
    const a = [line(me, 0, "It was raining.", 5000).value];
    let st = penOf(pen, a, 6000);
    expect(st.turn).toBe(1);
    expect(st.holder?.name).toBe("Ben");
    expect(st.until).toBe(5000 + TURN_MS);
    st = penOf(pen, a, 5000 + TURN_MS + 1);
    expect(st.turn).toBe(2);
    expect(st.lines).toEqual([a[0], null]);
    const all = [...a, line(asha, 2, "Then the sun came out.", 5000 + TURN_MS + 3000).value];
    expect(endOf(pen, all)).toBe(5000 + TURN_MS + 3000);
    expect(resultText(pen, all)).toBe("Pass the pen · Tell the story of a rainy Tuesday: It was raining. / Then the sun came out.");
  });

  it("counts a line only from the person whose turn it was, under that turn's own place", () => {
    const fake = line(ben, 0, "Not my turn", 2000);
    expect(answersOf([fake], pen)).toEqual([]);
    const ok = line(ben, 1, "Ben's line", 2000);
    expect(answersOf([ok], pen)).toHaveLength(1);
    expect(validEntry(ok.id, ok.value)).toBeNull();
    expect(validEntry(answerId(KEY, "ben", 2), ok.value)).not.toBeNull();
  });

  it("refuses a malformed pen or line", () => {
    expect(warmupProblem(pen as unknown as Record<string, unknown>)).toBeNull();
    expect(warmupProblem({ ...pen, turns: [me] })).not.toBeNull();
    expect(warmupProblem({ ...word, turns })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, line: "x", by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, line: "x", n: 12, by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, line: "x", word: "y", n: 0, by: me, at: 1 })).not.toBeNull();
    expect(answerProblem({ t: "warm", key: KEY, line: "x".repeat(101), n: 0, by: me, at: 1 })).not.toBeNull();
  });

  it("deals the next prompt for Play again, and the first for an ask of its own", () => {
    const first = deal("pair", "brainstorm", 0).ask;
    expect(nextDeal("pair", "brainstorm", first)).toBe(1);
    expect(nextDeal("pair", "brainstorm", "Something typed")).toBe(0);
  });
});
