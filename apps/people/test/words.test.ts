// The screens' plain words and the corrections of a typed line, without a screen.
import { expect, it } from "vitest";
import type { Contact, SamePair, TypedRead } from "../src/types";
import { choose, fixedDraft, kindsFor, piecesOf } from "../src/ui/typedFix";
import { dialled, mailLink, safeLink } from "../src/ui/device";
import { groupPeople, importButton, leftSaid, photosSaid, planSaid, sameSaid, tagsInSight, knownTags } from "../src/ui/words";
import { dayOf, howSoon } from "../src/ui/days";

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
  expect(leftSaid({ left: { sound: 12 }, empty: 1, shortened: 0 }, { joined: 0 })).toEqual(["People does not keep sounds, so 12 sounds will be left out.", "1 empty card is skipped."]);
  expect(leftSaid({ left: { photo: 1, "linked photo": 2 }, empty: 0, shortened: 0 }, { joined: 0 })).toEqual(["1 photo could not be read and will be left out.", "2 photos are only links to the web. People does not open those, so they will be left out."]);
  expect([photosSaid(340, 1000, 340), photosSaid(1000, 1000, 1000), photosSaid(2, 2, 1), photosSaid(1, 1, 0), photosSaid(0, 0, 0)]).toEqual(["Reading photos: 340 of 1,000.", "1000 people come with a photo.", "1 person comes with a photo.", "", ""]);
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
it("says how soon a day is, and names a day with its year only when it could be another one's", () => {
  expect([0, 1, -1, -3, 12, 130].map(howSoon)).toEqual(["today", "tomorrow", "yesterday", "3 days ago", "in 12 days", "in 4 months"]);
  expect(["2026-12-05", "2025-12-05", "2027-01-04"].map((d) => dayOf(d, "2026-12-24"))).toEqual(["5 December", "5 December 2025", "4 January"]);
});

it("writes a tag as it is written already", () => {
  expect(knownTags(["work", "Work", "choir"], ["Work", "Family"])).toEqual(["Work", "choir"]);
});

it("gives the phone app a number it can dial, and nothing for what is not one", () => {
  for (const [from, to] of [["+91 98400 12345", "+919840012345"], ["+44 (0)20 7946 0958", "+442079460958"], ["+39 06 6982", "+39066982"], ["(022) 2288-1234", "02222881234"], ["0091 98400 12345", "00919840012345"], ["+1 555 555 0132 ext. 12", "+15555550132"], ["٠٢٢٢٢٨٨١٢٣٤", "02222881234"], ["112", "112"]]) expect(dialled(from), from).toBe(to);
  for (const no of ["", "12", "*21*5551234#", "#31#5551234", "1-800-FLOWERS", "call me", "+1234567890123456", "555 1234?body=x"]) expect(dialled(no), no).toBeNull();
});
