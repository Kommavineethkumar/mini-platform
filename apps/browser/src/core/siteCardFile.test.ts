import { describe, expect, it } from "vitest";
import { FILE_MAX, cardFile, cardFileName, cardFromFile, inPlaceOf, pagesOf } from "./siteCardFile";
import { SITE_CARD_SCHEMA, type SiteCard } from "./siteCards";

const card: SiteCard = { schema: SITE_CARD_SCHEMA, id: "mine", name: "My order", match: { host: "shop.example", path: "/orders/*" }, at: 99, parts: [{ id: "p-1", label: "Status", as: "text", find: { path: "#s", mark: { tag: "p", attr: "data-testid", value: "status" } } }] };
const open = (over: object) => cardFromFile(JSON.stringify({ ...JSON.parse(cardFile(card)), ...over }), "new", 5);

describe("a card as a file", () => {
  it("carries the site and the parts, and nothing of the person's", () => {
    const text = cardFile(card);
    expect(Object.keys(JSON.parse(text))).toEqual(["schema", "name", "match", "parts"]);
    expect(text).not.toContain("mine");
    expect(text).not.toContain("99");
  });
  it("opens as a new card marked as from a file", () => {
    expect(cardFromFile(cardFile(card), "new", 5)).toEqual({ ...card, id: "new", at: 5, from: "file", parts: [{ ...card.parts[0], id: "p1" }] });
  });
  it("keeps the look it was made with, and no other word there", () => {
    expect(cardFromFile(cardFile({ ...card, look: "page" }), "new", 5)).toMatchObject({ look: "page" });
    expect(open({ look: "script" })).not.toHaveProperty("look");
  });
  it("has a name any system takes", () => {
    expect(cardFileName("My order / ../etc: #1")).toBe("my-order-etc-1.minicard.json");
    expect(cardFileName("மின் கட்டணம்")).toMatch(/^[^/\\:]+\.minicard\.json$/);
    expect(cardFileName("???")).toBe("card.minicard.json");
  });
});

describe("a file is read strictly", () => {
  it.each([
    ["no JSON", "hello"], ["a list", "[]"], ["nothing", "null"],
    ["another thing", JSON.stringify({ schema: "mini.app/v1", name: "x" })],
  ])("refuses %s", (_, text) => { expect(cardFromFile(text, "n", 1)).toBe("not_a_card"); });
  it("refuses too many parts, a place that is not one, another kind of address, and too much text", () => {
    expect(open({ parts: Array.from({ length: 5 }, () => card.parts[0]) })).toBe("not_a_card");
    expect(open({ parts: [{ label: "x", as: "text", find: { path: 7 } }] })).toBe("not_a_card");
    expect(open({ match: { host: "javascript:alert(1)" } })).toBe("not_a_card");
    expect(open({ match: { host: "gооgle.com" } })).toBe("not_a_card"); // Cyrillic letters: a site is written as browsers address it
    expect(cardFromFile("x".repeat(FILE_MAX + 1), "n", 1)).toBe("too_big");
  });
  it("says when the card needs a newer Mini", () => { expect(open({ schema: "mini.siteCard/v2" })).toBe("newer"); });
  it("drops whatever a card has no place for", () => {
    const got = open({ script: "alert(1)", id: "theirs", at: 1e15, asleep: true, action: { id: "pay" }, name: "A\u202eB" });
    expect(got).toMatchObject({ id: "new", at: 5, name: "A B" });
    expect(Object.keys(got).sort()).toEqual(["at", "from", "id", "match", "name", "parts", "schema"]);
  });
});

it("says which pages, and which card it takes the place of", () => {
  expect(pagesOf(card.match)).toBe("shop.example/orders/*");
  expect(pagesOf({ host: "shop.example" })).toBe("all of shop.example");
  expect(inPlaceOf([{ ...card, id: "a", match: { host: "shop.example" } }, card], { ...card, id: "new" })?.id).toBe("mine");
});
