// Finding an app by what it does, over the manifests of the apps that come with Mini, and the reason a card gives.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bestFirst, findIn, hitsIn, queryWords, whyFound, type Findable } from "./findApps";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../../../../apps");
const APPS: (Findable & { name: string })[] = readdirSync(dir).flatMap((d) => {
  const file = join(dir, d, "manifest.json");
  if (!existsSync(file)) return [];
  const manifest = JSON.parse(readFileSync(file, "utf8")) as { id: string; name: string; description: string };
  return [{ packageId: manifest.id, name: manifest.name, description: manifest.description, manifest }];
});
const find = (q: string) => bestFirst(APPS.filter((a) => findIn(a, q)), q).map((a) => a.name);

describe("a search by need", () => {
  it.each([
    ["rent", "Bills"], ["words to learn", "Flashcards"], ["birthday", "Keep in touch"], ["birthdays", "Keep in touch"], ["cooking", "Cookbook"], ["shopping list", "Cookbook"],
    ["who owes me", "Shared costs"], ["split bills", "Shared costs"], ["budget", "Spending"], ["holiday", "Trips"], ["warranty", "Belongings"], ["laundry", "Chores"],
    ["passwords", "Vault"], ["calendar", "Schedule"], ["to-do list", "Notes"],
  ])("“%s” puts %s first", (q, name) => {
    expect(find(q)[0]).toBe(name);
  });

  it("an app's own name still comes first", () => {
    expect(find("notes")[0]).toBe("Notes");
    expect(find("board")[0]).toBe("Board");
    expect(find("term")[0]).toBe("Terminal");
  });

  it("a word inside another word is not a match", () => {
    const e = { name: "Clock", description: "Shows the current time in different places" };
    expect(findIn(e, "rent")).toBeUndefined();
    expect(findIn(e, "curr")).toEqual({ rank: 2 });
    expect(findIn({ name: "Notes" }, "ote")).toEqual({ rank: 1 }); // a name is short: any part of it finds it
  });

  it("finds an exact id and a maker, and nothing for nonsense", () => {
    expect(findIn({ name: "Purse", packageId: "com.acme.purse" }, "com.acme.purse")).toBeDefined();
    expect(findIn({ name: "Purse", publisher: "Lantern Labs" }, "lantern")).toBeDefined();
    expect(find("zebra")).toEqual([]);
  });
});

describe("the reason", () => {
  const by = (name: string) => { const a = APPS.find((x) => x.name === name); if (!a) throw new Error(name); return a; };
  it("is said when the card does not show it, and left out when it does", () => {
    expect(whyFound(by("Bills"), "rent")).toBe("Helps with rent");
    expect(whyFound(by("Flashcards"), "vocabulary")).toBe("Helps with vocabulary");
    expect(whyFound(by("Keep in touch"), "birthday")).toBeUndefined();
    expect(whyFound(by("Bills"), "Bill")).toBeUndefined();
    expect(whyFound(by("Bills"), "")).toBeUndefined();
  });
  it("names something the app can do, or quotes the place in a long description", () => {
    expect(whyFound({ name: "Purse", manifest: { actions: [{ title: "Convert a currency" }] } }, "currency")).toBe("Can do: Convert a currency");
    const long = `${"Keeps everything you write in one calm place on your own computer. ".repeat(2)}It also makes a poster from any page.`;
    expect(whyFound({ name: "Paper", description: long }, "poster")).toBe("“…also makes a poster from any page”");
  });
  it("a publisher's keywords count", () => {
    expect(whyFound({ name: "Purse", description: "Money, sorted", keywords: ["pension"] }, "pension")).toBe("Helps with pension");
  });
});

describe("what is marked", () => {
  const marked = (t: string, q: string) => hitsIn(t, q).map(([a, b]) => t.slice(a, b));
  it("marks the phrase, else the start of each word it meets", () => {
    expect(marked("Timer", "TIM")).toEqual(["Tim"]);
    expect(marked("Learn words, names and facts", "words to learn")).toEqual(["Learn", "words"]);
    expect(marked("The current time", "rent")).toEqual([]);
    expect(marked("Timer", "")).toEqual([]);
  });
  it("leaves out the small words, unless there is nothing else", () => {
    expect(queryWords("words to learn")).toEqual(["words", "learn"]);
    expect(queryWords("my app")).toEqual(["my", "app"]);
    expect(queryWords("to-do list")).toEqual(["todo", "list"]);
  });
});
