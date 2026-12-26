// Finding an app by what it does, over the manifests of the apps that come with Mini, and the reason a card gives.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bestFirst, findIn, hitsIn, queryWords, meantSearch, whyFound, type Findable } from "./findApps";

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

  // What a person who has never heard of these apps would type, in the English they speak.
  it.each([
    ["Spending", "expense|expenses|write down expenses|expense tracker|track expenses|money|budget|budgeting|spend|personal finance|finance|kharcha|savings|cash|bookkeeping|where does my money go|receipts"],
    ["Bills", "subscription|subscriptions|renewal|subscription renewal|remember a subscription|rent|emi|electricity bill|council tax|utilities|direct debit|standing order|autopay|due date|loan|mobile recharge|netflix|cancel subscription"],
    ["Shared costs", "split|split a dinner|split bill|split the bill|splitwise|owe|who owes me|roommates|flatmates|group expenses|settle up|iou|shared expenses|tricount"],
    ["Cookbook", "recipe|recipes|keep a recipe|cook|cooking|meal|meal plan|meal planner|dinner|lunch|food|grocery|groceries|shopping list|tiffin|bake|baking|ingredients|what to cook|kitchen"],
    ["Flashcards", "vocabulary|vocab|learn words|learn a language|language|spanish|revision|study|exam|quiz|anki|memorise|memorize|cards|learn"],
    ["Chores", "filter|change the filter|when was the filter changed|cleaning|clean|housework|household|maintenance|laundry|bins|trash|rubbish|garbage|hoover|vacuum|service the car|water plants|plants|jobs around the house|dusting|repair"],
    ["Belongings", "warranty|guarantee|find a warranty|receipt|inventory|serial number|things i own|home inventory|stuff|possessions|lent|manual|appliances"],
    ["Trips", "holiday|vacation|plan a holiday|travel|trip|flight|hotel|packing|packing list|itinerary|tour|journey|weekend away|visa|passport|holidays"],
    ["Keep in touch", "birthday|remember a birthday|birthdays|bday|contacts|address book|phone book|friends|family|anniversary|gift|gift ideas|relatives|call mum|call mom|crm"],
    ["Habits", "routine|build a routine|streak|streaks|habit|habit tracker|exercise|workout|gym|meditation|yoga|water|drink water|morning routine|goals|resolution|quit smoking|daily"],
  ])("%s is first or second for its everyday words", (name, words) => {
    expect(words.split("|").filter((w) => !find(w).slice(0, 2).includes(name))).toEqual([]);
  });

  it.each([["recipie", "recipe", "Cookbook"], ["warrenty", "warranty", "Belongings"], ["vaccum", "vacuuming", "Chores"], ["birtday", "birthday", "Keep in touch"], ["expnses", "expenses", "Spending"]])("a slip is read for what was meant: %s", (typed, meant, name) => {
    expect(find(typed)).toEqual([]);
    expect(meantSearch(APPS, typed)).toBe(meant);
    expect(find(meant)[0]).toBe(name);
  });
  it("nothing is guessed when the words are found, or are like nothing here", () => {
    for (const q of ["recipe", "zebra", "", "xqzt"]) expect(meantSearch(APPS, q)).toBeNull();
  });
  it("a word is not another that is spelled a little like it", () => {
    expect(findIn({ name: "Diary", description: "Look at them again" }, "theme")).toBeUndefined();
  });
  it("a longer word is not the shorter one it begins with", () => {
    expect(findIn({ name: "Diary", description: "Plan your week" }, "plants")).toBeUndefined();
    expect(findIn({ name: "Diary", description: "Plan your week" }, "planner")).toBeDefined();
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
