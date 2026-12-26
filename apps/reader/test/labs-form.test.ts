// Blanks in a form (Labs): which fields count, which are empty, what they are called, and the order they are listed in. The PDFs
// are real ones, read by the real pdf.js; the odd annotations are made by hand, as a PDF can hold anything.
import { describe, expect, it } from "vitest";
import { countLine, formOf, nameFromWords, plainLabel, runsOf, spotsOf, type FieldSpot, type Form } from "../src/labs/formFields";
import { holdsXfa, readFields } from "../src/labs/formReader";
import type { Piece } from "../src/labs/tables";
import { formPdf, type FormPage, type FormWidget } from "./form-pdf";
import { must } from "./labs-kit";
import { openBytes, openFixture } from "./pdf-node";

const formIn = async (pages: FormPage[]): Promise<Form> => {
  const doc = await openBytes(formPdf(pages));
  const spots = (await Promise.all(pages.map((_, i) => readFields(doc, i + 1)))).flat();
  await doc.destroy();
  return formOf(spots);
};
const text = (name: string, y: number, over: Partial<FormWidget> = {}): FormWidget => ({ type: "text", name, rect: [150, y - 4, 300, y + 12], ...over });
const names = (f: Form) => f.blanks.map((b) => `${b.label}${b.required ? "*" : ""}`);

describe("a real form", () => {
  it("lists what is empty, required first and then by page from the top, and counts groups as one", async () => {
    const f = await formIn([
      { words: [["Full name:", 72, 700], ["Email", 72, 670], ["Phone", 72, 640], ["Contact me by", 72, 610], ["Email", 170, 610], ["Phone", 230, 610], ["I agree to the rules", 90, 580], ["Send me news", 90, 550], ["Country", 72, 520]],
        widgets: [
          text("f3", 640), text("f1", 700, { value: "Ann Lee" }), text("f2", 670, { required: true }),
          { type: "radio", name: "by", rect: [155, 608, 165, 618], state: "E" }, { type: "radio", name: "by", rect: [215, 608, 225, 618], state: "P" },
          { type: "tick", name: "ok", rect: [72, 578, 82, 588], required: true }, { type: "tick", name: "news", rect: [72, 548, 82, 558] },
          { type: "list", name: "land", rect: [150, 516, 300, 532], options: ["Select one", "France"], value: "Select one" },
          { type: "button", name: "go", rect: [72, 400, 150, 420] },
        ] },
      { words: [["Date", 72, 700]], widgets: [text("d", 700, { required: true }), text("ro", 670, { readOnly: true }), text("hid", 640, { hidden: true })] },
    ]);
    expect(names(f)).toEqual(["Email*", "I agree to the rules*", "Date*", "Phone", "Contact me by", "Country"]);
    expect(countLine(f)).toBe("6 of 8 still blank, 3 required");
    expect(JSON.stringify(f)).not.toContain("Ann Lee");
  });
  it("prefers the field's own name, but not one a program made up", async () => {
    const f = await formIn([{ words: [["Surname", 72, 700], ["Town", 72, 670], ["Job", 72, 640]], widgets: [text("a", 700, { alt: "Your family name, as in your passport" }), text("b", 670, { alt: "Text12" }), text("c", 640, { alt: "form1[0].#area[1].f_2" }), text("d", 200)] }]);
    expect(names(f)).toEqual(["Your family name, as in your passport", "Town", "Job", "Text field"]);
  });
  it("counts a field that stands on two pages once, where it comes first", async () => {
    const f = await formIn([{ widgets: [text("same", 300)] }, { words: [["Case number", 72, 700]], widgets: [text("same", 700)] }]);
    expect([f.total, f.blanks.length, f.blanks[0]?.page, f.blanks[0]?.label]).toEqual([1, 1, 1, "Case number"]);
  });
  it("calls signatures so, and sets aside those that may be signed", async () => {
    const f = await formIn([{ words: [["Signature of tenant", 72, 185]], widgets: [{ type: "signature", name: "s1", rect: [72, 200, 220, 230], required: true }, { type: "signature", name: "s2", rect: [300, 200, 400, 230], drawn: true }] }]);
    expect(names(f)).toEqual(["Signature of tenant*"]);
    expect(f.unsure.map((u) => [u.label, u.kind, u.named])).toEqual([["Signature", "signature", false]]);
    expect(countLine(f)).toBe("1 of 2 still blank, 1 required");
  });
  it("counts a chosen answer and a ticked box as filled, and spaces or a line to write on as empty", async () => {
    const f = await formIn([{ widgets: [
      { type: "radio", name: "r", rect: [72, 700, 82, 710], state: "A" }, { type: "radio", name: "r", rect: [92, 700, 102, 710], state: "B", value: true },
      { type: "tick", name: "t", rect: [72, 670, 82, 680], value: true, required: true }, { type: "list", name: "l", rect: [72, 640, 172, 655], options: ["France"], value: "France" },
      text("s", 600, { value: "   " }), text("u", 570, { value: "_____" }), text("z", 540, { value: "0" }),
    ] }]);
    expect([f.total, f.blanks.length]).toEqual([6, 2]);
  });
  it("sets apart an answer that is the form's own default, which a field that holds nothing has too", async () => {
    const f = await formIn([{ widgets: [
      text("Untouched", 700, { fallback: "Enter your name" }), text("Kept", 670, { fallback: "India", value: "India" }), text("Changed", 640, { fallback: "India", value: "Peru" }), text("Emptied", 610, { fallback: "India", value: "" }),
      { type: "list", name: "Asks", rect: [72, 580, 172, 595], options: ["Select one", "Peru"], fallback: "Select one" }, { type: "list", name: "Given", rect: [72, 550, 172, 565], options: ["Select one", "Peru"], fallback: "Peru" },
    ].map((w) => ({ ...w, alt: w.name }) as FormWidget) }]);
    expect([names(f), f.unsure.map((u) => u.label), f.total]).toEqual([["Emptied", "Asks"], ["Untouched", "Kept", "Given"], 6]);
  });
  it("counts a group that stands on two pages once, by what is chosen on either, and any name for ticked", async () => {
    const radio = (state: string, y: number, value = false): FormWidget => ({ type: "radio", name: "constructor", rect: [72, y, 82, y + 10], state, value });
    const f = await formIn([{ widgets: [radio("0", 700), { type: "tick", name: "toString", rect: [72, 600, 82, 610], state: "0", value: true, required: true }] }, { widgets: [radio("1", 700, true)] }]);
    expect([f.total, f.blanks.length, f.unsure.length]).toEqual([2, 0, 0]);
  });
  it("puts a field where it is seen on a page the PDF turns", async () => {
    const doc = await openBytes(formPdf([{ rotate: 90, widgets: [{ type: "text", name: "a", rect: [0, 0, 306, 79.2] }] }]));
    expect((await readFields(doc, 1))[0]?.box).toMatchObject({ x: 0, y: 0, w: expect.closeTo(0.1, 5), h: expect.closeTo(0.5, 5) });
    await doc.destroy();
  });
  it("finds none in a PDF without a form, and tells an XFA form apart", async () => {
    const plain = await openFixture("structured-fixture.pdf"), xfa = await openBytes(formPdf([{ words: [["Please wait", 72, 700]] }], { xfa: true }));
    expect([await readFields(plain, 1), await holdsXfa(plain), await readFields(xfa, 1), await holdsXfa(xfa)]).toEqual([[], false, [], true]);
    await Promise.all([plain.destroy(), xfa.destroy()]);
  });
  it("reads a page once, and again after it failed", async () => {
    let asked = 0, broken = true;
    const page = { getViewport: () => ({ width: 100, height: 100, convertToViewportRectangle: (r: number[]) => r }), getAnnotations: async () => { asked++; if (broken) throw new Error("no"); return []; } };
    const doc = { getPage: async () => page } as never;
    await expect(readFields(doc, 1)).rejects.toThrow("no");
    broken = false;
    await readFields(doc, 1); await readFields(doc, 1);
    expect(asked).toBe(2);
  });
});

describe("odd annotations", () => {
  const unit = (r: [number, number, number, number]) => ({ x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] });
  const w = (over: object) => ({ subtype: "Widget", fieldType: "Tx", fieldName: "a", fieldValue: "", rect: [0, 0, 0.2, 0.1], ...over });
  it("takes nothing on trust", () => {
    expect(spotsOf(null, 1, unit)).toEqual([]);
    expect(spotsOf([null, 3, "x", {}, w({ subtype: "Link" }), w({ rect: [0, 0, Number.NaN, 1] }), w({ rect: "x" }), w({ rect: [0, 0, 0, 0] }), w({ fieldType: "Zz" }), w({ fieldFlags: 1 }), w({ annotationFlags: 2 }), w({ annotationFlags: 32 }), w({ fieldType: "Btn", pushButton: true })], 1, unit)).toEqual([]);
    expect(spotsOf([w({ fieldName: 7, fieldValue: { a: 1 }, alternativeText: ["x"], fieldFlags: "2", options: 4 })], 3, unit)).toEqual([{ key: "3:0", kind: "text", page: 3, box: { x: 0, y: 0, w: 0.2, h: 0.1 }, required: false, state: "empty", label: "" }]);
    expect(spotsOf([w({ fieldType: "Ch", fieldValue: ["a", null], options: [null, { exportValue: "a", displayValue: "Please choose…" }] })], 1, unit)[0]?.state).toBe("empty");
    expect(spotsOf(Array.from({ length: 5000 }, (_, i) => w({ fieldName: `n${i}` })), 1, unit)).toHaveLength(2000);
  });
  it("takes a line of a list for an answer unless it is the first and only asks", () => {
    const state = (fieldValue: unknown, ...options: string[]) => spotsOf([w({ fieldType: "Ch", fieldValue, options: options.map((o) => ({ exportValue: o, displayValue: o })) })], 1, unit)[0]?.state;
    expect([state(["Select one"], "Select one", "A"), state(["Select the lot"], "Nothing", "Select the lot"), state(["--"], "A", "--"), state(["A", "B"], "A", "B"), state([])]).toEqual(["empty", "filled", "empty", "filled", "empty"]);
  });
  it("is not held up by a value or a choice of any length", () => {
    const from = Date.now(), long = `select one${".".repeat(200_000)}\nX`, many = Array.from({ length: 100_000 }, () => "Select one");
    expect(spotsOf([w({ fieldType: "Ch", fieldValue: long }), w({ fieldName: "b", fieldType: "Ch", fieldValue: many, options: Array.from({ length: 100_000 }, () => ({ exportValue: "x", displayValue: "x" })) }), w({ fieldName: "c", fieldValue: " ".repeat(200_000) })], 1, unit).map((s) => s.state)).toEqual(["filled", "filled", "empty"]);
    expect(Date.now() - from).toBeLessThan(1000);
  });
  it("keeps no value of any field", () => {
    const spots = spotsOf([w({ fieldValue: "4111 secret" }), w({ fieldName: "b", fieldType: "Ch", fieldValue: ["secret"] })], 1, unit);
    expect(spots.map((s) => s.state)).toEqual(["filled", "filled"]);
    expect(JSON.stringify(spots)).not.toContain("secret");
  });
  it("makes plain words of a name", () => {
    expect(plainLabel(" Date\u0000 of\n birth *: ____ ")).toBe("Date of birth");
    expect(plainLabel("a\u202Egnp\u202C.exe name")).toBe("agnp.exe name");
    expect([plainLabel("…"), plainLabel("12"), plainLabel(null), plainLabel("(1)")]).toEqual(["", "", "", ""]);
    expect(plainLabel("word ".repeat(400)).length).toBeLessThan(115);
  });
});

describe("the words beside a field", () => {
  const p = (t: string, x: number, y: number): Piece => ({ x0: x, x1: x + t.length * 5, y, h: 10, text: t });
  const f = (x: number, y: number, over: Partial<FieldSpot> = {}): FieldSpot => ({ key: `${x},${y}`, kind: "text", page: 1, box: { x: x / 600, y: y / 800, w: 100 / 600, h: 14 / 800 }, required: false, state: "empty", label: "", ...over });
  const named = (spots: FieldSpot[], ...pieces: Piece[]) => nameFromWords(spots, pieces, { width: 600, height: 800 }).map((s) => s.label);
  it("takes the line before it, but not one that belongs to the field between", () => {
    expect(named([f(150, 100), f(300, 100)], p("First name", 90, 112))).toEqual(["First name", ""]);
    expect(named([f(150, 100), f(330, 100)], p("Name", 100, 112), p("Date", 300, 112))).toEqual(["Name", "Date"]);
  });
  it("splits a printed line to write on", () => {
    expect(runsOf([p("Name: __________ Date: ______", 0, 100)]).map((l) => [l.text, l.x0])).toEqual([["Name:", 0], ["Date:", 85]]);
    expect(named([f(30, 90), f(115, 90, { box: { x: 115 / 600, y: 90 / 800, w: 30 / 600, h: 14 / 800 } })].map((s, i) => (i ? s : { ...s, box: { ...s.box, w: 50 / 600 } })), p("Name: __________ Date: ______", 0, 100))).toEqual(["Name", "Date"]);
  });
  it("takes the nearer caption where fields and captions stand in turns", () => {
    expect(named([f(100, 100), f(100, 140)], p("First name", 100, 98), p("Last name", 100, 138))).toEqual(["First name", "Last name"]);
    expect(named([f(100, 100), f(100, 140)], p("First name", 100, 126), p("Last name", 100, 166))).toEqual(["First name", "Last name"]);
  });
  it("names a tick box from its right, and a group from what it asks and not from an answer", () => {
    const box = { x: 100 / 600, y: 100 / 800, w: 10 / 600, h: 10 / 800 };
    expect(named([f(0, 0, { kind: "tick", box })], p("I agree", 115, 110), p("Terms", 60, 110))).toEqual(["I agree"]);
    expect(named([f(0, 0, { kind: "choice", box, key: "g", label: "Yes" }), f(0, 0, { kind: "choice", key: "g", label: "No", box: { ...box, x: 150 / 600 } })], p("Do you rent?", 30, 110), p("Yes", 115, 110))[0]).toBe("Do you rent?");
  });
  it("does not take another column's words for a field with a caption right over it", () => {
    expect(named([f(300, 100)], p("You must complete every part of", 100, 111), p("Last name", 300, 97))).toEqual(["Last name"]);
  });
  it("leaves a caption to the field it stands nearest to", () => {
    // The second line of an address has no words of its own.
    expect(named([f(100, 80), f(100, 100), f(100, 130)], p("Address", 60, 92), p("City", 100, 127))).toEqual(["Address", "", "City"]);
    expect(named([f(100, 100), f(100, 140)], p("First name", 100, 126))).toEqual(["First name", ""]);
  });
  it("takes the answer before a box where the boxes come after their answers, and never names a group by one", () => {
    const at = (x: number) => ({ x: x / 600, y: 100 / 800, w: 10 / 600, h: 10 / 800 }), answers = [p("Yes", 27, 110), p("No", 80, 110)];
    expect(named([f(0, 0, { kind: "tick", key: "a", box: at(45) }), f(0, 0, { kind: "tick", key: "b", box: at(93) })], ...answers)).toEqual(["Yes", "No"]);
    const group = [f(0, 0, { kind: "choice", key: "g", box: at(45) }), f(0, 0, { kind: "choice", key: "g", box: at(93) })];
    expect(named(group, ...answers)).toEqual(["", ""]);
    expect(named(group, ...answers, p("Do you rent?", 30, 95))[0]).toBe("Do you rent?");
    expect(named(group.map((g, i) => ({ ...g, label: ["Owner", "Tenant"][i] ?? "" })), p("Owner", 17, 110), p("Tenant", 60, 110))[0]).toBe("");
  });
  it("joins a line set word by word, in any order", () => { expect(runsOf([p("of", 28, 100), p("Date", 5, 100.4), p("birth", 41, 100)]).map((l) => l.text)).toEqual(["Date of birth"]); });
  it("leaves a page of thousands of fields and words unnamed rather than hold the window", () => {
    const from = Date.now(), many = Array.from({ length: 2000 }, (_, i) => f((i % 50) * 12, i, { key: String(i) }));
    const words = Array.from({ length: 6000 }, (_, i) => p("Name", (i % 5) * 110, Math.floor(i / 5) * 12));
    expect(must(nameFromWords(many, words, { width: 600, height: 800 })[0]).label).toBe("");
    expect(Date.now() - from).toBeLessThan(1500);
  });
});
