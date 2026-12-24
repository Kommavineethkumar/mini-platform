// "Give a to-do to a teammate" (labs): whom a line names, what typing gives, and what is offered after "@".
import { describe, expect, it } from "vitest";
import { askedWho, matchPeople } from "../src/insert/rules";
import { follow, lineFor, markOf, mineIn, namedIn, told, yoursWords, type Gift, type Mate } from "../src/who/model";

const mate = (id: string, name: string, me = false): Mate => ({ id, name, me });
const asha = mate("usr_asha", "Asha", true), priya = mate("usr_priya", "Priya"), rao = mate("usr_rao", "Priya Rao"), ben = mate("usr_ben", "Ben Okri");
const team = [asha, priya, ben];
const ids = (text: string, people: Mate[] = team) => namedIn(text, people).map((n) => n.who.id);

describe("whom a to-do names", () => {
  it("is a teammate by their whole name, or a first name only one of them has", () => {
    expect(ids("Send the deck @Priya")).toEqual(["usr_priya"]);
    expect(ids("@ben okri, @priya: the deck")).toEqual(["usr_ben", "usr_priya"]);
    expect(ids("ask @Ben's team (@Asha)")).toEqual(["usr_ben", "usr_asha"]);
    expect(ids("@Priya Rao and @Priya", [priya, rao])).toEqual(["usr_rao", "usr_priya"]);
  });
  it("is nobody where it could be two, in code, an address, or a longer word", () => {
    expect(ids("Send it @Ben", [ben, mate("usr_b2", "Ben Ade")])).toEqual([]);
    expect(ids("Send it @Priya", [priya, mate("usr_p2", "Priya")])).toEqual([]);
    for (const text of ["`@Priya` runs", "a@priya", "https://x.test/ @", "https://x.test/@Priya", "@Priyanka", "@", "@Someone else"]) expect(ids(text), text).toEqual([]);
  });
  it("counts the open to-dos that are the reader's, outside code", () => {
    const note = "Plan\n- [ ] one @Asha\n- [x] two @Asha\n- @Asha three\n```\n- [ ] four @Asha\n```\r\n1. [ ] five @asha @Priya\n- [ ] six @Priya";
    expect(mineIn(note, team)).toEqual([{ line: 1, text: "one @Asha" }, { line: 7, text: "five @asha @Priya" }]);
    expect([1, 2].map(yoursWords)).toEqual(["1 to-do here is yours", "2 to-dos here are yours"]);
  });
});

describe("what typing gives", () => {
  const had = (text: string, who = priya): Gift => ({ who: { id: who.id, name: who.name }, text });
  it("gives a line once a name is in it, and follows the line as it is written on", () => {
    const a = follow("- [ ] deck", "- [ ] deck @Priya", [], team, true);
    expect(a).toEqual([had("deck @Priya")]);
    const b = follow("- [ ] deck @Priya", "- [ ] deck @Priya by Friday", a, team, true);
    expect(b).toEqual([had("deck @Priya by Friday")]);
    expect(follow("- [ ] deck @Priya by Friday", "- [ ] deck  by Friday", b, team, true)).toEqual([]);
    expect(follow("- [ ] deck @Priya by Friday", "- [x] deck @Priya by Friday", b, team, true)).toEqual([]);
    expect(follow("- [ ] deck @Priya", "- [ ] deck @Ben Okri", a, team, true)).toEqual([had("deck @Ben Okri", ben)]);
  });
  it("gives nothing for oneself, for words pasted or undone, for several lines at once, or for a line that names them already", () => {
    expect(follow("- [ ] deck", "- [ ] deck @Asha", [], team, true)).toEqual([]);
    expect(follow("- [ ] deck", "- [ ] deck @Priya", [], team, false)).toEqual([]);
    expect(follow("", "- [ ] a @Priya\n- [ ] b @Priya\n- [ ] c @Priya", [], team, true)).toEqual([]);
    expect(follow("- [ ] deck @Priya", "- [ ] the deck @Priya", [], team, true)).toEqual([]);
    expect(follow("- [ ] deck @Priya", "- [ ] deck\n- [ ] @Priya", [], team, true)).toEqual([]);
    expect(follow("deck", "deck @Priya", [], team, true)).toEqual([]);
  });
});

describe("the link and the words of the notice", () => {
  it("finds the to-do when only its name, capitals or spaces changed, else one of the reader's", () => {
    const mark = markOf("Send the deck @Priya");
    expect(markOf("send  the deck @Ben")).toBe(mark);
    expect(lineFor("- [ ] a @Asha\n- [ ] Send the deck @Ben Okri", mark, team)?.line).toBe(0);
    expect(lineFor("- [ ] a @Asha\n- [ ] Send the deck @Ben", mark, team)?.line).toBe(1);
    expect(lineFor("- [x] Send the deck @Priya", mark, team)).toBeUndefined();
  });
  it("name the one person truly", () => expect(told("**Send** it @Priya, with @Ben Okri", priya, team)).toBe("Send it @{user:usr_priya}, with @Ben Okri"));
});

describe("what is offered after @", () => {
  const at = (text: string) => askedWho(text, text.length)?.query ?? null;
  it("is asked for in an open to-do only", () => {
    expect(at("- [ ] deck @")).toBe("");
    expect(at("x\n  1. [ ] @pri")).toBe("pri");
    expect(at("- [ ] deck @Ben Ok")).toBe("Ben Ok");
    for (const text of ["deck @", "- deck @", "- [x] deck @", "- [ ] a@", "- [ ] `@", "```\n- [ ] @", "- [ ] @ "]) expect(at(text), text).toBeNull();
  });
  it("starts with the name's own start, and leaves out two of one name", () => {
    const people = [ben, rao, asha, mate("1", "Kim"), mate("2", "kim")];
    expect(matchPeople("", people).map((p) => p.name)).toEqual(["Ben Okri", "Priya Rao", "Asha"]);
    expect(matchPeople("r", people).map((p) => p.name)).toEqual(["Priya Rao"]);
  });
});
