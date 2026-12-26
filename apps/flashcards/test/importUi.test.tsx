// @vitest-environment happy-dom
// Importing and exporting in the real view, on the real worker.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ host: null as unknown as TestHost, fail: 0, calls: 0, handled: {} as Record<string, (input: unknown) => unknown> }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (action === "flashcards.import.v1" && ++h.calls === h.fail) throw new Error("Mini is not answering.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { actor: { kind: "app", appId: "dev.mini.flashcards" } })));
  };
  return { mini: { handle: (name: string, fn: (input: unknown) => unknown) => { h.handled[name] = fn; return () => { delete h.handled[name]; }; }, call, typed: () => ({ call }), on: () => () => undefined, onViewParams: () => () => undefined, settings: {}, ui: { setTitle: () => undefined } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void, saved: Blob[] = [], names: string[] = [];
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 18)); }); };
beforeEach(async () => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = h.host.clock.install();
  Object.assign(h, { fail: 0, calls: 0 }); saved = []; names = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved.push(b as Blob); return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await h.host.run(worker, "flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "el pan", back: "bread" }] });
  await act(async () => { render(<App />, root); }); await settle();
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); vi.restoreAllMocks(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const find = <T extends HTMLElement = HTMLElement>(name: string | RegExp): T => {
  const all = [...document.querySelectorAll<T>("button, input, select")], hit = all.find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No ${name}. There are: ${all.map(nameOf).join(" | ")}`);
  return hit;
};
const press = async (name: string | RegExp) => { await act(async () => { find(name).click(); }); await settle(); };
const give = async (name: string, text: BlobPart) => {
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
};
const choose = async (name: string, value: string) => { const e = find<HTMLSelectElement>(name); await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
/** A file handed over by Mini's "Bring something in". */
const bring = async (name: string, body: BlobPart, id = "1") => { let said: unknown; await act(async () => { said = h.handled["file.bring"]?.({ id, file: new File([body], name) }); }); await settle(); return said; };
const text = () => document.body.textContent ?? "";
const decks = async () => (await h.host.run<{ decks: { name: string; cards: number }[] }>(worker, "flashcards.decks.list.v1", {})).decks.map((d) => [d.name, d.cards]);
const importing = async () => { await press("More"); await press("Import"); };

it("shows what an Anki file would add, adds it to the decks it names, and takes it back", async () => {
  await importing();
  await give("notes.txt", "#separator:tab\n#html:true\n#deck column:1\n#tags column:4\nspanish\tel pan\tloaf\t\nspanish\tla sal\tsalt\tfood\nFrench\tle lait\tmilk\t\nFrench\t<img src='x'>\tcat\t\n");
  expect(text()).toContain("2 cards to add, in 2 decks.");
  expect(text()).toContain("1 card is already here");
  expect(text()).toContain("pictures and sounds, tags and when Anki would show each card next");
  expect(text()).toContain("1 row is left out");
  await press("Add 2 cards");
  expect(await decks()).toEqual([["French", 1], ["Spanish", 2]]);
  await press("Undo");
  expect(await decks()).toEqual([["Spanish", 1]]);
  expect(text()).toContain("Took back 2 cards from notes.txt.");
});
it("lets the person choose the columns and the deck, and offers the way back later", async () => {
  await importing();
  await give("w.csv", "Nr,Wort,Satz,Englisch\n1,das Brot,Ich esse Brot,bread\n2,die Milch,Milch ist gut,milk\n");
  expect(find<HTMLInputElement>("The first row has the column names").checked).toBe(true);
  await choose("Front", "1"); await choose("Back", "3"); await choose("Put them in", (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id ?? "");
  expect(text()).toContain("2 cards to add to Spanish.");
  await press("Add 2 cards");
  expect((await h.host.run<{ cards: { front: string; back: string }[] }>(worker, "flashcards.deck.get.v1", { deck: "Spanish" })).cards.map((c) => [c.front, c.back])).toEqual([["el pan", "bread"], ["das Brot", "bread"], ["die Milch", "milk"]]);
  await importing();
  expect(text()).toContain("Last import: 2 cards from w.csv");
  await press("Take them back");
  expect(await decks()).toEqual([["Spanish", 1]]);
});
it("puts the cards of a shared deck's name in a deck of the person's own, the same one again the next time", async () => {
  await h.host.run(worker, "flashcards.team.link.v1", { deck: "Spanish", name: "Spanish", place: "w1", where: "Studio", id: "tag000" }, { actor: { kind: "app", appId: "dev.mini.flashcards" } });
  await act(async () => { render(null, root); render(<App />, root); }); await settle();
  const file = "Deck,Front,Back\nSpanish,el pan,bread\nSpanish,la sal,salt\n";
  await importing(); await give("w.csv", file);
  expect([...find<HTMLSelectElement>("Put them in").options].map((o) => o.textContent)).toEqual(["The decks named in the file", "New deck"]);
  expect(text()).toContain("1 card to add to Spanish (imported).");
  expect(text()).toContain("1 card is already here");
  expect(text()).toContain("Spanish is shared with Studio, so these cards go to a deck of your own: Spanish (imported).");
  await press("Add 1 card");
  expect(await decks()).toEqual([["Spanish", 1], ["Spanish (imported)", 1]]);
  await importing(); await give("w.csv", file);
  expect(text()).toContain("Nothing to add.");
  expect(text()).toContain("2 cards are already here");
});
it("says what to do with a packed Anki file, and refuses one that is not text", async () => {
  await importing();
  await give("Spanish.apkg", "PK");
  expect(text()).toContain("Notes in Plain Text (.txt)");
  await give("x.txt", new Uint8Array([0, 1, 2]));
  expect(text()).toContain("This is not a text file.");
  expect([...document.querySelectorAll("button")].some((b) => /^Add \d/.test(nameOf(b)))).toBe(false);
});
it("keeps what was added when a later part fails, and says how to take it back", async () => {
  h.fail = 2;
  await importing();
  await give("many.csv", `front,back\n${Array.from({ length: 250 }, (_, i) => `f${i},b${i}`).join("\n")}`);
  await press("Add 250 cards");
  expect(text()).toContain("200 cards were added, then it stopped. Mini is not answering.");
  expect(text()).toContain("Last import: 200 cards from many.csv");
  expect(text()).toContain("50 cards to add to many.");
  await press("Take them back");
  expect(await decks()).toEqual([["Spanish", 1]]);
});
it("exports all decks or one, and reads its own file back", async () => {
  await press("More"); await press("Export"); await press("Save 1 card");
  expect(names).toEqual(["Flashcards 2026-12-24.csv"]);
  const file = await saved[0]?.text() ?? "";
  await importing(); await give("back.csv", file);
  expect(text()).toContain("Nothing to add.");
  expect(text()).toContain("1 card is already here");
  await press("Close");
  await press(/^Spanish/); await press("More"); await press("Export"); await press("For Anki"); await press("Save 1 card");
  expect(names[1]).toBe("Spanish 2026-12-24.txt");
  expect(await saved[1]?.text()).toContain("el pan\tbread\tSpanish\n");
});
it("shows a file brought in from Mini in the same window, adds nothing by itself, and refuses while something else is open", async () => {
  expect(await bring("set.txt", "el sol\tthe sun\nla luna\tthe moon\n")).toEqual({ taken: true });
  expect(text()).toContain("2 cards to add");
  expect(await decks()).toEqual([["Spanish", 1]]);
  await press("Cancel");
  await press("More"); await press("Export");
  expect(await bring("set.txt", "a\tb\n", "2")).toEqual({ taken: false, why: "Finish or close what is open in Flashcards first." });
});

it("reads a file that has the answer first the right way round", async () => {
  await importing();
  await give("words.csv", "salt,la sal\nmilk,la leche\n");
  await press(/^Swap front and back/);
  expect(document.querySelector("[role=dialog] tbody")?.textContent).toContain("la salsalt");
  await press("Add 2 cards");
  const id = (await h.host.run<{ decks: { id: string; name: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks.find((d) => d.name === "words")?.id;
  expect((await h.host.run<{ cards: { front: string }[] }>(worker, "flashcards.deck.get.v1", { deck: id })).cards.map((c) => c.front)).toEqual(["la sal", "la leche"]);
});
