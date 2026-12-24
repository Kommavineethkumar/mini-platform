import { describe, expect, it } from "vitest";
import { insertMention, mentionAt, mentionsIn, seesWords, splitMentions, suggestPeople } from "../src/comments/mentions";
import { linkedComment, linkKey, newsWords, problemWith, taskKey, threadsOf, type Entry } from "../src/comments/model";

const BEN = { id: "u-ben", name: "Ben Ito" }, BENNO = { id: "u-benno", name: "Benno" }, SHORT = { id: "u-b", name: "Ben" }, ANA = { id: "u-ana", name: "Ána de Souza" }, OTHER = { id: "u-ben2", name: "Ben Ito" };

describe("naming someone with @", () => {
  it("knows when a name is being typed", () => {
    expect(mentionAt("Ask @be", 7)).toEqual({ start: 4, query: "be" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("(@ana de", 8)).toEqual({ start: 1, query: "ana de" });
    for (const [text, at] of [["me@site.com", 11], ["@ben\n", 5], ["@ ", 2], ["@one two three four", 19], ["no", 2]] as const) expect(mentionAt(text, at), text).toBeNull();
  });
  it("offers who it may be, first names first, never oneself and nobody twice", () => {
    expect(suggestPeople("be", [ANA, BENNO, BEN, BEN], "x").map((p) => p.id)).toEqual(["u-ben", "u-benno"]);
    expect(suggestPeople("sou", [ANA, BEN], "x")).toEqual([ANA]);
    expect(suggestPeople("an", [ANA], "x")).toEqual([ANA]);
    expect(suggestPeople("", [ANA, BEN], "u-ben")).toEqual([ANA]);
  });
  it("puts the name in place of what was typed", () => {
    expect(insertMention("Ask @be now", { start: 4, query: "be" }, BEN)).toEqual({ text: "Ask @Ben Ito now", caret: 13 });
  });
  it("finds whole names only, the longest first", () => {
    expect(splitMentions("@Ben Ito, @Benno and @Ben", [SHORT, BEN])).toEqual([{ person: BEN }, { text: ", @Benno and " }, { person: SHORT }]);
    expect(splitMentions("mail a@Ben", [SHORT])).toEqual([{ text: "mail a@Ben" }]);
    expect(splitMentions("", [BEN])).toEqual([{ text: "" }]);
  });
  it("takes the one who was chosen where two share a name, and nobody where none was", () => {
    expect(mentionsIn("@Ben Ito", [OTHER], [BEN, OTHER])).toEqual([OTHER]);
    expect(mentionsIn("@Ben Ito", [], [BEN, OTHER])).toEqual([]);
    expect(mentionsIn("@Benno", [], [BEN, BENNO])).toEqual([BENNO]);
    expect(mentionsIn("nobody now", [BEN])).toEqual([]);
  });
  it("promises only what happens", () => {
    expect(seesWords([])).toBe("");
    expect(seesWords([BEN])).toBe("Ben Ito sees it when they open Comments.");
    expect(seesWords([BEN, ANA])).toBe("Ben Ito and Ána de Souza see it when they open Comments.");
  });
});

describe("what is kept of it", () => {
  const T = "abcdef0123456789", by = { id: "u-sam", name: "Sam" };
  const thread = (over = {}) => ({ t: "thread", v: 1, path: "a.ts", line: 2, to: 2, quote: "let a = 1", above: [], below: [], alone: true, text: "Look @Ben Ito", by, at: 1_000, ...over });
  const entry = (id: string, value: unknown, who = "u-sam", at = 1_000): Entry => ({ id, value, by: who, at });
  const reply = (id: string, text: string, who: { id: string; name: string }, at: number, over = {}) => entry(`r.${T}.${id}`, { t: "reply", on: T, text, by: who, at, ...over }, who.id, at);

  it("reads people strictly", () => {
    expect(problemWith(`t.${T}`, thread({ people: [BEN] }))).toBeNull();
    for (const people of ["x", [{ id: 1, name: "Ben" }], [{ id: "a", name: " " }], Array.from({ length: 9 }, () => BEN), [null]]) expect(problemWith(`t.${T}`, thread({ people })), JSON.stringify(people)).not.toBeNull();
  });
  it("is for me until I answer or it is resolved", () => {
    const first = entry(`t.${T}`, thread({ people: [BEN] })), mine = (es: Entry[]) => threadsOf(es, "u-ben")[0]?.forMe;
    expect(mine([first])).toBe(true);
    expect(threadsOf([first], "u-ana")[0]?.forMe).toBe(false);
    expect(mine([first, reply("aaaaaaaa", "Done", BEN, 2_000)])).toBe(false);
    expect(mine([first, reply("aaaaaaaa", "Done", BEN, 2_000), reply("bbbbbbbb", "@Ben Ito again", by, 3_000, { people: [BEN] })])).toBe(true);
    expect(mine([first, entry(`s.${T}`, { t: "state", on: T, resolved: true, by, at: 2_000 })])).toBe(false);
  });
  it("does not count someone named out of sight, or by oneself", () => {
    expect(threadsOf([entry(`t.${T}`, thread({ text: "Look", people: [BEN] }))], "u-ben")[0]?.forMe).toBe(false);
    expect(threadsOf([entry(`t.${T}`, thread({ text: "Look @Sam", people: [{ id: "u-sam", name: "Sam" }] }))], "u-sam")[0]?.forMe).toBe(false);
  });
  it("reads a task strictly, and only from the one it names", () => {
    const task = { t: "task", on: T, state: "made", task: "task_1", title: "Fix it", by, at: 2_000 }, at = threadsOf([entry(`t.${T}`, thread()), entry(taskKey(T), task)], "u-ben")[0]?.task;
    expect(at).toEqual({ state: "made", task: "task_1", title: "Fix it", by, at: 1_000 });
    expect(threadsOf([entry(`t.${T}`, thread()), entry(taskKey(T), task, "u-eve")], "u-ben")[0]?.task).toBeNull();
    for (const over of [{ state: "done" }, { task: undefined }, { task: "a&b=c" }, { state: "making" }, { title: 3 }, { on: "other00000" }]) expect(problemWith(taskKey(T), { ...task, ...over }), JSON.stringify(over)).not.toBeNull();
  });
  it("links to a comment by its id and nothing else", () => {
    expect(linkedComment(linkKey(T))).toBe(T);
    for (const k of ["comment:", "comment:../a", "src/a.ts", `task:${T}`, `comment:${T}/x`]) expect(linkedComment(k)).toBeNull();
  });
  it("says that what arrived is for me", () => {
    const one = { name: "Sam", file: "a.ts", line: 2, reply: false, toMe: true };
    expect(newsWords([one])).toBe("New comment from Sam on line 2 of a.ts, for you");
    expect(newsWords([one, { ...one, toMe: false }])).toBe("2 new comments from Sam, 1 for you");
  });
});
