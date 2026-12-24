// What another app hands to People, checked before anything shows: text about someone, a contacts file, and everything that is neither.
import { describe, expect, it } from "vitest";
import { HANDED_BYTES, HANDED_TEXT, type Handed, readHanded } from "../src/core/handed";

const CARD = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Asha Rao\r\nEMAIL:asha@example.com\r\nEND:VCARD\r\n";
const text = (data: unknown) => readHanded("share.text", data);
const file = (data: unknown) => readHanded("share.file", data);
const problem = (h: Handed | null) => (h?.kind === "file" ? h.read.problem : undefined);
const names = (h: Handed | null) => (h?.kind === "file" ? h.read.drafts.map((d) => d.name) : null);

describe("text", () => {
  it("is taken as it was written, with one kind of line end and no control characters", () => {
    expect(text({ text: "  Asha Rao\r\nasha@example.com\u0000\r\n", title: "Mail" })).toEqual({ kind: "text", text: "Asha Rao\nasha@example.com" });
    expect(text({ text: "Asha\u2028Rao" })).toEqual({ kind: "text", text: "Asha\nRao" });
  });

  it("is refused in a plain sentence when it is empty, too long or no text at all", () => {
    for (const data of [{ text: "" }, { text: " \n\t " }, { text: "\u0000" }]) expect(text(data)).toMatchObject({ kind: "no", why: expect.stringContaining("empty") });
    for (const data of [null, undefined, [], "x", {}, { text: 7 }, { text: { toString: () => "x" } }]) expect(text(data)).toMatchObject({ kind: "no", why: expect.stringContaining("not text") });
    expect(text({ text: "a".repeat(HANDED_TEXT) })).toMatchObject({ kind: "text" });
    expect(text({ text: "word ".repeat(20_000) })).toMatchObject({ kind: "no", why: expect.stringContaining("too long") });
  });

  it("may be longer when it is a list of people, up to what the box takes", () => {
    const people = (n: number) => Array.from({ length: n }, (_, i) => `a${i}@example.com`).join(", ");
    expect(people(1000).length).toBeGreaterThan(HANDED_TEXT);
    expect(text({ text: people(1000) })).toEqual({ kind: "text", text: people(1000) });
    expect(text({ text: people(20_000) })).toMatchObject({ kind: "no", why: expect.stringContaining("up to 200,000 characters") });
  });

  it("that is a contacts file goes to the import, and a part of one to the box", () => {
    expect(names(text({ text: CARD, title: "friends.vcf" }))).toEqual(["Asha Rao"]);
    expect(names(text({ text: CARD }))).toEqual(["Asha Rao"]);
    const table = "Name,Email\nAsha Rao,asha@example.com\nBen Okafor,ben@example.com";
    expect(names(text({ text: table, title: "friends.csv" }))).toEqual(["Asha Rao", "Ben Okafor"]);
    expect(text({ text: table, title: "friends.csv", sourceTitle: "friends.csv" })).toEqual({ kind: "text", text: table });
    expect(text({ text: "Asha Rao, asha@example.com", title: "friends.csv" })).toMatchObject({ kind: "text" });
  });

  it("that is only the path of a contacts file says to choose the file", () => {
    expect(problem(text({ text: "lists/friends.csv", title: "friends.csv" }))).toContain("Choose the file here");
  });
});

describe("a file", () => {
  it("is read from what it holds", () => {
    expect(file({ name: "friends.vcf", mime: "text/vcard", base64: btoa(CARD) })).toMatchObject({ kind: "file", name: "friends.vcf" });
    expect(names(file({ name: "friends.vcf", mime: "", base64: btoa(CARD) }))).toEqual(["Asha Rao"]);
    expect(names(file({ name: "friends", mime: "text/vcard; charset=utf-8", base64: btoa(CARD) }))).toEqual(["Asha Rao"]);
    expect(names(file({ name: `${"x".repeat(240)}.vcf`, mime: "", base64: btoa(CARD) }))).toEqual(["Asha Rao"]);
  });

  it("of another kind, a place without the file, a damaged one and one that is too large each say why", () => {
    expect(problem(file({ name: "photo.png", mime: "image/png", base64: "QQ==" }))).toContain("not a contacts file");
    expect(problem(file({}))).toContain("not a contacts file");
    expect(file({ path: "/home/someone/friends.vcf" })).toMatchObject({ name: "friends.vcf", read: { drafts: [], problem: expect.stringContaining("Choose the file here") } });
    expect(problem(file({ name: "a.vcf", mime: "text/vcard" }))).toContain("arrived empty");
    expect(problem(file({ name: "a.vcf", mime: "text/vcard", base64: "%%%" }))).toContain("damaged");
    expect(problem(file({ name: "a.vcf", mime: "text/vcard", base64: "A".repeat(HANDED_BYTES * 2) }))).toContain("too large");
  });
});

it("takes nothing it did not ask for", () => {
  for (const intent of ["share.url", "create.note", "", undefined, 3]) expect(readHanded(intent, { text: "Asha Rao" })).toBeNull();
});
