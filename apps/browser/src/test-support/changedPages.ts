// Sample pages for finding a part again (core/pagePart.ts), and the ways a site changes under a person: other values, new rows, a
// banner, new class names, extra boxes, sections in another order, a table drawn with boxes. `{{before|after}}` is a value that
// changes. `pick` names the parts a person might point at; what a part says after a change is the measure of whether it was found.
export interface Node { tag: string; at: Record<string, string>; kids: (Node | string)[]; pick?: string }
export type Html = Node | string;

/** `el("table.orders#main", …)`; `@name` marks a part that may be picked. */
export function el(spec: string, ...kids: (Html | Html[] | Record<string, string>)[]): Node {
  const [, tag = "div", rest = ""] = /^([a-z][a-z0-9-]*)(.*)$/.exec(spec) ?? [], at: Record<string, string> = {}, inner: Html[] = [];
  const classes = [...rest.matchAll(/\.([\w-]+)/g)].map((m) => m[1]), id = /#([\w-]+)/.exec(rest)?.[1], pick = /@([\w-]+)/.exec(rest)?.[1];
  if (classes.length) at.class = classes.join(" ");
  if (id) at.id = id;
  for (const k of kids) { if (Array.isArray(k)) inner.push(...k); else if (typeof k === "string" || "tag" in k) inner.push(k as Html); else Object.assign(at, k); }
  return { tag, at, kids: inner, ...(pick ? { pick } : {}) };
}
const clone = (n: Node): Node => ({ ...n, at: { ...n.at }, kids: n.kids.map((k) => (typeof k === "string" ? k : clone(k))) });
const kidsOf = (n: Node): Node[] => n.kids.filter((k): k is Node => typeof k !== "string");
const each = (n: Node, f: (n: Node, up: Node | null) => void, up: Node | null = null): void => { f(n, up); for (const k of [...kidsOf(n)]) each(k, f, n); };
const when = (s: string, after: boolean): string => s.replace(/\{\{([^|}]*)\|([^}]*)\}\}/g, (_, a: string, b: string) => (after ? b : a));

const VOID = new Set(["img", "br", "hr", "input"]);
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
export function htmlOf(n: Html, after = false): string {
  if (typeof n === "string") return esc(when(n, after));
  const at = Object.entries(n.at).map(([k, v]) => ` ${k}="${esc(when(v, after))}"`).join("");
  return VOID.has(n.tag) ? `<${n.tag}${at}>` : `<${n.tag}${at}>${n.kids.map((k) => htmlOf(k, after)).join("")}</${n.tag}>`;
}
export const page = (body: Node, after = false): string => `<!doctype html><html><head><title>Page</title></head>${htmlOf(body, after)}</html>`;
/** What a part says, spaces aside. */
export const says = (n: Html, after: boolean): string => (typeof n === "string" ? when(n, after) : n.kids.map((k) => says(k, after)).join("")).replace(/\s+/g, "");
/** The page with one part marked by a role of its own: read again, its place is the part's place in the page itself. */
export const marked = (body: Node, pick: string): Node => { const b = clone(body); each(b, (n) => { if (n.pick === pick) n.at.role = "picked"; }); return b; };
export const partsOf = (n: Node): Map<string, Node> => { const out = new Map<string, Node>(); each(n, (k) => { if (k.pick) out.set(k.pick, k); }); return out; };

// ------------------------------------------------------------------ how a site changes

const isRow = (n: Node): boolean => /^(?:tr|li|article)$/.test(n.tag) || n.at["data-row"] === "";
/** The lists and tables of a page with the rows in them. */
const lists = (body: Node): { box: Node; rows: Node[] }[] => { const out: { box: Node; rows: Node[] }[] = []; each(body, (n) => { const rows = kidsOf(n).filter((k) => isRow(k) && !kidsOf(k).every((c) => c.tag === "th")); if (rows.length >= 2) out.push({ box: n, rows }); }); return out; };
const main = (body: Node): Node => { let m = body; each(body, (n) => { if (n.tag === "main") m = n; }); return m; };
const strangers = ["Zephyr", "Quillon", "Marrow", "Osprey"];

/** A new entry at the top of each list, made like the one below it but about something else. */
export const newRows = (b: Node): void => lists(b).forEach(({ box, rows }, i) => {
  const model = clone(rows[0] as Node);
  let n = 0;
  each(model, (k) => {
    delete k.pick;
    if (k.at.href) k.at.href = `/new/${strangers[i % 4]?.toLowerCase()}-${90 + i}`;
    k.kids = k.kids.map((t) => (typeof t !== "string" || !/[a-z\d]/i.test(when(t, false)) ? t : /\d{4}/.test(when(t, false)) ? when(t, false).replace(/\d/g, "9") : n++ ? t : /:\s/.test(t) ? `Extra: ${strangers[i % 4]}` : `${strangers[i % 4]} ${strangers[(i + 1) % 4]}`));
  });
  box.kids.splice(box.kids.indexOf(rows[0] as Node), 0, model);
});
export const reverseRows = (b: Node): void => lists(b).forEach(({ box, rows }) => { const at = rows.map((r) => box.kids.indexOf(r)); [...rows].reverse().forEach((r, i) => { box.kids[at[i] as number] = r; }); });
export const newClasses = (b: Node): void => { const seen = new Map<string, string>(); each(b, (n) => { if (n.at.class) n.at.class = n.at.class.split(" ").map((c) => { const had = seen.get(c) ?? `css-${(seen.size * 7919 + 40_503).toString(36)}q${seen.size}`; seen.set(c, had); return had; }).join(" "); }); };
export const extraBoxes = (b: Node): void => { const m = main(b); m.kids = m.kids.map((k) => (typeof k === "string" ? k : el("div.wrap", el("div.inner", k)))); };
export const banner = (b: Node): void => { main(b).kids.unshift(el("section.promo", el("h2", "Winter sale"), el("p", "Everything for the garden at half price until Sunday."), el("ul", el("li", "Spades"), el("li", "Seeds")))); b.kids.unshift(el("div.notice", el("p", "We use cookies to make this site work."), el("button", "OK"))); };
export const otherOrder = (b: Node): void => { main(b).kids.reverse(); };
export const noMarks = (b: Node): void => each(b, (n) => { for (const k of Object.keys(n.at)) if (k === "id" || k.startsWith("data-t") || k === "itemprop") delete n.at[k]; });
/** Tables and lists drawn with plain boxes, as a new design often does. */
export const boxesForTables = (b: Node): void => each(b, (n) => {
  const role: Record<string, string> = { table: "table", tr: "row", th: "columnheader", td: "cell" };
  if (role[n.tag]) { n.at.role = role[n.tag] as string; n.tag = "div"; } else if (n.tag === "thead" || n.tag === "tbody") n.tag = "div"; else if (n.tag === "ul") n.tag = "div"; else if (n.tag === "li") { n.tag = "div"; n.at["data-row"] = ""; }
});
/** Everything at once, but for the words that name things. */
export const redesign = (b: Node): void => { newClasses(b); noMarks(b); banner(b); otherOrder(b); extraBoxes(b); newRows(b); };

export const CHANGES: Record<string, (b: Node) => void> = {
  "only other values": () => {}, "new rows on top": newRows, "rows in another order": reverseRows, "a banner and a cookie bar": banner, "extra boxes": extraBoxes,
  "other class names": newClasses, "sections in another order": otherOrder, "no ids or marks": noMarks, "boxes for tables and lists": boxesForTables, "a redesign": redesign,
};
export const changed = (body: Node, change: (b: Node) => void): Node => { const b = clone(body); change(b); return b; };
/** The page without the part, or without the row it stands in. */
export function without(body: Node, name: string, row: boolean): Node | null {
  const b = clone(body), chain: Node[] = [];
  let target: Node[] | null = null;
  const walk = (n: Node) => { chain.push(n); if (n.pick === name) target = [...chain]; for (const k of kidsOf(n)) if (!target) walk(k); chain.pop(); };
  walk(b);
  const found = target as Node[] | null;
  if (!found) return null;
  let at = found.length - 1;
  if (row) { while (at > 0 && !isRow(found[at] as Node)) at--; if (at <= 0) return null; }
  const up = found[at - 1] as Node;
  up.kids = up.kids.filter((k) => k !== found[at]);
  return b;
}

// ------------------------------------------------------------------ the pages

const words = (about: string) => ["first", "second", "third"].map((n) => el("p", `The ${n} thing to know about ${about} is written here in a sentence of its own.`));
const nav = el("nav", el("ul", el("li", el("a", { href: "/" }, "Home")), el("li", el("a", { href: "/help" }, "Help")), el("li", el("a", { href: "/account" }, "Account"))));

const order = (id: string, name: string, was: string, will: string, eta: string, row = "", cell = "") => el(`tr.order-row${row}`, el("td", el("a", { href: `/orders/${id}` }, `Order ${id}`)), el("td", name), el(`td.state${cell}`, `{{${was}|${will}}}`), el("td", `{{${eta}|Fri 8 Jan}}`));
const orders = el("body", nav, el("main", el("h1", "Your account"), el("section.orders", el("h2", "Orders ({{3|4}})"),
  el("table.order-table@table", el("thead", el("tr", el("th", "Order"), el("th", "Item"), el("th", "Status"), el("th", "Arrives"))), el("tbody", order("48213", "Oak desk", "In transit", "Delivered", "Mon 4 Jan"), order("48377", "Reading lamp", "Packed", "In transit", "Tue 5 Jan", "@row", "@status"), order("48391", "Wool rug", "Packed", "Packed", "Wed 6 Jan")))),
  el("section.returns", el("h2", "Returns"), el("table.order-table@returns", el("thead", el("tr", el("th", "Return"), el("th", "Item"), el("th", "Refund"))), el("tbody", el("tr", el("td", "R-771"), el("td", "Kettle"), el("td", "{{Waiting|Paid}}")), el("tr", el("td", "R-802"), el("td", "Vase"), el("td", "Paid"))))), ...words("returns")));

const parcel = el("body", nav, el("main", el("h1", "Track a parcel"), el("div.tracker@panel", el("h2", "Your parcel"), el("p.status-line@line", "Status: ", el("b@value", "{{In transit|Out for delivery}}")), el("dl", el("dt", "From"), el("dd", "Reno"), el("dt", "Expected"), el("dd@expected", "{{Thursday 7 January|Friday 8 January}}"), el("dt", "Weight"), el("dd", "2.4 kg"))),
  el("div.history", el("h2", "What happened"), el("ol@history", el("li", "Left the depot in Reno"), el("li", "Handed to the carrier"))), ...words("parcels")));

const shop = el("body", nav, el("main", el("div.product#product", el("h1", "Trail shoe, blue"), el("span.price@price", { itemprop: "price" }, "{{€89.00|€74.50}}"), el("p.stock@stock", { "data-testid": "stock" }, "{{Out of stock|In stock}}"), el("p.ship", "Ships in two days"), el("button", "Add to basket")),
  el("section.also", el("h2", "You may also like"), el("ul.cards@also", ["Road shoe", "Trail sock", "Rain jacket"].map((n, i) => el("li.card", el("h3", n), el("span.price", `€${40 + i * 15}.00`), el("p.stock", "In stock"))))), ...words("shoes")));

const flight = (no: string, to: string, at: string, gate: string, was: string, will: string, row = "", cell = "") => el(`div.flight${row}`, { "data-row": "" }, el("span.no", no), el("span.to", to), el("span.at", at), el("span.gate", `{{${gate}|C4}}`), el(`span.now${cell}`, `{{${was}|${will}}}`));
const airport = el("body", el("main", el("h1", "Departures"), el("div.board@board", flight("MX 2041", "Lisbon", "14:20", "B2", "On time", "Delayed"), flight("KL 1180", "Oslo", "14:35", "B7", "On time", "Boarding", "@flight", "@gone-time"), flight("AF 0077", "Lyon", "14:50", "A1", "On time", "On time"), flight("LH 5512", "Graz", "15:05", "A9", "On time", "Cancelled")), ...words("your flight")));

const status = el("body", el("main", el("h1", "System status"), el("p.overall@overall", "{{All systems are working|Some systems have a problem}}"), el("ul.services@services", ["Sign-in", "Payments", "Search", "Email"].map((n, i) => el(`li.service${i === 1 ? "@payments" : ""}`, el("span.name", n), el(`span.state${i === 1 ? "@payments-state" : ""}`, i === 1 ? "{{Working|Down}}" : "Working")))),
  el("section.past", el("h2", "Past incidents"), el("div.day", el("h3", "20 December"), el("p", "Search was slow for ten minutes.")), el("div.day", el("h3", "12 December"), el("p", "Email was late for some people."))), ...words("this page")));

const news = el("body", nav, el("main", el("h1", "Council news"), el("section.latest@latest", el("h2", "Latest decisions"), el("ul", el("li", el("a", { href: "/news/bridge-repairs" }, "Bridge repairs approved")), el("li", el("a", { href: "/news/library-hours" }, "Library opens on Sundays")), el("li", el("a", { href: "/news/bus-lines" }, "Two new bus lines from March")))),
  el("section.notices@notices", el("h2", "Road notices"), el("ul", el("li", "Mill Street is closed until {{Friday|Monday}}"), el("li", "Works on the ring road at night"))), el("aside", el("h2", "Weather"), el("p@weather", "{{Rain, 6 degrees|Sun, 11 degrees}}"))), el("footer", el("p", "Printed by the council")));

const boxes = el("body", el("main", el("h1", "Support dashboard"), el("div.stats@stats", ["Open", "Waiting", "Solved"].map((n, i) => el(`div.stat${i === 1 ? "@waiting" : ""}`, el(`b.n${i === 1 ? "@waiting-n" : ""}`, `{{${12 + i}|${30 + i}}}`), el("span.l", n)))), el("div.panel", el("h2", "Longest waits"), el("table@waits", el("tr", el("th", "Ada"), el("td", "{{2 hours|3 hours}}")), el("tr", el("th", "Bo"), el("td@bo", "{{1 hour|2 hours}}")), el("tr", el("th", "Cy"), el("td", "{{5 minutes|1 hour}}")))), ...words("support")));

const league = el("body", el("main", el("h1", "Hill League"), el("table.standings@standings", el("caption", "Standings"), el("tr", el("th", "Team"), el("th", "Played"), el("th", "Points")), ["Harbour", "Rovers", "Castle", "United"].map((n, i) => el(`tr${i === 2 ? "@castle" : ""}`, el("td", el("a", { href: `/team/${n.toLowerCase()}` }, n)), el("td", `{{${10 + i}|${11 + i}}}`), el(`td${i === 2 ? "@castle-points" : ""}`, `{{${30 - i}|${33 - i}}}`)))),
  el("section", el("h2", "Next matches"), el("ul@matches", el("li", "Harbour play Rovers"), el("li", "Castle play United"))), ...words("the league")));

export const PAGES: Record<string, Node> = { orders, parcel, shop, airport, status, news, boxes, league };
