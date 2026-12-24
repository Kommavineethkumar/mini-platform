import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { namesIn, placeSuggested, suggestRow, suggestedAt, thingNamed } from "./namedThing";

const names = (t: string) => namesIn(t).map((n) => n.name);
const note = (title: string, over: Partial<CrossHit> = {}): CrossHit => ({ id: `note:${title}`, kind: "note", title, appId: "notes", ref: title, ...over });
const ACTIONS = [{ id: "notes.get.v1", appId: "notes", sideEffect: "none" }] as ActionInfo[];

describe("the name in a question", () => {
  it("is what stands in quotes, or after the word for what to do", () => {
    expect(names('what is late in "Budget for spring"?')).toEqual(["Budget for spring"]);
    expect(names("tell Ana about “Trip plan”")).toEqual(["Trip plan"]);
    expect(names("summarise Budget for spring")).toEqual(["Budget for spring"]);
    expect(names("Summarize my note Budget in two lines")).toContain("Budget");
    expect(names("translate Budget to Tamil")).toContain("Budget");
    expect(names("what's in Trip plan?")).toEqual(["Trip plan"]);
    expect(names("what does the Trip plan say?")).toContain("Trip plan");
  });
  it("is nothing in an ordinary question, or when the name is all there is", () => {
    for (const t of ["what is a good budget", "budget for spring", '"Budget for spring"', "don't summarise Ana's budget", "summarise"]) expect(names(t), t).toEqual([]);
  });
  it("says where it stands, quotes and all", () => {
    const t = 'explain "Trip plan" to me', n = namesIn(t)[0];
    expect(n && t.slice(n.start, n.end)).toBe('"Trip plan"');
  });
});

describe("the thing it names", () => {
  const of = (t: string, found: CrossHit[]) => thingNamed(namesIn(t), found, ACTIONS)?.hit.title;
  it("is one called exactly that, in any case, and never a likeness, a slip or a private thing", () => {
    expect(of("summarise budget for spring", [note("Budget"), note("Budget for spring")])).toBe("Budget for spring");
    expect(of("summarise budget", [note("Budget plan")])).toBeUndefined();
    expect(of("summarise budget", [note("Budget", { close: "budget" })])).toBeUndefined();
    expect(of("summarise budget", [note("Budget", { facts: { private: true } as never })])).toBeUndefined();
  });
  it("is offered as the second way to ask, never the first and never without one", () => {
    const s = thingNamed(namesIn("summarise budget"), [note("Budget")], ACTIONS);
    if (!s) throw new Error("no thing");
    const row = suggestRow({ id: "x", kind: "note", title: "Budget" }, s), ask = { id: "agent:ask", kind: "agent" as const, title: "Ask" }, here = { id: "agent:here", kind: "agent" as const, title: "Here" };
    expect([row.title, row.sub, suggestedAt(row)?.start]).toEqual(["Add “Budget” to your question", "Note", 10]);
    expect(placeSuggested([{ kind: "agent", title: "Agent", items: [ask, here] }], row)[0]?.items.map((i) => i.id)).toEqual(["agent:ask", row.id, "agent:here"]);
    expect(placeSuggested([{ kind: "note", title: "Notes", items: [] }], row)[0]?.items).toEqual([]);
  });
});
