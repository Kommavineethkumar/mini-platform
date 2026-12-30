// Fill in and sign (Labs): one form being filled in: presses, typing, undo, signing, what is known, and what is kept where.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Blank } from "../src/fill/blanks";
import { FillDesk, NOT_KEPT, type DeskStart } from "../src/fill/desk";
import type { Field } from "../src/fill/fields";
import type { Look } from "../src/fill/look";
import type { PageRead } from "../src/fill/read";
import { FillStore, openDraft, packDraft, type FillKv } from "../src/fill/store";
import manifest from "../manifest.json";

const INK: Look = { how: "drawn", w: 120, h: 40, path: [["M", 0, 0], ["L", 120, 40], ["Z"]] };
const line = (label: string, y: number, o: Partial<Blank> = {}): Blank => ({ kind: "line", x: 100, y: y - 24, w: 200, h: 24, label, near: 11, ...o });
const field = (key: string, y: number, o: Partial<Field> = {}): Field => ({ id: `${key}-id`, key, page: 1, kind: "text", x: 100, y, w: 200, h: 18, label: key, had: "", ...o });
const kvOf = () => { const m = new Map<string, unknown>(); const kv: FillKv = { get: async (k) => m.get(k) as never, set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => { m.delete(k); }, list: async (p = "") => [...m.keys()].filter((k) => k.startsWith(p)) }; return { m, kv, store: new FillStore(kv, "w1") }; };
async function desk(blanks: Blank[], fields: Field[] = [], start: Partial<DeskStart> = {}, box = kvOf()) {
  const said: string[] = [], shown: number[] = [];
  const page: PageRead = { page: 1, width: 595, height: 842, view: [1, 0, 0, -1, 0, 842], ref: null, fields, blanks };
  const d = new FillDesk({ doc: { numPages: 1 } as never, store: box.store, key: "doc", read: async () => page, measure: (s) => s.length * 0.5, say: (t) => { said.push(t); }, show: (n) => { shown.push(n); } },
    { fields, signatures: {}, details: [], permits: { fields: true, place: true }, signed: false, ...start });
  await d.load(1);
  return { d, said, shown, box };
}
const texts = (d: FillDesk) => d.filled.items.map((i) => (i.kind === "text" ? i.text : i.kind));

describe("pressing the page", () => {
  it("does what the place asks for: writes on a line, ticks a square and unticks it, and asks for a signature where one goes", async () => {
    const { d } = await desk([line("Name", 200), { kind: "square", x: 50, y: 300, w: 10, h: 10, label: "Can swim", near: 11 }, line("Signature", 400)]);
    d.press({ page: 1, x: 150, y: 195 }); d.type("Amélie"); d.commit();
    d.press({ page: 1, x: 55, y: 305 });
    expect(texts(d)).toEqual(["Amélie", "mark"]);
    d.press({ page: 1, x: 56, y: 304 });
    expect(texts(d)).toEqual(["Amélie"]);
    d.press({ page: 1, x: 150, y: 390 });
    expect([d.shown, d.waiting?.as]).toEqual(["sign", "signature"]);
    await d.take("signature", INK, false);
    expect(d.filled.items.at(-1)).toMatchObject({ kind: "sign", as: "signature" });
    expect(d.shown).toBeNull();
  });
  it("a second press on a written line goes back into its words", async () => {
    const { d } = await desk([line("Name", 200)]);
    d.press({ page: 1, x: 150, y: 195 }); d.type("Amelie"); d.commit();
    d.press({ page: 1, x: 160, y: 190 });
    expect(d.typing?.text).toBe("Amelie");
    d.type(""); d.commit();
    expect(d.filled.items).toEqual([]);
  });
  it("on a form with its own boxes writes elsewhere only when Text is chosen", async () => {
    const { d } = await desk([], [field("email", 100)]);
    d.press({ page: 1, x: 300, y: 500 });
    expect(d.typing).toBeNull();
    d.setTool("text"); d.press({ page: 1, x: 300, y: 500 });
    expect(d.typing).toBeTruthy();
  });
  it("puts today's date with one press, then lets go of the tool", async () => {
    const { d } = await desk([line("Date (DD/MM/YYYY)", 200)]);
    d.setTool("date"); d.press({ page: 1, x: 150, y: 195 });
    expect(texts(d)[0]).toMatch(/^\d\d\/\d\d\/\d{4}$/);
    expect(d.tool).toBe("auto");
  });
  it("makes a long answer smaller so it ends where its line does, and drops spaces in a row of boxes", async () => {
    const { d } = await desk([line("Name", 200, { w: 60 }), { kind: "comb", x: 100, y: 300, w: 45, h: 18, label: "Code", near: 11, cells: [100, 115, 130].map((x) => ({ x, w: 15 })) }]);
    d.press({ page: 1, x: 120, y: 195 }); d.type("A rather long name"); d.commit();
    expect((d.filled.items[0] as { size: number }).size).toBeLessThan(11);
    d.press({ page: 1, x: 105, y: 305 }); d.type("1 2 3 4"); d.commit();
    expect(texts(d)[1]).toBe("123");
  });
});

describe("changing one's mind", () => {
  it("undoes typing in one step for each place, and does it again", async () => {
    const { d } = await desk([], [field("a", 100), field("b", 140)]);
    for (const v of ["Z", "Zo", "Zoë"]) d.answer(d.fields[0] as Field, v);
    d.answer(d.fields[1] as Field, "x");
    d.undo(); expect(d.filled.values).toEqual({ a: "Zoë" });
    d.undo(); expect(d.filled.values).toEqual({});
    d.redo(); d.redo(); expect(d.filled.values).toEqual({ a: "Zoë", b: "x" });
  });
  it("moves, grows and removes, never off the page, each undone", async () => {
    const { d } = await desk([line("Signature", 400)], [], { signatures: { signature: INK } });
    d.press({ page: 1, x: 150, y: 390 });
    const id = d.chosen as string, was = d.item(id);
    d.move(id, 9999, 9999); expect(d.item(id)?.x).toBeLessThan(595);
    d.undo(); expect(d.item(id)).toEqual(was);
    d.resize(id, 1); expect(d.item(id)?.w).toBeGreaterThan(was?.w ?? 0);
    d.remove(id); expect(d.filled.items).toEqual([]);
    d.undo(); expect(d.filled.items).toHaveLength(1);
  });
  it("leaves a locked box and a file's own limits alone", async () => {
    const { d } = await desk([line("Name", 200)], [field("a", 100, { locked: true }), field("b", 140, { most: 3 })], { permits: { fields: true, place: false } });
    d.answer(d.fields[0] as Field, "x"); d.answer(d.fields[1] as Field, "abcdef"); d.press({ page: 1, x: 150, y: 195 });
    expect([d.filled.values, d.typing]).toEqual([{ b: "abc" }, null]);
  });
});

describe("what is left", () => {
  it("counts the form's boxes and the drawn place to sign, and goes round them in order", async () => {
    const { d, shown } = await desk([line("Signature", 600), line("Office use", 640)], [field("a", 100), field("b", 140), field("c", 180, { kind: "tick", on: "Yes" })]);
    expect([d.gaps().length, d.asked()]).toEqual([3, 3]);
    d.goTo(d.next({ page: 1, x: 100, y: 100 }) as never);
    expect(d.focus).toEqual({ id: "b-id" });
    expect(d.next({ page: 1, x: 100, y: 700 })).toMatchObject({ field: { key: "a" } });
    expect(shown).toEqual([1]);
    d.answer(d.fields[0] as Field, "x"); d.answer(d.fields[1] as Field, "y");
    expect(d.gaps()).toMatchObject([{ blank: { label: "Signature" } }]);
  });
});

describe("a person's own details", () => {
  const details = [{ kind: "name" as const, value: "Zoë Łukasz", at: 1 }, { kind: "email" as const, value: "zoe@example.org", at: 1 }];
  it("are offered and filled in only on a press, all in one step", async () => {
    const { d } = await desk([line("Child's name", 500), line("Email", 540)], [field("Full name", 100), field("Card number", 140)], { details });
    expect(d.filled.values).toEqual({});
    expect([d.offersFor("Full name"), d.offersFor("Child's name"), d.offersFor("Name on card")]).toEqual([["Zoë Łukasz"], [], []]);
    d.fillKnown();
    expect(d.filled).toMatchObject({ values: { "Full name": "Zoë Łukasz" }, items: [] });
    d.undo();
    expect(d.filled.values).toEqual({});
  });
  it("are learnt from what was typed, never from a password, and go when deleted", async () => {
    const { d, box } = await desk([], [field("Email", 100), field("Password", 140, { secret: true }), field("Bank name", 180)]);
    for (const [i, v] of ["zoe@example.org", "hunter2", "Monzo"].entries()) d.answer(d.fields[i] as Field, v);
    expect(d.learns()).toMatchObject([{ kind: "email", value: "zoe@example.org" }]);
    await d.remember(d.learns());
    expect(await box.store.details()).toMatchObject([{ value: "zoe@example.org" }]);
    await d.forgetDetail(null);
    expect(JSON.stringify([...box.m])).not.toContain("zoe@example.org\",\"at");
  });
});

describe("what is kept on this device", () => {
  it("a form as far as it is filled in, until a copy is saved", async () => {
    const { d, box } = await desk([line("Name", 200)], [field("a", 100), field("pin", 140, { secret: true })]);
    d.answer(d.fields[0] as Field, "Zoë"); d.answer(d.fields[1] as Field, "1234");
    d.setTool("text"); d.press({ page: 1, x: 150, y: 195 }); d.type("half a wo");
    await d.keep();
    const back = await box.store.draft("doc", {});
    expect(back?.filled.values).toEqual({ a: "Zoë" }); // the password box is not written down
    expect(back?.filled.items).toMatchObject([{ text: "half a wo" }]);
    d.commit(); d.saved(); await d.keep();
    expect(await box.store.draft("doc", {})).toBeNull();
  });
  it("a signature only when asked, so a draft holds none and says one is missing", async () => {
    const box = kvOf(), { d } = await desk([line("Signature", 400)], [], {}, box);
    d.press({ page: 1, x: 150, y: 390 }); await d.take("signature", INK, false); await d.keep();
    expect(JSON.stringify([...box.m])).not.toContain('"path"');
    expect(await box.store.draft("doc", {})).toMatchObject({ unsigned: 1, filled: { items: [] } });
    await d.take("signature", INK, true); await d.keep();
    const kept = await box.store.signatures();
    expect(kept.signature).toEqual(INK);
    expect((await box.store.draft("doc", kept))?.filled.items).toMatchObject([{ kind: "sign", look: INK }]);
    // Removed in one press, it is gone from the draft too.
    await d.forget("signature");
    expect(JSON.stringify([...box.m])).not.toContain('"path"');
  });
  it("reads a damaged draft without falling over", () => {
    expect(openDraft(null, {})).toBeNull();
    expect(openDraft({ values: { a: { b: 1 } }, items: [null, { id: "x" }, { id: "t", page: 1, x: 0, y: 0, w: 0, h: 0, kind: "text", text: "a", size: 9e9 }] }, {})).toBeNull();
    expect(openDraft(packDraft({ values: { a: true }, items: [] }, {}, new Set()), {})).toMatchObject({ filled: { values: { a: true } } });
  });
  it("says so once when it cannot be kept, and goes on trying", async () => {
    const box = kvOf(), set = box.kv.set, said: string[] = [];
    let full = true;
    box.kv.set = async (k, v) => { if (full) throw new Error("database or disk is full"); return set(k, v); };
    const { d } = await desk([], [field("a", 100)], {}, box);
    d.deps.problem = (t) => { said.push(t); };
    d.answer(d.fields[0] as Field, "Z"); await d.keep();
    d.answer(d.fields[0] as Field, "Zo"); await d.keep();
    expect(said).toEqual([NOT_KEPT]);
    full = false;
    d.answer(d.fields[0] as Field, "Zoë"); expect(await d.keep()).toBe(true);
    expect((await box.store.draft("doc", {}))?.filled.values).toEqual({ a: "Zoë" });
  });
  it("two windows on one form keep each other's answers, and one that filled in nothing takes nothing away", async () => {
    const box = kvOf(), fields = [field("a", 100), field("b", 140)], one = (await desk([line("Name", 200)], fields, {}, box)).d, two = (await desk([line("Name", 200)], fields, {}, box)).d, idle = (await desk([], fields, {}, box)).d;
    one.answer(fields[0] as Field, "Zoë"); one.setTool("text"); one.press({ page: 1, x: 150, y: 195 }); one.type("Room 4"); one.commit(); await one.keep();
    await idle.keep(); // put out of sight
    two.answer(fields[1] as Field, "Berlin"); await two.keep();
    one.answer(fields[0] as Field, "Zoë Ray"); await one.keep();
    const got = (await box.store.draft("doc", {}))?.filled;
    expect(got?.values).toEqual({ a: "Zoë Ray", b: "Berlin" }); expect(got?.items).toMatchObject([{ text: "Room 4" }]);
    // Taken out in the window that wrote it, it is out.
    one.remove(one.filled.items[0]?.id as string); await one.keep();
    expect((await box.store.draft("doc", {}))?.filled).toEqual({ values: { a: "Zoë Ray", b: "Berlin" }, items: [] });
  });
  it("a place where a signature stood is not asked for again once the form was signed anew", async () => {
    const box = kvOf(), first = (await desk([line("Signature", 400)], [], {}, box)).d;
    first.press({ page: 1, x: 150, y: 390 }); await first.take("signature", INK, false); await first.keep();
    const was = await box.store.draft("doc", {}), next = (await desk([line("Signature", 400)], [], { filled: was?.filled, places: was?.places }, box)).d;
    next.press({ page: 1, x: 150, y: 390 }); await next.take("signature", INK, true); await next.keep();
    expect(await box.store.draft("doc", await box.store.signatures())).toMatchObject({ unsigned: 0, filled: { items: [{ kind: "sign" }] } });
  });
  it("does not take what storage would not read for nothing", async () => {
    const box = kvOf();
    box.kv.get = async () => { throw new Error("storage is away"); };
    await expect(box.store.draft("doc", {})).rejects.toThrow(); await expect(box.store.signatures()).rejects.toThrow(); await expect(box.store.details()).rejects.toThrow();
    expect(await box.store.quiet("doc")).toBe(false); expect(await box.store.learns()).toBe(false);
  });
  it("goes along to the name the PDF has now, and not over one begun there", async () => {
    const { store } = kvOf(), form = (a: string) => ({ values: { a }, items: [] });
    await store.keepDraft("old", form("begun"));
    await store.moved("new", ["older", "old"]);
    expect((await store.draft("new", {}))?.filled.values).toEqual({ a: "begun" }); expect(await store.draft("old", {})).toBeNull();
    await store.keepDraft("old", form("again")); await store.moved("new", ["old"]);
    expect((await store.draft("new", {}))?.filled.values).toEqual({ a: "begun" }); expect((await store.draft("old", {}))?.filled.values).toEqual({ a: "again" });
  });
  it("two windows keep each other's details and signatures", async () => {
    const box = kvOf(), signs = [line("Signature", 400)];
    const { d: a } = await desk(signs, [], {}, box), { d: b } = await desk(signs, [], {}, box);
    await a.remember([{ kind: "email", value: "ann@example.org", at: 1 }]); await a.take("signature", INK, true);
    await b.remember([{ kind: "phone", value: "0123 456 789", at: 2 }]); await b.take("initials", INK, true);
    expect((await box.store.details()).map((x) => x.kind)).toEqual(["email", "phone"]);
    expect(await box.store.signatures()).toEqual({ signature: INK, initials: INK });
    // What one takes away goes, and only that; the other's list shows what is kept now.
    await a.forgetDetail(a.details[0] ?? null); await a.forget("signature");
    expect([(await box.store.details()).map((x) => x.kind), Object.keys(await box.store.signatures()), a.details.map((x) => x.kind)]).toEqual([["phone"], ["initials"], ["phone"]]);
  });
  it("keeps the newest drafts and lets the oldest go", async () => {
    const { store, m } = kvOf();
    for (let i = 0; i < 204; i++) { await store.keepDraft(`d${i}`, { values: { a: "x" }, items: [] }, i + 1); await new Promise((r) => setTimeout(r, 0)); }
    await new Promise((r) => setTimeout(r, 20));
    expect([...m.keys()].filter((k) => k.includes(":draft:")).length).toBe(200);
    expect(await store.draft("d0", {})).toBeNull();
  });
});

describe("no agent and no other app", () => {
  it("can sign, read a signature or read what is kept: nothing that answers them knows of it", () => {
    const src = resolve(import.meta.dirname, "../src"), answers = ["worker.ts", "handlers.ts", "barPreview.ts", "kept.ts", "keptExcerpts.ts", "continueWidget.ts", "launcherScreen.ts", "seams.ts", "notesHandoff.ts"];
    for (const f of answers) expect(readFileSync(resolve(src, f), "utf8"), f).not.toMatch(/fill\/|mini\.reader\.fill|signature/i);
    for (const f of readdirSync(resolve(src, "fill"))) if (/\.tsx?$/.test(f)) expect(readFileSync(resolve(src, "fill", f), "utf8"), f).not.toMatch(/mini\.(handle|expose|intents)|setContext/);
    expect(JSON.stringify([manifest.actions, manifest.widgets, manifest.launcher, manifest.intents, manifest.provides])).not.toMatch(/sign(ature)?\b|filled/i);
  });
  it("may be reached for one thing only: handing Files the copy", () => {
    expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: expect.arrayContaining(["files.pdf.keep.v1"]) });
    expect(manifest.capabilities.find((c) => c.id === "host.fs")).toMatchObject({ mode: "r" });
  });
});
