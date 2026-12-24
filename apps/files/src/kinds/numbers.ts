// How Excel writes a number: the format codes a workbook carries ("#,##0.00 €", "dd/mm/yyyy", "0%"). What a code asks for that is
// about colour or width is left out. Pure: no imports.

/** Formats every workbook has without writing them down. 14 and 22 follow the person's own way to write a date, as Excel does. */
const BUILT_IN: Record<number, string> = {
  1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: "$#,##0;-$#,##0", 6: "$#,##0;-$#,##0", 7: "$#,##0.00;-$#,##0.00", 8: "$#,##0.00;-$#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 37: "#,##0;-#,##0", 38: "#,##0;-#,##0", 39: "#,##0.00;-#,##0.00", 40: "#,##0.00;-#,##0.00",
  41: "#,##0;-#,##0;-", 42: "$#,##0;-$#,##0;-", 43: "#,##0.00;-#,##0.00;-", 44: "$#,##0.00;-$#,##0.00;-", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};
/** The code of a format, by its number and what the workbook itself wrote down. "date" and "date time" follow the person. */
export const codeOf = (id: number, own: ReadonlyMap<number, string>): string => own.get(id) ?? (id === 14 ? "date" : id === 22 ? "date time" : BUILT_IN[id] ?? "General");

type Piece = { lit: string } | { tok: string };
/** A section as what stands for itself and what stands for the value. */
function split(code: string): Piece[] {
  const out: Piece[] = [];
  const lit = (text: string) => { const last = out.at(-1); if (last && "lit" in last) last.lit += text; else out.push({ lit: text }); };
  for (let i = 0; i < code.length;) {
    const c = code[i] ?? "", rest = code.slice(i);
    if (c === '"') { const end = code.indexOf('"', i + 1); lit(code.slice(i + 1, end < 0 ? undefined : end)); i = end < 0 ? code.length : end + 1; }
    else if (c === "\\") { lit(code[i + 1] ?? ""); i += 2; }
    // A gap as wide as the next letter, and a letter that fills the cell: both are about width.
    else if (c === "_") { if (code[i + 1] !== ")" && code[i + 1] !== "(" && code[i + 1] !== "-") lit(" "); i += 2; }
    else if (c === "*") i += 2;
    else if (c === "[") {
      const end = code.indexOf("]", i), inside = code.slice(i + 1, end < 0 ? undefined : end), money = /^\$([^-]*)/.exec(inside);
      if (money) lit(money[1] ?? ""); else if (/^(h+|m+|s+)$/i.test(inside)) out.push({ tok: `[${inside.toLowerCase()}]` });
      i = end < 0 ? code.length : end + 1;
    } else {
      const word = /^(AM\/PM|A\/P|General|E[+-]|y+|m+|d+|h+|s+(\.0+)?)/i.exec(rest)?.[0];
      if (word) { out.push({ tok: /^(general|e[+-]|a)/i.test(word) ? word.toUpperCase() : word.toLowerCase() }); i += word.length; }
      else if (/[0#?.,%/@]/.test(c)) { out.push({ tok: c }); i++; }
      else { lit(c); i++; }
    }
  }
  return out;
}
const DATE = /^(\[?[hms]+\]?|y+|d+|s+\.0+|AM\/PM|A\/P)$/;
const sectionsOf = (code: string): string[] => {
  const out: string[] = [];
  let from = 0, quoted = false;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === "\\") i++;
    else if (code[i] === '"') quoted = !quoted;
    else if (code[i] === ";" && !quoted) { out.push(code.slice(from, i)); from = i + 1; }
  }
  return [...out, code.slice(from)];
};
export const isDateCode = (code: string): boolean => code === "date" || code === "date time" || split(sectionsOf(code)[0] ?? "").some((p) => "tok" in p && DATE.test(p.tok));

const DAY = 86_400_000;
/** The day a count of days stands for, kept in UTC so no summer time moves it. Excel counts a 29 February 1900 that never was. */
export function dayOf(serial: number, from1904: boolean): Date | undefined {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_466) return undefined;
  const days = from1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(days * DAY));
}

const plain = (n: number): string => {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const size = Math.abs(n);
  // Excel shows about eleven figures, not the last bits of the arithmetic (0.30000000000000004).
  return size !== 0 && (size >= 1e15 || size < 1e-9) ? n.toExponential(5).replace(/\.?0+e/, "e").toUpperCase() : String(Number(n.toPrecision(11)));
};
const thousands = (digits: string): string => digits.replace(/\B(?=(\d{3})+$)/g, ",");

function writeDate(pieces: Piece[], serial: number, from1904: boolean, locale: string): string | undefined {
  const day = dayOf(serial, from1904);
  if (!day) return undefined;
  const tenths = pieces.some((p) => "tok" in p && /^s+\.0+$/.test(p.tok));
  const shown = tenths ? day : new Date(Math.round(day.getTime() / 1000) * 1000), half = pieces.some((p) => "tok" in p && /^A/.test(p.tok));
  const name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(shown), pad = (n: number, wide: boolean) => wide ? String(n).padStart(2, "0") : String(n);
  const toks = pieces.map((p) => "tok" in p ? p.tok : "");
  /** An "m" beside hours or seconds is minutes, anywhere else months. */
  const minutes = (i: number) => { const before = toks.slice(0, i).reverse().find((t) => /^\[?[hmsyd]/.test(t)), after = toks.slice(i + 1).find((t) => /^\[?[hmsyd]/.test(t)); return /^\[?h/.test(before ?? "") || /^\[?s/.test(after ?? ""); };
  return pieces.map((p, i) => {
    if ("lit" in p) return p.lit;
    const t = p.tok, h = shown.getUTCHours();
    if (/^y/.test(t)) return t.length > 2 ? String(shown.getUTCFullYear()) : pad(shown.getUTCFullYear() % 100, true);
    if (/^d/.test(t)) return t.length > 3 ? name({ weekday: "long" }) : t.length === 3 ? name({ weekday: "short" }) : pad(shown.getUTCDate(), t.length > 1);
    if (/^h/.test(t)) return pad(half ? h % 12 || 12 : h, t.length > 1);
    if (/^m/.test(t)) return t.length < 3 && minutes(i) ? pad(shown.getUTCMinutes(), t.length > 1) : t.length > 4 ? name({ month: "narrow" }) : t.length === 4 ? name({ month: "long" }) : t.length === 3 ? name({ month: "short" }) : pad(shown.getUTCMonth() + 1, t.length > 1);
    if (/^s/.test(t)) return pad(shown.getUTCSeconds(), /^ss/.test(t)) + (t.includes(".") ? `.${String(shown.getUTCMilliseconds()).padStart(3, "0").slice(0, t.length - t.indexOf(".") - 1)}` : "");
    if (t === "[h]" || t === "[hh]") return pad(Math.floor(serial * 24 + 1e-9), t.length > 3);
    if (/^\[m+\]$/.test(t)) return pad(Math.floor(serial * 1440 + 1e-9), t.length > 3);
    if (/^\[s+\]$/.test(t)) return String(Math.round(serial * 86_400));
    return t === "AM/PM" ? h < 12 ? "AM" : "PM" : t === "A/P" ? h < 12 ? "A" : "P" : t;
  }).join("");
}

function writeNumber(pieces: Piece[], n: number): string {
  const toks = pieces.map((p) => "tok" in p ? p.tok : ""), at = (t: string) => toks.indexOf(t);
  const slots = toks.flatMap((t, i) => /^[0#?]$/.test(t) ? [i] : []);
  if (!slots.length) return pieces.map((p) => "lit" in p ? p.lit : p.tok === "GENERAL" ? plain(n) : p.tok === "%" ? "%" : p.tok === "@" ? plain(n) : "").join("");
  // A share written as a fraction reads better as a number than wrongly rounded.
  const slash = at("/");
  if (slash > 0 && slots.some((i) => i > slash)) return plain(n);
  const from = slots[0] ?? 0, to = slots.at(-1) ?? 0, dot = toks.findIndex((t, i) => t === "." && i <= to + 1), power = toks.findIndex((t) => /^E/.test(t));
  const share = toks.filter((t) => t === "%").length, before = (i: number) => dot < 0 ? power < 0 || i < power : i < dot, after = slots.filter((i) => dot >= 0 && i > dot && (power < 0 || i < power));
  let scaled = Math.abs(n) * 100 ** share;
  // Commas after the last figure divide by a thousand each; one between figures groups them.
  for (let i = to + 1; toks[i] === ","; i++) scaled /= 1000;
  const grouped = toks.some((t, i) => t === "," && i > from && i < to && before(i)), least = slots.filter((i) => before(i) && toks[i] === "0").length, must = after.filter((i) => toks[i] === "0").length;
  let digits: string, tail = "";
  if (power >= 0) {
    const [head = "", exp = "0"] = scaled.toExponential(Math.min(20, after.length)).split("e");
    digits = head;
    tail = `E${Number(exp) < 0 ? "-" : toks[power] === "E+" ? "+" : ""}${String(Math.abs(Number(exp))).padStart(slots.filter((i) => i > power).length, "0")}`;
  } else {
    // Moved by writing the power, not by multiplying: 1.005 is then rounded up to 1.01 as a person expects.
    const places = Math.min(20, after.length), moved = Number(`${scaled}e${places}`);
    digits = scaled >= 1e21 ? String(scaled) : (Number.isFinite(moved) && moved < 1e15 ? Math.round(moved) / 10 ** places : scaled).toFixed(places);
  }
  let [whole = "0", part = ""] = digits.split(".");
  while (part.length > must && part.endsWith("0")) part = part.slice(0, -1);
  whole = whole === "0" && !least ? "" : whole.padStart(least, "0");
  const number = `${grouped ? thousands(whole) : whole}${part || (dot >= 0 && must) ? `.${part}` : ""}${tail}`;
  // Words between the figures (a phone number, 000-00-0000) take their places from the right.
  const between = pieces.slice(from, to + 1);
  if (dot < 0 && power < 0 && between.some((p) => "lit" in p && p.lit.trim())) {
    const figures = [...whole];
    let out = "";
    for (let i = to; i >= from; i--) { const p = pieces[i]; if (!p) continue; if ("lit" in p) out = p.lit + out; else if (/[0#?]/.test(p.tok)) out = (figures.pop() ?? "") + out; }
    return pieces.slice(0, from).map((p) => "lit" in p ? p.lit : "").join("") + figures.join("") + out + pieces.slice(to + 1).map((p) => "lit" in p ? p.lit : p.tok === "%" ? "%" : "").join("");
  }
  const around = (part: Piece[]) => part.map((p) => "lit" in p ? p.lit : p.tok === "%" ? "%" : "").join("");
  return around(pieces.slice(0, from)) + number + around(pieces.slice(to + 1));
}

/** A number as its cell shows it. */
export function writeCell(n: number, code: string, from1904 = false, locale = "en-GB"): string {
  if (code === "date" || code === "date time") {
    const day = dayOf(n, from1904);
    // The person's own way to write a date, which this browser knows.
    return day ? new Intl.DateTimeFormat(undefined, { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", ...(code === "date time" ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(day) : plain(n);
  }
  const sections = sectionsOf(code), test = /\[(<=|>=|<>|<|>|=)(-?[\d.]+)\]/;
  let pick = sections.length > 1 && n < 0 ? 1 : sections.length > 2 && n === 0 ? 2 : 0, bare = pick === 1;
  if (sections.slice(0, 2).some((s) => test.test(s))) {
    const found = sections.findIndex((s) => { const m = test.exec(s); if (!m) return true; const x = Number(m[2]); return { "<": n < x, ">": n > x, "<=": n <= x, ">=": n >= x, "=": n === x, "<>": n !== x }[m[1] ?? ""] ?? false; });
    pick = Math.max(0, found); bare = false;
  }
  const pieces = split(sections[pick] ?? "");
  if (pieces.some((p) => "tok" in p && DATE.test(p.tok))) return (writeDate(pieces, n, from1904, locale) ?? plain(n)).trim();
  const out = writeNumber(pieces, bare ? Math.abs(n) : n).trim(), signed = !bare && n < 0 && /[1-9]/.test(out) && !out.startsWith("-");
  return signed ? `-${out}` : out;
}
