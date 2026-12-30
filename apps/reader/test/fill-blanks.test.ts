// Fill in and sign (Labs): what a page asks for: the lines, boxes and squares it draws, the form fields in it, what each is
// called, and what a press lands on. The PDFs are believable forms; the hostile ones are made here.
import { describe, expect, it } from "vitest";
import { blanksOn, looksLikeForm, tidyLabel, type Words } from "../src/fill/blanks";
import { drawnOn, inverse, mergeLines, times, type Matrix } from "../src/fill/drawn";
import { asked, fieldsFrom, forFile, isPressed, ordered, stillEmpty, type Field } from "../src/fill/fields";
import { blankAt, dateWords, markFor, NOTHING, signFor, textFor, withItem, withValue } from "../src/fill/items";
import { readPage } from "../src/fill/read";
import { BASE } from "../src/fill/text";
import { openFixture } from "./pdf-node";

const sheet = { width: 595, height: 842 }, FLIP: Matrix = [1, 0, 0, -1, 0, 842], NONE = { h: [], v: [], frames: [] };
const word = (text: string, x0: number, y: number, h = 11): Words => ({ text, x0, x1: x0 + text.length * h * 0.5, y, h });
/** Drawing steps as pdf.js gives them: rectangles, stroked or filled. */
const rects = (list: number[][], paint = 20) => ({ fnArray: list.flatMap(() => [91, paint]), argsArray: list.flatMap((r) => [[[19], r, []], null]) });

describe("a page that only draws its form", () => {
  it("finds the lines, the row of boxes, the squares and the box of a school form, each by the words beside it", async () => {
    const { blanks, fields } = await readPage(await openFixture("form-trip.pdf"), 1);
    expect(fields).toEqual([]);
    expect(blanks.map((b) => `${b.kind}: ${b.label}${b.row ? ` ${b.row}` : ""}`)).toEqual([
      "line: Child's name", "line: Class", "comb: Date of birth", "line: Parent or guardian", "line: Phone", "line: Email", "line: Address", "line: Address 2",
      "square: Packed lunch from home", "square: School packed lunch", "square: Vegetarian", "square: Gets travel sick", "square: Can swim", "square: May be photographed",
      "box: Anything the teachers should know", "line: Signed (parent or guardian)", "line: Date"]);
    const comb = blanks.find((b) => b.kind === "comb");
    expect(comb?.cells).toHaveLength(8);
    expect(comb?.hint).toBe("DD MM YYYY");
    expect(looksLikeForm([blanks])).toBe(true);
  });
  it("finds lines typed as underscores in a contract, and where it is signed", async () => {
    const { blanks } = await readPage(await openFixture("form-lease.pdf"), 1);
    expect(blanks.map((b) => b.label)).toEqual(["Tenant’s name", "Address", "Signature of the Tenant", "Date", "For Canal Yard Studios Ltd", "Date"]);
    expect(looksLikeForm([blanks])).toBe(true);
  });
  it("does not take an ordinary paper for a form", async () => {
    for (const f of ["structured-fixture.pdf", "two-column-fixture.pdf", "viewer-fixture.pdf"]) expect(looksLikeForm([(await readPage(await openFixture(f), 1)).blanks])).toBe(false);
  });
  it("does not take the sample document for one: its chart is rows of small boxes, some with colour in them", async () => {
    const doc = await openFixture("../../src/sample/reading-in-mini.pdf"), pages = await Promise.all([1, 2, 3, 4].map(async (n) => (await readPage(doc, n)).blanks));
    expect(pages[3]).toEqual([]);
    expect(looksLikeForm(pages)).toBe(false);
  });
  it("leaves out an underline, a full box and a frame around everything", () => {
    const words = [word("Important notice", 50, 100), word("Paid", 60, 214)];
    const blanks = blanksOn({ ...NONE, h: [{ x0: 50, x1: 140, y: 102 }], frames: [{ x: 50, y: 200, w: 40, h: 18 }, { x: 20, y: 20, w: 550, h: 600 }, { x: 60, y: 300, w: 200, h: 20 }] }, words, sheet);
    expect(blanks.map((b) => [b.kind, b.y])).toEqual([["box", 300]]);
  });
  it("reads a row of ticks standing on one line as boxes for letters", () => {
    const v = Array.from({ length: 9 }, (_, i) => ({ x: 100 + i * 15, y0: 194, y1: 200 }));
    expect(blanksOn({ ...NONE, h: [{ x0: 100, x1: 220, y: 200 }], v }, [word("Member no.", 30, 198)], sheet)).toMatchObject([{ kind: "comb", cells: { length: 8 }, label: "Member no" }]);
  });
  it("calls things by plain words", () => {
    expect([tidyLabel("3. Full name:*"), tidyLabel("Phone ______"), tidyLabel("2nd line")]).toEqual(["Full name", "Phone", "2nd line"]);
  });
});

describe("a page that is out to cause trouble", () => {
  it("stops looking after a bounded number of strokes, and ignores rectangles that are huge or not numbers", () => {
    const many = rects(Array.from({ length: 30_000 }, (_, i) => [i % 500, i % 800, 300, 9]));
    const t = performance.now();
    blanksOn(drawnOn(many, FLIP, sheet), [], sheet);
    expect(performance.now() - t).toBeLessThan(4000);
    const odd = drawnOn(rects([[Number.NaN, 0, 10, 10], [-1e9, -1e9, 2e9, 2e9], [0, 0, 1e308, 1e308]]), FLIP, sheet);
    expect(blanksOn(odd, [], sheet)).toEqual([]);
  });
  it("survives steps with nothing in them and more restores than saves", () => {
    expect(drawnOn({ fnArray: [11, 11, 12, 91, 20, 74, 91], argsArray: [null, null, ["x"], null, null, [null], [[19], null]] }, FLIP, sheet)).toEqual(NONE);
  });
  it("does not count what is clipped to and never painted, and follows the page's own turns", () => {
    expect(drawnOn({ fnArray: [91, 28], argsArray: [[[19], [50, 50, 100, 20], []], null] }, FLIP, sheet).h).toEqual([]);
    const turned = drawnOn({ fnArray: [12, 91, 20], argsArray: [[0, 1, -1, 0, 0, 0], [[13, 14], [100, -50, 300, -50], []], null] }, FLIP, sheet);
    expect(turned.v).toMatchObject([{ x: 50, y0: 542, y1: 742 }]);
  });
  it("joins dashes into the line they look like, and keeps two lines two", () => {
    expect(mergeLines(Array.from({ length: 30 }, (_, i) => ({ x0: i * 6, x1: i * 6 + 3, y: 100 + (i % 2) * 0.2 })), []).h).toEqual([{ x0: 0, x1: 177, y: 100 }]);
    expect(mergeLines([{ x0: 0, x1: 90, y: 5 }, { x0: 100, x1: 200, y: 5 }], []).h).toHaveLength(2);
  });
  it("undoes a turned page's space", () => { const m: Matrix = [0, 1.5, -1.5, 0, 20, 30]; expect(times(m, inverse(m)).map((n) => Math.round(n * 1e6) / 1e6 + 0)).toEqual([1, 0, 0, 1, 0, 0]); });
});

describe("where a press lands", () => {
  const line = { kind: "line" as const, x: 100, y: 176, w: 200, h: 24, label: "Name", near: 11 }, square = { kind: "square" as const, x: 50, y: 50, w: 10, h: 10, label: "Yes", near: 11 };
  it("near a line means the line, far from it does not, and a tick wants a square", () => {
    expect(blankAt([line, square], 180, 204)).toBe(line);
    expect(blankAt([line, square], 180, 240)).toBeNull();
    expect(blankAt([line, square], 64, 56, true)).toBe(square);
    expect(blankAt([line, square], 180, 190, true)).toBeNull();
  });
  it("words stand just above the line at the size of the words around it", () => {
    const t = textFor(line, 1);
    expect(t).toMatchObject({ x: 102, size: 11 });
    expect(t.y + BASE * t.size).toBeCloseTo(197.6);
  });
  it("a tick fills its square and a signature stays within its line", () => {
    const m = markFor(square, 0, 0, 1);
    expect([m.x + m.w / 2, m.y + m.h / 2]).toEqual([55, 55]);
    const s = signFor(line, line, 1, { how: "drawn", w: 900, h: 90, path: [["M", 0, 0]] }, "signature", sheet);
    expect(s.w).toBeLessThanOrEqual(190);
    expect(s.w / s.h).toBeCloseTo(10);
  });
  it("writes today as the form asks for it", () => {
    const d = new Date(2026, 11, 4);
    expect(dateWords("Date (DD/MM/YYYY)", 0, d)).toBe("04/12/2026");
    expect(dateWords("MM-DD-YY", 0, d)).toBe("12-04-26");
    expect(dateWords("Date DD MM YYYY", 8, d)).toBe("04122026");
    expect(dateWords("Date", 8, d, "en-GB")).toBe("04122026");
    expect(dateWords("Date", 6, d, "en-US")).toBe("120426");
    expect(dateWords("Date", 0, d, "en-GB")).toBe("4 December 2026");
  });
});

describe("a form's own fields", () => {
  const box = (r: [number, number, number, number]): [number, number, number, number] => [r[0], 842 - r[1], r[2], 842 - r[3]];
  const widget = (o: Record<string, unknown>) => ({ subtype: "Widget", id: "1R", fieldName: "a", fieldType: "Tx", rect: [50, 700, 250, 720], ...o });
  const f = (o: Partial<Field>): Field => ({ id: "x", key: "x", page: 1, kind: "text", x: 0, y: 0, w: 50, h: 15, label: "", had: "", ...o });
  it("reads a real form in order, with names, groups and choices", async () => {
    const { fields, blanks } = await readPage(await openFixture("form-tenancy.pdf"), 1);
    expect(fields.map((x) => `${x.kind}: ${x.label}`).slice(0, 14)).toEqual(["text: Address of the property you are applying for", "text: Full name", "text: Date of birth (DD/MM/YYYY)", "text: Email", "text: Mobile phone", "text: Current address", "text: Postcode",
      "radio: Just me", "radio: Two of us", "radio: A family", "tick: Cat", "tick: Dog", "choice: Move in", "text: Anything else we should know"]);
    expect(new Set(fields.filter((x) => x.kind === "radio").map((x) => x.key)).size).toBe(1);
    expect(blanks.map((b) => b.label)).toEqual(["Signature"]); // drawn as a line, beside the real boxes
    let now = withValue(NOTHING, "living", "couple");
    expect(fields.filter((x) => isPressed(x, now)).map((x) => x.label)).toEqual(["Two of us"]);
    // A box to tick that need not be is no gap; a group is one; the choice has an answer already.
    expect(stillEmpty(fields, NOTHING).map((x) => x.key)).toEqual(["property", "fullName", "dob", "email", "phone", "address", "postcode", "living", "about", "agree\nYes", "signedDate", "signedName"]);
    now = withValue(now, "agree\nYes", true);
    expect(stillEmpty(fields, now).map((x) => x.key)).not.toContain("living");
    expect([...forFile(fields, now)].map(([, v]) => v)).toEqual([false, true, false, true]);
  });
  it("bounds how many there are, keeps them on the page, and passes on nothing a field would run", () => {
    const many = Array.from({ length: 9000 }, (_, i) => widget({ id: `${i}R`, fieldName: `f${i}`, actions: { Keystroke: ["app.alert(1)"] } }));
    const out = fieldsFrom(many, 1, sheet, box);
    expect(out).toHaveLength(1200);
    expect(JSON.stringify(out)).not.toContain("app.alert");
    expect(fieldsFrom([widget({ rect: [-1e7, -1e7, 1e7, 1e7] })], 1, sheet, box)).toMatchObject([{ x: 0, y: 0, w: 595, h: 842 }]);
    expect(fieldsFrom([null, 3, {}, widget({ rect: [1, 2, 3] }), widget({ rect: [700, 0, 900, 20] }), widget({ rect: [0, 0, Number.NaN, 4] }), widget({ hidden: true }), widget({ id: 7 })], 1, sheet, box)).toEqual([]);
  });
  it("never shows what a password box holds", () => { expect(fieldsFrom([widget({ password: true, fieldValue: "hunter2" })], 1, sheet, box)).toMatchObject([{ had: "", secret: true }]); });
  it("keeps the file's order where it runs down the page, else goes row by row", () => {
    const down = [f({ id: "a", y: 10 }), f({ id: "b", y: 40 }), f({ id: "c", y: 20, x: 300 }), f({ id: "d", y: 60 }), f({ id: "e", y: 90 })];
    expect(ordered(down).map((x) => x.id).join("")).toBe("abcde");
    const mixed = [f({ id: "e", y: 90 }), f({ id: "d", y: 60 }), f({ id: "b", y: 10, x: 200 }), f({ id: "a", y: 12 }), f({ id: "c", y: 40 })];
    expect(ordered([...mixed].reverse().concat().sort((p, q) => q.y - p.y)).map((x) => x.id).join("")).toBe("abcde");
  });
  it("a place to sign is done once a signature stands on it, and a locked box is never asked for", () => {
    const sign = f({ kind: "sign", key: "s", x: 100, y: 100, w: 100, h: 30 });
    expect(stillEmpty([sign, f({ locked: true, key: "z" })], NOTHING)).toEqual([sign]);
    expect(asked([f({ locked: true })])).toEqual([]);
    expect(stillEmpty([sign], withItem(NOTHING, { id: "i", kind: "sign", as: "signature", look: { how: "drawn", w: 1, h: 1, path: [] }, page: 1, x: 110, y: 105, w: 60, h: 20 }))).toEqual([]);
  });
});
