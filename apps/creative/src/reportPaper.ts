// A session's report as a document: its web page, shown in the preview, saved as a file of its own and put on paper by the print window.
// It stands apart from the app, so it carries its own colours: none of Mini's tokens reach a saved file. Pure.
//
// Everything in it that a person typed goes through `esc`. A saved page has no script, asks for nothing over the network (its own
// policy says so to the browser), and a link in it is an http or https address that linkAddress() let through.
import { wordParts } from "./CardWords";
import type { Cover } from "./detailItems";
import { labelText, type Report, type ReportCard, type ReportChoices, type ReportColour, type ReportPart } from "./report";

export const esc = (text: string): string => text.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
const PICTURE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;

/** A person's words, with the addresses in them as links and their line breaks kept. */
const words = (text: string): string => wordParts(text).map((p) => (p.url === undefined ? esc(p.text) : anchor(p.url, p.text))).join("").replace(/\r?\n/g, "<br>");
const anchor = (url: string, text: string): string => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
const votes = (n: number): string => `${n} ${n === 1 ? "vote" : "votes"}`;
const meta = (bits: readonly (string | undefined | false)[]): string => { const said = bits.filter(Boolean); return said.length ? `<p class="meta">${said.join('<span class="dot"> · </span>')}</p>` : ""; };

/** A card's notes and its checklist, under its words. */
const under = (c: Pick<ReportCard, "notes" | "steps">): string => `${c.notes ? `<p class="notes" dir="auto">${words(c.notes)}</p>` : ""}${
  c.steps?.length ? `<ul class="steps" aria-label="Checklist">${c.steps.map((s) => `<li${s.done ? ' class="done"' : ""}><span class="box" role="img" aria-label="${s.done ? "Done" : "To do"}"></span><span dir="auto">${words(s.text)}</span></li>`).join("")}</ul>` : ""}`;

function card(c: ReportCard, r: Report, o: ReportChoices, lane = false, again?: ReadonlySet<string>): string {
  const p = o.pictures && c.picture && !again?.has(c.id) && PICTURE.test(c.picture.src) ? c.picture : null;
  const chip = c.label ? `<span class="chip" data-label="${c.label}">${labelText(c.label)}</span>` : "";
  return `<li class="card${p ? " pictured" : ""}"${c.cover ? ` data-cover="${c.cover}"` : ""}>${p ? `<img src="${p.src}" width="${p.w}" height="${p.h}" alt="">` : ""}<div class="in">${chip}<p class="words" dir="auto">${words(c.text)}</p>${
    c.link ? `<p class="link">${anchor(c.link.url, c.link.words)}</p>` : ""}${c.file ? `<p class="file">${esc(c.file)}</p>` : ""}${under(c)}${
    c.answers.length ? `<ul class="answers">${c.answers.map((a) => `<li dir="auto">${words(a)}</li>`).join("")}</ul>` : ""}${
    meta([o.writers && c.by && esc(c.by), c.origin && esc(c.origin), lane && esc(c.lane), c.size && `<b>${esc(c.size.text)}</b>`, !r.veiled && c.votes > 0 && `<b>${votes(c.votes)}</b>`])}</div></li>`;
}
const cards = (list: readonly ReportCard[], r: Report, o: ReportChoices, lane = false, again?: ReadonlySet<string>): string => `<ul class="tiles">${list.map((c) => card(c, r, o, lane, again)).join("")}</ul>`;
const sec = (part: ReportPart | "agreed" | "weighed", title: string, inner: string, count = 0): string =>
  `<section class="sec ${part}"><h2>${esc(title)}${count > 0 ? `<span class="count">${count}</span>` : ""}</h2>${inner}</section>`;

/** The board seen from far away, on the cover: a column for each lane, a tile for each card, darker with more votes. */
function boardMap(r: Report): string {
  const most = Math.max(1, ...r.lanes.flatMap((l) => l.cards.map((c) => c.votes)));
  return `<div class="map" aria-hidden="true">${r.lanes.slice(0, 6).map((l) => `<div>${l.cards.slice(0, 7).map((c) => `<i style="--v:${(0.34 + 0.66 * (c.votes / most)).toFixed(2)};--w:${Math.min(3, 1 + Math.floor(c.text.length / 45))}"></i>`).join("")}</div>`).join("")}</div>`;
}

/** The opening as paragraphs; an empty one leaves nothing behind. */
const openingHtml = (opening: string): string => {
  const parts = opening.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts.length ? `<div class="opening">${parts.map((p) => `<p dir="auto">${words(p)}</p>`).join("")}</div>` : "";
};

export function reportHtml(r: Report, opening: string, o: ReportChoices): string {
  const on = (part: ReportPart) => !o.off.includes(part);
  const out: string[] = [];
  if (on("numbers") && r.numbers.length) out.push(`<dl class="numbers">${r.numbers.map((x) => `<div><dt>${esc(x.words)}</dt><dd>${esc(x.value)}</dd></div>`).join("")}</dl>`);
  if (on("decisions")) {
    if (r.decided?.cards.length) out.push(sec("decisions", r.decided.title, cards(r.decided.cards, r, o), r.decided.cards.length));
    if (r.agreed.length) out.push(sec("agreed", "Agreed together", `<ul class="rows">${r.agreed.map((a) => `<li><p class="words" dir="auto">${words(a.text)}</p>${meta([esc(a.who)])}</li>`).join("")}</ul>`, r.agreed.length));
    if (r.weighed.length) {
      const side = (name: string, list: readonly string[]) => (list.length ? `<div><h4>${name}</h4><ul>${list.map((x) => `<li dir="auto">${words(x)}</li>`).join("")}</ul></div>` : "");
      out.push(sec("weighed", "Choices we weighed", `<ul class="rows">${r.weighed.map((w) => `<li><p class="ask" dir="auto">${words(w.question)}</p><p class="words${w.chosen ? "" : " still"}" dir="auto">${w.chosen ? words(w.chosen) : "Still open"}</p>${w.why.length + w.against.length ? `<div class="sides">${side("For", w.why)}${side("Against", w.against)}</div>` : ""}</li>`).join("")}</ul>`));
    }
  }
  if (on("actions") && r.actions.length) {
    out.push(sec("actions", "Actions", `<ul class="todo">${r.actions.map((a) => `<li${a.done ? ' class="done"' : ""}><span class="box" role="img" aria-label="${a.done ? "Done" : "To do"}"></span><div><p class="words" dir="auto">${words(a.text)}</p>${under(a)}</div><p class="who">${[a.owner && `<b>${esc(a.owner)}</b>`, a.due && `by ${esc(a.due)}`, a.size && esc(a.size), a.done ? "Done" : a.state && esc(a.state)].filter(Boolean).join('<span class="dot"> · </span>')}</p></li>`).join("")}</ul>`, r.actions.length));
  }
  if (on("timeline") && r.timeline) {
    const t = r.timeline;
    out.push(sec("timeline", "Timeline", `<div class="ends" aria-hidden="true"><span>${esc(t.from)}</span><span>${esc(t.to)}</span></div><ul class="spans">${t.rows.map((s) => `<li${s.state === "Done" ? ' class="done"' : ""}><p class="words" dir="auto">${words(s.text)}</p><span class="line" aria-hidden="true">${s.bar ? `<i style="margin-left:${(s.bar.at * 100).toFixed(2)}%;width:${(s.bar.long * 100).toFixed(2)}%"></i>` : ""}</span><p class="who">${[`<b>${esc(s.days)}</b>`, esc(s.owner), s.state && esc(s.state)].filter(Boolean).join(", ")}</p></li>`).join("")}</ul>`, t.rows.length));
  }
  if (on("open") && (r.open.length || r.looking)) out.push(sec("open", "Open questions", `${r.open.length ? cards(r.open, r, o, true) : ""}${r.looking ? `<p class="note" dir="auto">${esc(r.looking)}</p>` : ""}`, r.open.length));
  if (on("top") && r.top.length) {
    out.push(sec("top", "Most votes", `<ol class="places">${r.top.map((t) => `<li style="--share:${t.share.toFixed(3)}"><span class="place">${t.place}</span><div><p class="words" dir="auto">${words(t.text)}</p>${meta([esc(t.lane), `<b>${votes(t.votes)}</b>`])}<span class="bar"><i></i></span></div></li>`).join("")}</ol>`));
  }
  if (on("themes") && r.themes.length) out.push(sec("themes", "Themes", `<ul class="chips">${r.themes.map((t) => `<li><b dir="auto">${esc(t.name)}</b><span>${esc(t.words)}</span></li>`).join("")}</ul>`));
  if (on("people") && r.people.length) {
    out.push(sec("people", "Who took part", `<ul class="faces">${r.people.map((p) => `<li><span class="face" aria-hidden="true">${esc(p.initials)}</span><span><b dir="auto">${esc(p.name)}</b>${p.line ? `<small>${esc(p.line)}</small>` : ""}</span></li>`).join("")}</ul>${
      r.unnamed ? `<p class="note">${r.unnamed === 1 ? "1 card was" : `${r.unnamed} cards were`} written without a name.</p>` : ""}`));
  }
  if (on("parked") && r.parked.length) out.push(sec("parked", "Parked for later", cards(r.parked, r, o, true), r.parked.length));
  if (on("cards") && r.lanes.length) {
    // A picture that stands with its card further up is not drawn a second time.
    const again = new Set([...(on("decisions") ? r.decided?.cards ?? [] : []), ...(on("open") ? r.open : [])].map((c) => c.id));
    out.push(sec("cards", "All cards", r.lanes.map((l) => `<div class="lane"><h3><span>${esc(l.title)}</span><span class="count">${l.cards.length}</span>${l.size ? `<span class="lane-size">${esc(l.size)}</span>` : ""}</h3>${cards(l.cards, r, o, false, again)}</div>`).join("")));
  }
  const head = [r.kind, r.day].filter(Boolean).map(esc).join('<span class="dot"> · </span>');
  return `<article class="report" data-look="${o.look}" data-colour="${o.colour}"><div class="sheet"><header class="cover"><div class="name"><p class="kicker">${head}</p><h1 dir="auto">${esc(r.title)}</h1>${r.next ? `<p class="next">${esc(r.next)}</p>` : ""}</div>${boardMap(r)}</header>${openingHtml(opening)}${out.join("")}<footer>${esc(r.title)}<span class="dot"> · </span>${esc(r.day)}${r.veiled ? '<span class="dot"> · </span>The votes were hidden when this was made' : ""}<span class="dot"> · </span>Made in Mini</footer></div></article>`;
}

/** The whole report as one web page: the words, the look and the pictures are all in the file. */
export function reportPage(r: Report, opening: string, o: ReportChoices, lang = "en"): string {
  return `<!doctype html>
<html lang="${/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang) ? lang : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="color-scheme" content="light dark"><title>${esc(r.title)}</title><style>${REPORT_CSS}${FILE_CSS}</style></head>
<body>${reportHtml(r, opening, o)}</body></html>
`;
}

// ------------------------------------------------------------------ colours

/** A colour on white paper: words in it, a cover filled with it, a light wash and an edge. Then the same for a dark screen. */
interface Ink { a: string; deep: string; wash: string; edge: string; night: { a: string; deep: string; wash: string; edge: string } }
export const INK: Record<ReportColour, Ink> = {
  blue: { a: "#1f4fd8", deep: "#1c3fae", wash: "#eef3ff", edge: "#c8d6fb", night: { a: "#a5bdff", deep: "#24408f", wash: "#1a2238", edge: "#33446f" } }, // style-ok: a saved file has none of Mini's tokens
  teal: { a: "#0b6b7a", deep: "#0a5663", wash: "#e8f6f8", edge: "#b5dfe5", night: { a: "#86d6e3", deep: "#0e4c57", wash: "#13262b", edge: "#28505a" } }, // style-ok: a saved file has none of Mini's tokens
  green: { a: "#12714a", deep: "#0e5a3b", wash: "#e9f7f0", edge: "#b9e2cd", night: { a: "#88d8ae", deep: "#15503a", wash: "#14271f", edge: "#2a523f" } }, // style-ok: a saved file has none of Mini's tokens
  orange: { a: "#a8400e", deep: "#97380b", wash: "#fef1ea", edge: "#f5cdb6", night: { a: "#ffb692", deep: "#7c3310", wash: "#2f1e15", edge: "#673c25" } }, // style-ok: a saved file has none of Mini's tokens
  plum: { a: "#86307f", deep: "#6d2467", wash: "#fbf0fa", edge: "#eac8e7", night: { a: "#eca9e6", deep: "#5e255a", wash: "#2b1b2a", edge: "#5a355a" } }, // style-ok: a saved file has none of Mini's tokens
  grey: { a: "#3a4250", deep: "#262c37", wash: "#f3f5f7", edge: "#d3d8df", night: { a: "#ccd3de", deep: "#333b49", wash: "#22262e", edge: "#3f4754" } }, // style-ok: a saved file has none of Mini's tokens
};
/** The covers' colours, dark enough for paper and light enough for a dark screen. */
const COVER_INK: Record<Cover, string> = { orange: "#e8590c", blue: "#3b82f6", green: "#22a052", pink: "#c026d3", amber: "#d08b0b", teal: "#0ea5b7", violet: "#7c5cf0", red: "#e11d48" }; // style-ok: a saved file has none of Mini's tokens
const night = (sel: string): string => `${sel}{--ink:#eceef2;--soft:#a9b0bc;--paper:#16181d;--line:#2d3139;--tile:#1d2026}` // style-ok: a saved file has none of Mini's tokens
  + (Object.entries(INK) as [ReportColour, Ink][]).map(([c, { night: k }]) => `${sel}[data-colour=${c}]{--a:${k.a};--deep:${k.deep};--wash:${k.wash};--edge:${k.edge}}`).join("");

// ------------------------------------------------------------------ the look

const SANS = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const SERIF = "'Iowan Old Style','Palatino Linotype',Palatino,'Book Antiqua','Source Serif 4',Georgia,'Times New Roman',serif";

export const REPORT_CSS = [
  // The sheet: colours, one size everything else follows, and what every look shares.
  `.report{--ink:#191c22;--soft:#5b6370;--paper:#fff;--line:#e2e5ea;--tile:#fff;--r:.8em;--head:${SANS};display:block;container-type:inline-size;background:var(--paper);color:var(--ink);font:400 15.5px/1.5 ${SANS};text-align:start;overflow-wrap:anywhere;print-color-adjust:exact;-webkit-print-color-adjust:exact}`, // style-ok: a saved file has none of Mini's tokens
  (Object.entries(INK) as [ReportColour, Ink][]).map(([c, k]) => `.report[data-colour=${c}]{--a:${k.a};--deep:${k.deep};--wash:${k.wash};--edge:${k.edge}}`).join(""),
  ".report *{box-sizing:border-box;margin:0;padding:0}.report ul,.report ol{list-style:none}.report a{color:var(--a);text-decoration:underline;text-decoration-thickness:.06em;text-underline-offset:.16em}.report b{font-weight:600}", // style-ok: a saved file has none of Mini's tokens
  ".sheet{max-width:52em;margin:0 auto;padding:3em 3.2em 2.4em}.dot{opacity:.55}.meta,.link,.file,.note{color:var(--soft);font-size:.84em;margin-top:.5em}.meta b{color:var(--a)}.words{white-space:normal}", // style-ok: a saved file has none of Mini's tokens
  ".cover{display:flex;align-items:flex-end;justify-content:space-between;gap:2em}.name{min-width:0;flex:1}.kicker{font-size:.86em;font-weight:600;color:var(--a)}.report h1{font:700 2.7em/1.08 var(--head);letter-spacing:-.022em;margin-top:.22em;text-wrap:balance}.next{margin-top:.8em;font-size:.9em}", // style-ok: a saved file has none of Mini's tokens
  ".map{display:flex;gap:.45em;flex:none;align-items:flex-start}.map>div{display:flex;flex-direction:column;gap:.32em}.map i{display:block;width:2.5em;height:calc(.42em + .34em*var(--w));border-radius:.22em;background:var(--a);opacity:var(--v)}", // style-ok: a saved file has none of Mini's tokens
  ".opening{margin-top:1.8em;font-size:1.16em;line-height:1.55;max-width:38em}.opening p+p{margin-top:.8em}", // style-ok: a saved file has none of Mini's tokens
  `.sec{margin-top:2.7em}.report h2{font:700 1.38em/1.25 var(--head);letter-spacing:-.012em;margin-bottom:.75em;display:flex;align-items:baseline;gap:.5em;break-after:avoid;page-break-after:avoid}.count{font:600 .62em/1 ${SANS};color:var(--a);background:var(--wash);border-radius:99em;padding:.3em .62em;letter-spacing:0}.report h3{font:650 1.04em/1.3 var(--head);margin-bottom:.6em;display:flex;align-items:baseline;gap:.5em;break-after:avoid;page-break-after:avoid}.report h3 .count{font-size:.78em}.report h4{font-size:.78em;font-weight:600;color:var(--soft)}`, // style-ok: a saved file has none of Mini's tokens
  // A card's cover, its notes and its checklist.
  ".card[data-cover]{border-top:.3em solid var(--cover)}.notes{margin-top:.5em;font-size:.92em;color:var(--soft)}.steps{margin-top:.55em;font-size:.92em}.steps li{display:grid;grid-template-columns:auto 1fr;gap:.55em;align-items:start;padding:.12em 0;font-weight:400}.steps .box{width:.95em;height:.95em;margin-top:.28em}.steps .done{color:var(--soft)}", // style-ok: a saved file has none of Mini's tokens
  (Object.entries(COVER_INK) as [Cover, string][]).map(([c, k]) => `.card[data-cover=${c}]{--cover:${k}}`).join(""),
  // The numbers, in a row that breaks where it must.
  ".numbers{display:flex;flex-wrap:wrap;gap:.7em;margin-top:2em}.numbers>div{display:flex;flex-direction:column-reverse;flex:1 1 7em;padding:.85em 1em;border-radius:var(--r);background:var(--wash)}.numbers dd{font:700 1.75em/1.1 var(--head);letter-spacing:-.02em;color:var(--a);white-space:nowrap}.numbers dt{font-size:.84em;color:var(--soft);margin-top:.2em}", // style-ok: a saved file has none of Mini's tokens
  // The three cards with the most votes: a place, the words, and a bar beside the first one's votes.
  ".places{display:grid;gap:.7em}.places li{display:grid;grid-template-columns:auto 1fr;gap:1em;align-items:start;padding:1em 1.1em;border:1px solid var(--line);border-radius:var(--r);background:var(--tile);break-inside:avoid;page-break-inside:avoid}.places .words{font-weight:600}.place{display:grid;place-items:center;width:2em;height:2em;border-radius:50%;background:var(--wash);color:var(--a);font-weight:700}.places li:first-child .place{background:var(--deep);color:#fff}.places li:first-child .words{font-size:1.12em}.places .meta{margin-top:.2em}.bar{display:block;height:.4em;margin-top:.65em;border-radius:99em;background:var(--wash);overflow:hidden}.bar i{display:block;height:100%;width:calc(100%*var(--share));border-radius:inherit;background:var(--a)}", // style-ok: a saved file has none of Mini's tokens
  // The timeline: the words, a bar on days that are the same for every row, then when and who.
  ".ends{display:flex;justify-content:space-between;color:var(--soft);font-size:.8em;margin-bottom:.35em}.spans{display:grid;gap:.75em}.spans li{break-inside:avoid;page-break-inside:avoid}.spans .words{font-weight:600}.spans .line{display:block;height:.7em;margin:.35em 0 .3em;border-radius:99em;background:var(--wash);overflow:hidden}.spans .line i{display:block;height:100%;min-width:.7em;border-radius:99em;background:var(--a)}.spans .who{color:var(--soft);font-size:.84em}.spans .who b{color:var(--ink)}.spans .done .words{color:var(--soft)}.spans .done .line i{opacity:.45}", // style-ok: a saved file has none of Mini's tokens
  // Cards run down two columns, which every print engine can break across pages.
  ".tiles{columns:2;column-gap:.8em;orphans:1;widows:1}.card{break-inside:avoid;page-break-inside:avoid;display:block;margin-bottom:.8em;border:1px solid var(--line);border-radius:var(--r);background:var(--tile);overflow:hidden}.card .in{padding:.8em .95em .85em}.card img{display:block;width:100%;height:auto;max-height:18em;object-fit:cover;background:var(--wash)}.link{overflow-wrap:anywhere}.file{display:inline-block;padding:.25em .6em;border-radius:.5em;background:var(--wash)}", // style-ok: a saved file has none of Mini's tokens
  ".chip{display:inline-block;font-size:.74em;font-weight:600;line-height:1.3;padding:.16em .6em;border-radius:99em;border:1px solid var(--edge);color:var(--a);margin-bottom:.45em}.answers{margin-top:.6em;padding-inline-start:.8em;border-inline-start:2px solid var(--edge);font-size:.92em}.answers li+li{margin-top:.3em}", // style-ok: a saved file has none of Mini's tokens
  ".decisions .card{background:var(--wash);border-color:var(--edge)}.decisions .words{font-weight:600}.decisions .tiles:has(>:only-child),.open .tiles:has(>:only-child),.parked .tiles:has(>:only-child),.lane .tiles:has(>:only-child){columns:auto}", // style-ok: a saved file has none of Mini's tokens
  ".rows>li,.todo>li{break-inside:avoid;page-break-inside:avoid}.rows>li{padding:.85em 0;border-top:1px solid var(--line)}.rows .words{font-weight:600}.rows .still{color:var(--soft)}.rows .meta{margin-top:.15em}.ask{color:var(--soft);font-size:.92em}.sides{display:grid;grid-template-columns:1fr 1fr;gap:1.2em;margin-top:.7em;font-size:.92em}.sides ul{list-style:disc;padding-inline-start:1.1em}", // style-ok: a saved file has none of Mini's tokens
  // What there is to do: a box to tick, the words, and who has it by when in a column of its own.
  ".todo{border-top:1px solid var(--line)}.todo>li{display:grid;grid-template-columns:auto 1fr fit-content(38%);gap:.8em;align-items:start;padding:.72em 0;border-bottom:1px solid var(--line)}.box{width:1.1em;height:1.1em;margin-top:.2em;border:1.5px solid var(--soft);border-radius:.28em}.who{text-align:end;color:var(--soft);font-size:.9em;padding-top:.08em}.who b{color:var(--ink)}.who:empty{display:none}.todo>.done .words{color:var(--soft)}.done>.box{border-color:var(--a);background:var(--a) url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M2 5.2 4.2 7.4 8 3' fill='none' stroke='white' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center/100% no-repeat}", // style-ok: a saved file has none of Mini's tokens
  ".chips{display:flex;flex-wrap:wrap;gap:.6em}.chips li{padding:.5em .85em;border-radius:var(--r);background:var(--wash)}.chips span{display:block;color:var(--soft);font-size:.82em}", // style-ok: a saved file has none of Mini's tokens
  ".faces{display:grid;grid-template-columns:repeat(auto-fill,minmax(12em,1fr));gap:.9em 1.2em}.faces li{display:flex;gap:.7em;align-items:center;min-width:0;break-inside:avoid;page-break-inside:avoid}.faces li>:last-child{min-width:0}.faces b,.faces small{display:block}.faces small{color:var(--soft);font-size:.82em}.face{flex:none;display:grid;place-items:center;width:2.6em;height:2.6em;border-radius:50%;background:var(--wash);color:var(--a);border:1px solid var(--edge);font-weight:600}.face{font-size:.9em}", // style-ok: a saved file has none of Mini's tokens
  ".lane+.lane{margin-top:1.6em}.report footer{break-before:avoid;page-break-before:avoid;margin-top:3em;padding-top:1em;border-top:1px solid var(--line);color:var(--soft);font-size:.8em}", // style-ok: a saved file has none of Mini's tokens

  // Bright: a filled cover with the board on it.
  "[data-look=bright] .cover{padding:2.1em 2.2em;border-radius:1.3em;background:radial-gradient(90% 160% at 100% 0,#ffffff38,transparent 70%) var(--deep);color:#fff}[data-look=bright] .kicker,[data-look=bright] .next{color:#fff;opacity:.92}[data-look=bright] .map i{background:#fff}[data-look=bright] .numbers{margin-top:1em}[data-look=bright] .opening+.numbers{margin-top:1.8em}", // style-ok: a saved file has none of Mini's tokens
  // Classic: a book page, with thin rules and no boxes.
  `[data-look=classic]{--head:${SERIF};--r:0}[data-look=classic] .sheet{max-width:46em}[data-look=classic] .cover{display:block;text-align:center;padding-bottom:1.8em;border-bottom:3px double var(--edge)}[data-look=classic] .map{display:none}[data-look=classic] h1{font-weight:600;font-size:3em}[data-look=classic] .opening{font-family:${SERIF};font-size:1.26em;margin-inline:auto}[data-look=classic] .opening p:first-child::first-letter{float:left;font-size:3.1em;line-height:.82;padding:.06em .1em 0 0;color:var(--a);font-weight:600}`, // style-ok: a saved file has none of Mini's tokens
  ".lane-size{margin-left:.6em;font-weight:400;font-size:.85em;color:var(--soft)}[data-look=classic] h2{font-weight:600;font-size:1.55em;padding-bottom:.35em;border-bottom:1px solid var(--line)}[data-look=classic] h3{font-weight:600;font-style:italic;font-size:1.15em}[data-look=classic] .count{background:none;padding:0}[data-look=classic] .numbers{justify-content:center;gap:0;border-block:1px solid var(--line)}[data-look=classic] .numbers>div{background:none;text-align:center;padding:.9em .6em}[data-look=classic] .numbers dd{font-weight:600}[data-look=classic] .places li{border:0;border-bottom:1px solid var(--line);padding:.8em 0}[data-look=classic] .places li:first-child{padding-top:0}[data-look=classic] .bar{display:none}[data-look=classic] .card,[data-look=classic] .decisions .card{border:0;background:none;border-inline-start:2px solid var(--edge)}[data-look=classic] .card .in{padding:.05em 0 .15em .9em}[data-look=classic] .card.pictured .in{padding-top:.6em}[data-look=classic] .tiles{column-gap:2em}[data-look=classic] .card{margin-bottom:1.15em}[data-look=classic] .chips li{background:none;border:1px solid var(--edge)}[data-look=classic] .file{padding:0;background:none}", // style-ok: a saved file has none of Mini's tokens
  // Bold: very large words and thick rules.
  "[data-look=bold]{--r:.3em}[data-look=bold] .cover{display:block;border-top:.9em solid var(--a);padding-top:1.3em}[data-look=bold] .map{display:none}[data-look=bold] h1{font-weight:800;font-size:4.3em;line-height:.98;letter-spacing:-.045em}[data-look=bold] .opening{font-size:1.3em;font-weight:500;line-height:1.45}[data-look=bold] h2{font-weight:800;font-size:1.9em;letter-spacing:-.03em;padding-top:.45em;border-top:4px solid var(--ink)}[data-look=bold] .count{font-size:.45em}", // style-ok: a saved file has none of Mini's tokens
  "[data-look=bold] .numbers{gap:1.6em}[data-look=bold] .numbers>div{background:none;padding:0;flex:0 1 auto;min-width:5em}[data-look=bold] .numbers dd{font-size:2.9em;font-weight:800;letter-spacing:-.045em}[data-look=bold] .places li{border-radius:0;border-width:0 0 2px;border-color:var(--ink);padding:.9em 0}[data-look=bold] .places li:first-child .words{font-size:1.55em;line-height:1.25;font-weight:700}[data-look=bold] .place{border-radius:.25em}[data-look=bold] .decisions .card{background:var(--deep);border-color:var(--deep);color:#fff}[data-look=bold] .decisions .card :is(.meta,.meta b,.link,.file,a,.chip){color:#fff}[data-look=bold] .decisions .card .file{background:none;padding:0}[data-look=bold] .decisions .words{font-size:1.12em}[data-look=bold] .card{border-width:2px}[data-look=bold] .face{background:var(--a);color:var(--paper);border-color:var(--a)}", // style-ok: a saved file has none of Mini's tokens
  // Compact: small, close together, and cards as plain lines, for few pages.
  "[data-look=compact]{--r:.4em;font-size:13px;line-height:1.42}[data-look=compact] .sheet{max-width:62em;padding:2.2em 2.6em 1.8em}[data-look=compact] .cover{border-bottom:2px solid var(--a);padding-bottom:.9em;align-items:center}[data-look=compact] h1{font-size:2em}[data-look=compact] .map{font-size:.62em}[data-look=compact] .opening{font-size:1.06em;margin-top:1em;max-width:none}[data-look=compact] .sec{margin-top:1.5em}[data-look=compact] h2{font-size:1.2em;margin-bottom:.45em}[data-look=compact] .numbers{margin-top:1em;gap:.4em 1.5em}[data-look=compact] .numbers>div{flex:none;flex-direction:row-reverse;align-items:baseline;gap:.35em;padding:0;background:none}[data-look=compact] .numbers dd{font-size:1.15em}[data-look=compact] .numbers dt{margin:0}", // style-ok: a saved file has none of Mini's tokens
  "[data-look=compact] .places{gap:0}[data-look=compact] .places li{border:0;border-bottom:1px solid var(--line);padding:.35em 0;gap:.7em}[data-look=compact] .place{width:1.55em;height:1.55em}[data-look=compact] .bar{display:none}[data-look=compact] .places li:first-child .words{font-size:1em}[data-look=compact] .places li>div{display:flex;gap:1em;justify-content:space-between;align-items:baseline}[data-look=compact] .places .meta{flex:none;margin:0}[data-look=compact] .tiles{column-gap:1.8em}[data-look=compact] .card,[data-look=compact] .decisions .card{border:0;border-bottom:1px solid var(--line);background:none;margin:0}[data-look=compact] .card .in{padding:.42em 0}[data-look=compact] .card img{max-height:9em;margin-top:.5em;border-radius:.4em}[data-look=compact] .meta,[data-look=compact] .link{margin-top:.15em}[data-look=compact] .chip{margin:0 .5em 0 0;float:inline-start}[data-look=compact] .todo>li{padding:.38em 0}[data-look=compact] .faces{grid-template-columns:repeat(auto-fill,minmax(11em,1fr));gap:.45em 1em}[data-look=compact] .face{width:2em;height:2em;font-size:.82em}[data-look=compact] .lane+.lane{margin-top:1em}[data-look=compact] footer{margin-top:1.6em}", // style-ok: a saved file has none of Mini's tokens

  // On a phone or in a narrow pane.
  "@container (max-width:560px){.sheet,[data-look=compact] .sheet{padding:1.5em 1.25em}.report h1{font-size:2em}[data-look=classic] h1{font-size:2.2em}[data-look=bold] h1{font-size:2.6em}.cover{display:block}.map{margin-top:1.4em;font-size:.68em}[data-look=bright] .cover{padding:1.5em 1.4em;border-radius:1.1em}[data-look=compact] .map{display:none}.tiles{columns:auto}.sides{grid-template-columns:1fr;gap:.7em}.todo>li{grid-template-columns:auto 1fr}.who{grid-column:2;text-align:start;padding:0}.who:empty{display:none}.numbers>div{flex-basis:5.6em}[data-look=compact] .places li>div{display:block}}", // style-ok: a saved file has none of Mini's tokens
  "@media print{.report{container-type:normal;font-size:10.4pt}[data-look=compact]{font-size:8.8pt}.sheet,[data-look=compact] .sheet{max-width:none;padding:0}.report .sec{margin-top:2em}[data-look=compact] .sec{margin-top:1.3em}.report a{text-decoration:none}.report p,.report li{orphans:2;widows:2}.numbers,.cover,.report footer{break-inside:avoid;page-break-inside:avoid}}", // style-ok: a saved file has none of Mini's tokens
].join("\n");

/** Around it in a file of its own: the page's margins on paper, and the same report on a dark screen. */
const FILE_CSS = [
  "html,body{margin:0;background:#fff}@page{margin:14mm 13mm 15mm}", // style-ok: a saved file has none of Mini's tokens
  "@media screen{body{background:#eceef1;padding:clamp(0px,3vw,40px) clamp(0px,3vw,32px)}.report{max-width:920px;margin:0 auto;border-radius:clamp(0px,1.4vw,16px);box-shadow:0 1px 2px #0000000f,0 12px 40px #0000001a;overflow:hidden}[data-look=compact].report{max-width:980px}}", // style-ok: a saved file has none of Mini's tokens
  `@media screen and (prefers-color-scheme:dark){html,body{background:#0d0f12}${night(".report")}[data-look=bold] .face{color:#16181d}}`, // style-ok: a saved file has none of Mini's tokens
].join("\n");

/** Around it in the app's own frame, while it prints. */
export const PAGE_CSS = [
  "@media screen{.report-print{display:none}}",
  "@page{margin:14mm 13mm 15mm}",
  "@media print{html,body{background:#fff!important;color:#191c22!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.report-print){display:none!important}}",
].join("");
