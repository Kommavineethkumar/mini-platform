// Join and split PDFs (Labs): the new PDF. Pages are copied as they are, with their fonts, pictures and text, so text stays text.
// pdf-lib's own `copyPages` leaves a form that can't be filled in, and a link to another page brings that whole page along,
// unseen; so the copying is done here, object by object, and links and forms are put right on the way. No imports of the host.
import type { PDFDict, PDFDocument, PDFObject, PDFRef } from "pdf-lib";
import type { Turn } from "./model";
import { arrayOf, dictOf, nameOf, numbersOf, PageProblem, streamOf, type Leaf, type Lib, type OpenPdf } from "./pdf";

/** A picture as it goes onto a page of its own: the file's own bytes, and where they stand on it. */
export interface OpenPicture {
  kind: "picture"; format: "jpeg" | "png"; bytes: Uint8Array;
  page: { width: number; height: number; box?: { x: number; y: number; w: number; h: number } };
  /** How the page is turned so that the picture stands upright. */
  rotate: 0 | 90 | 180 | 270;
}
export type Opened = OpenPdf | OpenPicture;
export interface Part { from: Opened; at: number; turn: Turn }
export interface Built { bytes: Uint8Array; pages: number; /** Links to pages that are not in the new PDF. They are left out. */ links: number }
export interface BuildWatch { go: () => boolean; progress: (share: number) => void }
/** The person pressed Stop, or the sheet is gone. */
export class Stopped extends Error {}

const rest = () => new Promise<void>((ok) => { setTimeout(ok); });
/** What a page says about parts of the file that do not come along: its parent, the order of an article, the tags of the whole text. */
const LEFT = new Set(["Parent", "B", "StructParents", "StructParent"]);

export async function buildPdf(l: Lib, parts: readonly Part[], title: string, watch: BuildWatch): Promise<Built> {
  if (!parts.length) throw new PageProblem("A PDF needs at least one page.");
  const out = await l.PDFDocument.create(), N = (key: string) => l.PDFName.of(key), tree = out.catalog.Pages();
  const places = parts.map((part) => ({ ...part, ref: out.context.nextRef() }));
  const copiers = new Map<OpenPdf, ReturnType<typeof copier>>();
  let links = 0, since = Date.now();
  const step = async (done: number, of: number) => {
    if (Date.now() - since < 24) return;
    watch.progress(done / of);
    await rest();
    since = Date.now();
    if (!watch.go()) throw new Stopped();
  };
  for (const { from } of places) if (from.kind === "pdf" && !copiers.has(from)) copiers.set(from, copier(l, out, from, places.filter((place) => place.from === from), step));

  const pictures = new Map<OpenPicture, PDFRef>();
  for (const [i, { from, at, turn, ref }] of places.entries()) {
    if (from.kind === "pdf") links += await copiers.get(from)?.page(at, ref, turn, i, places.length) ?? 0;
    else {
      let picture = pictures.get(from);
      if (!picture) {
        const image = from.format === "jpeg" ? await out.embedJpg(from.bytes) : await out.embedPng(from.bytes);
        await image.embed();
        picture = image.ref;
        pictures.set(from, picture);
      }
      const { width, height, box = { x: 0, y: 0, w: width, h: height } } = from.page, n = (v: number) => Math.round(v * 100) / 100;
      const content = out.context.register(out.context.stream(`q ${n(box.w)} 0 0 ${n(box.h)} ${n(box.x)} ${n(box.y)} cm /P Do Q`));
      out.context.assign(ref, out.context.obj({ Type: "Page", MediaBox: [0, 0, n(width), n(height)], Rotate: (from.rotate + turn) % 360, Resources: { XObject: { P: picture } }, Contents: content }));
    }
    const page = out.context.lookup(ref, l.PDFDict);
    page.set(N("Parent"), out.catalog.get(N("Pages")) as PDFRef);
    tree.pushLeafNode(ref);
    await step(i + 1, places.length);
  }

  await finishForms(l, out, [...copiers.values()].map((one) => one.form()));
  finishLayers(l, out, [...copiers.values()].map((one) => one.layers()).filter((one) => one !== undefined));
  for (const one of copiers.values()) await one.settle();
  const first = places.find(({ from }) => from.kind === "pdf")?.from, language = first?.kind === "pdf" ? first.doc.catalog.get(N("Lang")) : undefined;
  if (language instanceof l.PDFString || language instanceof l.PDFHexString) out.catalog.set(N("Lang"), language);
  out.setTitle(title, { showInWindowTitleBar: true });
  out.setProducer("Mini"); out.setCreator("Mini");
  if (!watch.go()) throw new Stopped();
  const bytes = await out.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: 400 });
  if (!watch.go()) throw new Stopped();
  return { bytes, pages: places.length, links };
}

interface FormPart { fields: PDFRef[]; from: PDFDict | undefined; copy: (value: PDFObject) => PDFObject; /** Finishes what `copy` found on the way. */ settle: () => Promise<void> }
interface LayerPart { groups: PDFObject[]; on: PDFObject[]; off: PDFObject[]; order: PDFObject[] }

/** Copies from one PDF into the new one. An object that several pages use is copied once. */
function copier(l: Lib, out: PDFDocument, from: OpenPdf, places: readonly { at: number; ref: PDFRef }[], step: (done: number, of: number) => Promise<void>) {
  const { doc, leaves } = from, N = (key: string) => l.PDFName.of(key), source = doc.context;
  const map = new Map<PDFRef, PDFRef>(), waiting: [PDFRef, PDFObject][] = [], pageOf = new Map<PDFRef, number>();
  for (const [at, leaf] of leaves.entries()) if (leaf.ref) pageOf.set(leaf.ref, at);
  // A link to a page goes to the first place that page has in the new PDF.
  const placeOf = new Map<number, PDFRef>();
  for (const { at, ref } of places) if (!placeOf.has(at)) placeOf.set(at, ref);

  const annotsOf = (leaf: Leaf) => arrayOf(l, doc, leaf.dict.get(N("Annots")))?.asArray() ?? [];
  const isWidget = (dict: PDFDict | undefined) => nameOf(l, doc, dict?.get(N("Subtype"))) === "Widget";
  // The parts of the form that are on the chosen pages, and everything above them.
  const root = dictOf(l, doc, doc.catalog.get(N("AcroForm"))), fields = arrayOf(l, doc, root?.get(N("Fields")))?.asArray() ?? [], held = new Set<PDFDict>();
  if (fields.length) for (const at of placeOf.keys()) for (const annot of leaves[at] ? annotsOf(leaves[at]) : []) {
    let dict = dictOf(l, doc, annot);
    if (!isWidget(dict)) continue;
    for (let up = 0; dict && up < 32 && !held.has(dict); up++) { held.add(dict); dict = dictOf(l, doc, dict.get(N("Parent"))); }
  }
  const signature = (dict: PDFDict) => { let at: PDFDict | undefined = dict; for (let up = 0; at && up < 32; up++) { const kind = nameOf(l, doc, at.get(N("FT"))); if (kind) return kind === "Sig"; at = dictOf(l, doc, at.get(N("Parent"))); } return false; };

  const copy = (value: PDFObject): PDFObject => {
    if (value instanceof l.PDFRef) {
      const page = pageOf.get(value);
      if (page !== undefined) return placeOf.get(page) ?? l.PDFNull;
      const known = map.get(value);
      if (known) return known;
      const found = source.lookup(value);
      // Nothing behind it, or a part of the old order of pages.
      if (!found || (found instanceof l.PDFDict && nameOf(l, doc, found.get(N("Type"))) === "Pages")) return l.PDFNull;
      const ref = out.context.nextRef();
      map.set(value, ref);
      waiting.push([ref, found]);
      return ref;
    }
    if (value instanceof l.PDFStream) return l.PDFRawStream.of(copyDict(value.dict), value instanceof l.PDFRawStream ? value.contents : value.getContents());
    if (value instanceof l.PDFDict) return copyDict(value);
    if (value instanceof l.PDFArray) { const array = l.PDFArray.withContext(out.context); for (const one of value.asArray()) array.push(copy(one)); return array; }
    return value;
  };
  const copyDict = (dict: PDFDict, skip: ReadonlySet<string> = LEFT_INSIDE): PDFDict => {
    const made = l.PDFDict.withContext(out.context), field = held.has(dict), unsigned = field && signature(dict);
    for (const [key, value] of dict.entries()) {
      const name = key.decodeText();
      if (skip.has(name) || (unsigned && (name === "V" || name === "Lock" || name === "SV"))) continue;
      if (field && name === "Kids") {
        // The other places of this field, on pages that do not come along, are left behind.
        const kids = l.PDFArray.withContext(out.context);
        for (const kid of arrayOf(l, doc, value)?.asArray() ?? []) { const one = dictOf(l, doc, kid); if (one && held.has(one)) kids.push(copy(kid)); }
        made.set(key, kids);
      } else made.set(key, copy(value));
    }
    return made;
  };
  /** Copies what the copied parts point to, one after the other: a long chain of them would be too deep to follow at once. */
  const settle = async (done = 1, of = 1) => {
    for (let n = 1, next = waiting.pop(); next; n++, next = waiting.pop()) { out.context.assign(next[0], copy(next[1])); if (n % 64 === 0) await step(done, of); }
  };

  // Places in the file that have a name, which only the file as a whole knows.
  let named: Map<string, PDFObject> | undefined;
  const text = (value: PDFObject | undefined) => value instanceof l.PDFString || value instanceof l.PDFHexString ? value.decodeText() : value instanceof l.PDFName ? value.decodeText() : undefined;
  const byName = () => {
    if (named) return named;
    const all = new Map<string, PDFObject>();
    named = all;
    const old = dictOf(l, doc, doc.catalog.get(N("Dests")));
    for (const [key, value] of old?.entries() ?? []) all.set(key.decodeText(), value);
    const seen = new Set<PDFDict>(), walk = (value: PDFObject | undefined, deep: number) => {
      const node = dictOf(l, doc, value);
      if (!node || deep > 32 || seen.has(node)) return;
      seen.add(node);
      const pairs = arrayOf(l, doc, node.get(N("Names")))?.asArray() ?? [];
      for (let i = 0; i + 1 < pairs.length; i += 2) { const key = text(source.lookup(pairs[i])), target = pairs[i + 1]; if (key !== undefined && target) all.set(key, target); }
      for (const kid of arrayOf(l, doc, node.get(N("Kids")))?.asArray() ?? []) walk(kid, deep + 1);
    };
    walk(dictOf(l, doc, doc.catalog.get(N("Names")))?.get(N("Dests")), 0);
    return all;
  };
  /** Where a link inside the PDF goes, written out. Nothing when it is no such link; null when its page is not in the new PDF. */
  const goal = (annot: PDFDict): { array: PDFObject; action: boolean } | null | undefined => {
    const act = dictOf(l, doc, annot.get(N("A"))), action = !annot.has(N("Dest")) && nameOf(l, doc, act?.get(N("S"))) === "GoTo";
    let to = annot.get(N("Dest")) ?? (action ? act?.get(N("D")) : undefined);
    if (!to) return undefined;
    const key = text(source.lookup(to));
    if (key !== undefined) to = byName().get(key);
    const array = arrayOf(l, doc, to) ?? arrayOf(l, doc, dictOf(l, doc, to)?.get(N("D"))), [page] = array?.asArray() ?? [];
    if (!array || !page) return null;
    const at = page instanceof l.PDFRef ? pageOf.get(page) : page instanceof l.PDFNumber ? page.asNumber() : undefined, place = at === undefined ? undefined : placeOf.get(at);
    if (!place) return null;
    const made = l.PDFArray.withContext(out.context);
    made.push(place);
    for (const one of array.asArray().slice(1)) made.push(copy(one));
    return { array: made, action };
  };

  /** Pictures and drawings that the page only shares a list with. Without this, 3 pages of 300 can weigh as much as all of them. */
  const usedOnly = (leaf: Leaf, resources: PDFDict): PDFDict | undefined => {
    const drawings = dictOf(l, doc, resources.get(N("XObject")));
    if (!drawings || drawings.keys().length < 2) return undefined;
    let content = "";
    const value = leaf.dict.get(N("Contents")), several = arrayOf(l, doc, value);
    try {
      for (const one of several?.asArray() ?? [value]) {
        const stream = streamOf(l, doc, one);
        if (!(stream instanceof l.PDFRawStream)) return undefined;
        content += `${new TextDecoder("latin1").decode(l.decodePDFRawStream(stream).decode())}\n`;
      }
    } catch { return undefined; }
    // A name written with an escape, or a drawing that borrows from the page's own list, could be missed: then all of them stay.
    if (content.includes("#")) return undefined;
    const names = new Set(content.match(/\/[^\s/<>[\](){}%]+/g)), unused = drawings.entries().filter(([key]) => !names.has(key.asString()));
    if (!unused.length) return undefined;
    for (const [key, drawing] of drawings.entries()) {
      if (!names.has(key.asString())) continue;
      const dict = dictOf(l, doc, drawing);
      if (nameOf(l, doc, dict?.get(N("Subtype"))) === "Form" && !dict?.has(N("Resources"))) return undefined;
    }
    const kept = l.PDFDict.withContext(source);
    for (const [key, one] of drawings.entries()) if (names.has(key.asString())) kept.set(key, one);
    const made = l.PDFDict.withContext(source);
    for (const [key, one] of resources.entries()) made.set(key, key === N("XObject") ? kept : one);
    return made;
  };

  const usedOnce = new Set<number>();
  return {
    settle,
    /** Copies one page to `ref`. Answers how many links on it were left out. */
    async page(at: number, ref: PDFRef, turn: Turn, done: number, of: number): Promise<number> {
      const leaf = leaves[at], shape = from.shapes[at];
      if (!leaf || !shape) throw new PageProblem("A page is missing.");
      const again = usedOnce.has(at), page = l.PDFDict.withContext(out.context);
      usedOnce.add(at);
      let lost = 0;
      for (const [key, value] of leaf.dict.entries()) if (!LEFT.has(key.decodeText()) && key !== N("Annots") && key !== N("Resources")) page.set(key, copy(value));
      for (const key of ["MediaBox", "CropBox"]) { const value = leaf.get(key); if (value && !page.has(N(key))) page.set(N(key), copy(value)); }
      if (!page.has(N("MediaBox")) || numbersOf(l, doc, leaf.get("MediaBox")).length !== 4) page.set(N("MediaBox"), out.context.obj([shape.box.x, shape.box.y, shape.box.x + shape.box.w, shape.box.y + shape.box.h]));
      const resources = leaf.get("Resources"), list = dictOf(l, doc, resources);
      const fewer = list && usedOnly(leaf, list);
      if (resources) page.set(N("Resources"), fewer ? copyDict(fewer) : copy(resources));
      page.set(N("Type"), N("Page"));
      const angle = (shape.rotate + turn) % 360;
      if (angle) page.set(N("Rotate"), l.PDFNumber.of(angle)); else page.delete(N("Rotate"));

      const annots = l.PDFArray.withContext(out.context);
      for (const one of annotsOf(leaf)) {
        const dict = dictOf(l, doc, one);
        if (!dict) continue;
        const to = nameOf(l, doc, dict.get(N("Subtype"))) === "Link" ? goal(dict) : undefined;
        if (to === null) { lost++; continue; }
        // The same page a second time has notes and links of its own; its form fields stay as they look.
        if (!to && !again && one instanceof l.PDFRef) { annots.push(copy(one)); continue; }
        const made = copyDict(dict, again && isWidget(dict) ? new Set([...LEFT_INSIDE, "Parent", "Kids", "T", "FT", "V", "Popup"]) : new Set([...LEFT_INSIDE, "Popup"]));
        if (to) { made.delete(N("A")); made.set(N("Dest"), to.array); }
        if (dict.has(N("P"))) made.set(N("P"), ref);
        const own = !again && one instanceof l.PDFRef ? map.get(one) ?? out.context.nextRef() : out.context.nextRef();
        if (!again && one instanceof l.PDFRef) map.set(one, own);
        out.context.assign(own, made);
        annots.push(own);
      }
      if (annots.size()) page.set(N("Annots"), annots);
      out.context.assign(ref, page);
      await settle(done, of);
      return lost;
    },
    form(): FormPart {
      const mine = fields.filter((field) => { const dict = dictOf(l, doc, field); return !!dict && held.has(dict); });
      return { from: mine.length ? root : undefined, fields: mine.map(copy).filter((one): one is PDFRef => one instanceof l.PDFRef), copy, settle };
    },
    /** Which layers the PDF has and which of them are hidden: without that, a hidden one would show. */
    layers(): LayerPart | undefined {
      const all = dictOf(l, doc, doc.catalog.get(N("OCProperties"))), set = dictOf(l, doc, all?.get(N("D"))), groups = arrayOf(l, doc, all?.get(N("OCGs")))?.asArray() ?? [];
      if (!groups.length) return undefined;
      const list = (key: string) => arrayOf(l, doc, set?.get(N(key)))?.asArray() ?? [];
      // “All hidden but these” said the other way round, so that PDFs can stand beside each other.
      const on = new Set(list("ON")), off = nameOf(l, doc, set?.get(N("BaseState"))) === "OFF" ? groups.filter((group) => !on.has(group)) : list("OFF");
      const made = (values: readonly PDFObject[]) => values.map(copy).filter((one) => one !== l.PDFNull);
      return { groups: made(groups), on: made([...on]), off: made(off), order: made(list("Order")) };
    },
  };
}
const LEFT_INSIDE: ReadonlySet<string> = new Set(["StructParent", "StructParents"]);

/** One form of all the parts. Fields of two PDFs that have the same name would fill each other in, so the later one gets a number. */
async function finishForms(l: Lib, out: PDFDocument, parts: readonly FormPart[]): Promise<void> {
  const N = (key: string) => l.PDFName.of(key), used = parts.filter((part) => part.fields.length), all = l.PDFArray.withContext(out.context), names = new Set<string>();
  if (!used.length) return;
  /** What stands behind a copied value, once it is there. */
  const behind = async (part: FormPart, value: PDFObject | undefined) => { if (!(value instanceof l.PDFRef)) return value; await part.settle(); return out.context.lookup(value); };
  const form = l.PDFDict.withContext(out.context), fonts = l.PDFDict.withContext(out.context);
  for (const part of used) {
    await part.settle();
    for (const ref of part.fields) {
      const field = out.context.lookup(ref), title = field instanceof l.PDFDict ? field.get(N("T")) : undefined;
      if (field instanceof l.PDFDict && (title instanceof l.PDFString || title instanceof l.PDFHexString)) {
        const name = title.decodeText();
        let next = name;
        for (let n = 2; names.has(next); n++) next = `${name} ${n}`;
        names.add(next);
        if (next !== name) field.set(N("T"), l.PDFHexString.fromText(next));
      }
      all.push(ref);
    }
    for (const key of ["DA", "Q", "NeedAppearances"]) { const value = part.from?.get(N(key)); if (value && !form.has(N(key))) form.set(N(key), part.copy(value)); }
    const resources = part.from?.get(N("DR")), dict = await behind(part, resources && part.copy(resources));
    const list = dict instanceof l.PDFDict ? await behind(part, dict.get(N("Font"))) : undefined;
    if (list instanceof l.PDFDict) for (const [key, value] of list.entries()) if (!fonts.has(key)) fonts.set(key, value);
  }
  form.set(N("Fields"), all);
  if (fonts.keys().length) form.set(N("DR"), out.context.obj({ Font: fonts }));
  out.catalog.set(N("AcroForm"), out.context.register(form));
}

function finishLayers(l: Lib, out: PDFDocument, parts: readonly LayerPart[]): void {
  if (!parts.length) return;
  const all = (key: keyof LayerPart) => { const array = l.PDFArray.withContext(out.context); for (const part of parts) for (const one of part[key]) array.push(one); return array; };
  out.catalog.set(l.PDFName.of("OCProperties"), out.context.obj({ OCGs: all("groups"), D: { ON: all("on"), OFF: all("off"), Order: all("order") } }));
}
