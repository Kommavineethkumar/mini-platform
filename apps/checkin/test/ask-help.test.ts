// Whom somebody asked about a blocker, and what counts as an answer. Pure: src/askHelp.ts.
import { describe, expect, it } from "vitest";
import { answerId, askable, askedOf, askId, askingFor, askProblem, followed, needsOf, notAsked, outcome, overAsks, readAsking, shownPeople, turnedDown, typedBlockers, waitingWords, waits, withAsking, type AnswerValue, type Asked, type AskValue } from "../src/askHelp";
import { markdown, type Update } from "../src/core";
import { helpId, helpWords, openBlockers, wayKey, wayProblem, type RoomEntry, type RoomValue } from "../src/openBlockers";

const NOW = Date.UTC(2026, 11, 10, 16), DAY = 86_400_000, WORDS = "api keys", KEY = wayKey("rico", WORDS);
const checkin = (id: string, daysAgo: number, blockers: string, who = "rico", name = "Rico"): Update => ({ id, createdAt: NOW - daysAgo * DAY, health: "on_track", body: markdown({ done: "", next: "- Ship", blockers }), author: { id: who, name } } as Update);
let seq = 0;
const entry = (id: string, value: RoomValue, by: string, at = NOW, more: Partial<RoomEntry> = {}): RoomEntry => ({ id, value, by, at, seq: ++seq, ...more });
const ask = (to: string, o: { by?: string; at?: number; on?: string; toName?: string; pending?: true } = {}) => entry(askId(KEY, to), { kind: "ask", who: "rico", words: WORDS, name: "Rico", to, toName: o.toName ?? to, on: o.on ?? "r1" }, o.by ?? "rico", o.at, o.pending ? { pending: true } : {});
const no = (by: string, instead?: { id: string; name: string }, from = by) => entry(answerId(KEY, by), { kind: "answer", who: "rico", words: WORDS, name: by, say: "no", ...(instead ? { instead } : {}) }, from);
const says = (by: string, text: string) => entry(answerId(KEY, by), { kind: "answer", who: "rico", words: WORDS, name: by, say: "words", text }, by);
const helps = (by: string) => entry(helpId(KEY, by), { kind: "help", who: "rico", words: WORDS, name: by }, by);
const NAMES: Record<string, string> = { ben: "Ben", cara: "Cara", dev: "Dev" }, nameOf = (id: string) => NAMES[id];
const read = (entries: RoomEntry[], me = "ben", feed = [checkin("r1", 1, "- API keys")], people?: { id: string; name: string }[]) => {
  const { open } = openBlockers(feed, entries, me, nameOf, NOW), all = new Map(open.map(b => [b.key, askedOf(b, entries, me, nameOf, people)]));
  return { open, asked: all.get(KEY) ?? [], needs: needsOf(open, b => all.get(b.key) ?? []) };
};

describe("what may be kept", () => {
  const good: AskValue = { kind: "ask", who: "rico", words: WORDS, name: "Rico", to: "ben", toName: "Ben", on: "r1" };
  const answer: AnswerValue = { kind: "answer", who: "rico", words: WORDS, name: "Ben", say: "words", text: "After lunch" };
  it("takes an ask and an answer only under their own id, and an older app leaves both out", () => {
    expect(askProblem(askId(KEY, "ben"), good)).toBeNull();
    expect(askProblem(answerId(KEY, "ben"), answer)).toBeNull();
    expect(wayProblem(askId(KEY, "ben"), good)).not.toBeNull();
    expect(wayProblem(answerId(KEY, "ben"), answer)).not.toBeNull();
    for (const [id, v] of [[askId(KEY, "cara"), good], [askId(KEY, "rico"), { ...good, to: "rico" }], [askId(KEY, "ben"), { ...good, on: "" }], [askId(KEY, "ben"), null], [askId(KEY, "ben"), { ...good, words: "x".repeat(401) }],
      [answerId(KEY, ""), answer], [answerId(KEY, "ben"), { ...answer, text: "x".repeat(301) }], [answerId(KEY, "ben"), { ...answer, text: " " }], [answerId(KEY, "ben"), { ...answer, say: "no", instead: { id: "" } }], [answerId(KEY, "ben"), { ...answer, say: "yes" }]] as const) expect(askProblem(id, v)).not.toBeNull();
  });
});

describe("whom somebody asked", () => {
  it("counts an ask only from whoever is blocked, and about the blocker as it stands", () => {
    expect(read([ask("ben")]).needs.map(n => [n.b.name, n.b.text])).toEqual([["Rico", "API keys"]]);
    expect(read([ask("ben", { by: "cara" })]).asked).toEqual([]);
    // Asked about it a week before it came back: that was an earlier time it was in the way.
    expect(read([ask("ben", { at: NOW - 5 * DAY })]).asked).toEqual([]);
    expect(read([ask("ben", { at: NOW - 5 * DAY, pending: true })]).asked).toHaveLength(1);
    expect(read([ask("ben")], "ben", [checkin("r2", 0, "- Something else"), checkin("r1", 1, "- API keys")]).needs).toEqual([]);
    expect(read([ask("ben")], "ben", []).needs).toEqual([]);
  });
  it("is answered by the person asked alone: on it, not me with who instead, or a few words", () => {
    expect(read([ask("ben"), helps("ben")]).asked).toMatchObject([{ id: "ben", helping: true }]);
    expect(read([ask("ben"), helps("ben")]).needs).toEqual([]);
    expect(read([ask("ben"), no("ben", { id: "dev", name: "D" })]).asked[0]?.said).toEqual({ say: "no", instead: { id: "dev", name: "Dev" } });
    expect(read([ask("ben"), says("ben", "After lunch")]).asked[0]?.said).toEqual({ say: "words", text: "After lunch" });
    expect(read([ask("ben"), no("ben", undefined, "cara")]).needs).toHaveLength(1);
    // Nobody asked Cara, so nothing is made of a "not me" from her.
    expect(read([ask("ben"), no("cara")]).asked.map(a => a.id)).toEqual(["ben"]);
  });
  it("waits for a new answer when the same person is asked anew", () => {
    const first = no("ben");
    expect(read([first, ask("ben")]).needs).toHaveLength(1);
  });
  it("lists the others who were asked, in the order they were, and says who is not in the project any more", () => {
    const { asked, needs } = read([ask("cara"), ask("ben"), ask("gone", { toName: "Old Name" })], "ben", undefined, [{ id: "ben", name: "Ben" }, { id: "cara", name: "Cara" }]);
    expect(asked.map(a => [a.name, a.mine, a.left])).toEqual([["Cara", false, undefined], ["Ben", true, undefined], ["Old Name", false, true]]);
    expect(needs[0]?.others.map(a => a.name)).toEqual(["Cara", "Old Name"]);
    expect(turnedDown(asked[2] as Asked)).toBe("Old Name can no longer answer here");
    expect(waitingWords(asked)).toBe("Asked you and Cara, no answer yet");
  });
  it("lets go of the asks its writer's latest check-in does not list, and of nothing it cannot judge", () => {
    const [a, b, c] = [ask("ben"), ask("cara", { on: "not-loaded" }), helps("dev")], feed = [checkin("r2", 0, "- Other"), checkin("r1", 1, "- API keys")];
    expect(overAsks([a, b, c], feed, "rico").map(e => e.id)).toEqual([a.id]);
    expect(overAsks([a, b, c], feed, "ben")).toEqual([]);
    expect(overAsks([a], [checkin("r1", 1, "- API keys")], "rico")).toEqual([]);
    expect(overAsks([a], [], "rico")).toEqual([]);
    expect(overAsks([{ ...a, pending: true }], feed, "rico")).toEqual([]);
  });
  it("says in one line what came of it", () => {
    const { open, asked } = read([ask("ben"), ask("cara"), ask("dev"), helps("ben"), says("cara", "After lunch"), no("dev", { id: "x", name: "Xi" })], "rico");
    expect(outcome(helpWords(open[0]?.helpers ?? []), asked)).toBe("Ben is helping. Cara: “After lunch”. Dev is not the right person and suggests Xi.");
    expect(outcome("", read([ask("ben")], "rico").asked)).toBe("Asked Ben, no answer yet.");
    expect(asked.some(waits)).toBe(false);
  });
});

describe("whom to choose from", () => {
  it("puts those who took part lately first, never yourself, and falls back to them when the people cannot be read", () => {
    const feed = [checkin("z", 1, "", "zoe", "Zoe"), checkin("r", 1, ""), checkin("old", 20, "", "ada", "Ada")];
    const people = [{ id: "ada", name: "Ada" }, { id: "rico", name: "Rico" }, { id: "zoe", name: "Zoe Q" }];
    expect(askable(people, feed, "rico", NOW)?.map(p => p.name)).toEqual(["Zoe Q", "Ada"]);
    expect(askable(null, feed, "rico", NOW)?.map(p => p.name)).toEqual(["Zoe"]);
    expect(askable(undefined, feed, "rico", NOW)).toBeUndefined();
    expect(notAsked(people, [{ id: "ada" }], [{ id: "zoe" }]).map(p => p.id)).toEqual(["rico"]);
  });
  it("shows a few of many, always those chosen, and finds a name by any part of it", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }));
    expect(shownPeople(many, ["p59"], "").list.map(p => p.id)).toEqual(["p59", "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    expect(shownPeople(many, ["p59"], "").more).toBe(51);
    expect(shownPeople(many, [], "42 PERS").list.map(p => p.id)).toEqual(["p42"]);
    expect(shownPeople(many, [], "nobody")).toEqual({ list: [], more: 0 });
  });
});

describe("asking while the check-in is written", () => {
  const ben = { id: "ben", name: "Ben" }, words = (t: string) => typedBlockers(t).map(b => b.words);
  it("follows a line that is reworded in its place, and never moves to another line", () => {
    const first = withAsking(undefined, words("- Keys")[0] as string, [ben]);
    const on = followed(first, "- Keys", "- API keys");
    expect(askingFor(on, words("API keys")[0] as string)).toEqual([ben]);
    // A line added beside it takes nobody, and one that is cut and written again has its people back.
    expect(followed(on, "- API keys", "- API keys\n- Legal")).toEqual(on);
    expect(followed(on, "- API keys\n- Legal", "- Legal")).toEqual(on);
    expect(followed(undefined, "a", "b")).toBeUndefined();
  });
  it("reads the box as the posted check-in will list it", () => {
    expect(words("")).toEqual([]);
    expect(words("  \n")).toEqual([]);
    expect(words("- One\n- Two")).toHaveLength(2);
  });
  it("lets nobody be left on a line, and leaves out what a kept draft cannot hold", () => {
    expect(withAsking([{ words: "x", to: [ben] }], "x", [])).toEqual([]);
    expect(readAsking([{ words: "x", to: [ben, { id: 3 }, null] }, { words: "", to: [ben] }, { words: "y", to: [] }, null, 4])).toEqual([{ words: "x", to: [ben] }]);
    expect(readAsking("x")).toEqual([]);
  });
});
