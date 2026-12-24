import { describe, expect, it } from "vitest";
import { APPS, type Kind, kindOfText } from "@mini/bring/kinds";
import { LOOK_LIMITS } from "@mini/bring/look";
import { BROUGHT_BYTES } from "@mini/sdk/broughtFile";
import { APP, wordsFor } from "./places";
import { HANDS, leftWords, wordsForThing, worthBringing } from "./things";

const thing = (name: string, text: string, count = 1) => ({ kind: kindOfText(name, text), count });
const made = (over: Partial<Kind>): { kind: Kind; count: number } => ({ kind: { what: "Thing", to: [], sure: true, ...over }, count: 1 });
const alone = wordsFor({ kind: "table", count: 1 });
const apps = (w: ReturnType<typeof wordsForThing>) => w?.places.map((p) => `${p.id}:${p.app ?? ""}`);

it("looks for no more than can be handed over", () => { expect(LOOK_LIMITS.handed).toBe(BROUGHT_BYTES); });

describe("a thing in the sheet's words", () => {
  it("knows the same app by the same id as the readers do", () => {
    for (const key of HANDS) expect(APP[key].id, key).toBe((APPS as Record<string, string>)[key]);
  });
  it("offers the app first, and keeping a copy beside it", () => {
    const w = wordsForThing(thing("b.csv", "Date,Description,Amount\n1/2/2026,Shop,-3\n"), alone);
    expect(w?.what).toBe("Bank or card statement, 1 row");
    expect(apps(w)).toEqual(["hand:spending", "hand:bills", "keep:files"]);
    expect(w?.places[0]?.will).toBe("Spending shows what it found and asks before it adds anything.");
  });
  it("says it is not sure, and puts what changes nothing first", () => {
    const w = wordsForThing(thing("b.csv", "Name,Price\nLamp,2\n"), alone);
    expect(w?.places[0]?.will).toMatch(/^Mini is not sure which app this is for\. A copy goes in/);
    expect(apps(w)).toEqual(["keep:files", "hand:spending", "hand:bills", "hand:belongings"]);
    // Inside a ZIP there is no copy to keep, so the likely apps are named.
    expect(wordsForThing(made({ to: ["board", "spending"], sure: false }))?.places[0]?.will).toMatch(/it could be Board or Spending\./);
  });
  it("passwords go to Vault and are never copied, whatever else is on offer", () => {
    const w = wordsForThing(thing("p.json", JSON.stringify({ encrypted: false, items: [{ login: { password: "INVENTED" } }] })), alone);
    expect(apps(w)).toEqual(["hand:vault"]);
    expect(w?.places[0]?.will).toContain("Anyone who opens this file can read the passwords in it");
    expect(apps(wordsForThing(thing("p.csv", "who,pwd\nann,INVENTED\n"), alone))).toEqual([]);
  });
  it("a file of references goes to Reader, which shows what it found; a PDF there is a file as before", () => {
    const w = wordsForThing(thing("lib.bib", "@article{lee,\n title = {A}\n}\n"), alone);
    expect(apps(w)).toEqual(["hand:reader", "keep:files"]);
    expect(w?.places[0]?.will).toBe("Reader shows what it found and asks before it adds anything.");
    expect(wordsForThing(made({ what: "PDF", to: ["reader", "files"] }))).toBeNull();
  });
  it("a backup of Mini goes to Settings", () => {
    expect(apps(wordsForThing(made({ to: ["restore"] })))).toEqual(["restore:"]);
  });
  it("says what to do with a file no app here reads, and leaves the rest to the sheet", () => {
    expect(wordsForThing(made({ what: "Anki deck, packed", note: "Export it as text." }))).toMatchObject({ what: "Anki deck, packed. Export it as text.", places: [] });
    expect(wordsForThing(made({ to: ["files"] }))).toBeNull();
    expect(wordsForThing(made({ to: ["flashcards"].filter((t) => !(HANDS as readonly string[]).includes(t)) as Kind["to"] }))).toBeNull();
    expect(leftWords(made({ what: "Other files", amount: "3 files" })).what).toBe("Other files, 3 files. No app here takes these, so they stay where they are.");
  });
});

it("tells a folder of things to bring in from a project to work in", () => {
  const notes = thing("a.md", "# A", 12), code = { ...made({ what: "Other files", to: ["files"] }), count: 40 }, pictures = { ...made({ what: "Pictures", to: ["files"] }), count: 90 };
  expect(worthBringing([notes, pictures])).toBe(true);
  expect(worthBringing([thing("README.md", "# A"), code])).toBe(false);
  expect(worthBringing([pictures])).toBe(false);
});
