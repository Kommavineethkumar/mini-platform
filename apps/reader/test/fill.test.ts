// Fill in a PDF, the rules and the writing: a real form is read with pdf.js, filled, written with pdf-lib, and the copy is opened
// again with both. Places are compared with what the screen shows, through the same page map the view uses.
import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, decodePDFRawStream, degrees } from "pdf-lib";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import type { PdfDocument } from "../src/pdf";
import { alongTurn, fitWords, LINE, moved, perPoint, toPage, toScreen, widgetPlace, wrap, type PageMap } from "../src/fill/layout";
import {
  cleanTyped, fieldsOf, filledName, hintOf, holdsWork, inTabOrder, mergeDrafts, newDraft, nextEmpty, progressLine, progressOf, readDraft, spokenName, tabStops, todayWords, withinMax, wordsBeside,
  type Field, type FieldValue, type Item, type Turn,
} from "../src/fill/model";
import { keepKey } from "../src/fill/keepKey";
import { readForm, WHY, type FormRead } from "../src/fill/readForm";
import { FillStore, type KeepKv } from "../src/fill/store";
import { FillError, lookInto, writeFilled, type Draw } from "../src/fill/write";
import { formPdf, plainPdf, PLACES } from "./fixtures/form-pdf.mjs";
import { must } from "./labs-kit";

const pdfjs = pdfjsModule as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
const open = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
const read = async (bytes: Uint8Array): Promise<FormRead> => { const f = await readForm(await open(bytes), () => true); if (!f || "why" in f) throw new Error(JSON.stringify(f)); return f; };

/** One red dot stands in for the picture of words: only its place and its text matter here. */
const DOT = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const drawn: string[][] = [];
const draw: Draw = async (lines, size) => { drawn.push(lines); return { png: DOT, width: Math.max(...lines.map((l) => l.length)) * size, up: size, down: (lines.length - 1) * LINE * size + size * 0.4, edge: 0 }; };
const by = (fields: Field[], name: string) => must(fields.find((f) => f.name === name));
const write = async (bytes: Uint8Array, answers: Record<string, FieldValue> = {}, items: Item[] = [], flatten = false) => {
  const { fields } = await read(bytes);
  const out = await writeFilled({ bytes, fields, items, flatten, draw, value: (f) => answers[f.name] ?? f.value, changed: (f) => f.name in answers });
  return { out, fields };
};
/** Every piece of text pdf.js draws on a page, with where it starts, its size and how it is turned, in the page's own points. */
const texts = async (bytes: Uint8Array, page = 1) => {
  const doc = await open(bytes), p = await doc.getPage(page);
  return (await p.getTextContent()).items.filter((i) => i.str?.trim()).map((i) => { const [a = 0, b = 0, , , x = 0, y = 0] = must(i.transform); return { text: must(i.str), x, y, size: Math.hypot(a, b), turn: Math.round((Math.atan2(b, a) * 180) / Math.PI) }; });
};
const boxesOf = async (bytes: Uint8Array, page = 1) => (await (await (await open(bytes)).getPage(page)).getAnnotations()) as unknown as (Record<string, unknown> & { fieldName: string })[];
const mapOf = async (bytes: Uint8Array, page = 1, scale = 1, rotation = 0) => { const p = await (await open(bytes)).getPage(page); return p.getViewport({ scale, rotation: (p.rotate + rotation) % 360 }) as unknown as PageMap; };

describe("reading a form", () => {
  it("names each box from the file or from the words beside it, with its kind, hint, limit and need", async () => {
    const { fields } = await read(await formPdf());
    expect(fields.map((f) => [f.label, f.kind])).toEqual([
      ["Date of birth", "text"], ["Child's name", "text"], ["Postcode", "text"], ["Lunch", "select"], ["Can swim 50 m", "radio"],
      ["Anything we should know (medicine, allergies)", "text"], ["My child may be in photos on the school's website", "check"], ["After-school clubs", "list"],
      ["Parent's signature", "sign"], ["Class", "text"], ["Phone", "text"],
    ]);
    expect(by(fields, "trip.dob").hint).toBe("Date as dd/mm/yyyy");
    expect(by(fields, "trip.f1_01")).toMatchObject({ required: true, widgets: [{ size: 11, color: "rgb(0, 0, 153)", rect: PLACES.child, border: 1 }] });
    expect(by(fields, "trip.postcode")).toMatchObject({ comb: true, max: 8 });
    expect(by(fields, "trip.swim").widgets.map((w) => [w.on, w.answer])).toEqual([["Yes", "Yes"], ["No", "No"]]);
    expect(by(fields, "trip.clubs")).toMatchObject({ many: true, value: [] });
    expect(by(fields, "trip.class")).toMatchObject({ readOnly: true, value: "4B" });
    expect(by(fields, "trip.phone").widgets[0]).toMatchObject({ page: 2, turn: 90 });
  });
  it("says why a protected or an Adobe-only form cannot be filled in, and takes a form that is both", async () => {
    expect(await readForm(await open(await formPdf({ xfa: true, only: true })), () => true)).toEqual({ why: WHY.xfa });
    expect(await read(await formPdf({ xfa: true }))).toMatchObject({ adobe: true });
    expect((await read(await plainPdf())).fields).toEqual([]);
    const locked = { getMetadata: async () => ({ info: { EncryptFilterName: "Standard" } }) } as unknown as PdfDocument;
    expect(await readForm(locked, () => true)).toEqual({ why: WHY.protected });
  });
  it("leaves out what is hidden, broken or a button, and never trusts what the file says", () => {
    const at = { subtype: "Widget", fieldType: "Tx", rect: [0, 0, 50, 20], fieldName: "a" };
    expect(fieldsOf([{ page: 1, annotations: [null, 4, { ...at, hidden: true }, { ...at, annotationFlags: 2 }, { ...at, rect: [0, 0, NaN, 1] }, { ...at, fieldType: "Btn", pushButton: true }, { ...at, fieldFlags: 1 << 13 }, { subtype: "Link" }] }])).toEqual([]);
    expect(fieldsOf([{ page: 1, annotations: [{ ...at, maxLen: "9", fieldValue: { x: 1 }, options: 7, defaultAppearanceData: null }] }])[0]).toMatchObject({ value: "", max: 0, options: [], label: "Box 1" });
  });
  it("puts one name's boxes together, wherever they stand", () => {
    const at = { subtype: "Widget", fieldType: "Tx", rect: [0, 0, 50, 20], fieldName: "full_name" };
    const [f, ...rest] = fieldsOf([{ page: 1, annotations: [{ ...at, id: "1R" }] }, { page: 3, annotations: [{ ...at, id: "2R" }] }]);
    expect(rest).toEqual([]);
    expect(must(f)).toMatchObject({ label: "Full name", widgets: [{ page: 1 }, { page: 3 }] });
  });
  it("makes words of the names forms use, and none of their codes", () => {
    expect(["topmostSubform[0].Page1[0].dateOfBirth[0]", "full_name", "NAME", "f1_01[0]", "Text12", "undefined_2", "Check Box3", "a.b.c1"].map(spokenName)).toEqual(["Date of birth", "Full name", "NAME", "", "", "", "", ""]);
  });
  it("reads the words beside a box: to the left on its line, to the right of a tick box, or above", () => {
    const w = (text: string, x: number, y: number) => ({ text, x, y, w: text.length * 5, h: 10 });
    const words = [w("First", 20, 100), w("name:", 48, 100), w("Far away", 300, 100), w("Your address", 100, 63), w("I agree", 134, 20)];
    expect(wordsBeside(words, [100, 96, 200, 112], false)).toBe("First name");
    expect(wordsBeside(words, [100, 40, 200, 60], false)).toBe("Your address");
    expect(wordsBeside(words, [120, 18, 130, 28], true)).toBe("I agree");
    expect(wordsBeside([], [0, 0, 9, 9], true)).toBe("");
  });
  it("shows the form's own rules as hints, and only that", () => {
    expect(hintOf({ Format: ['AFNumber_Format(2, 0, 0, 0, "", true);'] })).toBe("Number with 2 decimals");
    expect(hintOf({ Keystroke: ["AFSpecial_Keystroke(2);"], Calculate: ['AFSimple_Calculate("SUM", new Array("a"));'] })).toBe("Phone number. Some apps work this out. Here you type it yourself");
    expect(hintOf({ Format: ["app.alert(1)"] })).toBe("");
    expect(hintOf("x")).toBe("");
  });
});

describe("going through it", () => {
  it("counts answers, not optional tick boxes, and goes on to the next empty one round to the start", async () => {
    const { fields } = await read(await formPdf()), v: Record<string, FieldValue> = {}, value = (f: Field) => v[f.name] ?? f.value;
    expect(progressLine(progressOf(fields, value))).toBe("0 of 8 filled");
    v["trip.photos"] = "Yes"; v["trip.dob"] = "14/05/2017"; v["trip.f1_01"] = "  ";
    expect(progressLine(progressOf(fields, value))).toBe("1 of 8 filled · 1 box ticked");
    expect(progressOf(fields, value).needed.map((f) => f.label)).toEqual(["Child's name"]);
    expect(nextEmpty(fields, value, null)?.label).toBe("Child's name");
    expect(nextEmpty(fields, value, by(fields, "trip.phone").key)?.label).toBe("Child's name");
    expect(nextEmpty(fields.slice(0, 1), value, null)).toBeNull();
  });
  it("keeps the file's order for Tab, or goes by rows or columns when the page asks", async () => {
    const bytes = await formPdf({ tabs: "R" }), { fields } = await read(bytes), { order } = await lookInto(bytes);
    expect(order).toEqual(new Map([[1, "R"], [2, "R"]]));
    const rows = inTabOrder(fields, order);
    expect(rows.map((f) => f.name.slice(5))).toEqual(["class", "f1_01", "dob", "postcode", "lunch", "swim", "notes", "photos", "clubs", "sign", "phone"]);
    expect(inTabOrder(fields, new Map()).map((f) => f.name)).toEqual(fields.map((f) => f.name));
    const stops = tabStops(rows, (f) => (f.name === "trip.swim" ? "No" : f.value));
    expect(stops).toHaveLength(9); // not the read-only one, nor the place to sign, and one stop for the two answers
    expect(stops[4]).toBe(by(fields, "trip.swim").widgets[1]?.id);
  });
});

describe("what is typed", () => {
  it("drops only what nobody can see, and cuts at a limit by whole letters, saying how many went", () => {
    expect(cleanTyped("a\tb\u0000\r\nc", false)).toBe("a b c");
    expect(cleanTyped("a\r\nb", true)).toBe("a\nb");
    expect(withinMax("SW1A 1AA", 8)).toEqual({ text: "SW1A 1AA", left: 0 });
    expect(withinMax("abcdef", 4)).toEqual({ text: "abcd", left: 2 });
    expect(withinMax("ab👩‍👧c", 4)).toEqual({ text: "ab", left: 4 });
  });
  it("writes the date so the month cannot be taken for the day, and names the copy", () => {
    expect(todayWords(new Date(2026, 4, 3), "en-GB")).toBe("3 May 2026");
    expect(filledName("school/River trip.pdf")).toBe("River trip filled in.pdf");
    expect(filledName("River trip filled in.PDF")).toBe("River trip filled in.pdf");
  });
  it("makes letters smaller until they fit, wraps long words, and says when they still do not", () => {
    const half = (t: string) => t.length * 0.5, box = { w: 104, h: 20, border: 0, want: 0, multi: false };
    expect(fitWords("short", box, half)).toMatchObject({ size: 12, fits: true });
    expect(fitWords("x".repeat(40), box, half)).toMatchObject({ size: 5, fits: true });
    expect(fitWords("x".repeat(80), box, half)).toMatchObject({ size: 4, fits: false });
    expect(wrap("one two three", 4, half)).toEqual(["one two", "three"]);
    expect(wrap("abcdefghij\n\nk", 2, half)).toEqual(["abcd", "efgh", "ij", "", "k"]);
  });
});

describe("the saved copy", () => {
  const answers = { "trip.f1_01": "Zoë O’Brien", "trip.dob": "14/05/2017", "trip.postcode": "SW1A 1AA", "trip.lunch": "veg", "trip.swim": "No", "trip.notes": "Hay fever.\nHas her inhaler with her.", "trip.photos": "Yes", "trip.clubs": ["Chess", "Robots"], "trip.phone": "020 7946 0000" };

  it("holds every answer as a box other apps can still change, drawn where the box is", async () => {
    const { out } = await write(await formPdf(), answers);
    const doc = await PDFDocument.load(out), form = doc.getForm();
    expect(form.getTextField("trip.f1_01").getText()).toBe("Zoë O’Brien");
    expect(form.getTextField("trip.notes").getText()).toBe("Hay fever.\nHas her inhaler with her.");
    expect(form.getCheckBox("trip.photos").isChecked()).toBe(true);
    expect(form.getOptionList("trip.clubs").getSelected()).toEqual(["Chess", "Robots"]);
    const boxes = await boxesOf(out), box = (name: string) => boxes.filter((b) => b.fieldName === name);
    expect(box("trip.lunch")[0]).toMatchObject({ fieldValue: ["veg"], hasAppearance: true });
    expect(box("trip.swim").map((b) => b.fieldValue)).toEqual(["No", "No"]);
    expect(box("trip.f1_01")[0]).toMatchObject({ textContent: ["Zoë O’Brien"] });
    expect(box("trip.sign")[0]?.hasAppearance).toBe(false);
    expect((await boxesOf(out, 2)).find((b) => b.fieldName === "trip.phone")).toMatchObject({ fieldValue: "020 7946 0000", rotation: 90 });
  });
  it("makes them part of the page, at the place the screen showed, so nobody changes them; the place to sign stays", async () => {
    const bytes = await formPdf(), { out, fields } = await write(bytes, answers, [], true);
    const doc = await PDFDocument.load(out);
    expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(["trip.sign"]);
    const all = await texts(out), name = must(all.find((t) => t.text.startsWith("Zoë")));
    const f = by(fields, "trip.f1_01"), map = await mapOf(bytes, 1, 1.5), at = widgetPlace(map, must(f.widgets[0]));
    const drawnAt = toScreen(map, name.x, name.y);
    expect(name.size).toBeCloseTo(11, 1);
    // Where the box starts on screen, its border and the room before its letters; the letters stand a third of their size below its middle.
    expect(drawnAt.x).toBeCloseTo(at.x - at.w / 2 + 3 * 1.5, 1);
    expect(drawnAt.y).toBeCloseTo(at.y + 0.3465 * 11 * 1.5, 1);
    expect(all.map((t) => t.text)).toEqual(expect.arrayContaining(["Vegetarian", "Hay fever.", "Has her inhaler with her.", "4B"]));
    // One letter to each box of the postcode.
    const cells = all.filter((t) => t.y > 580 && t.y < 600 && t.x >= 170).sort((a, b) => a.x - b.x).map((t) => t.text).join("");
    expect(cells).toBe("SW1A1AA");
    // The second page is on its side, and so are its words.
    const phone = must((await texts(out, 2)).find((t) => t.text === "020 7946 0000"));
    expect(phone).toMatchObject({ turn: 90 });
    expect(phone.x).toBeGreaterThan(PLACES.phone[0]);
    expect(phone.x).toBeLessThan(PLACES.phone[2]);
    expect(phone.y).toBeCloseTo(PLACES.phone[1] + 3, 1);
  });
  it("leaves the open file and every answer nobody touched as they were", async () => {
    const bytes = await formPdf(), before = bytes.slice(), { out } = await write(bytes, { "trip.dob": "1/1/2017" });
    expect(bytes).toEqual(before);
    const doc = await PDFDocument.load(out);
    expect(doc.getForm().getTextField("trip.class").getText()).toBe("4B");
    expect(doc.getForm().getTextField("trip.f1_01").getText()).toBeUndefined();
    expect(doc.getTitle()).toBe("River trip form");
  });
  it("clears an answer the PDF came with", async () => {
    const first = (await write(await formPdf(), answers)).out;
    const { out } = await write(first, { "trip.f1_01": "", "trip.swim": "", "trip.photos": "", "trip.clubs": [] }), boxes = await boxesOf(out);
    expect(boxes.filter((b) => ["trip.f1_01", "trip.swim", "trip.photos"].includes(b.fieldName)).map((b) => b.fieldValue || "Off")).toEqual(["Off", "Off", "Off", "Off"]);
    expect((await PDFDocument.load(out)).getForm().getOptionList("trip.clubs").getSelected()).toEqual([]);
  });
  it("keeps words of any writing whole: as text in the box, and drawn as seen", async () => {
    drawn.length = 0;
    const { out } = await write(await formPdf(), { "trip.f1_01": "東京 花子" }, [{ id: "a", kind: "words", page: 1, x: 100, y: 300, turn: 0, size: 12, text: "Γιώργος\nسلام" }]);
    expect(drawn).toEqual([["東京 花子"], ["Γιώργος", "سلام"]]);
    const doc = await PDFDocument.load(out);
    expect(doc.getForm().getTextField("trip.f1_01").getText()).toBe("東京 花子");
    const raw = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && !o.dict.has(PDFName.of("Width")) ? [Buffer.from(decodePDFRawStream(o).decode()).toString("latin1")] : [])).join("\n");
    expect(raw).toContain(PDFHexString.fromText("東京 花子").toString());
    expect(raw).toContain(PDFHexString.fromText("Γιώργος\nسلام").toString());
  });
  it("drops the Adobe-only copy of the form once an answer changes", async () => {
    const acro = async (b: Uint8Array) => { const d = await PDFDocument.load(b); return d.context.lookup(d.catalog.get(PDFName.of("AcroForm")), PDFDict).has(PDFName.of("XFA")); };
    const bytes = await formPdf({ xfa: true });
    expect(await acro((await write(bytes, {}, [{ id: "t", kind: "tick", page: 1, x: 9, y: 9, turn: 0, size: 14 }])).out)).toBe(true);
    expect(await acro((await write(bytes, { "trip.dob": "2" })).out)).toBe(false);
  });
  it("knows a signed PDF, the marks its boxes ask for, and one it cannot write", async () => {
    const looked = await lookInto(await formPdf({ signed: true })), { fields } = await read(await formPdf({ signed: true }));
    expect(looked.signed).toBe(true);
    expect((await lookInto(await formPdf())).signed).toBe(false);
    expect(looked.shapes.get(must(by(fields, "trip.photos").widgets[0]).id)).toBe("tick");
    expect(looked.names.get(must(by(fields, "trip.swim").widgets[1]).id)).toBe("Can swim 50 m");
    expect(looked.shapes.get(must(by(fields, "trip.swim").widgets[0]).id)).toBe("dot");
    await expect(lookInto(new TextEncoder().encode("%PDF-1.4 nothing"))).rejects.toBeInstanceOf(FillError);
  });
});

describe("words, ticks and dates put on a page", () => {
  /** A page turned by the file, turned again by the person, cut on two sides, and with a drawing that leaves the page scaled. */
  const odd = async (turn: Turn) => {
    const doc = await PDFDocument.create(), page = doc.addPage([500, 700]);
    page.setRotation(degrees(turn));
    page.setCropBox(30, 50, 400, 600);
    page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream("2 0 0 2 100 100 cm 0 0 10 10 re f")));
    return doc.save();
  };
  for (const file of [0, 90, 180, 270] as Turn[]) for (const person of [0, 90, 270] as Turn[]) {
    it(`stay where they were put on a page turned ${file}, seen turned ${person} more and zoomed`, async () => {
      const bytes = await odd(file), map = await mapOf(bytes, 1, 1.7, person), press = { x: 90, y: 140 }, p = toPage(map, press.x, press.y), turn = (((file + person) % 360) as Turn);
      const { out } = await write(bytes, {}, [{ id: "w", kind: "words", page: 1, ...p, turn, size: 14, text: "Anna Berg\n2 May" }, { id: "t", kind: "tick", page: 1, ...p, turn, size: 20 }]);
      const got = await texts(out), after = await mapOf(out, 1, 1.7, person);
      const on = got.map((t) => ({ ...t, at: toScreen(after, t.x, t.y) })), name = must(on[0]), date = must(on[1]);
      expect(on.map((t) => t.text)).toEqual(["Anna Berg", "2 May"]);
      expect(name.at.x).toBeCloseTo(press.x, 1);
      expect(name.at.y).toBeCloseTo(press.y, 1);
      expect(name.size).toBeCloseTo(14, 2);
      // The second line is straight below the first as the person sees it, and both read upright.
      expect(date.at.x).toBeCloseTo(press.x, 1);
      expect(date.at.y).toBeCloseTo(press.y + 14 * LINE * perPoint(map), 1);
      expect((map.rotation - name.turn + 720) % 360).toBe(0);
    });
  }
  it("move by what the hand does on screen and stay on the page", async () => {
    const map = await mapOf(await odd(90), 1, 2);
    const from = toPage(map, 100, 100), to = toScreen(map, ...(Object.values(moved(map, from, 30, -12)) as [number, number]));
    expect(to).toEqual({ x: expect.closeTo(130, 3), y: expect.closeTo(88, 3) });
    const far = toScreen(map, ...(Object.values(moved(map, from, 1e5, -1e5)) as [number, number]));
    expect(far).toEqual({ x: expect.closeTo(map.width, 3), y: expect.closeTo(0, 3) });
    expect(alongTurn({ x: 5, y: 5 }, 90, 10, 3)).toEqual({ x: 8, y: 15 });
  });
});

describe("keeping it on this device", () => {
  const kvOf = () => {
    const data = new Map<string, unknown>(), log: string[] = [];
    const kv: KeepKv = {
      get: async (k) => structuredClone(data.get(k)), set: async (k, v) => { log.push("set"); data.set(k, structuredClone(v)); }, delete: async (k) => { log.push("delete"); data.delete(k); },
      compareExchange: async (k, was, v) => { if (JSON.stringify(data.get(k)) !== JSON.stringify(was)) return false; log.push("swap"); data.set(k, structuredClone(v)); return true; },
    };
    return { kv, data, log, at: { kv, key: keepKey("w", { path: "a/b.pdf" }), workspace: "w" } };
  };
  const tick = (id: string): Item => ({ id, kind: "tick", page: 1, x: 1, y: 1, turn: 0, size: 14 });
  const text = (name: string): Field => must(fieldsOf([{ page: 1, annotations: [{ subtype: "Widget", fieldType: "Tx", rect: [0, 0, 50, 20], fieldName: name, id: `${name}R` }] }])[0]);

  it("comes back when the PDF is opened again, by its path in one workspace", async () => {
    const k = kvOf(), a = new FillStore([text("full_name")], "one", k.at), f = must(a.fields[0]);
    a.setValue(f, "Anna");
    a.add(tick("t1"));
    await a.flush();
    expect([...k.data.keys()]).toEqual(["mini.reader.fill.v1:w:p:a%2Fb.pdf"]);
    const b = new FillStore([text("full_name")], "one", k.at);
    await b.read();
    expect(b.value(must(b.fields[0]))).toBe("Anna");
    expect(b.items().map((i) => i.id)).toEqual(["t1"]);
    expect(b.otherVersion).toBe(false);
  });
  it("joins what two panes typed instead of writing one over the other", async () => {
    const k = kvOf();
    let now = 100;
    const make = () => new FillStore([text("first"), text("second")], "one", k.at, () => now);
    const a = make(), b = make();
    a.setValue(must(a.fields[0]), "from a"); await a.flush();
    now = 200;
    b.setValue(must(b.fields[1]), "from b"); b.add(tick("t")); await b.flush();
    expect([b.value(must(b.fields[0])), b.value(must(b.fields[1]))]).toEqual(["from a", "from b"]);
    now = 300;
    a.remove("t"); a.setValue(must(a.fields[0]), "a again"); await a.flush();
    const c = make(); await c.read();
    expect([c.value(must(c.fields[0])), c.value(must(c.fields[1])), c.items().length]).toEqual(["a again", "from b", 1]);
  });
  it("says so when it cannot be kept, tries again with the next change, and never forgets it meanwhile", async () => {
    const k = kvOf(), a = new FillStore([text("name")], "one", k.at), f = must(a.fields[0]), was = k.kv.get;
    k.kv.get = async () => { throw new Error("no"); };
    a.setValue(f, "x"); await a.flush();
    expect([a.unkept, a.value(f)]).toEqual([true, "x"]);
    k.kv.get = was;
    a.setValue(f, "xy"); await a.flush();
    expect(a.unkept).toBe(false);
    expect(holdsWork(readDraft(k.data.get(k.at.key)))).toBe(true);
  });
  it("clears all of it, here and in the store, and one Undo brings it back", async () => {
    const k = kvOf(), a = new FillStore([text("name")], "one", k.at), f = must(a.fields[0]);
    a.setValue(f, "Anna"); a.add(tick("t")); await a.flush();
    await a.clear();
    expect([a.value(f), a.items(), k.data.size, a.holds()]).toEqual(["", [], 0, false]);
    must(a.undo).run(); await a.flush();
    expect([a.value(f), a.items().length, k.data.size]).toEqual(["Anna", 1, 1]);
  });
  it("shows what has no box any more in a changed PDF, and says that it changed", async () => {
    const k = kvOf(), a = new FillStore([text("old_box"), text("name")], "one", k.at);
    a.setValue(must(a.fields[0]), "kept"); await a.flush();
    const b = new FillStore([text("name")], "two", k.at); await b.read();
    expect(b.otherVersion).toBe(true);
    expect(b.homeless()).toEqual([{ name: "old_box", text: "kept" }]);
  });
  it("reads back only what can be a draft", () => {
    expect([null, 4, {}, { v: 2 }, { v: 1, values: [], items: null }].map(readDraft)).toEqual([null, null, null, null, null]);
    const d = must(readDraft({ v: 1, at: "x", doc: 3, values: { a: { t: 1, v: "ok" }, b: { t: 1, v: 9 }, c: 4 }, items: { x: { t: 1, v: { ...tick("x"), size: 900, turn: 91 } }, y: { t: 1, v: { ...tick("y"), page: 0 } } } }));
    expect(d.values).toEqual({ a: { t: 1, v: "ok" } });
    expect(d.items).toEqual({ x: { t: 1, v: { ...tick("x"), size: 72, turn: 90 } } });
    expect(mergeDrafts(null, newDraft("q")).doc).toBe("q");
  });
});
