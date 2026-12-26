// Dictated words: spelled the person's way, saved texts, and a style per place. Everything here runs on the device and is the same each time.
import { describe, expect, it } from "vitest";
import { applyAllFixes, applyFixes, changedLine, dictate, dictateLive, filled, hintFor, parseSharedWords, phraseKey, soundOf, type Lexicon, type StyleId } from "../src/dictation";

const words = (o: Partial<Lexicon>): Lexicon => ({ fixes: [], terms: [], snippets: [], ...o });
const terms = (...t: string[]) => words({ terms: t });
const say = (heard: string, w: Lexicon) => dictate(heard, w).text;
const as = (style: StyleId, heard: string, lang = "en-IN", w = words({})) => dictate(heard, w, { style, lang }).text;

describe("names and terms", () => {
  it("writes a term its way however it was capitalised, in one word or two", () => {
    expect(say("the github repo and Git Hub actions", terms("GitHub"))).toBe("the GitHub repo and GitHub actions");
    expect(say("ask mini max about it", terms("MiniMax"))).toBe("ask MiniMax about it");
    expect(say("Deploy kuber netes now", terms("Kubernetes"))).toBe("Deploy Kubernetes now");
    expect(say("Talk to anne-marie", terms("Anne Marie"))).toBe("Talk to Anne Marie");
  });
  it("keeps possessives and punctuation, and takes the longest name first", () => {
    expect(say("Pria's plan, Pria’s car (Pria).", words({ fixes: [{ from: "Pria", to: "Priya" }] }))).toBe("Priya's plan, Priya’s car (Priya).");
    expect(say("the new york times", terms("New York", "New York Times"))).toBe("the New York Times");
  });
  it("hears a name by its sound only where it cannot be an ordinary word", () => {
    expect(say("Mail Sofia and Bryan", terms("Sophia", "Brian"))).toBe("Mail Sophia and Brian");
    expect(say("we moved to kubernetis", terms("Kubernetes"))).toBe("we moved to Kubernetes");
    expect(say("we chose it. Chose the blue one", terms("Chase"))).toBe("we chose it. Chose the blue one");
    expect(say("I will ask Will, and may ask May", terms("Will", "May"))).toBe("I will ask Will, and may ask May");
    expect(say("set up the call and resume it", terms("Setup", "Résumé"))).toBe("set up the call and resume it");
    expect(say("three Sofias", terms("Sofia"))).toBe("three Sofias");
    expect(say("Call Marc", terms("Mark"))).toBe("Call Marc");
  });
  it("puts accents back on a name, and works in other scripts", () => {
    expect(say("Email Zoe and Jose", terms("Zoë", "José"))).toBe("Email Zoë and José");
    expect(say("напиши анне", terms("Анне"))).toBe("напиши Анне");
    expect(say("प्रिया को भेजो", words({ fixes: [{ from: "प्रिया", to: "प्रिया शर्मा" }] }))).toBe("प्रिया शर्मा को भेजो");
    expect(applyFixes("田中産に送って", [{ from: "田中産", to: "田中さん" }])).toBe("田中さんに送って");
  });
  it("leaves links, mail addresses, paths, file names, tags and code alone", () => {
    const w = words({ fixes: [{ from: "mini", to: "Mini" }, { from: "docs", to: "Docs" }] });
    const text = "see https://mini.dev/docs and mini@docs.io, /home/mini/docs, docs.md, #mini, @mini, `mini docs`, mini_docs";
    expect(say(`${text} for mini`, w)).toBe(`${text} for Mini`);
  });
  it("does not go over a word twice", () => {
    expect(say("a b", words({ fixes: [{ from: "a", to: "b" }, { from: "b", to: "c" }] }))).toBe("b c");
    expect(say("cost (usd) $& 1", words({ fixes: [{ from: "(usd)", to: "$&" }] }))).toBe("cost $& $& 1");
  });
  it("finds a word that starts inside a longer one", () => {
    expect(applyFixes("ana anab ana b", [{ from: "ana b", to: "X" }, { from: "anab", to: "Y" }])).toBe("ana Y X");
  });
  it("gives a team's fixes what the person's own left, and never the whole of what was said", () => {
    const team = [{ from: "Cooper Netties", to: "Kubernetes" }];
    expect(applyAllFixes("Ask about Cooper Netties", [], team)).toBe("Ask about Kubernetes");
    expect(applyAllFixes("Cooper Netties", [], team)).toBe("Cooper Netties");
    expect(applyAllFixes("Ask Cooper Netties", [{ from: "Netties", to: "Netty" }], team)).toBe("Ask Cooper Netty");
  });
});

describe("saved texts", () => {
  const w = words({ fixes: [{ from: "Pria", to: "Priya" }], snippets: [
    { say: "my home address", text: "12 Lake Road, Pune 411001" }, { say: "address", text: "short" }, { say: "email sign off", text: "Best,\nVik" },
    { say: "Priya's desk", text: "Desk 4B" }, { say: "loop one", text: "loop two" }, { say: "loop two", text: "loop one" }, { say: "book a call", text: "https://cal.example/vik" },
  ] });
  it("puts the text where the phrase was said, the longest phrase first", () => {
    expect(say("Send it to my home address, thanks", w)).toBe("Send it to 12 Lake Road, Pune 411001, thanks");
    expect(say("My home address.", w)).toBe("12 Lake Road, Pune 411001");
    expect(say("See you soon. Email sign-off.", w)).toBe("See you soon. Best,\nVik");
    expect(say("Go to Pria's desk and wait", w)).toBe("Go to Desk 4B and wait");
    expect(say("Go to book a call.", w)).toBe("Go to https://cal.example/vik");
  });
  it("does not expand what it wrote, or part of a longer word", () => {
    expect(say("say loop one now", w)).toBe("say loop two now");
    expect(say("readdress it", w)).toBe("readdress it");
  });
  it("keeps the phrase after “literal”", () => { expect(say("Type literal my home address here", w)).toBe("Type my home address here"); });
  it("fills in the day and the time", () => {
    const now = new Date(2026, 11, 26, 9, 5);
    expect(filled("{Date}, {day} {time}. Due {tomorrow}. {name}", now, "en-GB").replace(" 09:", " 9:")).toBe("26 December 2026, Saturday 9:05. Due 27 December 2026. {name}");
    expect(dictate("stamp it", words({ snippets: [{ say: "stamp it", text: "Seen {date}" }] }), { now, locale: "en-GB" }).text).toBe("Seen 26 December 2026");
  });
  it("compares phrases without capitals and marks", () => { expect(phraseKey(" My  E-mail, sign–off! ")).toBe("my e mail sign off"); });
});

describe("writing styles", () => {
  it("as spoken changes nothing but words", () => { expect(as("said", "um so the the plan new line next")).toBe("um so the the plan new line next"); });
  it("tidy sentences: no fillers, capitals and an end", () => {
    expect(as("tidy", "um, so I think, uh, the the plan is fine. we ship on friday")).toBe("So I think, the plan is fine. We ship on friday.");
    expect(as("tidy", "erm can you send it to me")).toBe("Can you send it to me");
    expect(as("tidy", "buy milk")).toBe("Buy milk");
    expect(as("tidy", "i know i'm late, e.g. by an hour")).toBe("I know I'm late, e.g. by an hour.");
  });
  it("spoken breaks and lists, and not the words for them", () => {
    expect(as("tidy", "Shopping. new line bullet point milk bullet point brown eggs. new paragraph that is all for now")).toBe("Shopping.\n- Milk\n- Brown eggs.\n\nThat is all for now.");
    expect(as("tidy", "we need a new line of shoes and the new line items there")).toBe("We need a new line of shoes and the new line items there.");
  });
  it("a short line: one line, no full stop", () => {
    expect(as("short", "Um, call the bank tomorrow.")).toBe("Call the bank tomorrow");
    expect(as("short", "call the bank. new line ask about the loan.")).toBe("Call the bank. Ask about the loan");
    expect(as("short", "bring pens, paper, etc.")).toBe("Bring pens, paper, etc.");
  });
  it("formal and casual only where there is one way to write it", () => {
    expect(as("formal", "I'm sorry, we can't come and it's late")).toBe("I am sorry, we cannot come and it's late.");
    expect(as("formal", "Don't we have to go? Won't do")).toBe("Don't we have to go? Will not do");
    expect(as("casual", "I am sorry, we cannot come. You know who you are.")).toBe("I'm sorry, we can't come. You know who you are");
  });
  it("keeps a word another language needs", () => {
    expect(as("tidy", "Wir treffen uns um 5 Uhr, ähm, im Büro.", "")).toBe("Wir treffen uns um 5 Uhr, im Büro.");
    expect(as("tidy", "um 5 Uhr", "de-DE")).toBe("Um 5 Uhr");
    expect(as("tidy", "明日の会議", "ja")).toBe("明日の会議");
  });
  it("does not touch a name or a saved text", () => {
    const w = words({ terms: ["iPhone"], snippets: [{ say: "sign off now", text: "um, cheers.\nvik" }] });
    expect(as("tidy", "iphone is on the desk here", "en", w)).toBe("iPhone is on the desk here.");
    expect(as("short", "thanks sign off now", "en", w)).toBe("Thanks um, cheers.\nvik");
  });
  it("is the same when it goes over its own output", () => {
    for (const s of ["tidy", "short", "formal", "casual"] as const) for (const t of ["um so the plan is good, right. i think so", "bullet point one bullet point two", "We cannot. new line go home now please", "ok"]) {
      const once = as(s, t);
      expect(as(s, once)).toBe(once);
    }
  });
});

describe("what was changed", () => {
  it("is told, with the exact words that were heard", () => {
    const d = dictate("um mail Pria my home address please", words({ fixes: [{ from: "Pria", to: "Priya" }], snippets: [{ say: "my home address", text: "12 Lake Road" }] }), { style: "tidy", lang: "en" });
    expect(d).toEqual({ heard: "um mail Pria my home address please", text: "Mail Priya 12 Lake Road please.", changes: [
      { kind: "word", from: "Pria", to: "Priya" }, { kind: "snippet", from: "my home address", to: "12 Lake Road" }, { kind: "style", from: "um mail Priya 12 Lake Road please", to: "Mail Priya 12 Lake Road please." }] });
    expect(changedLine(d.changes)).toBe("1 word, a snippet and the style");
    expect(dictate("All good.", words({})).changes).toEqual([]);
  });
});

describe("while it is still being said", () => {
  const w = words({ fixes: [{ from: "Pria", to: "Priya" }, { from: "Pria Shah", to: "Priya Shah" }], terms: ["GitHub"], snippets: [{ say: "home address", text: "x" }] });
  it("spells what is settled and leaves the word still coming", () => {
    expect(dictateLive("Email Pria. ", "then git", w)).toBe("Email Priya. then git");
    expect(dictateLive("", "email Pria", w)).toBe("email Pria");
    expect(dictateLive("", "email Pria about the", w)).toBe("email Priya about the");
    expect(dictateLive("home address ", "", w)).toBe("home address ");
  });
});

describe("the hint and the link", () => {
  it("has the names and nothing that is saved under a phrase, and an end", () => {
    expect(hintFor(words({ terms: ["Priya", "GitHub"], fixes: [{ from: "x", to: "priya" }, { from: "Pria", to: "Preeya" }], snippets: [{ say: "a b", text: "secret" }] }))).toBe("Priya, GitHub, Preeya");
    expect(hintFor(terms(...Array.from({ length: 300 }, (_, i) => `Name${i}`))).length).toBeLessThanOrEqual(600);
  });
  it("believes only what is what it should be", () => {
    expect(parseSharedWords({ fixes: [{ from: "a", to: "b" }, { from: 1 }, null], terms: ["A", 3, ""], snippets: [{ say: "x y", text: "z" }, {}], style: "odd" })).toEqual({ fixes: [{ from: "a", to: "b" }], team: [], terms: ["A"], snippets: [{ say: "x y", text: "z" }], style: "said" });
    expect(parseSharedWords("no")).toBeNull();
  });
  it("sounds: the same for two spellings of a name", () => { expect([soundOf("Sofia"), soundOf("Kathryn"), soundOf("Анна")]).toEqual([soundOf("Sophia"), soundOf("Catherine"), ""]); });
});
