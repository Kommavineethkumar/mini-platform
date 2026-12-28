// @vitest-environment happy-dom
// The line above an app that shares its records, in the app's own language: given the words, it says them, and without them nothing changes.
// All of it in every language is in Builder, which has the words (apps/builder/test/team-language.test.ts).
import { afterEach, describe, expect, it } from "vitest";
import { barView, labelOf, newsRow } from "../src/teamBar";
import { clashRow, type JoinWords } from "../src/teamJoinView";
import type { TeamRecords, TeamState } from "../src/teamRecords";
import { amount, and, aOne, foreign, inWords, manyOf, say, speak, why, type TeamSaid } from "../src/teamSay";

const DE: TeamSaid = {
  words: {
    "Shared with {0}": "Mit {0} geteilt", "{0} changed {1}": "{1} geändert von {0}", "{0} has it open too.": "{0} hat es auch geöffnet.", Manage: "Verwalten", Comment: "Kommentieren", Comments: "Kommentare", record: "Eintrag", records: "Einträge",
    "{0} {1}": "{1}: {0}", "Someone else": "Jemand anderes", "Use mine": "Meine nehmen", "Try again.": "Noch einmal versuchen.", "The change was not saved. Try again.": "Die Änderung wurde nicht gespeichert. Noch einmal versuchen.", "That did not work.": "Das ging nicht.",
  },
  errors: [["^([\\s\\S]+?) changed this first, so your change was not saved\\.$", "Zuerst geändert von $1, deshalb wurde deine Änderung nicht gespeichert."], ["^Not all went along: ([\\s\\S]+?) They are here\\.$", "Nicht alles kam mit: $1 Es ist noch hier."]],
};
const base: TeamState = { available: true, workspace: "Design", shared: true, using: "team", undecided: false, readOnly: false, offline: false, removed: false, opening: false, canShare: true, canStop: false, canDelete: false, kept: false, unsent: 0, news: 0, here: ["Ben"], talk: false, can: "manage", there: "edit", canSetRoles: false, barred: false, past: false };
const team = { news: () => [], comments: () => [], records: () => [], people: () => [], approvals: () => [], abroad: () => false, roles: () => null, may: () => true, me: () => ({ id: "me", name: "Kim" }) } as unknown as TeamRecords;
afterEach(() => speak(null));

describe("without words", () => {
  it("everything is English, with its articles and plurals", () => {
    expect(foreign()).toBe(false);
    expect([say("{0} changed {1}", "Ben", "Acme"), aOne("offer"), manyOf({ one: "deal" }), amount(1, undefined), amount(3, { one: "deal" }), and(["A", "B", "C"])]).toEqual(["Ben changed Acme", "an offer", "deals", "1 record", "3 deals", "A, B and C"]);
    expect(why("Whatever it was.")).toBe("Whatever it was.");
    const store = { load: async () => 1 };
    expect(inWords(store)).toBe(store);
  });
});
describe("with the words of the page's language", () => {
  it("the line says them, and what has none stays English", () => {
    speak(DE);
    expect(barView(base, "none", 0, team)).toMatchObject({ text: "Mit Design geteilt", more: "Ben hat es auch geöffnet.", choices: [{ label: "Verwalten" }] });
    expect(say("Nobody gave words for this")).toBe("Nobody gave words for this");
    expect([aOne("Angebot"), aOne(undefined), manyOf({ one: "Angebot" }), manyOf(undefined), amount(3, { one: "Angebot", many: "Angebote" })]).toEqual(["Angebot", "Eintrag", "Angebot", "Einträge", "Angebote: 3"]);
  });
  it("what a person wrote is never taken for one of the texts, nor for a gap in one", () => {
    speak(DE);
    const c = { table: "deals", id: "a", by: "Comments", at: 1, added: false, value: { name: "Manage" } }, words = { deals: { one: "Geschäft", title: "name" } };
    expect(newsRow(c, words, 2).text).toBe("Manage geändert von Comments");
    expect(newsRow({ ...c, value: { name: "{0} {1}" } }, words, 2).text).toBe("{0} {1} geändert von Comments");
    expect(newsRow({ ...c, value: { name: "constructor" } }, words, 2).text).toBe("constructor geändert von Comments");
  });
  it("what went wrong is said whole or not at all, and a name in it stays", () => {
    speak(DE);
    expect(why("Ben changed this first, so your change was not saved.")).toBe("Zuerst geändert von Ben, deshalb wurde deine Änderung nicht gespeichert.");
    expect(why("Comments changed this first, so your change was not saved.")).toContain("von Comments,");
    expect(why("Someone else changed this first, so your change was not saved.")).toContain("von Jemand anderes,");
    // A text of two sentences goes before its second one alone, and one text can stand in another.
    expect(why("That did not work. The change was not saved. Try again.")).toBe("Das ging nicht. Die Änderung wurde nicht gespeichert. Noch einmal versuchen.");
    expect(why("Not all went along: The change was not saved. Try again. They are here.")).toBe("Nicht alles kam mit: Die Änderung wurde nicht gespeichert. Noch einmal versuchen. Es ist noch hier.");
    expect(why("That did not work. Ask Ben.")).toBe("That did not work. Ask Ben.");
  });
  it("a store that refuses says why in those words", async () => {
    speak(DE);
    const store = { rows: 2, async set() { throw new Error("The change was not saved. Try again."); }, async load() { return this.rows; } }, told = inWords(store);
    await expect(told.set()).rejects.toThrow("Die Änderung wurde nicht gespeichert.");
    expect(await told.load()).toBe(2); expect(inWords(store)).toBe(told);
  });
});
it("a field goes by what the app calls it, where its name cannot say it", () => {
  expect([labelOf({ name: "dueDate" }), labelOf({ name: "customer_no", label: "Müşteri no." })]).toEqual(["Due date", "Müşteri no."]);
  const words = { deals: { one: "deal", title: "name", fields: [{ name: "sku", type: "text", label: "SKU" }] } };
  expect(newsRow({ table: "deals", id: "a", by: "Ben", at: 1, added: false, value: { name: "Acme", sku: "A1" }, was: { name: "Acme", sku: "" } }, words, 2).more).toBe("SKU: A1");
  const join: JoinWords = { title: () => "Acme", field: (f, table) => `${table}.${f}`, value: (_t, _f, v) => String(v), changes: () => "", long: () => false, when: () => "", first: (n) => n };
  expect(clashRow([{ key: "k", table: "deals", id: "a", kind: "field", field: "sku", mine: "1", theirs: "2", value: { name: "Acme" }, by: "Ben", at: 1 }], { clashes: () => [], takeBack: async () => {}, settleClash: async () => {} }, join, false)?.text).toBe("deals.sku of Acme");
});
