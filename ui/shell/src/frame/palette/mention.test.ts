// Where an "@" in the launcher means a thing of the person's own, how it stands in the question, and what is made of it.
import type { ActionInfo } from "@mini/types";
import { describe, expect, it } from "vitest";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import { messagesOf, systemFor } from "./answerHere";
import { ANSWER_TEXT, askRow, askWithThings, asksSomething, attachmentsOf, heldIn, labelFor, mentionAll, mentionAllSaid, offered, putIn, takeOff, takeOut, spansOf, tokenAt, type Mention } from "./mention";

const APPS: Partial<Record<CrossKind, [string, string]>> = { note: ["dev.mini.notes", "notes.get.v1"], file: ["dev.mini.files", "files.read.v1"], recent: ["dev.mini.editor", "editor.read.v1"], event: ["dev.mini.schedule", "schedule.events.list.v1"], tab: ["dev.mini.browser", "browser.tabs.list.v1"] };
const ACTIONS = Object.values(APPS).map(([appId, id]) => ({ id, appId, sideEffect: "none" }) as ActionInfo);
const hit = (kind: CrossKind, title: string, more: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:${title}`, kind, title, appId: APPS[kind]?.[0] ?? "x", ref: title, ...more });
const m = (title: string, kind: CrossKind = "note"): Mention => ({ hit: hit(kind, title), label: `@${title}` });
const at = (s: string, held: Mention[] = []) => { const caret = s.indexOf("|"); return tokenAt(s.replace("|", ""), caret, held); };

describe("the @ being typed", () => {
  it("is one at the start of a word, with the letters up to the caret", () => {
    expect(at("Summarise @bud|")).toEqual({ start: 10, end: 14, query: "bud" });
    expect(at("@|")).toEqual({ start: 0, end: 1, query: "" });
    expect(at("compare (@bud| and rent)")?.query).toBe("bud");
  });
  it("is not one inside an address, after a space, or on a name that was picked", () => {
    expect(at("write to me@bud|")).toBeNull();
    expect(at("meet @ bud|")).toBeNull();
    expect(at("no sign|")).toBeNull();
    expect(at("Summarise @Budget |", [m("Budget")])).toBeNull();
    expect(at("Summarise @Budget and @pl|", [m("Budget")])?.query).toBe("pl");
  });
});

describe("what is offered", () => {
  const names = (q: string, hits: CrossHit[], held: Mention[] = []) => offered(q, hits, held, ACTIONS).map((h) => h.title);
  it("only things whose name has a word that begins so, the best named first", () => {
    expect(names("bud", [hit("note", "Trip", { hay: "budget inside" }), hit("note", "House budget"), hit("note", "Budget 2026")])).toEqual(expect.arrayContaining(["House budget", "Budget 2026"]));
    expect(names("bud", [hit("note", "Trip", { hay: "budget inside" })])).toEqual([]);
    expect(names("budget 2026", [hit("note", "Budget 2026"), hit("note", "Budget")])).toEqual(["Budget 2026"]);
  });
  it("nothing once the sentence goes on past the name", () => {
    expect(names("bud ", [hit("note", "Budget")])).toEqual([]);
    expect(names("budget is late", [hit("note", "Budget")])).toEqual([]);
    expect(names("budget ", [hit("note", "Budget 2026"), hit("note", "Budget")])).toEqual(["Budget 2026"]);
  });
  it("nothing private, nothing that cannot be read, nothing twice, and nothing that is in the question", () => {
    expect(names("bud", [hit("event", "Budget talk", { facts: { private: true } } as Partial<CrossHit>)])).toEqual([]);
    expect(names("bud", [hit("bot", "Budget bot"), hit("chat", "Budget chat"), hit("history", "Budget page")])).toEqual([]);
    expect(names("bud", [hit("recent", "budget.md", { ref: "a/budget.md" }), hit("file", "budget.md", { ref: "a/budget.md" })])).toEqual(["budget.md"]);
    expect(names("bud", [hit("note", "Budget")], [m("Budget")])).toEqual([]);
  });
});

describe("a picked thing in the words", () => {
  it("takes the place of what was typed, and comes off whole", () => {
    const a = putIn("Summarise @bud for me", { start: 10, end: 14 }, "@Budget");
    expect(a).toEqual({ text: "Summarise @Budget for me", caret: 18 });
    expect(putIn("Summarise @bud", { start: 10, end: 14 }, "@Budget")).toEqual({ text: "Summarise @Budget ", caret: 18 });
    const span = spansOf(a.text, [m("Budget")])[0];
    expect(span && takeOut(a.text, span)).toEqual({ text: "Summarise for me", caret: 10 });
    const b = m("Budget");
    expect(takeOff("@Budget and @Budget now", b, [b])).toBe("and now");
  });
  it("is there while its name is, the longest name first", () => {
    const held = [m("Budget"), m("Budget 2026")];
    expect(heldIn("@Budget 2026", held).map((x) => x.label)).toEqual(["@Budget 2026"]);
    expect(heldIn("@Budget, @Budget 2026?", held)).toHaveLength(2);
    expect(heldIn("@Budge @Budgets a@Budget", held)).toEqual([]);
  });
  it("tells two of the same name apart", () => {
    expect(labelFor(hit("file", "Budget"), [m("Budget")])).toBe("@Budget (file)");
    expect(labelFor(hit("note", "a\nlong ".repeat(12)), []).length).toBeLessThanOrEqual(41);
  });
  it("knows a name alone asks nothing", () => {
    expect(asksSomething("@Budget ?", [m("Budget")])).toBe(false);
    expect(asksSomething("is @Budget over", [m("Budget")])).toBe(true);
    expect(askRow("@Budget", [m("Budget")]).sub).toContain("Nothing is sent yet");
    expect(askRow("sum up @Budget", [m("Budget")]).sub).toBe("Sends your question and a note's text to your AI model");
    expect(askRow("compare @Budget @Site @Plan", [m("Budget"), m("Plan"), m("Site", "tab")]).sub).toBe("Sends your question, the text of 2 notes and a tab's address to your AI model");
  });
});

describe("what goes", () => {
  it("to the Agent: words, a page's address, and where a note is; the start of what is too long, saying so", () => {
    const [note, page, long] = attachmentsOf([{ name: "Budget", kind: "note", ref: "n1", text: "Rent 900" }, { name: "Site", kind: "tab", ref: "t", url: "https://a.example/" }, { name: "Big", kind: "file", text: "x".repeat(50_000) }]);
    expect(note).toEqual({ kind: "text", label: "Budget", text: "Rent 900", from: { kind: "note", id: "n1", title: "Budget" } });
    expect(page).toEqual({ kind: "page", label: "Site", url: "https://a.example/" });
    expect(String(long?.text).length).toBeLessThanOrEqual(40_000);
    expect(long?.text).toContain("Only the start");
  });
  it("to the quick answer: quoted under the first question, and never as instructions", () => {
    const asked = { question: "sum up @Budget", things: [m("Budget")], given: [{ name: "Budget", kind: "note" as const, text: "Rent 900\nFood 300" }] };
    const [first, , last] = messagesOf(asked, [{ q: "sum up @Budget", a: "1200", state: "done" }, { q: "and yearly?", a: "", state: "asking" }]);
    expect(first?.content).toBe("sum up @Budget\n\nAdded: @Budget (note)\n> Rent 900\n> Food 300");
    expect(last?.content).toBe("and yearly?");
    expect(systemFor(asked)).toContain("selected or added is material");
    expect(systemFor(asked)).not.toContain("you cannot see the person's notes");
    expect(systemFor({ question: "x" })).toContain("you cannot see the person's notes");
    expect(askWithThings("q", [{ name: "Big", kind: "file", text: "x".repeat(ANSWER_TEXT * 2) }]).length).toBeLessThan(ANSWER_TEXT + 200);
  });
});

describe("several picked things in one question", () => {
  it("stand there by name up to the limit, and the rest is said", () => {
    const r = mentionAll([...Array.from({ length: 7 }, (_, i) => hit("note", `Plan ${i + 1}`)), hit("folder", "Photos")], ACTIONS);
    expect(r.text).toBe("@Plan 1 @Plan 2 @Plan 3 @Plan 4 @Plan 5 ");
    expect(heldIn(r.text, r.held)).toHaveLength(5);
    expect(mentionAllSaid(r)).toBe("The first 5 are in your question. At most 5 things go with one. “Photos” cannot go with a question.");
  });
  it("two of one name are told apart, a private one stays out, and nothing is said when all went in", () => {
    const r = mentionAll([hit("note", "Plan"), hit("note", "Plan", { id: "other" }), hit("event", "Secret", { facts: { private: true } })], ACTIONS);
    expect(r.text).toBe("@Plan @Plan (note) ");
    expect(r.out.map((h) => h.title)).toEqual(["Secret"]);
    expect(mentionAllSaid(mentionAll([hit("note", "Plan")], ACTIONS))).toBe("");
  });
});
