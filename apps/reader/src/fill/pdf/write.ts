// Fill in and sign: puts what was filled in into the file. Words are real words in the page, a drawn signature is an outline, and
// form fields that hold letters the form's own font does not have get a look of their own. Nothing that was in the file is moved
// or taken out of it: `file.ts` writes after its end. No DOM: what needs a canvas (letters as pictures, a picture's ink) is handed in.
import { canWrite, codeOf, extraLetters, widthOf } from "../helvetica";
import type { Item, SignItem, TextItem } from "../items";
import { extent } from "../items";
import type { Path } from "../look";
import { inverse, type Matrix } from "../drawn";
import { BASE, LEAD, linesOf, sizeThatFits, type Measure } from "../text";
import type { PdfFile } from "./file";
import { Name, Ref, dict, isDict, isName, isStream, name, num, textOf, type Dict, type Obj } from "./objects";

/** Dark ink as it is on screen (fill.css `--fill-ink`, `--fill-pen`): black for words, blue-black for a signature. */
export const INK = "0.1 0.1 0.1", PEN = "0.11 0.22 0.42";

/** One letter, or letters that hang together, as a picture: `x`, `y` and size in ems from where it starts on its line, y up. */
export interface LetterPicture { text: string; advance: number; x: number; y: number; w: number; h: number; width: number; height: number; /** One bit to a point, rows padded to a byte, 1 is ink. */ bits: Uint8Array }
export interface Drawing {
  measure: Measure;
  /** The pictures a line is made of, in the order they stand. */
  letters(line: string): LetterPicture[];
  /** How dark each point of a signature's picture is, 0 to 255. */
  ink(png: string): Promise<{ width: number; height: number; alpha: Uint8Array }>;
}

const FREE = [...Array.from({ length: 31 }, (_, i) => i + 1), 127, 129, 141, 143, 144, 157];
const esc = (codes: readonly number[]): string => `<${codes.map((c) => c.toString(16).padStart(2, "0")).join("")}>`;
const hex4 = (s: string): string => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("");

/** The fonts of one saved copy: Helvetica with the extra letters that are used, and as many fonts of pictures as are needed. */
class Fonts {
  private readonly extra = new Map<string, number>();
  private helvetica: Ref | null = null;
  private readonly pictures: { ref: Ref; glyphs: (LetterPicture & { image: Ref })[]; known: Map<string, number> }[] = [];
  constructor(private readonly file: PdfFile, private readonly draw: Drawing) {}

  private code(c: string): number | null {
    const plain = codeOf(c);
    if (plain !== undefined) return plain;
    const had = this.extra.get(c);
    if (had !== undefined) return had;
    const free = FREE[this.extra.size];
    if (free === undefined || !canWrite(c)) return null;
    this.extra.set(c, free);
    return free;
  }

  /** Shows one line at the text position set, and names the fonts it uses. */
  async show(line: string, size: number, use: (ref: Ref) => string): Promise<string> {
    const text = line.normalize("NFC");
    if (canWrite(text)) {
      const codes = [...text].map((c) => this.code(c));
      if (codes.every((c) => c !== null)) { this.helvetica ??= this.file.add(null); return `/${use(this.helvetica)} ${num(size)} Tf ${esc(codes as number[])} Tj `; }
    }
    let out = "";
    for (const g of this.draw.letters(text)) {
      const key = `${g.text}\n${num(g.advance)}`;
      let font = this.pictures.find((f) => f.known.has(key)) ?? this.pictures.find((f) => f.glyphs.length < 250);
      if (!font) { font = { ref: this.file.add(null), glyphs: [], known: new Map() }; this.pictures.push(font); }
      let at = font.known.get(key);
      if (at === undefined) {
        const image = await this.file.addStream({ Type: name("XObject"), Subtype: name("Image"), Width: Math.max(1, g.width), Height: Math.max(1, g.height), ImageMask: true, BitsPerComponent: 1, Decode: [1, 0] }, g.bits.length ? g.bits : new Uint8Array(1));
        at = font.glyphs.push({ ...g, image });
        font.known.set(key, at);
      }
      out += `/${use(font.ref)} ${num(size)} Tf ${esc([at])} Tj `;
    }
    return out;
  }

  async finish(): Promise<void> {
    if (this.helvetica) {
      const names = new Map(extraLetters().map((e) => [e.char, e.name]));
      const differences: Obj[] = [...this.extra].flatMap(([c, code]) => [code, name(names.get(c) ?? "space")]);
      this.file.set(this.helvetica, dict({ Type: name("Font"), Subtype: name("Type1"), BaseFont: name("Helvetica"), Encoding: differences.length ? dict({ Type: name("Encoding"), BaseEncoding: name("WinAnsiEncoding"), Differences: differences }) : name("WinAnsiEncoding"),
        ...(differences.length ? { FirstChar: 1, LastChar: 255, Widths: Array.from({ length: 255 }, (_, i) => Math.round(1000 * this.widthAt(i + 1))) } : {}) }));
    }
    for (const f of this.pictures) {
      const procs: Dict = new Map(), images: Dict = new Map(), differences: Obj[] = [1];
      let box = [0, 0, 1, 1];
      for (const [i, g] of f.glyphs.entries()) {
        const n = (v: number) => num(v * 1000);
        const b = [g.x, g.y, g.x + g.w, g.y + g.h];
        box = [Math.min(box[0] as number, b[0] as number), Math.min(box[1] as number, b[1] as number), Math.max(box[2] as number, b[2] as number), Math.max(box[3] as number, b[3] as number)];
        procs.set(`g${i + 1}`, await this.file.addStream({}, `${n(g.advance)} 0 ${b.map(n).join(" ")} d1\n${g.width && g.height ? `q ${n(g.w)} 0 0 ${n(g.h)} ${n(g.x)} ${n(g.y)} cm /i${i + 1} Do Q` : ""}`));
        images.set(`i${i + 1}`, g.image);
        differences.push(name(`g${i + 1}`));
      }
      const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def\n1 begincodespacerange <00> <ff> endcodespacerange\n${chunks(f.glyphs.map((g, i) => `<${(i + 1).toString(16).padStart(2, "0")}> <${hex4(g.text)}>`), 100).map((c) => `${c.length} beginbfchar\n${c.join("\n")}\nendbfchar\n`).join("")}endcmap CMapName currentdict /CMap defineresource pop end end`;
      this.file.set(f.ref, dict({ Type: name("Font"), Subtype: name("Type3"), Name: name("Letters"), FontBBox: box.map((v) => Math.round(v * 1000)), FontMatrix: [0.001, 0, 0, 0.001, 0, 0], FirstChar: 1, LastChar: f.glyphs.length, Widths: f.glyphs.map((g) => Math.round(g.advance * 10000) / 10), Encoding: dict({ Type: name("Encoding"), Differences: differences }), CharProcs: procs, Resources: dict({ XObject: images }), ToUnicode: await this.file.addStream({}, map) }));
    }
  }
  private widthAt(code: number): number {
    for (const [c, k] of this.extra) if (k === code) return widthOf(c);
    if (code < 32) return 0;
    const c = new TextDecoder("windows-1252").decode(Uint8Array.of(code));
    return codeOf(c) === code ? widthOf(c) : 0;
  }
}
const chunks = <T,>(all: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, i * n + n));

// ---------------------------------------------------------------- the things on a page

/** Text runs upright in a space whose y goes down, so each line turns its letters back up. */
export async function textOps(t: TextItem, fonts: Fonts, draw: Drawing, use: (r: Ref) => string, ink = INK): Promise<string> {
  let out = `BT ${ink} rg `;
  if (t.cells) {
    const each = [...t.text.replace(/\n/g, " ")].slice(0, t.cells.length);
    for (const [i, c] of each.entries()) {
      const cell = t.cells[i] as { x: number; w: number }, w = (canWrite(c) ? widthOf(c) : draw.measure(c)) * t.size;
      if (c.trim()) out += `1 0 0 -1 ${num(t.x + cell.x - (t.cells[0] as { x: number }).x + (cell.w - w) / 2)} ${num(t.y + BASE * t.size)} Tm ${await fonts.show(c, t.size, use)}`;
    }
  } else for (const [i, line] of extent(t, draw.measure).lines.entries()) {
    if (line.trim()) out += `1 0 0 -1 ${num(t.x)} ${num(t.y + (BASE + i * LEAD) * t.size)} Tm ${await fonts.show(line, t.size, use)}`;
  }
  return `${out}ET\n`;
}

/** PDF has no quadratic curves, so each is written as the cubic that is the same. `paint`: filled, or `S` for a line along it. */
export function pathOps(path: Path, x: number, y: number, k: number, paint: "f" | "S" = "f"): string {
  let px = 0, py = 0, out = "";
  const n = (a: number, b: number) => `${num(x + a * k)} ${num(y + b * k)}`;
  for (const c of path) {
    if (c[0] === "Z") out += "h ";
    else if (c[0] === "Q") {
      const [, qx, qy, tx, ty] = c;
      out += `${n(px + (2 / 3) * (qx - px), py + (2 / 3) * (qy - py))} ${n(tx + (2 / 3) * (qx - tx), ty + (2 / 3) * (qy - ty))} ${n(tx, ty)} c `;
      px = tx; py = ty;
    } else { out += `${n(c[1], c[2])} ${c[0] === "M" ? "m" : "l"} `; px = c[1]; py = c[2]; }
  }
  return `${out}${paint}\n`;
}

/** A tick and a cross as a pen makes them, in a square of 1 with y down. The screen draws the same (FillPage.tsx). */
export const TICK: Path = [["M", 0.08, 0.55], ["Q", 0.2, 0.5, 0.26, 0.56], ["Q", 0.34, 0.66, 0.4, 0.78], ["Q", 0.6, 0.36, 0.94, 0.06], ["L", 0.98, 0.1], ["Q", 0.66, 0.46, 0.46, 0.95], ["Q", 0.4, 1, 0.34, 0.94], ["Q", 0.24, 0.7, 0.08, 0.55], ["Z"]];
export const CROSS: Path = [["M", 0.12, 0.2], ["L", 0.2, 0.12], ["L", 0.5, 0.42], ["L", 0.8, 0.12], ["L", 0.88, 0.2], ["L", 0.58, 0.5], ["L", 0.88, 0.8], ["L", 0.8, 0.88], ["L", 0.5, 0.58], ["L", 0.2, 0.88], ["L", 0.12, 0.8], ["L", 0.42, 0.5], ["Z"]];

export interface PagePlan { /** The page's object in the file, when pdf.js names it. */ ref: { num: number; gen: number } | null; page: number; /** From the page's own space to the page as seen. */ view: Matrix; items: readonly Item[] }

async function signOps(s: SignItem, file: PdfFile, draw: Drawing, pictures: Map<string, Ref>, use: (r: Ref) => string): Promise<string> {
  const { look } = s;
  if (look.how === "drawn") return `${PEN} rg ${pathOps(look.path, s.x, s.y, s.w / look.w)}`;
  let ref = pictures.get(look.png);
  if (!ref) {
    const { width, height, alpha } = await draw.ink(look.png), rgb = new Uint8Array(width * height * 3), [r, g, b] = PEN.split(" ").map((v) => Math.round(Number(v) * 255)) as [number, number, number];
    for (let i = 0; i < width * height; i++) { rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; }
    const image = { Type: name("XObject"), Subtype: name("Image"), Width: width, Height: height, BitsPerComponent: 8 };
    ref = await file.addStream({ ...image, ColorSpace: name("DeviceRGB"), SMask: await file.addStream({ ...image, ColorSpace: name("DeviceGray") }, alpha) }, rgb);
    pictures.set(look.png, ref);
  }
  return `q ${num(s.w)} 0 0 ${num(-s.h)} ${num(s.x)} ${num(s.y + s.h)} cm /${use(ref)} Do Q\n`;
}

/** The resources a page draws with, as a copy of its own to add to: what it shares with other pages is left alone. */
type Kind = "Font" | "XObject" | "ExtGState";
export interface PageResources { all: Dict; use(kind: Kind): (r: Ref) => string }
async function resourcesOf(file: PdfFile, page: Dict): Promise<PageResources> {
  const was = await file.inherited(page, "Resources"), all: Dict = new Map(isDict(was) ? was : []), kinds = new Map<string, { d: Dict; names: Map<number, string> }>();
  for (const k of ["Font", "XObject", "ExtGState"]) { const d: Dict = new Map((await file.dictAt(all.get(k))) ?? []); kinds.set(k, { d, names: new Map() }); }
  return {
    all,
    use: (kind) => (r) => {
      const { d, names } = kinds.get(kind) as { d: Dict; names: Map<number, string> }, had = names.get(r.num);
      if (had) return had;
      let i = names.size + 1, n = `Mini${kind[0]}${i}`;
      while (d.has(n)) n = `Mini${kind[0]}${++i}`;
      d.set(n, r); names.set(r.num, n); all.set(kind, d);
      return n;
    },
  };
}

/** Adds drawing after what the page draws, whatever state that leaves behind. */
async function append(file: PdfFile, ref: Ref, page: Dict, resources: Dict, ops: string): Promise<void> {
  const now = await file.at(page.get("Contents")), before = Array.isArray(now) ? now : page.get("Contents") instanceof Ref ? [page.get("Contents") as Ref] : [];
  const head = await file.addStream({}, "q\n"), tail = await file.addStream({}, `\nQ\nq\n${ops}Q\n`);
  file.set(ref, new Map(page).set("Contents", [head, ...before, tail]).set("Resources", resources));
}

/** Draws on pages, one after another: `ops` is written in points from the left and top of the page as it is meant to be seen. */
export function pageDrawer(file: PdfFile): (plan: Omit<PagePlan, "items">, ops: (res: PageResources) => Promise<string>) => Promise<void> {
  let all: { ref: Ref; dict: Dict }[] | null = null;
  return async (plan, ops) => {
    let ref = plan.ref ? new Ref(plan.ref.num, plan.ref.gen) : null, page = ref ? await file.dictAt(ref) : null;
    if (!page || !isName(page.get("Type"), "Page")) { all ??= await file.pages(); ref = all[plan.page - 1]?.ref ?? null; page = ref ? await file.dictAt(ref) : null; }
    if (!ref || !page) throw new Error("A page could not be found in the file.");
    const res = await resourcesOf(file, page);
    const turned = `${inverse(plan.view).map((v) => (Math.abs(v) < 1e-7 ? "0" : String(Number(v.toFixed(6))))).join(" ")} cm\n`;
    await append(file, ref, page, res.all, turned + await ops(res));
  };
}

export async function placeItems(file: PdfFile, plans: readonly PagePlan[], fonts: Fonts, draw: Drawing): Promise<void> {
  const pictures = new Map<string, Ref>(), drawOn = pageDrawer(file);
  for (const plan of plans) if (plan.items.length) await drawOn(plan, async (res) => {
    const font = res.use("Font"), image = res.use("XObject");
    let ops = "";
    for (const i of plan.items) {
      if (i.kind === "text") { if (i.text.trim()) ops += await textOps(i, fonts, draw, font); }
      else if (i.kind === "mark") ops += `${INK} rg ${pathOps(i.mark === "tick" ? TICK : CROSS, i.x, i.y, Math.min(i.w, i.h))}`;
      else ops += await signOps(i, file, draw, pictures, image);
    }
    return ops;
  });
}

// ---------------------------------------------------------------- form fields with letters the form's font does not have

const numbers = (o: Obj): number[] => (Array.isArray(o) ? o.map(Number) : []);
async function up(file: PdfFile, d: Dict, key: string): Promise<Obj> { return file.inherited(d, key); }

/** Whether a field asks for the plain font every reader has. pdf.js draws those too, but cuts half the frame's edge away. */
export async function asksPlainFont(file: PdfFile, id: string): Promise<boolean> {
  const m = /^(\d+)R(\d*)$/.exec(id), d = m && await file.dictAt(new Ref(Number(m[1]), Number(m[2] || 0)));
  if (!d) return false;
  const da = textOf(await up(file, d, "DA")) || textOf(await file.at((await file.dictAt((await file.catalog()).get("AcroForm")))?.get("DA")));
  return /^\s*\/(Helv|Helvetica|Arial|ArialMT)\s/m.test(da.slice(Math.max(0, da.lastIndexOf("/"))));
}

/** Draws a field's answer in fonts of our own, as the field says it should stand, and gives it to the box as its look. */
export async function dressField(file: PdfFile, id: string, text: string, fonts: Fonts, draw: Drawing): Promise<boolean> {
  const m = /^(\d+)R(\d*)$/.exec(id);
  if (!m) return false;
  const ref = new Ref(Number(m[1]), Number(m[2] || 0)), d = await file.dictAt(ref);
  if (!d) return false;
  const rect = numbers(await file.at(d.get("Rect")));
  if (rect.length !== 4 || !rect.every(Number.isFinite)) return false;
  const mk = await file.dictAt(d.get("MK")), turn = ((Number(await file.at(mk?.get("R"))) || 0) % 360 + 360) % 360;
  const W = Math.abs((rect[2] as number) - (rect[0] as number)), H = Math.abs((rect[3] as number) - (rect[1] as number)), [w, h] = turn % 180 ? [H, W] : [W, H];
  const flags = Number(await up(file, d, "Ff")) || 0, most = Number(await up(file, d, "MaxLen")) || 0, q = Number(await up(file, d, "Q")) || 0;
  const form = await file.dictAt((await file.catalog()).get("AcroForm")), da = textOf(await up(file, d, "DA")) || textOf(await file.at(form?.get("DA")));
  const asked = Number(/([\d.]+)\s+Tf/.exec(da)?.[1]) || 0, colour = /((?:[\d.]+\s+){3}rg|(?:[\d.]+\s+){4}k|[\d.]+\s+g)\b/.exec(da)?.[1] ?? "0 g";
  const isText = isName(await up(file, d, "FT"), "Tx"), many = isText && (flags & 4096) !== 0, comb = isText && (flags & (1 << 24)) !== 0 && most > 1 && !many;
  const words = text.replace(/\r\n?/g, "\n"), pad = 2, size = asked > 0 ? asked : many ? sizeThatFits(words, { w: w - 2 * pad, h: h - 2 * pad }, 12, draw.measure) : sizeThatFits(words, { w: w - 2 * pad, h }, Math.min(12, h * 0.72), draw.measure);
  const names = new Map<number, string>(), used: Dict = new Map();
  const use = (r: Ref) => { let n = names.get(r.num); if (!n) { n = `MiniF${names.size + 1}`; names.set(r.num, n); used.set(n, r); } return n; };
  const wide = (s: string) => (canWrite(s) ? widthOf(s) : draw.measure(s)) * size;
  let body = "";
  const at = async (s: string, x: number, y: number) => { if (s.trim()) body += `1 0 0 1 ${num(x)} ${num(y)} Tm ${await fonts.show(s, size, use)}`; };
  const foot = (h - size * LEAD) / 2 + (LEAD - BASE) * size;
  if (comb) { const cell = w / most; for (const [i, c] of [...words].slice(0, most).entries()) await at(c, i * cell + (cell - wide(c)) / 2, foot); }
  else {
    const lines = many ? linesOf(words, size, w - 2 * pad, draw.measure) : [words.replace(/\n/g, " ")];
    for (const [i, l] of lines.entries()) { const x = q === 1 ? (w - wide(l)) / 2 : q === 2 ? w - pad - wide(l) : pad; await at(l, Math.max(pad, x), many ? h - pad - (BASE + i * LEAD) * size : foot); }
  }
  let ground = "";
  const paint = (c: number[], op: [string, string, string]) => (c.length === 1 || c.length === 3 || c.length === 4 ? `${c.map(num).join(" ")} ${c.length === 1 ? op[0] : c.length === 3 ? op[1] : op[2]} ` : "");
  const bg = paint(numbers(await file.at(mk?.get("BG"))), ["g", "rg", "k"]), bc = paint(numbers(await file.at(mk?.get("BC"))), ["G", "RG", "K"]);
  if (bg) ground += `q ${bg}0 0 ${num(w)} ${num(h)} re f Q `;
  if (bc) { const bs = await file.dictAt(d.get("BS")), t = bs?.has("W") ? Number(await file.at(bs.get("W"))) || 0 : 1; if (t > 0) ground += `q ${bc}${num(t)} w ${num(t / 2)} ${num(t / 2)} ${num(w - t)} ${num(h - t)} re S Q `; }
  const matrix = turn === 90 ? [0, 1, -1, 0, W, 0] : turn === 180 ? [-1, 0, 0, -1, W, H] : turn === 270 ? [0, -1, 1, 0, 0, H] : [1, 0, 0, 1, 0, 0];
  const look = await file.addStream({ Type: name("XObject"), Subtype: name("Form"), BBox: [0, 0, w, h], Matrix: matrix, Resources: dict({ Font: used }) }, `${ground}/Tx BMC q 1 1 ${num(w - 2)} ${num(h - 2)} re W n BT ${colour} ${body}ET Q EMC`);
  file.set(ref, new Map(d).set("AP", dict({ N: look })));
  return true;
}

/**
 * Many files ask every reader to draw the answers again in its own fonts (`NeedAppearances`), which loses the letters it lacks.
 * Once each answer has a look of its own that ask is taken away, so the copy looks the same everywhere.
 */
export async function settleLooks(file: PdfFile, ids: readonly string[]): Promise<void> {
  for (const id of ids) { const m = /^(\d+)R(\d*)$/.exec(id), d = m && await file.dictAt(new Ref(Number(m[1]), Number(m[2] || 0))); if (!d || !(await file.dictAt(d.get("AP")))?.has("N")) return; }
  const cat = await file.catalog(), root = file.trailer.get("Root"), at = cat.get("AcroForm"), form = await file.dictAt(at);
  if (!form || !(await file.at(form.get("NeedAppearances")))) return;
  const next = new Map(form);
  next.delete("NeedAppearances");
  if (at instanceof Ref) file.set(at, next); else if (root instanceof Ref) file.set(root, new Map(cat).set("AcroForm", next));
}

// ---------------------------------------------------------------- answers made part of the page

/** Draws every form field's look into its page and takes the fields away. */
export async function flatten(file: PdfFile, fonts: Fonts, draw: Drawing): Promise<void> {
  for (const { ref, dict: first } of await file.pages()) {
    const notes = await file.listAt(first.get("Annots")), left: Obj[] = [];
    const res = await resourcesOf(file, first), use = res.use("XObject");
    let ops = "", gone = false;
    for (const o of notes) {
      let d = await file.dictAt(o);
      if (!d || !isName(d.get("Subtype"), "Widget")) { left.push(o); continue; }
      gone = true;
      if (((Number(d.get("F")) || 0) & 0b100010) !== 0) continue; // hidden, or never shown
      const kind = await up(file, d, "FT"), v = await up(file, d, "V");
      if (!d.has("AP") && o instanceof Ref && (isName(kind, "Tx") || isName(kind, "Ch")) && textOf(v)) { await dressField(file, `${o.num}R${o.gen || ""}`, textOf(v), fonts, draw); d = await file.dictAt(o) as Dict; }
      let look = (await file.dictAt(d.get("AP")))?.get("N") ?? null;
      const now = await file.at(look);
      if (isDict(now)) { const state = await file.at(d.get("AS")); look = state instanceof Name ? now.get(state.name) ?? null : null; }
      const s = await file.at(look), rect = numbers(await file.at(d.get("Rect")));
      if (!isStream(s) || !(look instanceof Ref) || rect.length !== 4) continue;
      const b = numbers(await file.at(s.dict.get("BBox"))), m = numbers(await file.at(s.dict.get("Matrix"))), t = (m.length === 6 ? m : [1, 0, 0, 1, 0, 0]) as unknown as Matrix;
      if (b.length !== 4) continue;
      const corners = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([x, y]) => [t[0] * (x as number) + t[2] * (y as number) + t[4], t[1] * (x as number) + t[3] * (y as number) + t[5]] as const);
      const x0 = Math.min(...corners.map((c) => c[0])), x1 = Math.max(...corners.map((c) => c[0])), y0 = Math.min(...corners.map((c) => c[1])), y1 = Math.max(...corners.map((c) => c[1]));
      const rx = Math.min(rect[0] as number, rect[2] as number), ry = Math.min(rect[1] as number, rect[3] as number), sx = x1 > x0 ? Math.abs((rect[2] as number) - (rect[0] as number)) / (x1 - x0) : 1, sy = y1 > y0 ? Math.abs((rect[3] as number) - (rect[1] as number)) / (y1 - y0) : 1;
      if (!s.dict.has("Subtype")) file.set(look, { ...s, dict: new Map(s.dict).set("Subtype", name("Form")) });
      ops += `q ${num(sx)} 0 0 ${num(sy)} ${num(rx - x0 * sx)} ${num(ry - y0 * sy)} cm /${use(look)} Do Q\n`;
    }
    if (!gone) continue;
    const page = new Map(await file.dictAt(ref) ?? first);
    if (left.length) page.set("Annots", left); else page.delete("Annots");
    await append(file, ref, page, res.all, ops);
  }
  const cat = await file.catalog(), root = file.trailer.get("Root");
  if (cat.has("AcroForm") && root instanceof Ref) { const next = new Map(cat); next.delete("AcroForm"); file.set(root, next); }
}

export const fontsFor = (file: PdfFile, draw: Drawing): Fonts => new Fonts(file, draw);
