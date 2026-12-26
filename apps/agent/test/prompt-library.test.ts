// The prompt library without a screen: blanks in the words, the message they make, finding one, and files of prompts.
import { expect, it } from "vitest";
import {
  blanksIn, byUse, draftProblem, draftTemplate, fillPrompt, findPrompts, foldersOf, missingBlanks, newPrompts, ownPrompts, promptsFile, readMarks, readPromptsFile,
  readyPrompts, renameBlank, slashLibrary, slashName, snippet, startDay, withMark, type PromptDraft,
} from "../src/core/promptLibrary";
import { slashSuggestions } from "../src/core/skills";
import { savedPrompt } from "../src/core/templates";
import type { PromptTemplate } from "../src/core/types";

const draft = (d: Partial<PromptDraft>): PromptDraft => ({ title: "Client update", words: "Write to {{Client}}", folder: "", blanks: [], ...d });
const kept = (id: string, d: Partial<PromptDraft>, taken: string[] = []): PromptTemplate => ({ ...draftTemplate(draft(d), taken, 5), id, createdAt: 1 });

it("reads each blank once, guesses what it takes, and keeps how it was set up", () => {
  const words = "To {{Client}} by {{ Due date }}: {{Their message}} in a {{Tone: warm, formal}} tone. {{client}} {{}}";
  expect(blanksIn(words)).toEqual([
    { name: "Client", kind: "text" }, { name: "Due date", kind: "date" }, { name: "Their message", kind: "long" }, { name: "Tone", kind: "choice", options: ["warm", "formal"] },
  ]);
  expect(blanksIn("{{Client}}", [{ name: "client", kind: "note", optional: true }])).toEqual([{ name: "Client", kind: "note", optional: true }]);
  expect(renameBlank("{{Client}} and {{client}} and {{Other}}", "Client", "Who")).toBe("{{Who}} and {{Who}} and {{Other}}");
});

it("makes the message: $ stays, and a line that was only there for an empty blank goes", () => {
  const words = "Write to {{Client}}, under $100.\nTone: {{Tone}}\n- {{Extra}}\nSay {{Extra}} nicely.\nTone: {{Tone}}, for {{Client}}";
  const blanks = blanksIn(words).map((b) => (b.name === "Client" ? b : { ...b, optional: true }));
  expect(missingBlanks(blanks, {}).map((b) => b.name)).toEqual(["Client"]);
  expect(fillPrompt(words, blanks, { client: "$& Co" })).toBe("Write to $& Co, under $100.\nSay nicely.\nTone:, for $& Co");
});

it("leaves the braces of a message kept before blanks existed as they were typed", () => {
  const old: PromptTemplate = { ...savedPrompt("Explain {{x}} in this template", []), id: "tpl_1", createdAt: 1 };
  const [p] = ownPrompts([old]);
  expect(p).toMatchObject({ words: "Explain {{x}} in this template", blanks: [] });
  expect(snippet(p!)).toBe("Explain {{x}} in this template");
});

it("stores a draft so that its words come back exactly, and says what is wrong with one", () => {
  const t = kept("a", { words: "Pay $1 to {{Who: Ana, Ben}} or $$", folder: " Work " });
  expect(ownPrompts([t])[0]).toMatchObject({ name: "client-update", title: "Client update", folder: "Work", words: "Pay $1 to {{Who}} or $$", blanks: [{ name: "Who", kind: "choice", options: ["Ana", "Ben"] }] });
  expect(draftProblem(draft({ title: " " }), [])?.at).toBe("title");
  expect(draftProblem(draft({ words: "" }), [])?.at).toBe("words");
  expect(draftProblem(draft({ blanks: [{ name: "Client", kind: "choice", options: ["one"] }] }), [])).toMatchObject({ at: "blank", blank: "Client" });
  expect(draftProblem(draft({ name: "/skill" }), ["skill"])?.at).toBe("name");
  expect(draftProblem(draft({}), [])).toBeUndefined();
  expect(slashName("Résumé, please!", ["resume-please"])).toBe("resume-please-2");
});

it("puts favourites and the ones used last first, and finds by name before words", () => {
  const marks = withMark(withMark({}, "b", () => ({ at: 9, n: 1 })), "c", () => ({ fav: true }));
  const own = ownPrompts([kept("a", { title: "Standup", words: "Client news" }), kept("b", { title: "Client update", folder: "Work" }), kept("c", { title: "Trip", words: "Pack for {{Place}}", folder: "work" })], marks);
  expect(byUse(own).map((p) => p.id)).toEqual(["c", "b", "a"]);
  expect(findPrompts(own, "client").map((p) => p.id)).toEqual(["b", "a"]);
  expect(foldersOf(own)).toEqual([{ name: "Work", count: 2 }]);
  expect(readMarks({ a: { fav: "yes", at: -1 }, b: 3 })).toEqual({ a: {} });
});

it("lists the person's own under / at once, and Mini's only for letters typed", () => {
  const own = ownPrompts([kept("a", { title: "Client update" })]), ready = readyPrompts();
  expect(slashLibrary(own, ready, "").map((p) => p.id)).toEqual(["a"]);
  expect(slashLibrary(own, ready, "meeting").every((p) => p.ready)).toBe(true);
  expect(slashSuggestions("/client", [], [], 12, [], slashLibrary(own, ready, "client"))[0]).toMatchObject({ name: "client-update", title: "Client update", kind: "saved", description: "Write to [Client]" });
});

it("gives every prompt that comes with Mini a name of its own, a folder and blanks that can be asked", () => {
  const ready = readyPrompts();
  expect(new Set(ready.map((p) => p.name)).size).toBe(ready.length);
  for (const p of ready) {
    expect(p.folder).not.toBe("");
    expect(draftProblem({ title: p.title, words: p.words, folder: p.folder, blanks: p.blanks }, []), p.title).toBeUndefined();
  }
});

it("writes a file it reads back whole, and leaves out what is here already", () => {
  const own = ownPrompts([kept("a", { words: "Pay $1 to {{Who: Ana, Ben}}", folder: "Work" })], { a: { fav: true } });
  const back = readPromptsFile("mini-prompts.json", promptsFile(own));
  expect(back).toEqual([{ title: "Client update", name: "client-update", folder: "Work", words: "Pay $1 to {{Who}}", blanks: own[0]!.blanks, fav: true }]);
  expect(newPrompts(back, own)).toEqual({ fresh: [], known: 1 });
});

it("reads lists of other apps and a text file, and refuses the rest in a sentence", () => {
  const other = readPromptsFile("x.json", JSON.stringify([{ command: "/standup", name: "Standup", content: 'For {{day | date:required}} in {{how | select:options=["short","full"]}}', tags: ["Work"] }, { act: "Poet", prompt: "Be a poet" }, { nothing: 1 }]));
  expect(other).toMatchObject([{ title: "Standup", name: "standup", folder: "Work", blanks: [{ name: "day", kind: "date" }, { name: "how", kind: "choice", options: ["short", "full"], optional: true }] }, { title: "Poet", words: "Be a poet" }]);
  expect(readPromptsFile("weekly-review.md", "# Weekly review\n\nLook back on {{Week}}")).toMatchObject([{ title: "Weekly review", words: "Look back on {{Week}}" }]);
  expect(() => readPromptsFile("a.json", "{nope")).toThrow("a.json is not a file of prompts");
  expect(() => readPromptsFile("a.json", "[]")).toThrow("There are no prompts in a.json");
});

it("starts a date blank from the day it is used", () => {
  const now = new Date(2026, 11, 31, 23, 30);
  expect([startDay("today", now), startDay("tomorrow", now), startDay("soon", now)]).toEqual(["2026-12-31", "2027-01-01", ""]);
});
