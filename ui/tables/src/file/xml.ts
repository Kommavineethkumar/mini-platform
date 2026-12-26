// Reading and patching the XML inside a workbook as text. Small parts only: a sheet's own rows are read in rows.ts.

export type Attrs = Readonly<Record<string, string>>;
export interface Tag { attrs: Attrs; /** Where the tag starts, where its opening ends, and where the whole element ends. */ from: number; open: number; to: number; empty: boolean }

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Entities back to characters. Nothing else can hide in the text, as parts that declare their own entities are refused. */
export function plain(s: string): string {
  if (s.includes("<![CDATA[")) s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t: string) => t.replace(/&/g, "&amp;"));
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,4});/gi, (all, e: string) => {
    if (e[0] !== "#") return NAMED[e] ?? all;
    const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}
/** A cell's text: entities, and Excel's own "_x000D_" for characters XML cannot carry. Line breaks are read as one character. */
export function cellText(s: string): string {
  let t = plain(s);
  if (t.includes("_x")) t = t.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
  return t.includes("\r") ? t.replace(/\r\n?/g, "\n") : t;
}
export const escapeAttr = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The other way round. A person who types "_x0041_" means those seven characters, so its first one is written out. */
export function escapeCell(s: string): string {
  let out = "";
  const t = s.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  for (const ch of t) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 32 && c !== 9 && c !== 10) out += `_x${c.toString(16).toUpperCase().padStart(4, "0")}_`;
    else if ((c >= 0xd800 && c <= 0xdfff) || c === 0xfffe || c === 0xffff) out += "\ufffd";
    else out += ch;
  }
  return out;
}

/** The attributes of the tag whose name ends at `i`, by their names without a prefix (r:id is "r:id", as "id" may stand beside it). */
export function attrsAt(s: string, i: number): { attrs: Attrs; end: number; empty: boolean } {
  const attrs = Object.create(null) as Record<string, string>, n = s.length;
  for (;;) {
    while (i < n && s.charCodeAt(i) <= 32) i++;
    const c = s[i];
    if (i >= n) return { attrs, end: n, empty: true };
    if (c === ">") return { attrs, end: i + 1, empty: false };
    if (c === "/") { i++; if (s[i] === ">") return { attrs, end: i + 1, empty: true }; continue; }
    const eq = s.indexOf("=", i);
    if (eq < 0) return { attrs, end: n, empty: true };
    let q = eq + 1;
    while (q < n && s.charCodeAt(q) <= 32) q++;
    const close = s[q] === '"' || s[q] === "'" ? s.indexOf(s[q], q + 1) : -1;
    if (close < 0) return { attrs, end: n, empty: true };
    attrs[s.slice(i, eq).trim()] = plain(s.slice(q + 1, close));
    i = close + 1;
  }
}

/** Every element of this name, whatever its prefix, in order. Elements of the same name inside one another are not looked for. */
export function tags(s: string, name: string): Tag[] {
  const out: Tag[] = [], open = new RegExp(`<([A-Za-z_][\\w.-]*:)?${name}(?=[\\s/>])`, "g"), close = new RegExp(`</(?:[A-Za-z_][\\w.-]*:)?${name}\\s*>`, "g");
  // Where the next closing tag is, kept so that a file full of tags that never close is still read once.
  let ends = -1;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    const { attrs, end, empty } = attrsAt(s, m.index + m[0].length);
    let to = end;
    if (!empty) {
      if (ends < end) { close.lastIndex = end; ends = close.exec(s) ? close.lastIndex : s.length; }
      to = ends;
    }
    out.push({ attrs, from: m.index, open: end, to, empty });
    open.lastIndex = end;
  }
  return out;
}
export const inside = (s: string, t: Tag): string => (t.empty ? "" : s.slice(t.open, Math.max(t.open, s.lastIndexOf("</", t.to - 1))));

/** Set one attribute of the tag at `from`, leaving every other character of it. */
export function setAttr(tag: string, name: string, value: string): string {
  const m = new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`).exec(tag);
  if (m) return `${tag.slice(0, m.index)}${m[1]}"${escapeAttr(value)}"${tag.slice(m.index + m[0].length)}`;
  const end = /\s*\/?>$/.exec(tag);
  const at = end ? end.index : tag.length;
  return `${tag.slice(0, at)} ${name}="${escapeAttr(value)}"${tag.slice(at)}`;
}

/** "BC" to 54, counted from 0. */
export function colOf(letters: string): number { let n = 0; for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) & 31); return n - 1; }
export function lettersOf(col: number): string { let s = ""; for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }

/** "$B$2:D9" as rows from 1 and columns from 0. */
export interface Range { r1: number; c1: number; r2: number; c2: number }
export function rangeOf(ref: string | undefined): Range | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(ref ?? "");
  if (!m) return null;
  const c1 = colOf(m[1].toUpperCase()), r1 = Number(m[2]);
  return { r1, c1, r2: m[4] ? Number(m[4]) : r1, c2: m[3] ? colOf(m[3].toUpperCase()) : c1 };
}
export const refOf = (r: Range): string => (r.r1 === r.r2 && r.c1 === r.c2 ? `${lettersOf(r.c1)}${r.r1}` : `${lettersOf(r.c1)}${r.r1}:${lettersOf(r.c2)}${r.r2}`);

/** Every element of this name put through `make`: what comes back stands in its place. The rest stays as it is. */
export function eachTag(s: string, name: string, make: (tag: Tag, whole: string) => string): string {
  let out = "", at = 0;
  for (const t of tags(s, name)) { out += s.slice(at, t.from) + make(t, s.slice(t.from, t.to)); at = t.to; }
  return out + s.slice(at);
}
