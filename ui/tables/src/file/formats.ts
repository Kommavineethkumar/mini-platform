// Excel's number formats, as far as real sheets use them: what a stored number looks like in its cell, and what that says about
// its column. Fractions and a few oddities fall back to the plain number.

export interface Format {
  is: "number" | "date" | "time" | "text";
  /** What stands before or after the figures, without outer spaces, and the same as written: "₹" and "₹ ". */
  sign: string;
  form: string;
  before: boolean;
  /** -1: as many as the number has. */
  decimals: number;
  percent: boolean;
  /** Figures laid out as a code: 00731, (555) 010-0199. */
  code: boolean;
  /** Sets large figures apart in lakhs. Excel has no sign for it, so whoever wants it spells it out: "##\,##\,##0". */
  lakh?: boolean;
  /** Shows a time of day beside the date. */
  timed: boolean;
  /** For a day written in figures: whether the day comes before the month. */
  dayFirst: boolean | undefined;
  show(value: number): string;
  words(text: string): string;
}

const DAY = 86_400_000;
/** A serial number of Excel as ms since 1970, its written clock read as UTC. Excel counts a 29 February 1900 that never was. */
export const toMs = (serial: number, since1904: boolean): number => Math.round((since1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial) * DAY) - 25_569 * DAY;
export function toSerial(ms: number, since1904: boolean): number {
  const n = Number(((ms + 25_569 * DAY) / DAY).toFixed(10));
  return since1904 ? n - 1462 : n < 61 ? n - 1 : n;
}
const LAST = 2_958_466;

// ---------------------------------------------------------------------------------------------- plain numbers

const trimZeros = (s: string): string => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);

/** `n` with exactly `d` decimals, halves away from zero as Excel rounds them (and not 1.005 to 1.00). */
export function fixed(n: number, d: number): string {
  const scale = 10 ** d, big = Math.abs(n) * scale;
  if (big >= 1e15 || d > 15) return Math.abs(n) >= 1e21 ? `${BigInt(Math.round(n))}${d ? `.${"0".repeat(d)}` : ""}` : n.toFixed(Math.min(d, 20));
  // Only a number close to a half needs the careful way, which is slow.
  const near = Math.abs(big - Math.floor(big) - 0.5) < 1e-3 || big > 1e11, whole = Math.round(near ? Number(big.toPrecision(15)) : big);
  const s = String(whole).padStart(d + 1, "0");
  return `${n < 0 && whole ? "-" : ""}${d ? `${s.slice(0, -d)}.${s.slice(-d)}` : s}`;
}

/** As Excel's General shows it in a cell that is wide enough: whole numbers whole, others in up to eleven characters. */
export function general(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const a = Math.abs(n);
  if (a >= 1e15 || a < 1e-9) {
    const [m, e] = n.toExponential(5).split("e");
    return `${trimZeros(m)}E${e[0]}${e.slice(1).padStart(2, "0")}`;
  }
  const whole = a < 1 ? 1 : Math.floor(Math.log10(a)) + 1;
  return trimZeros(fixed(n, Math.max(0, Math.min(9, 10 - whole))));
}
/** How many decimals General shows of a number. */
export function decimalsOf(n: number): number {
  const a = Math.abs(n);
  if (Number.isInteger(n)) return 0;
  // One, two or three are nearly every number there is, and need no text.
  if (a < 1e6 && a > 1e-3) for (let d = 1, scaled = a * 10; d < 4; d++, scaled *= 10) if (Math.abs(scaled - Math.round(scaled)) < 1e-7) return d;
  const shown = general(n), at = shown.indexOf(".");
  return at < 0 || shown.includes("E") ? 0 : shown.length - at - 1;
}

// ---------------------------------------------------------------------------------------------- the pieces of a format

type Piece =
  | { is: "say"; text: string }
  | { is: "digit"; ch: "0" | "#" | "?" }
  | { is: "point" | "comma" | "percent" | "general" | "at" | "slash" }
  | { is: "power"; plus: boolean }
  | { is: "clock"; unit: string; n: number; total: boolean }
  | { is: "half"; short: boolean }
  | { is: "split"; n: number };
interface Section { pieces: Piece[]; when?: (n: number) => boolean; clock: boolean }

function sectionsOf(code: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') { const e = code.indexOf('"', i + 1); i = e < 0 ? code.length : e; }
    else if (ch === "\\" || ch === "_" || ch === "*") i++;
    else if (ch === "[") { const e = code.indexOf("]", i); if (e > 0) i = e; }
    else if (ch === ";") { out.push(code.slice(from, i)); from = i + 1; }
  }
  out.push(code.slice(from));
  return out.slice(0, 4);
}

function condition(text: string): ((n: number) => boolean) | undefined {
  const m = /^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)$/.exec(text);
  if (!m) return undefined;
  const v = Number(m[2]);
  switch (m[1]) { case "<": return (n) => n < v; case ">": return (n) => n > v; case "<=": return (n) => n <= v; case ">=": return (n) => n >= v; case "=": return (n) => n === v; default: return (n) => n !== v; }
}

function read(code: string): Section {
  const pieces: Piece[] = [];
  let when: Section["when"], clock = false;
  const say = (text: string): void => { const last = pieces.at(-1); if (last?.is === "say") last.text += text; else if (text) pieces.push({ is: "say", text }); };
  for (let i = 0; i < code.length;) {
    const ch = code[i], low = ch.toLowerCase();
    if (ch === '"') { const e = code.indexOf('"', i + 1), stop = e < 0 ? code.length : e; say(code.slice(i + 1, stop)); i = stop + 1; continue; }
    if (ch === "\\" || ch === "!") { say(code[i + 1] ?? ""); i += 2; continue; }
    // A space as wide as a character, and a character that fills the cell: both are only about lining up.
    if (ch === "_" || ch === "*") { i += 2; continue; }
    if (ch === "[") {
      const e = code.indexOf("]", i), inner = e < 0 ? "" : code.slice(i + 1, e);
      if (e < 0) { i++; continue; }
      i = e + 1;
      if (inner[0] === "$") say(inner.slice(1).split("-")[0]);
      else if (/^(?:h+|m+|s+)$/i.test(inner)) { pieces.push({ is: "clock", unit: inner[0].toLowerCase(), n: inner.length, total: true }); clock = true; }
      else when ??= condition(inner);
      continue;
    }
    if (/^general/i.test(code.slice(i, i + 7))) { pieces.push({ is: "general" }); i += 7; continue; }
    const half = /^(am\/pm|a\/p)/i.exec(code.slice(i, i + 5));
    if (half) { pieces.push({ is: "half", short: half[0].length === 3 }); clock = true; i += half[0].length; continue; }
    if (low === "y" || low === "m" || low === "d" || low === "h" || low === "s") {
      let n = 1;
      while (code[i + n]?.toLowerCase() === low) n++;
      pieces.push({ is: "clock", unit: low, n, total: false }); clock = true; i += n;
      // Parts of a second.
      const part = low === "s" ? /^\.(0+)/.exec(code.slice(i)) : null;
      if (part) { pieces.push({ is: "split", n: Math.min(3, part[1].length) }); i += part[0].length; }
      continue;
    }
    if (ch === "0" || ch === "#" || ch === "?") pieces.push({ is: "digit", ch });
    else if (ch === ".") pieces.push({ is: "point" });
    else if (ch === ",") pieces.push({ is: "comma" });
    else if (ch === "%") pieces.push({ is: "percent" });
    else if (ch === "@") pieces.push({ is: "at" });
    else if (ch === "/") pieces.push({ is: "slash" });
    else if (low === "e" && (code[i + 1] === "+" || code[i + 1] === "-")) { pieces.push({ is: "power", plus: code[i + 1] === "+" }); i += 2; continue; }
    else say(ch);
    i++;
  }
  return { pieces, when, clock };
}

// ---------------------------------------------------------------------------------------------- numbers

/** What a format may write between figures only to set thousands apart: "##\,##\,##0" is how lakhs are written in Excel. */
const APART = /^[, \u00a0\u202f]$/;
interface Layout { before: string; after: string; whole: Piece[]; part: string; grouped: boolean; percent: number; scale: number; power: { plus: boolean; digits: number } | null; plain: boolean }

function layout(s: Section): Layout | null {
  const digits = (p: Piece | undefined): p is Extract<Piece, { is: "digit" }> => p?.is === "digit";
  const first = s.pieces.findIndex((p) => digits(p) || p.is === "point"), last = s.pieces.reduce((at, p, i) => (digits(p) || p.is === "point" ? i : at), -1);
  const l: Layout = { before: "", after: "", whole: [], part: "", grouped: false, percent: 0, scale: 0, power: null, plain: true };
  const words = (from: number, to: number): string => s.pieces.slice(from, to).map((p) => (p.is === "say" ? p.text : p.is === "slash" ? "/" : p.is === "percent" ? "%" : "")).join("");
  l.percent = s.pieces.filter((p) => p.is === "percent").length;
  if (first < 0) { l.before = words(0, s.pieces.length); return l; }
  let end = last, point = -1, power = -1;
  for (let i = first; i <= last; i++) {
    const p = s.pieces[i];
    if (p.is === "slash") return null;
    if (p.is === "point" && point < 0) point = i;
    if (p.is === "power" && power < 0) power = i;
  }
  if (power >= 0) { const p = s.pieces[power]; l.power = { plus: p.is === "power" && p.plus, digits: last - power }; end = power - 1; }
  const wholeEnd = point >= 0 ? point : end + 1;
  for (let i = first; i < wholeEnd; i++) {
    const p = s.pieces[i];
    if (p.is === "comma") { if (s.pieces.slice(i + 1, wholeEnd).some(digits)) l.grouped = true; else l.scale++; } else { l.whole.push(p); if (p.is === "say" && !APART.test(p.text)) l.plain = false; }
  }
  if (point >= 0) for (let i = point + 1; i <= end; i++) { const p = s.pieces[i]; if (p.is === "digit") l.part += p.ch; else if (p.is === "say") l.plain = false; }
  // Commas right after the figures divide by a thousand each.
  for (let i = last + 1; s.pieces[i]?.is === "comma"; i++) l.scale++;
  l.before = words(0, first); l.after = words(last + 1, s.pieces.length);
  return l;
}

function showNumber(n: number, l: Layout): string {
  if (!l.whole.length && !l.part) return l.before;
  let v = n * 100 ** l.percent / 1000 ** l.scale, tail = "";
  if (l.percent) v = Number(v.toPrecision(15));
  if (l.power) {
    let e = v ? Math.floor(Math.log10(v)) : 0, m = v / 10 ** e;
    if (Number(fixed(m, l.part.length)) >= 10) { m /= 10; e++; }
    v = m;
    tail = `E${e < 0 ? "-" : l.power.plus ? "+" : ""}${String(Math.abs(e)).padStart(l.power.digits, "0")}`;
  }
  const [whole, part = ""] = fixed(v, l.part.length).split(".");
  let cut = part.length;
  while (cut > 0 && l.part[cut - 1] !== "0" && part[cut - 1] === "0") cut--;
  let left = whole === "0" ? "" : whole, out = "", placed = 0;
  const put = (ch: string): void => { if (l.grouped && placed && placed % 3 === 0) out = `,${out}`; out = ch + out; placed++; };
  const from = l.whole.findIndex((p) => p.is === "digit");
  for (let i = l.whole.length - 1; i >= 0; i--) {
    const p = l.whole[i];
    if (p.is === "say") { out = p.text + out; continue; }
    if (p.is !== "digit") continue;
    if (left) { put(left[left.length - 1]); left = left.slice(0, -1); } else if (p.ch === "0") put("0");
    if (i === from) while (left) { put(left[left.length - 1]); left = left.slice(0, -1); }
  }
  return `${l.before}${out}${l.part ? `.${part.slice(0, cut)}` : ""}${tail}${l.after}`;
}

// ---------------------------------------------------------------------------------------------- days and times

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number, wide: number): string => (wide > 1 ? String(n).padStart(2, "0") : String(n));

/** Whether each "m" is minutes: it follows the hours or comes before the seconds. */
function minutes(s: Section): Set<Piece> {
  const clocks = s.pieces.filter((p): p is Extract<Piece, { is: "clock" }> => p.is === "clock"), out = new Set<Piece>();
  clocks.forEach((p, i) => { if (p.unit === "m" && p.n < 3 && (p.total || clocks[i - 1]?.unit === "h" || clocks[i + 1]?.unit === "s")) out.add(p); });
  return out;
}

function showClock(serial: number, s: Section, since1904: boolean, isMinute: Set<Piece>): string {
  const split = s.pieces.find((p): p is Extract<Piece, { is: "split" }> => p.is === "split"), unit = 10 ** (3 - (split?.n ?? 0));
  const half = s.pieces.some((p) => p.is === "half"), ms = Math.round(toMs(serial, since1904) / unit) * unit, d = new Date(ms), total = Math.round(serial * DAY / 1000);
  return s.pieces.map((p) => {
    if (p.is === "say") return p.text;
    if (p.is === "slash") return "/";
    if (p.is === "comma") return ",";
    if (p.is === "point") return ".";
    if (p.is === "half") return p.short ? (d.getUTCHours() < 12 ? "A" : "P") : d.getUTCHours() < 12 ? "AM" : "PM";
    if (p.is === "split") return `.${String(d.getUTCMilliseconds()).padStart(3, "0").slice(0, p.n)}`;
    if (p.is !== "clock") return "";
    if (p.total) return String(Math.floor(p.unit === "h" ? total / 3600 : p.unit === "m" ? total / 60 : total)).padStart(p.n, "0");
    switch (p.unit) {
      case "y": return p.n > 2 ? String(d.getUTCFullYear()) : String(d.getUTCFullYear()).slice(-2);
      case "d": return p.n > 3 ? WEEKDAY[d.getUTCDay()] : p.n === 3 ? WEEKDAY[d.getUTCDay()].slice(0, 3) : two(d.getUTCDate(), p.n);
      case "h": return two(half ? d.getUTCHours() % 12 || 12 : d.getUTCHours(), p.n);
      case "s": return two(d.getUTCSeconds(), p.n);
      default: {
        if (isMinute.has(p)) return two(d.getUTCMinutes(), p.n);
        const name = MONTH[d.getUTCMonth()];
        return p.n === 5 ? name[0] : p.n > 3 ? name : p.n === 3 ? name.slice(0, 3) : two(d.getUTCMonth() + 1, p.n);
      }
    }
  }).join("").trim();
}

// ---------------------------------------------------------------------------------------------- a whole format

const PLAIN: Omit<Format, "show" | "words"> = { is: "number", sign: "", form: "", before: false, decimals: -1, percent: false, code: false, timed: false, dayFirst: undefined };
export const GENERAL: Format = { ...PLAIN, show: general, words: (t) => t };

export function makeFormat(code: string, since1904: boolean): Format {
  if (/^general$/i.test(code.trim()) || !code.trim() || code.length > 400) return GENERAL;
  const sections = sectionsOf(code).map(read), first = sections[0];
  const at = sections.find((s) => s.pieces.some((p) => p.is === "at")) ?? (sections.length === 4 ? sections[3] : undefined);
  const words = (text: string): string => {
    if (!at?.pieces.some((p) => p.is === "at")) return text;
    return at.pieces.map((p) => (p.is === "at" ? text : p.is === "say" ? p.text : "")).join("").trim() || text;
  };
  if (sections.length === 1 && at) return { ...GENERAL, is: "text", words };
  if (first.clock) {
    const isMinute = minutes(first), units = first.pieces.filter((p): p is Extract<Piece, { is: "clock" }> => p.is === "clock");
    const months = units.filter((p) => p.unit === "m" && !isMinute.has(p)), day = units.findIndex((p) => p.unit === "d" && p.n < 3), month = units.indexOf(months[0]);
    const dated = months.length > 0 || units.some((p) => p.unit === "y" || p.unit === "d");
    return {
      ...PLAIN, is: dated ? "date" : "time", decimals: 0, timed: dated && units.some((p) => p.unit === "h"), words,
      dayFirst: day >= 0 && months[0] && months[0].n < 3 && units[0].unit !== "y" ? day < month : undefined,
      // A day before 1900 or after 9999 is no day: Excel fills the cell with #, which helps no one.
      show: (v) => (v < 0 || v >= LAST ? general(v) : showClock(v, first, since1904, isMinute)),
    };
  }
  const layouts = sections.map((s) => (s.pieces.some((p) => p.is === "general") ? null : layout(s)));
  const generalIn = (s: Section, n: number): string => s.pieces.map((p) => (p.is === "general" ? general(n) : p.is === "say" ? p.text : "")).join("");
  const asIs = sections.map((s) => s.pieces.some((p) => p.is === "general"));
  const main = layouts[0], given = sections.some((s) => s.when), numeric = sections.length === 4 || (at && sections.length > 1) ? sections.slice(0, -1) : sections;
  const show = (v: number): string => {
    let i: number;
    if (given) { i = numeric.findIndex((s) => (s.when ? s.when(v) : true)); if (i < 0) return general(v); }
    else i = v < 0 && numeric.length > 1 ? 1 : v === 0 && numeric.length > 2 ? 2 : 0;
    const l = layouts[i], own = i > 0 && (!given || !!numeric[i].when);
    if (!l && !asIs[i]) return general(v);
    const text = l ? showNumber(Math.abs(v), l) : generalIn(sections[i], Math.abs(v));
    // A hidden number is still in the file and would count in a total, so it is shown.
    if (!text.trim()) return general(v);
    return (v < 0 && !own && /[1-9]/.test(text) ? `-${text.trimStart()}` : text).trim();
  };
  if (!main) return { ...GENERAL, show, words };
  const before = main.before.trimStart(), after = main.after.trimEnd(), both = `${before.trim()}${after.trim()}`;
  const zeros = main.whole.filter((p) => p.is === "digit" && p.ch === "0").length;
  const code_ = !main.plain || (zeros > 2 && !main.part && !main.grouped && !main.power);
  // In thousands ("12K" for 12,345) the figures shown are not the figures added up, so an answer does not borrow the sign.
  const signed = !main.scale && !code_ && !main.power && both !== "";
  return {
    is: "number", sign: signed ? both : "", form: signed ? (before.trim() ? before : after) : "", before: signed && before.trim() !== "",
    decimals: main.scale || main.power ? -1 : main.part.length, percent: main.percent === 1, code: code_, ...(/##(?:\\,|",")##(?:\\,|",")##0/.test(code) ? { lakh: true } : {}), timed: false, dayFirst: undefined, show, words,
  };
}

// ---------------------------------------------------------------------------------------------- the formats a file does not spell out

const BUILT_IN: Readonly<Record<number, string>> = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: '"$"#,##0;("$"#,##0)', 6: '"$"#,##0;("$"#,##0)', 7: '"$"#,##0.00;("$"#,##0.00)', 8: '"$"#,##0.00;("$"#,##0.00)',
  9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss",
  37: "#,##0;(#,##0)", 38: "#,##0;(#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;(#,##0.00)", 41: '#,##0;(#,##0);"-"', 42: '"$"#,##0;("$"#,##0);"$""-"', 43: '#,##0.00;(#,##0.00);"-"',
  44: '"$"#,##0.00;("$"#,##0.00);"$""-"', 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};
/** Format 14 is "a day, as this computer writes one", so it follows the person and not the file. */
export function builtIn(id: number, dayFirst: boolean): string {
  const day = dayFirst ? "dd/mm/yyyy" : "m/d/yyyy";
  if (id === 22) return `${day} h:mm`;
  if (id === 14 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return day;
  return BUILT_IN[id] ?? "General";
}
