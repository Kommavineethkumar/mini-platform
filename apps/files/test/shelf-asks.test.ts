import { expect, it } from "vitest";
import { type Answer, type Ask, checkAsk, cleanAsk, dayOf, DONE_SHOWN_MS, dueWords, filterNeeds, isDay, knownPeople, looseAnswers, needRows, openNeeds, whyFor } from "../src/shelf/asks";
import { manyWords, nameList, shareEach, type State, STOPPED } from "../src/shelf/many";
import { checkFile, cleanWhy, newToken, type Row, type SharedFile } from "../src/shelf/shelf";

const AMY = { id: "u-amy", name: "Amy" }, BEN = { id: "u-ben", name: "Ben" }, CARA = { id: "u-cara", name: "Cara" };
const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const ask = (over: Partial<Ask> = {}): Ask => ({ v: 1, kind: "ask", id: newToken(), what: "The March budget", by: AMY, at: NOW - 1000, ...over });
const answer = (to: Ask, file: SharedFile, over: Partial<Answer> = {}): Answer => ({ v: 1, kind: "answer", id: file.id, ask: to.id, by: file.by, at: NOW - 500, ...over });
const file = (name: string, by = BEN): SharedFile => ({ v: 1, id: newToken(), name, size: 3, by, at: NOW, updatedAt: NOW, version: 1, sha256: "a".repeat(64), pieces: 1, copy: newToken() });
const row = (value: Ask | Answer, by = value.by.id): Row => ({ id: value.id, value, by, at: value.at });

it("takes a request and an answer as they are written, and nothing else", () => {
  const good = ask({ due: "2026-12-31", to: BEN });
  expect(checkAsk(good.id, good)).toBeNull();
  const done = answer(good, file("a.txt"));
  expect(checkAsk(done.id, done)).toBeNull();
  // An older copy of Files must never meet one in the list of files; if it does, it is left out there.
  expect(checkFile(good.id, good)).not.toBeNull();
  for (const bad of [
    null, "x", [], { ...good, v: 2 }, { ...good, kind: "order" }, { ...good, id: newToken() }, { ...good, what: "" }, { ...good, what: " a" }, { ...good, what: "x".repeat(121) },
    { ...good, what: "a\nb" }, { ...good, what: "txt\u202eexe" }, { ...good, what: { toString: "x" } }, { ...good, due: "2026-02-30" }, { ...good, due: "soon" }, { ...good, due: 5 },
    { ...good, to: "u-ben" }, { ...good, to: { id: "u-ben", name: "" } }, { ...good, by: undefined }, { ...good, at: -1 }, { ...good, at: 1e99 }, { ...good, folder: "docs" },
    { ...done, id: good.id, ask: "../x" }, { ...done, id: good.id, path: "docs/a.txt" },
  ]) expect(checkAsk(good.id, bad)).not.toBeNull();
});

it("cleans what is typed to one line that passes its own check", () => {
  const what = cleanAsk(`  The\nMarch\u202e  budget ${"😀".repeat(100)}`);
  expect(what.startsWith("The March budget 😀")).toBe(true);
  expect(checkAsk(...((a: Ask) => [a.id, a] as const)(ask({ what })))).toBeNull();
  const why = cleanWhy(whyFor(ask({ what: "x".repeat(120), by: { id: "u", name: "N".repeat(200) } })));
  expect(why.length).toBeLessThanOrEqual(200);
  expect(whyFor(ask())).toBe("For Amy: The March budget");
});

it("orders what is needed: my answered ones, then asked of me, then by day, then the newest, then other people's answered ones", () => {
  const f = file("b.csv"), g = file("c.csv", CARA);
  const mineDone = ask({ what: "mine done", by: BEN }), forMe = ask({ what: "for me", to: BEN }), dated = ask({ what: "dated", due: "2026-12-30" }), sooner = ask({ what: "sooner", due: "2026-12-25" });
  const older = ask({ what: "older", at: NOW - 9000 }), newer = ask({ what: "newer", at: NOW - 10 }), theirsDone = ask({ what: "theirs done" });
  const rows = [theirsDone, older, dated, newer, forMe, sooner, mineDone].map((a) => row(a));
  const all = [...rows, row(answer(mineDone, g)), row(answer(theirsDone, f))];
  const needs = needRows(all, [f, g], BEN.id, NOW);
  expect(needs.map((n) => n.ask.what)).toEqual(["mine done", "for me", "sooner", "dated", "newer", "older", "theirs done"]);
  expect(needs[0]).toMatchObject({ mine: true, files: [g] });
  expect(openNeeds(needs)).toBe(5);
  // Other people's answered ones go after a day; the person's own stay until they close them.
  expect(needRows(all, [f, g], BEN.id, NOW + DONE_SHOWN_MS).map((n) => n.ask.what)).not.toContain("theirs done");
  expect(needRows(all, [f, g], BEN.id, NOW + 9 * DONE_SHOWN_MS)[0]?.ask.what).toBe("mine done");
  expect(filterNeeds(needs, "csv the").map((n) => n.ask.what)).toEqual(["theirs done"]);
});

it("shows both files when two people answer, and none that is made up", () => {
  const a = ask(), one = file("one.csv"), two = file("two.csv", CARA), own = file("own.csv", AMY);
  const rows = [row(a), row(answer(a, two, { at: NOW - 100 })), row(answer(a, one, { at: NOW - 400 }))];
  expect(needRows(rows, [two, one], AMY.id, NOW)[0]?.files.map((f) => f.name)).toEqual(["one.csv", "two.csv"]);
  // Stopped sharing one: the other still answers it. Both gone: it is needed again.
  expect(needRows(rows, [two], AMY.id, NOW)[0]?.files).toEqual([two]);
  expect(needRows(rows, [], AMY.id, NOW)[0]?.files).toEqual([]);
  // Written by someone else in Ben's name; said by Cara about Ben's file; the asker's own file.
  expect(needRows([row(a), row(answer(a, one), "u-mallory")], [one], AMY.id, NOW)[0]?.files).toEqual([]);
  expect(needRows([row(a), row(answer(a, one, { by: CARA }))], [one], AMY.id, NOW)[0]?.files).toEqual([]);
  expect(needRows([row(a), row(answer(a, own))], [own], AMY.id, NOW)[0]?.files).toEqual([]);
  expect(needRows([row(ask(), "u-mallory"), { id: "x", value: 5, by: "u", at: 1 }], [], AMY.id, NOW)).toEqual([]);
});

it("knows only people who shared or asked", () => {
  const f = file("a.txt", CARA);
  expect(knownPeople([row(ask()), row(ask({ to: { id: "u-x", name: "Xi" } })), row(ask({ by: BEN }), "u-mallory")], [f], AMY.id)).toEqual([CARA]);
  expect(knownPeople([row(ask({ by: BEN }))], [f], AMY.id)).toEqual([BEN, CARA]);
});

it("clears answers nothing needs, its own soon and anyone's in the end", () => {
  const a = ask(), f = file("a.txt"), old = NOW - 11 * 60_000, ages = NOW - 8 * 24 * 3_600_000;
  const mine = row(answer(a, f, { at: old }));
  expect(looseAnswers([row(a), mine], [f], BEN.id, NOW)).toEqual([]);
  expect(looseAnswers([mine], [f], BEN.id, NOW)).toEqual([f.id]);
  expect(looseAnswers([row(a), mine], [], BEN.id, NOW)).toEqual([f.id]);
  expect(looseAnswers([row(answer(a, f))], [f], BEN.id, NOW)).toEqual([]);
  expect(looseAnswers([mine], [f], CARA.id, NOW)).toEqual([]);
  expect(looseAnswers([row(answer(a, f, { at: ages }))], [f], CARA.id, NOW)).toEqual([f.id]);
});

it("says a day in words", () => {
  expect(dayOf(NOW)).toBe("2026-12-24");
  expect([isDay("2026-12-31"), isDay("2026-13-01"), isDay("2026-1-1"), isDay("")]).toEqual([true, false, false, false]);
  expect(dueWords("2026-12-24", NOW)).toEqual({ words: "Today", late: false });
  expect(dueWords("2026-12-25", NOW)).toEqual({ words: "Tomorrow", late: false });
  expect(dueWords("2026-12-28", NOW)).toMatchObject({ late: false, words: expect.stringMatching(/^By .*28/) });
  expect(dueWords("2027-01-02", NOW).words).toMatch(/2027/);
  expect(dueWords("2026-12-20", NOW)).toMatchObject({ late: true, words: expect.stringMatching(/^Overdue since .*20/) });
});

const items = ["a", "b", "c", "d"].map((n) => ({ path: `docs/${n}.md`, name: `${n}.md`, size: 1 }));
async function run(one: (name: string) => Promise<void>, { go = () => true, final = () => false }: { go?: () => boolean; final?: (words: string) => boolean } = {}) {
  const states: Record<string, State> = {};
  const out = await shareEach(items, (item) => one(item.name), { go, final, words: (e) => (e as Error).message, state: (item, state) => { states[item.name] = state; } });
  return { shared: out.shared.map((i) => i.name), failed: out.failed.map((i) => i.name), states };
}
it("shares one after the other, and one that does not go never holds back the rest", async () => {
  const seen: string[] = [];
  const out = await run(async (name) => { seen.push(name); if (name === "b.md") throw new Error("This file is no longer in this place."); });
  expect(seen).toEqual(["a.md", "b.md", "c.md", "d.md"]);
  expect(out).toMatchObject({ shared: ["a.md", "c.md", "d.md"], failed: ["b.md"], states: { "b.md": { kind: "failed", why: "This file is no longer in this place." } } });
});
it("does not try the rest when none could go, and keeps what arrived when it is stopped", async () => {
  const seen: string[] = [];
  const full = await run(async (name) => { seen.push(name); if (name === "b.md") throw new Error("Full"); }, { final: (words) => words === "Full" });
  expect(seen).toEqual(["a.md", "b.md"]);
  expect(full).toMatchObject({ shared: ["a.md"], failed: ["b.md", "c.md", "d.md"], states: { "d.md": { kind: "failed", why: "Full" } } });
  let on = true;
  const stopped = await run(async (name) => { if (name === "b.md") { on = false; throw new Error("Aborted"); } }, { go: () => on });
  expect(stopped).toMatchObject({ shared: ["a.md"], failed: ["b.md", "c.md", "d.md"], states: { "b.md": { kind: "failed", why: STOPPED } } });
});
it("says which did not go", () => {
  expect(manyWords(3, [], "Acme")).toBe("Shared 3 files with Acme");
  expect(manyWords(3, ["a.md", "b.md"], "Acme")).toBe("Shared 3 of 5 files with Acme. Not shared: a.md and b.md.");
  expect(manyWords(0, ["a.md"], "Acme")).toBe("Nothing was shared. Not shared: a.md.");
  expect(nameList(["a", "b", "c"])).toBe("a, b and c");
  expect(nameList(["a", "b", "c", "d"])).toBe("a, b and 2 more");
});
