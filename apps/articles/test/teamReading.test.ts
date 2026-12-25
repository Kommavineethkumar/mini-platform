// The rules of the team's reading list: what may be in the room, who counts as having read it, and what is said about it.
import { describe, expect, it } from "vitest";
import { articleKey, lostMarks, mayTakeOff, readersText, readingKeyOf, readingProblem, readKey, readReading, type ReadingEntry, type SharedArticle, sharedAddress, toShare, waiting } from "../src/core/teamReading";

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben" };
const made = (url: string, over: Partial<{ title: string; site: string; why: string }> = {}, who = ASHA, at = 1) => { const m = toShare({ url, title: "On rivers", site: "River Notes", why: "", ...over }, who, at); if (!m) throw new Error("no address"); return m; };
const entry = (m: { id: string; value: SharedArticle }, by = m.value.who.id): ReadingEntry => ({ id: articleKey(m.id), value: m.value, by });

describe("what is shared", () => {
  it("is one entry for one page, however its address was written", () => {
    const ids = ["https://www.river.example/a/?utm_source=mail", "http://river.example/a#end", "https://river.example/a"].map((u) => made(u).id);
    expect(new Set(ids).size).toBe(1);
    expect(sharedAddress("https://river.example/a?utm_source=mail&p=2#end")).toBe("https://river.example/a?p=2");
  });
  it("needs a web address", () => { for (const url of ["", "file:///etc/passwd", "javascript:alert(1)", "https://user:pw@river.example/a"]) expect(toShare({ url, title: "x", site: "", why: "" }, ASHA, 1), url).toBeNull(); });
  it("is cut to what the room takes, and its own check agrees", () => {
    const m = made(`https://river.example/${"a".repeat(3000)}`, { title: "🌊".repeat(900), site: "s".repeat(900), why: `${"why ".repeat(300)}\n\n` });
    expect(readingProblem(articleKey(m.id), m.value)).toBeNull();
    expect(made("https://river.example/a", { title: "  ", why: " \n " }).value).toMatchObject({ title: "https://river.example/a" });
    expect(made("https://river.example/a", { why: " \n " }).value).not.toHaveProperty("why");
  });
  it("is refused in the room when it is not what it says", () => {
    const m = made("https://river.example/a"), id = articleKey(m.id), bad = (over: object) => readingProblem(id, { ...m.value, ...over });
    expect([bad({}), bad({ url: "https://other.example/a" }), bad({ url: "https://river.example/a#x" }), bad({ url: "javascript:alert(1)" }), bad({ title: " " }), bad({ why: "x".repeat(281) }), bad({ who: { id: "asha" } }), bad({ at: Number.NaN })])
      .toEqual([null, "url", "url", "url", "title", "why", "who", "at"]);
    for (const v of [null, [], "x"]) expect(readingProblem(id, v)).toBe("value");
    for (const key of ["a", "a:x:y", "r:x", "b:x", "a:../x"]) { expect(readingKeyOf(key), key).toBeNull(); expect(readingProblem(key, m.value), key).toBe("id"); }
  });
});

describe("the list", () => {
  const river = made("https://river.example/a", { why: "The part on floods" }), sea = made("https://sea.example/b", { title: "On the sea" }, BEN, 2);
  const mark = (id: string, person: string, by = person, name = person): ReadingEntry => ({ id: readKey(id, person), value: { name }, by });
  it("is the newest first, and counts only a person's own word that they read it", () => {
    const list = readReading([entry(river), entry(sea), mark(river.id, "ben", "ben", "Ben"), mark(river.id, "cy", "asha", "Cy"), mark("pgone", "ben")], "ben");
    expect(list.map((a) => [a.title, a.mine, a.read, a.readers.map((r) => r.name), waiting(a)])).toEqual([["On the sea", true, false, [], false], ["On rivers", false, true, ["Ben"], false]]);
    expect(readReading([entry(river)], "ben").map(waiting)).toEqual([true]);
  });
  it("shows a name on one line, and somebody for an empty one", () => {
    const list = readReading([entry({ ...river, value: { ...river.value, who: { id: "asha", name: "\u202e\n" }, title: "On\nrivers\u202e" } })], "ben");
    expect([list[0]?.who.name, list[0]?.title]).toEqual(["Someone", "On rivers"]);
  });
  it("says who read it", () => {
    const say = (read: boolean, ...names: string[]) => readersText({ read, readers: names.map((name) => ({ id: name, name })) });
    expect([say(false), say(true, "Ben"), say(true, "Ben", "Asha"), say(false, "Asha", "Cy", "Di"), say(true, "Ben", "Asha", "Cy", "Di")])
      .toEqual(["", "Read by you", "Read by you and Asha", "Read by Asha, Cy and Di", "Read by you, Asha and 2 others"]);
  });
  it("drops the marks of what is gone, and lets the sharer and who runs the place take one off", () => {
    expect(lostMarks([entry(river), mark(river.id, "ben"), mark("pgone", "ben")])).toEqual([{ op: "del", id: "r:pgone:ben" }]);
    expect(["member", "owner", "admin", "manager"].map((role) => mayTakeOff(river.value, "ben", role))).toEqual([false, true, true, true]);
    expect(mayTakeOff(river.value, "asha", "member")).toBe(true);
  });
});
