// @vitest-environment happy-dom
// The teammates' names under a box that asks who has something, in any app made in Builder.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TableWords } from "../src/teamBar";
import { asksWho, namesFor, offerNames } from "../src/teamNames";

const words: TableWords = {
  requests: { one: "request", title: "request", fields: [{ name: "request", type: "text" }, { name: "takenBy", type: "text" }, { name: "desk", type: "text" }, { name: "standby", type: "text" }, { name: "due_by", type: "date" }] },
  owners: { one: "owner", title: "owner", fields: [{ name: "owner", type: "text" }] },
};
const people = [{ name: "Ben Carter" }, { name: "Asha" }];

describe("which boxes ask for a person", () => {
  it("goes by the field's name, or by a teammate's name that stands in it already", () => {
    expect(asksWho("takenBy", words, [], people)).toBe(true);
    expect(asksWho("desk", words, [{ table: "requests", value: { desk: "Front" } }], people)).toBe(false);
    expect(asksWho("desk", words, [{ table: "requests", value: { desk: "ben carter" } }], people)).toBe(true);
  });
  it("leaves dates, what names a record, words that only hold one of the words, and boxes that are no field alone", () => {
    for (const f of ["due_by", "owner", "standby", "who", ""]) expect(asksWho(f, words, [], people)).toBe(false);
    expect(asksWho("takenBy", undefined, [], people)).toBe(false);
  });
});

describe("the names under a box", () => {
  let using = "team";
  const at = (id: string) => { const el = document.getElementById(id) as HTMLInputElement; el.dispatchEvent(new Event("focusin", { bubbles: true })); return el; };
  beforeEach(() => {
    using = "team";
    document.body.innerHTML = '<input id="a" type="text" name="takenBy"><input id="b" type="text" name="desk"><input id="c" type="text" name="takenBy" list="own"><textarea id="d" name="takenBy"></textarea>';
    offerNames(document, { state: () => ({ using }), people: () => people, records: () => [] }, words);
  });
  afterEach(() => { document.body.innerHTML = ""; });

  it("offers each teammate once the person comes to it, also after the app drew its page again", () => {
    expect(at("a").getAttribute("list")).toBe("mini-teammates");
    expect([...document.querySelectorAll("#mini-teammates option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["Asha", "Ben Carter"]);
    document.body.innerHTML = '<input id="a" type="text" name="takenBy">';
    at("a");
    expect(document.querySelectorAll("#mini-teammates option")).toHaveLength(2);
  });
  it("gives them in order for a field that takes one, and none while the records are the person's own", () => {
    const team = { state: () => ({ using }), people: () => people, records: () => [] };
    expect([namesFor(team, words, "takenBy"), namesFor(team, words, "desk")]).toEqual([["Asha", "Ben Carter"], []]);
    using = "mine";
    expect(namesFor(team, words, "takenBy")).toEqual([]);
  });
  it("leaves other boxes and an app's own list alone, and stops once the records are no longer shared", () => {
    expect(at("b").hasAttribute("list")).toBe(false);
    expect(at("c").getAttribute("list")).toBe("own");
    expect(at("d").hasAttribute("list")).toBe(false);
    at("a"); using = "mine";
    expect(at("a").hasAttribute("list")).toBe(false);
  });
});
