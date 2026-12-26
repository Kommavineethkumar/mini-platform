// Writes a new PDF from pages of others. Every page comes with all it reaches (fonts, pictures, notes, links, form fields),
// each thing once however many pages use it, and packed as it was, so nothing gets worse. What can act by itself does not
// come along: scripts, programs to start, files tucked inside, things that happen on opening.
import { isDict, Ink, name, nameOf, NewRef, numberOf, PdfProblem, Ref, Stream, stringBytes, Text, textOf, words, write, type Dict, type Pieces, type Value } from "./objects";
import type { PdfFile } from "./open";

export type Turn = 0 | 90 | 180 | 270;
export interface Take { file: PdfFile; /** Counted from 0. */ page: number; turn: Turn }

/** Of a page, what is kept. The rest is about the file it came from, or acts. */
const PAGE_KEYS = ["BleedBox", "TrimBox", "ArtBox", "BoxColorInfo", "Contents", "Group", "UserUnit", "Tabs", "VP", "Dur", "Trans"];
const ACTS = new Set(["JavaScript", "Launch", "SubmitForm", "ImportData", "GoToR", "GoToE", "Rendition", "Sound", "Movie", "Trans", "Thread", "RichMediaExecute", "GoTo3DView"]);
const NO_NOTE = new Set(["FileAttachment", "Sound", "Movie", "Screen", "RichMedia", "3D", "PrinterMark", "TrapNet"]);
const DEEP = 120, MOST_OUTLINE = 5000;

const box = (file: PdfFile, value: Value | undefined): number[] | undefined => {
  const four = file.array(value)?.slice(0, 4).map((n) => numberOf(file.get(n)));
  if (four?.length !== 4 || four.some((n) => n === undefined)) return undefined;
  const [a, b, c, d] = four as number[];
  return a !== c && b !== d ? [a, b, c, d] : undefined;
};
const has = (page: PdfFile["pages"][number], key: string): Value | undefined => page.dict.get(key) ?? page.from.get(key);

/** The page's size as it is seen, in points, and how far it is turned already. */
export function pageShape(file: PdfFile, at: number): { w: number; h: number; turn: Turn } {
  const page = file.pages[at], media = page && box(file, has(page, "MediaBox")) || [0, 0, 612, 792], crop = page && box(file, has(page, "CropBox")) || media;
  const raw = page && numberOf(file.get(has(page, "Rotate"))) || 0, turn = (raw % 90 ? 0 : ((raw % 360) + 360) % 360) as Turn;
  const w = Math.abs(crop[2] - crop[0]), h = Math.abs(crop[3] - crop[1]);
  return turn % 180 ? { w: h, h: w, turn } : { w, h, turn };
}

/** What a person should know of a file before its pages go into another. */
export interface Facts { signed: boolean; /** Its form works things out itself, which needs a script. */ sums: boolean; form: boolean; lost: number }
export function factsOf(file: PdfFile): Facts {
  const form = file.dict(file.root.get("AcroForm")), fields = form && file.array(form.get("Fields")) || [];
  let signed = !!file.dict(file.root.get("Perms"))?.get("DocMDP"), seen = 0;
  const look = (value: Value | undefined, kind: string | undefined, depth: number): void => {
    const field = file.dict(value);
    if (!field || signed || depth > 24 || ++seen > 20_000) return;
    const own = nameOf(file.get(field.get("FT"))) ?? kind;
    if (own === "Sig" && file.dict(field.get("V"))) { signed = true; return; }
    for (const kid of file.array(field.get("Kids")) ?? []) look(kid, own, depth + 1);
  };
  for (const field of fields) look(field, undefined, 0);
  return { signed, form: fields.length > 0, sums: (file.array(form?.get("CO"))?.length ?? 0) > 0, lost: file.lost };
}
/** Whether the page has anything on it to fill in, press or read beside what is drawn. */
export const hasNotes = (file: PdfFile, at: number): boolean => (file.array(file.pages[at]?.dict.get("Annots")) ?? []).some((one) => nameOf(file.get(file.dict(one)?.get("Subtype"))) !== "Link");

/** One file's part in the new one. */
class Source {
  /** Old number to new. */
  readonly map = new Map<number, number>();
  /** Objects that are written otherwise than they stand in the file. */
  readonly instead = new Map<number, Value>();
  readonly waiting: number[] = [];
  /** Fields: which parts they have and what they are called is known only once every page is in. */
  readonly later = new Set<number>();
  /** Where each page of the file is in the new one, the first time. */
  readonly kept = new Map<number, NewRef>();
  readonly fields: Ref[] = [];
  private made = 0;
  private known?: Map<string, Value>;
  constructor(readonly file: PdfFile, private readonly next: () => number) {}

  /** An object of our own among the file's. */
  add(value: Value): Ref { const num = -++this.made; this.instead.set(num, value); return new Ref(num, 0); }
  object(num: number): Value { return this.instead.has(num) ? this.instead.get(num) ?? null : this.file.object(num); }

  /** A value of this file as one of the new file. Everything it points at is put in line to be written. */
  take(value: Value | undefined, depth = 0): Value {
    if (value === undefined || value === null || depth > DEEP) return null;
    if (value instanceof Ref) return this.point(value);
    if (Array.isArray(value)) return value.map((one) => this.take(one, depth + 1));
    if (value instanceof Stream) {
      if (nameOf(value.dict.get("Type")) === "EmbeddedFile") return null;
      const dict: Dict = new Map();
      // About the picture, not the picture: who made it with what, and where the bytes were once.
      for (const [key, one] of value.dict) if (!/^(Length|Metadata|PieceInfo|LastModified|AF|OPI|F|FFilter|FDecodeParms|DL|StructParents?)$/.test(key)) dict.set(key, this.take(one, depth + 1));
      return new Stream(dict, value.bytes);
    }
    if (isDict(value)) {
      const act = value.get("S"), files = nameOf(value.get("Type")) === "Filespec" || nameOf(value.get("Type")) === "F";
      if (act !== undefined && ACTS.has(nameOf(act) ?? "") && (value.has("JS") || value.has("F") || value.has("Win") || nameOf(value.get("Type")) === "Action" || nameOf(act) === "JavaScript" || nameOf(act) === "Launch")) return null;
      const out: Dict = new Map();
      for (const [key, one] of value) if (!(files && (key === "EF" || key === "RF"))) out.set(key, this.take(one, depth + 1));
      return out;
    }
    return value;
  }
  private point({ num }: Ref): Value {
    const page = this.file.pageAt.get(num);
    // A page that is not in the new file is not pulled in by something that speaks of it, nor are the lists that hold all pages.
    if (page !== undefined) return this.kept.get(page) ?? null;
    if (this.file.lists.has(num)) return null;
    const had = this.map.get(num);
    if (had !== undefined) return new NewRef(had);
    const value = this.object(num), type = nameOf(isDict(value) ? value.get("Type") : value instanceof Stream ? value.dict.get("Type") : undefined);
    if (value === null || /^(EmbeddedFile|Catalog|Pages?|StructTreeRoot)$/.test(type ?? "")) return null;
    if (value instanceof Ref) return this.point(value);
    const id = this.next();
    this.map.set(num, id);
    this.waiting.push(num);
    return new NewRef(id);
  }

  // ---- links ----

  /** The places the file has names for. */
  private named(key: string): Value {
    if (!this.known) {
      const known = new Map<string, Value>(), { file } = this;
      this.known = known;
      for (const [k, v] of file.dict(file.root.get("Dests")) ?? []) known.set(k, v);
      const waiting: Value[] = [file.dict(file.root.get("Names"))?.get("Dests") ?? null], seen = new Set<Dict>();
      while (waiting.length && known.size < 200_000) {
        const node = file.dict(waiting.pop());
        if (!node || seen.has(node)) continue;
        seen.add(node);
        const names = file.array(node.get("Names")) ?? [];
        for (let i = 0; i + 1 < names.length; i += 2) { const k = file.get(names[i]); if (k instanceof Text) known.set(String.fromCharCode(...stringBytes(k).subarray(0, 4000)), names[i + 1]); }
        waiting.push(...(file.array(node.get("Kids")) ?? []).slice(0, 20_000));
      }
    }
    return this.known.get(key) ?? null;
  }
  /** Where a link goes: the page, and the place on it. Nothing when that page is not kept. */
  place(value: Value | undefined): Value[] | undefined {
    let dest = this.file.get(value);
    if (dest instanceof Text) dest = this.file.get(this.named(String.fromCharCode(...stringBytes(dest).subarray(0, 4000)))); else if (nameOf(dest) !== undefined) dest = this.file.get(this.named(nameOf(dest) ?? ""));
    if (isDict(dest)) dest = this.file.get(dest.get("D"));
    if (!Array.isArray(dest)) return undefined;
    const [to, ...rest] = dest, page = to instanceof Ref ? this.file.pageAt.get(to.num) : numberOf(to), kept = page === undefined ? undefined : this.kept.get(page);
    return kept && [kept, ...rest.slice(0, 5).map((v) => { const one = this.file.get(v); return typeof one === "number" || nameOf(one) !== undefined ? one : null; })];
  }
  /** What a press on something may still do: go to a page of the new file, or open an address. */
  action(value: Value | undefined): Dict | undefined {
    const act = this.file.dict(value), kind = nameOf(this.file.get(act?.get("S")));
    if (kind === "GoTo") { const to = this.place(act?.get("D")); return to && new Map<string, Value>([["S", name("GoTo")], ["D", to]]); }
    if (kind === "Named") return new Map<string, Value>([["S", name("Named")], ["N", this.file.get(act?.get("N"))]]);
    const uri = kind === "URI" ? this.file.get(act?.get("URI")) : undefined;
    if (!(uri instanceof Text) || /^\s*(javascript|vbscript|file|data)\s*:/i.test(words(uri))) return undefined;
    return new Map<string, Value>([["S", name("URI")], ["URI", uri]]);
  }

  // ---- notes and form fields ----

  /** What lies on the page: `again` for a page that is in the new file already, whose fields can't be there twice. */
  notes(page: Dict, self: NewRef, again: boolean, withForm: boolean): Value[] {
    const { file } = this, all = (file.array(page.get("Annots")) ?? []).filter((one) => file.dict(one));
    const fresh = new Map<Value, Dict | null>();
    for (const one of all) fresh.set(one, this.note(file.dict(one) ?? new Map(), self, again, withForm));
    if (again) return [...fresh.values()].filter((one) => !!one).map((one) => { for (const key of ["Popup", "IRT", "RT", "Parent"]) one.delete(key); return this.take(one); });
    for (const [one, note] of fresh) if (one instanceof Ref) this.instead.set(one.num, note);
    const out: Value[] = [];
    for (const [one, note] of fresh) {
      if (!note) continue;
      const at = one instanceof Ref ? one : this.add(note);
      if (withForm && nameOf(note.get("Subtype")) === "Widget") this.field(at, note);
      out.push(this.take(at));
    }
    return out;
  }
  private note(was: Dict, self: NewRef, again: boolean, withForm: boolean): Dict | null {
    const { file } = this, kind = nameOf(file.get(was.get("Subtype")));
    if (NO_NOTE.has(kind ?? "")) return null;
    const note: Dict = new Map(was);
    for (const key of ["AA", "PA", "StructParent", "A", "Dest", "AF", "RichMediaContent", "RichMediaSettings"]) note.delete(key);
    note.set("P", self);
    const act = this.action(was.get("A")), to = was.has("Dest") ? this.place(was.get("Dest")) : undefined;
    if (act) note.set("A", act); else if (to) note.set("Dest", to);
    // A link to a page that is not here leads nowhere.
    if (kind === "Link" && !act && !to) return null;
    if (kind !== "Widget") return note;
    const sign = this.handed(was, "FT", "Sig") && this.handed(was, "V");
    // A signature that no longer holds stays to be seen, as a picture that claims nothing. So does a field on a second copy of its page.
    if (!sign && !again && withForm) return note;
    // Out of its form it no longer hangs together with fields elsewhere.
    note.delete("Parent");
    if (!note.has("AP")) return sign || again ? null : note;
    const seen: Dict = new Map<string, Value>([["Type", name("Annot")], ["Subtype", name("Stamp")]]);
    for (const key of ["Rect", "AP", "AS", "OC", "P"]) if (note.has(key)) seen.set(key, note.get(key) ?? null);
    // Printed with the page, and nothing to change in it.
    seen.set("F", (numberOf(file.get(was.get("F"))) ?? 4) | 64);
    return seen;
  }
  /** A field's own value or one it has from the fields above it; with `like`, whether it is that. */
  private handed(field: Dict, key: string, like?: string): boolean {
    const seen = new Set<Dict>();
    for (let at: Dict | undefined = field; at && !seen.has(at) && seen.size < 32; at = this.file.dict(at.get("Parent"))) {
      seen.add(at);
      if (at.has(key)) return like ? nameOf(this.file.get(at.get(key))) === like : !!this.file.dict(at.get(key));
    }
    return false;
  }
  private readonly kids = new Map<number, Value[]>();
  /** The field a widget belongs to, and those above it, each with only the parts that are on kept pages. */
  private field(at: Ref, note: Dict): void {
    let child = at, dict = note;
    for (let depth = 0; depth < 32; depth++) {
      const up = dict.get("Parent"), parent = up instanceof Ref ? this.file.dict(up) : undefined;
      if (!parent || !(up instanceof Ref)) { dict.delete("Parent"); break; }
      const had = this.kids.get(up.num);
      if (had) { had.push(child); return; }
      const kids: Value[] = [child], own: Dict = new Map(parent);
      for (const key of ["AA", "A", "AF"]) own.delete(key);
      own.set("Kids", kids);
      this.kids.set(up.num, kids);
      this.instead.set(up.num, own);
      this.later.add(up.num);
      child = up; dict = own;
    }
    this.fields.push(child);
    this.later.add(child.num);
  }
}

interface Chapter { title: Text; to?: Value[]; look: Dict; open: boolean; kids: Chapter[] }
/** The file's own contents list, with only what leads to pages that are kept. */
function chapters(source: Source): Chapter[] {
  const { file } = source, seen = new Set<Dict>();
  const row = (first: Value | undefined, depth: number): Chapter[] => {
    const out: Chapter[] = [];
    for (let item = file.dict(first); item && !seen.has(item) && seen.size < MOST_OUTLINE; item = file.dict(item.get("Next"))) {
      seen.add(item);
      const title = file.get(item.get("Title")), kids = depth < 24 ? row(item.get("First"), depth + 1) : [], act = file.dict(item.get("A"));
      const to = source.place(item.get("Dest") ?? (nameOf(file.get(act?.get("S"))) === "GoTo" ? act?.get("D") : undefined));
      if (!(title instanceof Text) || (!to && !kids.length)) continue;
      const look: Dict = new Map();
      for (const key of ["C", "F"]) if (item.has(key)) look.set(key, source.take(item.get(key)));
      out.push({ title, look, kids, open: (numberOf(file.get(item.get("Count"))) ?? 0) > 0, ...(to ? { to } : {}) });
    }
    return out;
  };
  return row(file.dict(file.root.get("Outlines"))?.get("First"), 0);
}

export interface Arranged { pieces: Pieces; pages: number }

/** One new PDF of these pages in this order. `title` is what it says it is called. */
export function arrange(takes: readonly Take[], title: string): Arranged {
  if (!takes.length) throw new PdfProblem("none", "A PDF needs a page.");
  const ink = new Ink(), starts: number[] = [0];
  const next = () => { starts.push(0); return starts.length - 1; };
  const put = (id: number, value: Value) => { starts[id] = ink.size; ink.text(`${id} 0 obj\n`); write(ink, value); ink.text("\nendobj\n"); };
  const catalog = next(), list = next(), about = next();
  ink.text("%PDF-1.7\n%");
  ink.bytes(Uint8Array.of(0xe2, 0xe3, 0xcf, 0xd3));
  ink.text("\n");

  const sources = new Map<PdfFile, Source>();
  const ids = takes.map(({ file, page }) => {
    let source = sources.get(file);
    if (!source) { source = new Source(file, next); sources.set(file, source); }
    const id = new NewRef(next());
    if (!source.kept.has(page)) source.kept.set(page, id);
    return id;
  });
  /** Writes what is in line. Never deeper than one object at a time, however the file is tied together. */
  const drain = (source: Source, last = false) => {
    const held: number[] = [];
    for (let num = source.waiting.pop(); num !== undefined; num = source.waiting.pop()) { if (!last && source.later.has(num)) held.push(num); else put(source.map.get(num) ?? 0, source.take(source.object(num))); }
    source.waiting.push(...held);
  };

  for (const [i, { file, page: at, turn }] of takes.entries()) {
    const source = sources.get(file), page = file.pages[at];
    if (!source || !page) throw new PdfProblem("none", "A page is no longer there.");
    const out: Dict = new Map<string, Value>([["Type", name("Page")], ["Parent", new NewRef(list)]]), media = box(file, has(page, "MediaBox")) ?? [0, 0, 612, 792], crop = box(file, has(page, "CropBox"));
    out.set("MediaBox", media);
    if (crop) out.set("CropBox", crop);
    const turned = (pageShape(file, at).turn + turn) % 360;
    if (turned) out.set("Rotate", turned);
    out.set("Resources", source.take(has(page, "Resources")) ?? new Map());
    for (const key of PAGE_KEYS) if (page.dict.has(key)) { const value = source.take(page.dict.get(key)); if (value !== null) out.set(key, value); }
    const notes = source.notes(page.dict, ids[i], source.kept.get(at) !== ids[i], !!file.dict(file.root.get("AcroForm")));
    if (notes.length) out.set("Annots", notes);
    put(ids[i].num, out);
    // A page's own things stand next to it, so a long file shows its first page before the rest is read.
    drain(source);
  }

  const root: Dict = new Map<string, Value>([["Type", name("Catalog")], ["Pages", new NewRef(list)], ["ViewerPreferences", new Map([["DisplayDocTitle", true]])]]);
  const all = [...sources.values()];

  const form = forms(all);
  if (form) root.set("AcroForm", form);
  const layers = layersOf(all);
  if (layers) root.set("OCProperties", layers);
  const lang = all.map(({ file }) => file.get(file.root.get("Lang"))).filter((v) => v instanceof Text);
  if (lang[0] && lang.length === all.length && lang.every((l) => words(l) === words(lang[0]))) root.set("Lang", lang[0]);
  const top = all.flatMap(chapters);
  if (top.length) { 
    root.set("Outlines", outline(top, next, put));
    if (all.some(({ file }) => nameOf(file.get(file.root.get("PageMode"))) === "UseOutlines")) root.set("PageMode", name("UseOutlines"));
  }
  for (const source of all) drain(source, true);

  put(list, new Map<string, Value>([["Type", name("Pages")], ["Count", ids.length], ["Kids", ids]]));
  put(about, new Map<string, Value>([["Title", textOf(title)], ["Producer", textOf("Mini")]]));
  put(catalog, root);
  const table = ink.size;
  ink.text(`xref\n0 ${starts.length}\n0000000000 65535 f \n`);
  for (let id = 1; id < starts.length; id++) ink.text(starts[id] ? `${String(starts[id]).padStart(10, "0")} 00000 n \n` : "0000000000 00000 f \n");
  ink.text("trailer\n");
  write(ink, new Map<string, Value>([["Size", starts.length], ["Root", new NewRef(catalog)], ["Info", new NewRef(about)]]));
  ink.text(`\nstartxref\n${table}\n%%EOF\n`);
  ink.flush();
  return { pieces: ink.pieces, pages: ids.length };
}

/** The forms of all files as one. Two fields of the same name would fill each other in, so the later one gets a number. */
function forms(all: readonly Source[]): Dict | undefined {
  const fields: Value[] = [], names = new Set<string>(), kit = new Map<string, Dict>();
  let first: Dict | undefined, draw = false, look: Value | undefined;
  for (const source of all) {
    if (!source.fields.length) continue;
    const { file } = source, form = file.dict(file.root.get("AcroForm")) ?? new Map<string, Value>(), taken = new Set<string>();
    draw ||= file.get(form.get("NeedAppearances")) === true;
    for (const ref of source.fields) {
      const was = source.object(ref.num), field: Dict = isDict(was) ? new Map(was) : new Map(), own = file.get(field.get("T")), called = own instanceof Text ? words(own) : "";
      let now = called;
      for (let n = 2; names.has(now); n++) now = `${called} ${n}`;
      taken.add(now);
      if (now !== called) field.set("T", textOf(now));
      // How its text looks when it has no say of its own.
      if (first) for (const key of ["DA", "Q"]) if (!field.has(key) && form.has(key)) field.set(key, form.get(key) ?? null);
      source.instead.set(ref.num, field);
      fields.push(source.take(ref));
    }
    for (const one of taken) if (one) names.add(one);
    look ??= form.get("DA");
    for (const [kind, things] of file.dict(form.get("DR")) ?? []) {
      const from = file.dict(things), into = kit.get(kind) ?? new Map<string, Value>();
      if (!from) continue;
      for (const [key, one] of from) if (!into.has(key)) into.set(key, source.take(one));
      kit.set(kind, into);
    }
    first ??= form;
  }
  if (!fields.length) return undefined;
  const out: Dict = new Map<string, Value>([["Fields", fields]]);
  if (kit.size) out.set("DR", new Map(kit));
  if (look instanceof Text) out.set("DA", look);
  if (draw) out.set("NeedAppearances", true);
  return out;
}

/** Parts of a page that can be shown or not: what was hidden in the file stays hidden. */
function layersOf(all: readonly Source[]): Dict | undefined {
  const every: NewRef[] = [], off: NewRef[] = [];
  for (const { file, map } of all) {
    const has = file.dict(file.root.get("OCProperties")), usual = file.dict(has?.get("D"));
    const nums = (key: string, from = usual) => new Set((file.array(from?.get(key)) ?? []).map((v) => (v instanceof Ref ? v.num : -1)));
    const dark = nameOf(file.get(usual?.get("BaseState"))) === "OFF", on = nums("ON"), hidden = nums("OFF");
    for (const num of nums("OCGs", has)) {
      const id = map.get(num);
      if (id === undefined) continue;
      every.push(new NewRef(id));
      if (dark ? !on.has(num) : hidden.has(num)) off.push(new NewRef(id));
    }
  }
  if (!every.length) return undefined;
  return new Map<string, Value>([["OCGs", every], ["D", new Map<string, Value>([["Order", every], ["OFF", off]])]]);
}

function outline(top: readonly Chapter[], next: () => number, put: (id: number, value: Value) => void): NewRef {
  const row = (items: readonly Chapter[], parent: NewRef): { first: NewRef; last: NewRef; shown: number } => {
    const ids = items.map(() => new NewRef(next()));
    let shown = items.length;
    for (const [i, item] of items.entries()) {
      const out: Dict = new Map<string, Value>([["Title", item.title], ["Parent", parent], ...item.look]);
      if (item.to) out.set("Dest", item.to);
      if (i) out.set("Prev", ids[i - 1]);
      if (ids[i + 1]) out.set("Next", ids[i + 1]);
      if (item.kids.length) {
        const kids = row(item.kids, ids[i]);
        out.set("First", kids.first).set("Last", kids.last).set("Count", item.open ? kids.shown : -kids.shown);
        if (item.open) shown += kids.shown;
      }
      put(ids[i].num, out);
    }
    return { first: ids[0], last: ids[ids.length - 1], shown };
  };
  const id = new NewRef(next()), { first, last, shown } = row(top, id);
  put(id.num, new Map<string, Value>([["Type", name("Outlines")], ["First", first], ["Last", last], ["Count", shown]]));
  return id;
}
