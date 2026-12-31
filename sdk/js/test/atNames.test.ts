// Which teammates "@" offers while a comment is written, and what stands in the text once one is picked.
import { describe, expect, it } from "vitest";
import { namedIn, namesAt, withName } from "../src/atNames";

const people = [{ id: "me", name: "Kim Park" }, { id: "a", name: "Asha Rao" }, { id: "b", name: "Ben Ode" }, { id: "o", name: " Olga  Benn " }, { id: "x", name: " " }];
const at = (text: string, all = people, caret = text.length) => namesAt(text, caret, all, "me")?.names.map((p) => p.word) ?? null;

describe("names after an @", () => {
  it("everyone but oneself, by the start of a first or a last name, first names first", () => {
    expect(at("@")).toEqual(["Asha", "Ben", "Olga"]);
    expect(at("Ask @BE")).toEqual(["Ben", "Olga"]);
    expect(at("(@ash")).toEqual(["Asha"]);
    expect(at("@ben o")).toBeNull();
    expect(at("@kim")).toBeNull();
    expect(at("@zz")).toBeNull();
  });

  it("nothing in an address, on the next line, away from the @, or once the name is written out", () => {
    for (const text of ["mail@be", "no name", "@be\nn", "@Ben can you", "@Ben ", ""]) expect(at(text)).toBeNull();
    expect(at("@be and more", people, 3)).toEqual(["Ben", "Olga"]);
    expect(at("@be and more", people, 0)).toBeNull();
  });

  it("no list for a name that is written out and can be nobody else, which would only stand over the button", () => {
    expect(at("Moved to noon @asha")).toBeNull();
    expect(at("@Asha Rao")).toBeNull();
    expect(at("@ben")).toEqual(["Ben", "Olga"]);
  });

  it("two people with one first name are written out whole", () => {
    const two = [...people, { id: "c", name: "Ben Lee" }];
    expect(at("@ben", two)).toEqual(["Ben Lee", "Ben Ode", "Olga"]);
    expect(at("@Ben O", two)).toEqual(["Ben Ode"]);
    expect(at("@Ben Ode ", two)).toBeNull();
    // One's own first name too: "@Kim" alone would say nothing of which Kim.
    expect(at("@k", [...people, { id: "k", name: "Kim Lee" }])).toEqual(["Kim Lee"]);
  });

  it("the name takes the place of what was typed, with one space after it", () => {
    expect(withName("Ask @be", 7, 4, "Ben")).toEqual({ text: "Ask @Ben ", caret: 9 });
    expect(withName("Ask @be today", 7, 4, "Ben")).toEqual({ text: "Ask @Ben today", caret: 9 });
  });
});

describe("whom a comment names", () => {
  const team = ["Kim Park", "Kim Lee", "Ben Ode", "Ana Sofía Cruz"].map((name) => ({ name }));
  const who = (text: string) => { const { named, unclear } = namedIn(text, team); return [named.map((n) => `${text.slice(n.from, n.to)}=${n.person.name}`), unclear]; };
  it("a first name only one person has, or a whole name", () => {
    expect(who("@Ben can you? And @kim park, (@Ana Sofía Cruz)")).toEqual([["@Ben=Ben Ode", "@kim park=Kim Park", "@Ana Sofía Cruz=Ana Sofía Cruz"], []]);
  });
  it("nobody where two people have the name, and it says which name", () => { expect(who("@Kim look")).toEqual([[], ["Kim"]]); });
  it("nobody without an @, in an address, or in a longer word", () => { expect(who("Ben, mail ben@ben.example or @Bennet, @@Ben")).toEqual([[], []]); });
  it("a name in a script that writes vowels as marks is not the beginning of a longer one", () => {
    const all = [{ name: "राम" }, { name: "रामा देवी" }];
    expect(namedIn("@रामा कल आओ", all).named.map((n) => n.person.name)).toEqual(["रामा देवी"]);
    expect(namedIn("@राम, @राम को", all).named.map((n) => n.person.name)).toEqual(["राम", "राम"]);
    expect(namedIn("@रामू", all).named).toEqual([]);
  });
  it("nobody where two people have the same whole name", () => { expect(namedIn("@Ben Ode", [{ name: "Ben Ode" }, { name: "Ben Ode" }])).toEqual({ named: [], unclear: ["Ben Ode"] }); });
});
