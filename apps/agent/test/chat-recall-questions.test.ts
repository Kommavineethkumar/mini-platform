// Looking back with a question: a person rarely says the very words of the earlier chat, so when no chat holds every word
// the ones that hold most of them come back (core/store.ts `nearestTextSearch`), behind the same walls.
import { describe, expect, it } from "vitest";
import { recallSearch } from "../src/core/recall";
import { AgentStore, MemoryKv, questionWords } from "../src/core/store";
import type { Conversation } from "../src/core/types";

const T = Date.UTC(2026, 11, 8, 12);
const CHATS: [string, string, string, string][] = [
  ["boiler", "Boiler replacement", "Which boiler should we buy?", "We settled on the Vaillant ecoTEC. The fitter comes on 14 January and it costs 2,400 euros."],
  ["trip", "Lisbon in May", "Plan four days in Lisbon", "You chose the hotel in Alfama, two nights, then Sintra by train."],
  ["car", "Car insurance renewal", "Compare these three quotes", "Admiral was the cheapest at 412 pounds with a 250 excess."],
  ["cake", "Birthday cake for Mina", "A cake without nuts", "Lemon sponge with elderflower icing. Mina is allergic to nuts, so check the marzipan."],
  ["logo", "Logo ideas", "Make the logo simpler", "We kept the blue leaf and dropped the gradient."],
  ["server", "Server keeps restarting", "Why does the web server restart every night?", "The nightly backup used all the memory. I moved it to 4 am and set a limit of 2 GB."],
  ["garden", "Vegetable beds", "What can I plant in October?", "Garlic and broad beans now, tomatoes under glass from March."],
  ["school", "Letter to the school", "Write to the head teacher about lunch", "The letter asks for a later lunch break for year 4."],
  ["tax", "Tax return 2025", "Which receipts do I still need?", "Three are missing: the laptop, the train to Leeds and the desk."],
  ["run", "Half marathon plan", "Train me for a half marathon", "Three runs a week, the long one on Sunday, up to 18 km."],
  ["kitchen", "Kitchen quotes", "Compare the kitchen fitters", "Harbour Kitchens is dearer but includes the worktop. The other two charge for it."],
  ["spanish", "Spanish verbs", "Quiz me on the past tense", "You mix up ser and ir in the preterite."],
  ["book", "Book club", "What should we read next?", "The group picked The Remains of the Day for February."],
  ["dentist", "Dentist letter", "What does this letter mean?", "The crown on the upper left tooth needs replacing. It is not urgent."],
  ["budget", "Monthly budget", "Where did the money go?", "Eating out was a third over plan. You wanted to cap it at 150."],
  ["wifi", "Wifi in the attic", "The signal is bad upstairs", "A mesh point on the landing fixed it. The password stays the same."],
];
/** [what the person asks, the chat it is about] */
const TUNED: [string, string][] = [
  ["what did we decide about the boiler?", "boiler"], ["which hotel did I choose for Lisbon", "trip"], ["who was the cheapest car insurer", "car"],
  ["why did the server restart at night", "server"], ["what was Mina allergic to", "cake"], ["when is the fitter coming for the boiler", "boiler"],
  ["which book did the group pick", "book"], ["how much did we want to spend on eating out", "budget"],
];
/** Written after the scoring was settled, and not used to change it. */
const HELD_OUT: [string, string][] = [
  ["the receipts that were missing for my taxes", "tax"], ["what should I plant in the garden in autumn: garlic?", "garden"], ["how long is the longest run in my marathon training", "run"],
  ["did the kitchen quote include a worktop?", "kitchen"], ["what we said about the school lunches", "school"], ["did the dentist say the tooth was urgent?", "dentist"],
  ["how did we fix the wifi upstairs?", "wifi"], ["what colour was the leaf in the logo", "logo"], ["which Spanish verbs do I get wrong", "spanish"], ["the icing on that birthday cake", "cake"],
];

async function world(extra: Conversation[] = []) {
  const store = new AgentStore(new MemoryKv());
  for (const [i, [id, title, asked, said]] of CHATS.entries()) {
    await store.saveConversation({ id, title, createdAt: T - i, updatedAt: T - i * 86_400_000, items: [{ kind: "user", id: `${id}_u`, text: asked, at: T }], history: [{ role: "user", content: asked }, { role: "assistant", content: said }] } as unknown as Conversation);
  }
  for (const c of extra) await store.saveConversation(c);
  return store;
}
const top = async (store: AgentStore, q: string, n = 3) => (await recallSearch(store, { query: q, limit: n })).map((h) => h.id);

describe("looking back at earlier chats with a question", () => {
  it("finds the chat a question is about among the first three", async () => {
    const store = await world();
    const count = async (set: [string, string][], find: (q: string) => Promise<string[]>) => {
      let n = 0;
      for (const [q, id] of set) if ((await find(q)).includes(id)) n++;
      return n;
    };
    const every = (q: string) => store.fullTextSearch(q, { limit: 3 }).then((h) => h.map((x) => x.id));
    const got = { tuned: await count(TUNED, (q) => top(store, q)), heldOut: await count(HELD_OUT, (q) => top(store, q)), first: await count([...TUNED, ...HELD_OUT], (q) => top(store, q, 1)), everyWord: await count([...TUNED, ...HELD_OUT], every) };
    if (process.env.EVAL_REPORT === "1") console.log(got, "of", TUNED.length, HELD_OUT.length);
    expect(got.tuned).toBe(TUNED.length);
    expect(got.heldOut).toBeGreaterThanOrEqual(8);
    expect(got.everyWord).toBeLessThanOrEqual(1);
  });

  it("keeps to the chats that hold every word when there are any, and finds nothing for what was never said", async () => {
    const store = await world();
    expect(await top(store, "boiler")).toEqual(["boiler"]);
    expect(await top(store, "how do submarines work")).toEqual([]);
    expect(await top(store, "what did we talk about")).toEqual([]);
  });

  it("shows the words it found, and never a walled chat's", async () => {
    const at = { createdAt: T, updatedAt: T + 1, items: [], history: [{ role: "user", content: "The boiler decision is SECRET" }] };
    const store = await world([{ id: "bot", title: "Boiler decided", bot: true, ...at }, { id: "mail", title: "Boiler decided", mailOf: "b", ...at }] as unknown as Conversation[]);
    const hits = await recallSearch(store, { query: "what did we decide about the new boiler and its fitter" });
    // The kitchen chat speaks of fitters too: it comes along, after the one that holds the whole question.
    expect(hits.map((h) => h.id)).toEqual(["boiler", "kitchen"]);
    expect(hits[0].preview).toContain("fitter");
    expect(JSON.stringify(hits)).not.toContain("SECRET");
  });

  it("asks the index word by word in a long list, and reads every chat when it cannot answer", async () => {
    const more = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, title: `Chat ${i}`, createdAt: 1, updatedAt: 1, items: [], history: [{ role: "user", content: "nothing here" }] })) as unknown as Conversation[];
    const store = await world(more);
    const asked: string[][] = [];
    const find = (answer: (w: string) => string[] | undefined) => recallSearch(store, { query: "what did we decide about the boiler fitter?", candidateKeys: async (w) => { asked.push([...w]); return answer(w[0]); } });
    expect((await find((w) => (w === "boiler" ? ["conv:boiler"] : []))).map((h) => h.id)).toEqual(["boiler"]);
    expect(asked.slice(-2)).toEqual([["boiler"], ["fitter"]]);
    expect((await find(() => undefined)).map((h) => h.id)).toEqual(["boiler", "kitchen"]);
  });

  it("knows what a question is about in other scripts too", () => {
    expect(questionWords("What did we decide about the new prices?")).toEqual(["new", "pric"]);
    expect(questionWords("보일러 언제")).toEqual(["보일러", "언제"]);
    expect(questionWords(7)).toEqual([]);
  });
});
