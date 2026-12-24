// The screens' plain words and the corrections of a typed line, without a screen.
import { expect, it } from "vitest";
import type { Contact, SamePair, TypedRead } from "../src/types";
import { choose, fixedDraft, kindsFor, piecesOf } from "../src/ui/typedFix";
import { mailLink, safeLink } from "../src/ui/device";
import { groupPeople, importButton, leftSaid, planSaid, sameSaid, tagsInSight, knownTags } from "../src/ui/words";
import { howSoon, keepUpFrom } from "../src/ui/days";

const none = { emails: [], phones: [], links: [], addresses: [], tags: [], dates: [] };
const card = (name: string, more: Partial<Contact> = {}): Contact => ({ id: name, name, ...none, createdAt: 0, updatedAt: 0, ...more });
const pair = (a: string, b: string): SamePair => ({ a, b, reason: "email", value: "x" });

it("groups by letter, with what has no letter last", () => {
  expect(groupPeople([card("zoe"), card("Åsa"), card("ana"), card("007")]).map((g) => g.label).at(-1)).toBe("#");
});
it("counts cards and people of a pair that may be one", () => {
  expect(sameSaid([pair("a", "b")])).toBe("2 cards may be the same person");
  expect(sameSaid([pair("a", "b"), pair("b", "c")])).toBe("3 cards may be the same person");
  expect(sameSaid([pair("a", "b"), pair("c", "d")])).toBe("4 cards may be 2 people");
});
it("says what an import does in one sentence, and on its button", () => {
  const add = Array.from({ length: 36 }, () => card("x")), fill = Array.from({ length: 4 }, () => ({ id: "a", name: "a", next: card("a"), gains: [] }));
  expect(planSaid({ add, fill, same: 2, joined: 0 })).toBe("36 people to add. 4 you already have get something new. 2 are here already.");
  expect(planSaid({ add: [], fill: [], same: 0, joined: 0 })).toBe("This file has no one in it to add.");
  expect(leftSaid({ left: { photo: 12 }, empty: 1, shortened: 0 }, { joined: 0 })).toEqual(["People does not keep photos, so 12 photos will be left out.", "1 empty card is skipped."]);
  expect([importButton(36, 0), importButton(36, 4), importButton(0, 1), importButton(0, 0)]).toEqual(["Add 36 people", "Add 36 and update 4", "Update 1 person", "Nothing chosen"]);
});
it("shows as many tags as fit one line", () => {
  expect(tagsInSight([{ tag: "a" }, { tag: "b" }, { tag: "c" }, { tag: "d" }, { tag: "e" }, { tag: "f" }])).toBe(5);
  expect(tagsInSight([{ tag: "a very long tag indeed" }, { tag: "another long tag" }])).toBe(1);
});

const read = (): TypedRead => ({
  draft: { name: "Acme", ...none, company: "Ben", emails: [{ value: "ben@x.org" }, { value: "b@y.org" }], about: "likes tea" },
  parts: [{ kind: "name", text: "Acme", from: 0, to: 4 }, { kind: "company", text: "Ben", from: 6, to: 9 }, { kind: "email", text: "ben@x.org", from: 11, to: 20 }, { kind: "email", text: "b@y.org", from: 22, to: 29 }, { kind: "about", text: "likes tea", from: 31, to: 40 }],
});
it("swaps a name and a company, leaves a piece out, and moves one to About", () => {
  const r = read(), pieces = piecesOf(r, {});
  const swapped = choose(pieces, pieces[0] as never, "company", {});
  expect(fixedDraft(r, swapped)).toMatchObject({ name: "Ben", company: "Acme" });
  expect(fixedDraft(r, { "ben@x.org": "out" }).emails).toEqual([{ value: "b@y.org" }]);
  expect(fixedDraft(r, { "b@y.org": "about" })).toMatchObject({ emails: [{ value: "ben@x.org" }], about: "likes tea\nb@y.org" });
  expect(fixedDraft(r, { "likes tea": "role" })).not.toHaveProperty("about");
  expect(fixedDraft(r, {})).toBe(r.draft);
  expect(kindsFor(pieces[2] as never)).toContain("email");
  expect(kindsFor(pieces[1] as never)).not.toContain("phone");
});
it("opens only addresses of the web and of mail", () => {
  expect(safeLink("javascript:alert(1)")).toBeNull();
  expect(safeLink("file:///etc")).toBeNull();
  expect(safeLink("asha.example/a")).toBe("https://asha.example/a");
  expect(mailLink("a@b.org?bcc=c@d.org")).toBeNull();
});
it("counts the day to talk again across a year, and says how soon a day is", () => {
  expect(keepUpFrom({ days: 30, every: true }, "2026-12-24")).toEqual({ by: "2027-01-23", everyDays: 30 });
  expect([0, 1, -1, -3, 12, 130].map(howSoon)).toEqual(["today", "tomorrow", "yesterday", "3 days ago", "in 12 days", "in 4 months"]);
  expect(keepUpFrom({ days: 7 }, "2026-12-24", { by: "2026-01-01", everyDays: 30, lastTalked: "2026-12-01" })).toEqual({ by: "2026-12-31", lastTalked: "2026-12-01" });
});

it("writes a tag as it is written already", () => {
  expect(knownTags(["work", "Work", "choir"], ["Work", "Family"])).toEqual(["Work", "choir"]);
});
