// Cover details in a PDF: looks through the bytes of a file for words that must not be in it. It trusts none of the file's own
// tables: every object that stands anywhere in it is opened, those of older versions and those packed inside others as well, and
// every string, name and stream in them is read in every way it could be meant. What it finds, a person with the right program
// could find too. It says where, never logs what. No DOM.
import { isDict, latin, Name, nameOf, numberOf, Ref, Stream, stringBytes, Text, type Value } from "../../../../files/src/pdfpages/pdf/objects";
import { isDigit, isSpace, Parser } from "../../../../files/src/pdfpages/pdf/parse";
import { folded, hits, SEAM, type Needle } from "../match";
import { decode, lettersOf, nothingUsed, programOf, stepsOf, unpacked, type Get, type Letters } from "./content";

export type Where = "text" | "string" | "name" | "stream" | "bytes";
export interface Leak { look: Needle; where: Where; /** The object it is in, 0 for the file as it lies. */ object: number }

const find = (src: Uint8Array, word: string, from: number): number => {
  const a = word.charCodeAt(0);
  for (let i = src.indexOf(a, from); i >= 0; i = src.indexOf(a, i + 1)) { let n = 1; while (n < word.length && src[i + n] === word.charCodeAt(n)) n++; if (n === word.length) return i; }
  return -1;
};

interface Thing { num: number; value: Value }
/** Every object in the file, however old, by looking for them one after another. */
export function thingsIn(src: Uint8Array): { things: Thing[]; get: Get } {
  const things: Thing[] = [], now = new Map<number, Value>();
  const get: Get = {
    get: (v) => { for (let i = 0; v instanceof Ref && i < 32; i++) v = now.get(v.num); return v instanceof Ref ? null : v ?? null; },
    dict: (v) => { const o = get.get(v); return isDict(o) ? o : o instanceof Stream ? o.dict : undefined; },
    array: (v) => { const o = get.get(v); return Array.isArray(o) ? o : undefined; },
  };
  for (let i = find(src, "obj", 0); i >= 0; i = find(src, "obj", i + 3)) {
    if (src[i - 1] === 0x64) continue;
    let k = i - 1;
    while (k > 0 && isSpace(src[k])) k--;
    const genEnd = k;
    while (k >= 0 && isDigit(src[k])) k--;
    if (k === genEnd || !isSpace(src[k])) continue;
    while (k > 0 && isSpace(src[k])) k--;
    const numEnd = k;
    while (k >= 0 && isDigit(src[k])) k--;
    if (k === numEnd) continue;
    const num = Number(latin(src.subarray(k + 1, numEnd + 1))), p = new Parser(src, i + 3);
    let value: Value;
    try { value = p.value(); } catch { continue; }
    p.space();
    if (isDict(value) && p.word("stream")) {
      while (src[p.at] === 0x20) p.at++;
      if (src[p.at] === 13) p.at++;
      if (src[p.at] === 10) p.at++;
      const said = numberOf(value.get("Length") instanceof Ref ? now.get((value.get("Length") as Ref).num) : value.get("Length"));
      let end = said !== undefined && said >= 0 && find(src.subarray(0, Math.min(src.length, p.at + said + 16)), "endstream", p.at + said) >= 0 ? p.at + said : find(src, "endstream", p.at);
      if (end < 0) end = src.length;
      value = new Stream(value, src.subarray(p.at, end));
      // What stands after a stream's own end and before the next object counts as well: `bytes` below sees it.
      i = end;
    }
    things.push({ num, value });
    now.set(num, value);
  }
  // Objects packed in others.
  for (const { value } of [...things]) {
    if (!(value instanceof Stream) || nameOf(value.dict.get("Type")) !== "ObjStm") continue;
    const body = unpacked(get, value), first = numberOf(get.get(value.dict.get("First"))) ?? 0;
    if (!body) continue;
    const p = new Parser(body.bytes), at: [number, number][] = [];
    for (let n = numberOf(get.get(value.dict.get("N"))) ?? 0; n > 0; n--) { p.space(); const num = p.whole(); p.space(); const off = p.whole(); if (num === undefined || off === undefined) break; at.push([num, first + off]); }
    for (const [num, off] of at) { let v: Value; try { v = new Parser(body.bytes, off).value(); } catch { continue; } things.push({ num, value: v }); if (!now.has(num)) now.set(num, v); }
  }
  return { things, get };
}

const utf8 = new TextDecoder("utf-8"), win = new TextDecoder("windows-1252"), be = new TextDecoder("utf-16be"), le = new TextDecoder("utf-16le");
/** The alphabet a PDF's own strings are in when they do not say: Latin letters, with a few of its own in the middle. */
const OWN: Record<number, string> = Object.fromEntries([...[..."˘ˇˆ˙˝˛˚˜"].map((c, i): [number, string] => [0x18 + i, c]), ...[..."•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž"].map((c, i): [number, string] => [0x80 + i, c]), [0xa0, "€"]]);
const own = (b: Uint8Array): string => { let out = ""; for (const c of b) out += OWN[c] ?? String.fromCharCode(c); return out; };
/** A string in each way it may be meant. */
const readings = (b: Uint8Array): string[] => {
  const out = [win.decode(b), ...(b.some((c) => c > 23 && c < 32 || c > 127 && c < 161) ? [own(b)] : [])];
  if (b.some((c) => c > 127)) out.push(utf8.decode(b));
  if (b.length > 3 && b.some((c) => c === 0 || c === 0xfe || c === 0xff || c < 9)) out.push(be.decode(b), le.decode(b), be.decode(b.subarray(1)), le.decode(b.subarray(1)));
  return out;
};
/** The exact bytes of a word in the ways they are written, for looking through what is no text at all. */
function printsOf(look: Needle): Uint8Array[] {
  const forms = new Set([look.text, look.text.toLowerCase(), look.text.toUpperCase(), look.text.normalize("NFD"), look.text.replace(/\s+/g, "")]), out: Uint8Array[] = [];
  if (look.solid.length < 5 || (/^\d+$/.test(look.solid) && look.solid.length < 8)) return [];
  for (const f of forms) {
    out.push(new TextEncoder().encode(f));
    if ([...f].every((c) => (c.codePointAt(0) ?? 0) < 256)) out.push(Uint8Array.from(f, (c) => c.charCodeAt(0)));
    const wide = new Uint8Array(f.length * 2);
    for (let i = 0; i < f.length; i++) { const c = f.charCodeAt(i); wide[i * 2] = c >> 8; wide[i * 2 + 1] = c & 255; }
    out.push(wide, wide.subarray(1));
  }
  return out;
}
const holds = (src: Uint8Array, print: Uint8Array): boolean => { const a = print[0] as number; for (let i = src.indexOf(a); i >= 0 && i <= src.length - print.length; i = src.indexOf(a, i + 1)) { let n = 1; while (n < print.length && src[i + n] === print[n]) n++; if (n === print.length) return true; } return false; };

/**
 * Where any of the words is in the file. `shown` are words that also stand where the person left them to be read: they are looked
 * for everywhere but in the text the pages show.
 */
export function leaksIn(src: Uint8Array, looks: readonly Needle[], shown: ReadonlySet<string> = new Set()): Leak[] {
  const out: Leak[] = [], seen = new Set<string>(), { things, get } = thingsIn(src), looked = looks.filter((l) => l.solid.length > 1);
  const add = (look: Needle, where: Where, object: number) => { const k = `${look.solid} ${where} ${object}`; if (!seen.has(k)) { seen.add(k); out.push({ look, where, object }); } };
  const text = (t: string, where: Where, object: number, some: readonly Needle[] = looked) => { if (!some.length || !t) return; const f = folded(t); for (const l of some) if (f.solid.includes(l.solid) && hits(f, l).length) add(l, where, object); };
  const strict = looked.filter((l) => !shown.has(l.solid)), named = looked.filter((l) => l.solid.length > 3);
  const walk = (v: Value, object: number, depth = 0): void => {
    if (depth > 100 || v === null) return;
    if (v instanceof Text) { for (const r of readings(stringBytes(v))) text(r, "string", object); }
    else if (v instanceof Name) { if (v.text.length > 3) for (const r of readings(Uint8Array.from(v.text, (c) => c.charCodeAt(0) & 255))) text(r.replace(/_/g, " "), "name", object, named); }
    else if (Array.isArray(v)) for (const one of v) walk(one, object, depth + 1);
    else if (v instanceof Stream) walk(v.dict, object, depth + 1);
    else if (isDict(v)) for (const [k, one] of v) { if (k.length > 3) text(k, "name", object, named); walk(one, object, depth + 1); }
  };

  // Every font of the file, to read a page's strings with whichever is right, also when its own list of fonts is wrong or old.
  const fonts: Letters[] = [], had = new Set<string>();
  for (const { value } of things) if (isDict(value) && /^(Type0|Type1|TrueType|Type3|MMType1)$/.test(nameOf(value.get("Subtype")) ?? "")) { const l = lettersOf(get, value); if (l) { const k = `${l.wide}${[...l.map].slice(0, 400).join()}`; if (!had.has(k)) { had.add(k); fonts.push(l); } } }
  const plain = lettersOf(get, new Map<string, Value>([["Subtype", new Name("Type1")], ["Encoding", new Name("WinAnsiEncoding")]]));
  if (plain) fonts.push(plain);
  const prints = strict.flatMap((look) => printsOf(look).map((print) => ({ look, print, figures: /^\d+$/.test(look.solid) })));
  // A number alone is only looked for this way where there is no program: there, a length or a place may be the same figures.
  const raw = (b: Uint8Array, where: Where, object: number, program = false) => { for (const { look, print, figures } of prints) if (!(program && figures) && !seen.has(`${look.solid} ${where} ${object}`) && holds(b, print)) add(look, where, object); };

  // Each page as its own reader would put it together, parts and all.
  for (const { num, value } of things) {
    if (!isDict(value) || (nameOf(value.get("Type")) !== "Page" && !value.has("Contents"))) continue;
    const parts = get.get(value.get("Contents")), all: number[] = [];
    for (const p of Array.isArray(parts) ? parts : [parts]) { const s = get.get(p), body = s instanceof Stream ? unpacked(get, s) : null; if (body && !body.picture) { for (const b of body.bytes) all.push(b); all.push(10); } }
    let from: Value | undefined = value.get("Resources");
    for (let up = get.dict(value.get("Parent")), i = 0; !from && up && i < 40; up = get.dict(up.get("Parent")), i++) from = up.get("Resources");
    const uses = nothingUsed();
    programOf(get, Uint8Array.from(all), from, uses, false);
    text(uses.text, "text", num, strict);
  }
  for (const { num, value } of things) {
    walk(value, num);
    if (!(value instanceof Stream)) continue;
    const kind = nameOf(value.dict.get("Type")), body = unpacked(get, value);
    const picture = !!body?.picture || nameOf(get.get(value.dict.get("Subtype"))) === "Image";
    raw(value.bytes, "bytes", num, !picture);
    if (!body) continue;
    if (body.bytes !== value.bytes) raw(body.bytes, "stream", num, !picture);
    if (picture || kind === "ObjStm" || kind === "XRef") continue;
    const few = body.bytes.subarray(0, 4 << 20);
    // A page's program, or something that looks like one: its strings one after another, in every font there is.
    const strings: (Uint8Array | null)[] = [];
    let steps = 0;
    const known = stepsOf(few, ({ op, args }) => {
      steps++;
      if (op === "Tj" || op === "'" || op === "\"" || op === "TJ") for (const a of args.flatMap((v) => (Array.isArray(v) ? v : [v]))) { if (a instanceof Text) strings.push(stringBytes(a)); else if (typeof a === "number" && a < -160 && op === "TJ") strings.push(null); }
      else if (op === "T*" || op === "Td" || op === "TD" || op === "Tm" || op === "ET") strings.push(null);
      else for (const a of args) walk(a, num);
    });
    if (strings.some((s) => s)) for (const l of fonts) text(strings.map((s) => (s ? decode(s, l).text : " ")).join(SEAM), "text", num, strict.filter((k) => k.solid.length > 4));
    // And as plain words: descriptions, scripts, letters' names. The figures of a program that writes nothing only look like numbers.
    else if (!known || !steps) for (const r of readings(few)) for (const t of r.includes("<") ? [r, r.replace(/<[^<>]{0,400}>/g, " ")] : [r]) text(t, "stream", num, looked.filter((l) => l.solid.length > 3 && (!/^\d+$/.test(l.solid) || l.solid.length > 7)));
  }
  raw(src, "bytes", 0, true);
  return out;
}
