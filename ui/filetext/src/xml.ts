// XML without a browser, for the workers of Mini's apps, which have no `DOMParser`: just enough of an element for office.ts to
// walk (names without their prefix, attributes, children, text). The file is somebody else's: no document types or entities of its
// own (office.ts refuses those first), no deeper than a real file is, and no more elements than a worker has room for.

export interface XmlAttr { name: string; value: string }
const NO_ATTRS: readonly XmlAttr[] = [], NO_KIDS: readonly XmlElement[] = [];

export class XmlElement {
  attributes: readonly XmlAttr[] = NO_ATTRS;
  children: readonly XmlElement[] = NO_KIDS;
  /** Its own words, and those between its children. */
  private parts: (string | XmlElement)[] | undefined;
  constructor(readonly name: string) {}
  get localName(): string { return this.name.slice(this.name.indexOf(":") + 1); }
  get textContent(): string { return this.parts?.map((p) => (typeof p === "string" ? p : p.textContent)).join("") ?? ""; }
  add(part: string | XmlElement): void {
    if (typeof part !== "string") { if (this.children === NO_KIDS) this.children = [part]; else (this.children as XmlElement[]).push(part); }
    if (this.parts) this.parts.push(part); else this.parts = [part];
  }
}

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string): string => (s.includes("&") ? s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w{2,8});/g, (all, name: string) => {
  const code = name[0] === "#" ? Number(name[1] === "x" ? `0x${name.slice(2)}` : name.slice(1)) : 0;
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : NAMED[name] ?? all;
}) : s);

const DEEP = 200;
const NAME_END = /[\s/>]/;

/**
 * The root element, or null when it is not XML. `most`: the elements there is room for. Past that the rest is left out and
 * `cut` is told: the start of a long table or text is worth more than nothing.
 */
export function xmlRoot(text: string, most: number, cut: () => void): XmlElement | null {
  const open: XmlElement[] = [];
  let root: XmlElement | null = null, at = 0, count = 0;
  const words = (s: string) => { const top = open[open.length - 1]; if (top && s) top.add(plain(s)); };
  while (at < text.length) {
    const lt = text.indexOf("<", at);
    if (lt < 0) break;
    if (lt > at && open.length) words(text.slice(at, lt));
    const next = text[lt + 1];
    if (next === "?") { const end = text.indexOf("?>", lt); if (end < 0) return null; at = end + 2; continue; }
    if (next === "!") {
      if (text.startsWith("<!--", lt)) { const end = text.indexOf("-->", lt + 4); if (end < 0) return null; at = end + 3; continue; }
      if (!text.startsWith("<![CDATA[", lt)) return null;
      const end = text.indexOf("]]>", lt);
      if (end < 0) return null;
      const top = open[open.length - 1];
      top?.add(text.slice(lt + 9, end));
      at = end + 3;
      continue;
    }
    if (next === "/") {
      const end = text.indexOf(">", lt), top = open.pop();
      if (end < 0 || !top || text.slice(lt + 2, end).trimEnd() !== top.name) return null;
      at = end + 1;
      if (!open.length) return root;
      continue;
    }
    // A ">" can stand inside a value, so the tag is read to its real end.
    let p = lt + 1;
    while (p < text.length && !NAME_END.test(text[p] ?? "")) p++;
    const el = new XmlElement(text.slice(lt + 1, p));
    if (!el.name || (!open.length && root)) return null;
    let attrs: XmlAttr[] | undefined, closed = false;
    for (;;) {
      while (/\s/.test(text[p] ?? "")) p++;
      const c = text[p];
      if (c === undefined) return null;
      if (c === ">") { p++; break; }
      if (c === "/") { if (text[p + 1] !== ">") return null; closed = true; p += 2; break; }
      const eq = text.indexOf("=", p);
      if (eq < 0 || eq - p > 400) return null;
      let q = eq + 1;
      while (/\s/.test(text[q] ?? "")) q++;
      const mark = text[q], end = mark === '"' || mark === "'" ? text.indexOf(mark, q + 1) : -1;
      if (end < 0) return null;
      if (!attrs) attrs = [];
      attrs.push({ name: text.slice(p, eq).trim(), value: plain(text.slice(q + 1, end)) });
      p = end + 1;
    }
    if (attrs) el.attributes = attrs;
    if (++count > most) { cut(); return root; }
    const top = open[open.length - 1];
    if (top) top.add(el); else root = el;
    if (!closed) { if (open.length >= DEEP) return null; open.push(el); } else if (!open.length) return root;
    at = p;
  }
  return null;
}
