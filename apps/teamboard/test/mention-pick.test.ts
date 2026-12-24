import { describe, expect, it } from "vitest";
import { EMPTY, addMention, bodyOf, edit, listNames, mentionAt, putMention, replyTells, suggestions, told, type Draft } from "../src/mentionPick";

const person = (id: string, name: string, email = `${id}@x.test`) => ({ id, name, email, role: "member" });
const ben = person("usr_b", "Ben Ode"), ben2 = person("usr_b2", "Ben Ode"), cy = person("usr_c", "Cy"), me = person("usr_me", "Asha");
const people = [ben, ben2, cy, me];
const type = (d: Draft, text: string, caret = text.length) => edit(d, text, caret);

describe("a mention in the comment box", () => {
  it("reads as a name and is sent as the person", () => {
    const { draft, caret } = putMention(type(EMPTY, "Hi @be, look"), ben, 3, 6);
    expect(draft.text).toBe("Hi @Ben Ode , look");
    expect(draft.text.slice(0, caret)).toBe("Hi @Ben Ode ");
    expect(bodyOf(draft)).toBe("Hi @{usr_b} , look");
  });
  it("keeps two people with one name apart, whichever of them is deleted", () => {
    const both = addMention(addMention(EMPTY, ben), ben2);
    expect(both.text).toBe("@Ben Ode @Ben Ode ");
    expect(bodyOf(both)).toBe("@{usr_b} @{usr_b2}");
    expect(bodyOf(type(both, "@Ben Ode ", 0))).toBe("@{usr_b2}"); // the first went: the caret stands where it was
    expect(bodyOf(type(both, "@Ben Ode ", 9))).toBe("@{usr_b}");
  });
  it("moves with the words around it and stops being a mention once its name is changed", () => {
    const d = addMention(type(EMPTY, "Ask"), ben);
    const longer = type(type(d, `Please ${d.text}`, 7), `Please ${d.text}today`);
    expect(bodyOf(longer)).toBe("Please Ask @{usr_b} today");
    expect(bodyOf(type(longer, longer.text.replace("Ben Ode", "Ben Od"), 18))).toBe("Please Ask @Ben Od today");
    expect(bodyOf(type(longer, "All new"))).toBe("All new");
  });
  it("adds the person being answered once, and not when the words already name them", () => {
    expect(bodyOf(type(EMPTY, " Thanks "), ben)).toBe("Thanks @{usr_b}");
    expect(bodyOf(addMention(type(EMPTY, "Thanks"), ben), ben)).toBe("Thanks @{usr_b}");
    expect(bodyOf(type(EMPTY, "Thanks @Cy!"), cy)).toBe("Thanks @Cy!");
    expect(bodyOf(type(EMPTY, "  "), ben)).toBe("");
  });
});
describe("offering teammates", () => {
  it("starts at an @ that begins a word, and not inside an address or a finished mention", () => {
    expect(mentionAt(type(EMPTY, "Hi @be"), 6)).toEqual({ from: 3, query: "be" });
    expect(mentionAt(type(EMPTY, "(@"), 2)).toEqual({ from: 1, query: "" });
    expect(mentionAt(type(EMPTY, "me@x.test"), 9)).toBeNull();
    expect(mentionAt(type(EMPTY, "@ five"), 6)).toBeNull();
    const d = addMention(EMPTY, ben);
    expect(mentionAt(d, d.text.length)).toBeNull();
  });
  it("finds by any word of a name or by email, never the writer, and ends when nobody fits", () => {
    const found = (q: string) => suggestions(people, q, me.id).map((p) => p.id);
    expect(found("ben o")).toEqual(["usr_b", "usr_b2"]);
    expect(found("ode")).toEqual(["usr_b", "usr_b2"]);
    expect(found("usr_c@")).toEqual(["usr_c"]);
    expect(found("asha")).toEqual([]);
    expect(found("ben can you")).toEqual([]);
  });
});
describe("who is told", () => {
  const c = (id: string, from?: string) => ({ author: { id, name: "x" }, from: from as never });
  it("is the writer of the comment, unless that is the reader, has left, or is a bot of somebody else", () => {
    expect(replyTells(c("usr_b"), people, me.id)).toBe(ben);
    expect(replyTells(c(me.id), people, me.id)).toBeUndefined();
    expect(replyTells(c("usr_gone"), people, me.id)).toBeUndefined();
    expect(replyTells(c("usr_b", "bot:usr_b/helper"), people, me.id)).toBe(ben);
    expect(replyTells(c("usr_b", "bot:usr_c/helper"), people, me.id)).toBeUndefined();
    expect(replyTells(c("usr_b", "hidden"), people, me.id)).toBeUndefined();
  });
  it("counts a name typed by hand the way Portal does", () => {
    expect(told("ok @Cy, and @BenOde.", people, me.id).map((p) => p.id)).toEqual(["usr_b", "usr_b2", "usr_c"]);
    expect(told("@{user:usr_c} @Ben @Asha", people, me.id)).toEqual([cy]);
  });
  it("lists names plainly", () => {
    expect(["Ben", "Ben,Cy", "Ben,Cy,Di", "Ben,Cy,Di,Ed"].map((l) => listNames(l.split(",")))).toEqual(["Ben", "Ben and Cy", "Ben, Cy and Di", "Ben, Cy and 2 others"]);
  });
});
