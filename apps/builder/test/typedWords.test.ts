import { describe, expect, it } from "vitest";
import { newRow } from "../src/core/fieldRows";
import { firstRows } from "../src/core/ownList";
import { listWords, readListWords, readTyped, TYPED_MS, withTyped } from "../src/core/typedWords";

const NOW = Date.UTC(2026, 11, 25);

describe("words typed and not sent", () => {
  it("are kept by place, and gone once they are sent, cleared or two weeks old", () => {
    const book = withTyped({}, new Map([["start", "A log of who has the van keys"], ["p1", "Add a search"]]), NOW);
    expect(readTyped(JSON.parse(JSON.stringify(book)), NOW + 1000)).toEqual(book);
    expect(Object.keys(withTyped(book, new Map([["start", ""]]), NOW))).toEqual(["p1"]);
    expect(readTyped(book, NOW + TYPED_MS)).toEqual({});
  });
  it("hold the newest thirty places, and nothing that makes no sense", () => {
    let book = {};
    for (let i = 0; i < 40; i++) book = withTyped(book, new Map([[`p${i}`, "x"]]), NOW + i);
    expect(Object.keys(book)).toHaveLength(30); expect(book).toHaveProperty("p39"); expect(book).not.toHaveProperty("p9");
    for (const raw of [null, 5, "x", [], { a: null }, { a: { text: 5, at: NOW } }, { a: { text: "x" } }, { a: { text: "  ", at: NOW } }]) expect(readTyped(raw, NOW)).toEqual({});
  });
});

describe("the form of your own list", () => {
  it("comes back as it was, with lines of its own", () => {
    const rows = [newRow("Name"), { ...newRow("Light", "choice", ["Sun", "Shade"]), required: true }, newRow("Watered", "date")];
    const back = readListWords(listWords("Plants", rows, firstRows()));
    expect(back?.said).toBe("Plants");
    expect(back?.rows.map((r) => [r.label, r.type, r.options?.map((o) => o.word), r.required])).toEqual([["Name", "text", undefined, undefined], ["Light", "choice", ["Sun", "Shade"], true], ["Watered", "date", undefined, undefined]]);
    expect(back?.rows.some((r) => rows.some((x) => x.id === r.id))).toBe(false);
  });
  it("is nothing while nothing is filled in, or when it makes no sense", () => {
    expect(listWords(" ", firstRows(), firstRows())).toBe("");
    for (const text of [undefined, "", "{", "5", "null", "{}", '{"said":"x","rows":[]}', '{"said":"x","rows":[{"label":"a","type":"boat"}]}', '{"said":"x","rows":[null]}']) expect(readListWords(text)).toBeNull();
  });
});
