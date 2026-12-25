// The tables of a page that came as text, for a check with no page open: the same answer as core/pageTablesScript.ts gives of an open
// page, so core/pageTables.ts lays both out alike. There is no style sheet here, so a cell is hidden only where the page itself says so;
// whether what came is what the person saw is asked by watch/table/ref.ts. The page is a stranger's text: read once, up to a size. Pure.
import { isInline, withoutSilent } from "../../../articles/src/core/pageTree";
import { parseXml, type XmlNode } from "../../../articles/src/core/xml";
import { TABLE_LIMITS as L } from "./pageTables";

const DEPTH = 100;
const PLACES = new Set(["table", "grid", "treegrid"]);
const PARTS: Record<string, number> = { thead: 0, tbody: 1, tfoot: 2 };
const SUPER: Record<string, string> = { "0": "\u2070", "1": "\u00b9", "2": "\u00b2", "3": "\u00b3", "4": "\u2074", "5": "\u2075", "6": "\u2076", "7": "\u2077", "8": "\u2078", "9": "\u2079", "+": "\u207a", "-": "\u207b", "\u2212": "\u207b" };
/** Words for a screen reader only. An open page says so by their size, here only their usual names do. */
const ASIDE = /(?:^|\s)(?:sr-only|visually-?hidden|screen-reader(?:-text)?|u-hidden-visually|a11y-hidden)(?=\s|$)/i;

const isEl = (n: XmlNode | string): n is XmlNode => typeof n !== "string";
const role = (n: XmlNode): string => (n.attrs.role ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
const hidden = (n: XmlNode): boolean => "hidden" in n.attrs || /display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)/i.test(n.attrs.style ?? "");
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
const tidy = (s: string): string => s.replace(/ *\n[ \n]*/g, "\n").replace(/ {2,}/g, " ").trim();
const isTable = (n: XmlNode): boolean => n.name === "table" || PLACES.has(role(n));
const span = (n: XmlNode, name: string): number => { const v = Number.parseInt(n.attrs[name] ?? "", 10); return v >= 0 && v <= 65534 ? v : 1; };

/** The words of an element as they would be drawn. A picture speaks only where there are no words. */
function words(root: XmlNode): string {
  const out: string[] = [], alt: string[] = [];
  let size = 0;
  const all = (n: XmlNode): string => n.kids.map((k) => (isEl(k) ? all(k) : k)).join("");
  const go = (el: XmlNode, depth: number): void => {
    for (const k of el.kids) {
      if (size > L.cell * 2 || depth > DEPTH) return;
      if (!isEl(k)) { const t = k.replace(/[ \t\r\n\f]+/g, " "); out.push(t); size += t.length; continue; }
      if (hidden(k) || k.name === "input") continue;
      if (k.name === "br") { out.push("\n"); continue; }
      if (k.name === "img") { if (k.attrs.alt && alt.length < 8) alt.push(flat(k.attrs.alt).slice(0, 200)); continue; }
      if (ASIDE.test(k.attrs.class ?? "")) { if (alt.length < 8) alt.push(flat(all(k)).slice(0, 200)); continue; }
      if (k.name === "details" && !("open" in k.attrs)) { const s = k.kids.find((x): x is XmlNode => isEl(x) && x.name === "summary"); if (s) go(s, depth + 1); continue; }
      if (k.name === "sup") {
        if (k.kids.some((x) => isEl(x) && x.name === "a" && (x.attrs.href ?? "").startsWith("#"))) continue;
        const p = all(k).trim();
        if (/^[+\-\u2212]?[0-9]{1,4}$/.test(p)) { out.push([...p].map((c) => SUPER[c] ?? c).join("")); continue; }
      }
      const gap = k.name === "td" || k.name === "th" ? " " : isInline(k.name) ? "" : "\n";
      out.push(gap); go(k, depth + 1); out.push(gap);
    }
  };
  go(root, 0);
  return (tidy(out.join("")) || tidy(alt.join(" ")) || flat(root.attrs["aria-label"] ?? "")).slice(0, L.cell + 1);
}

interface Found { node: XmlNode; up: XmlNode[]; heads: XmlNode[] }
type CellOut = [string, number, number, 0 | 1, number];
interface RowOut { s: number; h: 0 | 1; c: CellOut[]; i: number }

/** Everything in a table that is not in a table inside it. */
function own(t: XmlNode, visit: (n: XmlNode, up: XmlNode) => boolean): void {
  const go = (n: XmlNode, depth: number): void => { if (depth < DEPTH) for (const k of n.kids) if (isEl(k) && !hidden(k) && visit(k, n) && !isTable(k)) go(k, depth + 1); };
  go(t, 0);
}
/** Asked once of each table: a page of thousands inside each other would have the outer ones looked through again for every one. */
const once = (ask: (t: XmlNode) => boolean): ((t: XmlNode) => boolean) => { const known = new WeakMap<XmlNode, boolean>(); return (t) => { let is = known.get(t); if (is === undefined) { is = ask(t); known.set(t, is); } return is; }; };
const headed = once((t): boolean => { let yes = false; own(t, (n) => { if (n.name === "th" || n.name === "thead" || n.name === "caption") yes = true; return !yes; }); return yes; });
/** A table that only places things on the page. */
const layout = once((t) => {
  const r = role(t);
  if (r === "presentation" || r === "none" || t.attrs.datatable === "0") return true;
  if (PLACES.has(r) || headed(t)) return false;
  const holds = (n: XmlNode, depth: number): boolean => depth < DEPTH && n.kids.some((k) => isEl(k) && (/^(?:table|h1|h2|nav|article|main|footer)$/.test(k.name) || holds(k, depth + 1)));
  return holds(t, 0);
});

function take(t: XmlNode, left: number): { rows: RowOut[]; gone: number[]; cut: boolean; clipped: boolean; total: number; used: number } {
  const native = t.name === "table", rows: RowOut[] = [], sections: XmlNode[] = [], gone: number[] = [], by = new Map<number, RowOut>();
  const list: { row: XmlNode; up: XmlNode; part: number }[] = [];
  let used = 0, cut = false, clipped = false, cols = 0, places = !native;
  own(t, (n, up) => {
    if (n.name === "col" && native) { for (let w = span(n, "span") || 1; w > 0 && cols < L.cols; w--) { if (/visibility\s*:\s*collapse/i.test(n.attrs.style ?? "")) gone.push(cols); cols++; } return false; }
    if (native ? n.name === "tr" : role(n) === "row") { list.push({ row: n, up, part: native ? PARTS[up.name] ?? 1 : 0 }); return false; }
    return n.name !== "caption" && n.name !== "td" && n.name !== "th";
  });
  // The head is drawn first and the foot last, wherever the page writes them.
  if (native) list.sort((a, b) => a.part - b.part);
  for (const { row, up } of list) {
    if (rows.length >= L.rows) { cut = true; break; }
    const c: CellOut[] = [];
    const cell = (n: XmlNode, head: boolean, aria: boolean): void => {
      if (c.length > L.cols) return;
      const text = words(n);
      if (text.length > L.cell) clipped = true;
      c.push([text.slice(0, L.cell), span(n, aria && !("colspan" in n.attrs) ? "aria-colspan" : "colspan"), span(n, aria && !("rowspan" in n.attrs) ? "aria-rowspan" : "rowspan"), head ? 1 : 0, aria ? Number.parseInt(n.attrs["aria-colindex"] ?? "0", 10) || 0 : 0]);
    };
    if (native) { for (const k of row.kids) if (isEl(k) && (k.name === "td" || k.name === "th") && !hidden(k)) cell(k, k.name === "th", false); }
    else own(row, (n) => { const r = role(n); if (/^(?:cell|gridcell|columnheader|rowheader)$/.test(r)) { cell(n, r === "columnheader", true); return false; } return true; });
    if (!c.length) continue;
    const cost = c.reduce((n, x) => n + x[0].length + 20, 20);
    if (used + cost > Math.min(left, L.tableBytes)) { cut = true; break; }
    used += cost;
    const i = native ? 0 : Number.parseInt(row.attrs["aria-rowindex"] ?? "0", 10) || 0, had = i ? by.get(i) : undefined;
    if (!i) places = false;
    if (had) { had.c.push(...c); continue; }
    let s = sections.indexOf(up);
    if (s < 0) s = sections.push(up) - 1;
    const one: RowOut = { s, h: native && up.name === "thead" ? 1 : 0, c, i };
    if (i) by.set(i, one);
    rows.push(one);
  }
  if (places) rows.sort((a, b) => a.i - b.i);
  const total = Number.parseInt(t.attrs["aria-rowcount"] ?? "0", 10) || 0;
  return { rows, gone, cut, clipped, total: total > rows.length ? total : 0, used };
}

const SIDE = new Set(["nav", "aside", "footer"]);
function named({ node: t, up, heads }: Found, ids: Map<string, XmlNode>, beside: Map<XmlNode, XmlNode>): { name: string; own: 0 | 1 } {
  const line = (n: XmlNode | undefined): string => (n ? words(n).replace(/\n/g, " ").slice(0, 200) : "");
  const caption = t.name === "table" ? t.kids.find((k): k is XmlNode => isEl(k) && k.name === "caption") : undefined;
  const fig = [...up].reverse().find((n) => n.name === "figure");
  const said = line(caption) || flat(t.attrs["aria-label"] ?? "") || (t.attrs["aria-labelledby"] ?? "").split(/\s+/).slice(0, 3).map((id) => line(ids.get(id))).filter(Boolean).join(" ")
    || line(fig?.kids.find((k): k is XmlNode => isEl(k) && k.name === "figcaption"));
  if (said) return { name: said.slice(0, 200), own: 1 };
  for (const h of heads.slice(-12).reverse()) {
    const side = beside.get(h);
    if (side && !up.includes(side)) continue;
    const s = line(h);
    if (s) return { name: s, own: 0 };
  }
  return { name: "", own: 0 };
}

/** What `pageTablesScript` answers of an open page, for `readTables`. */
export function tablesOfHtml(html: string, url: string): unknown {
  const found: Found[] = [], heads: XmlNode[] = [], ids = new Map<string, XmlNode>(), beside = new Map<XmlNode, XmlNode>();
  let seen = 0;
  const walk = (n: XmlNode, up: XmlNode[], side: XmlNode | null): void => {
    for (const k of n.kids) {
      if (!isEl(k) || hidden(k) || k.name === "head") continue;
      if (++seen > L.elements || up.length > DEPTH) return;
      if (k.attrs.id && !ids.has(k.attrs.id)) ids.set(k.attrs.id, k);
      const now = SIDE.has(k.name) || /^(?:navigation|complementary)$/.test(role(k)) ? k : side;
      if (/^h[1-6]$/.test(k.name) || role(k) === "heading") { heads.push(k); if (now) beside.set(k, now); continue; }
      if (isTable(k)) found.push({ node: k, up: [...up, n], heads: heads.slice(-12) });
      walk(k, [...up, n], now);
    }
  };
  walk(parseXml(withoutSilent(html), { html: true, nodes: L.elements, depth: DEPTH }), [], null);
  const out: unknown[] = [];
  let left: number = L.bytes, more = 0;
  for (const f of found) {
    const t = f.node, native = t.name === "table";
    if (native && layout(t)) continue;
    // Inside a table of facts, an inner table is part of its cell; it is listed as well only when it has a header of its own.
    if (native && !headed(t)) { const outer = [...f.up].reverse().find((n) => n.name === "table"); if (outer && !layout(outer)) continue; }
    if (out.length >= L.tables || left < 2000) { more++; continue; }
    const { used, ...got } = take(t, left);
    left -= used;
    if (got.rows.length >= 2) out.push({ ...got, ...named(f, ids, beside), seen: 0 });
  }
  return { url, tables: out, more, late: false };
}
