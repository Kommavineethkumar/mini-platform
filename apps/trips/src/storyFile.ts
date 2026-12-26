// The page of a trip as one file: no address in it leads anywhere, and nothing in it is fetched. The photos are in the file itself. Pure.
import type { PhotoRef, Story } from "./journal";
import { dayName } from "./days";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const facts = (...all: (string | false | undefined)[]): string => all.filter(Boolean).map((s) => esc(s as string)).join(" &middot; ");
const STYLE = `
:root{color-scheme:light dark;--ink:#1c1b19;--soft:#6b6861;--line:#e6e2da;--paper:#fbfaf7;--accent:#b4541f}
@media (prefers-color-scheme:dark){:root{--ink:#f1efea;--soft:#a8a49b;--line:#33312d;--paper:#171614;--accent:#f0a071}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:0 20px 96px}h1,h2,p,ul,ol,dl,dd,figure,blockquote{margin:0;padding:0}ul,ol{list-style:none}
.cover{position:relative;display:flex;align-items:flex-end;min-height:min(62vh,520px);margin:0 -20px 32px;padding:32px;overflow:hidden;background:linear-gradient(135deg,#c8693a,#7a3b52);color:#fff}
.cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.cover:has(img)::after{content:"";position:absolute;inset:0;background:linear-gradient(transparent 35%,rgba(0,0,0,.72))}
.cover div{position:relative;z-index:1}h1{font-size:clamp(38px,8vw,68px);line-height:1.02;letter-spacing:-.03em;overflow-wrap:anywhere}.cover p{margin-top:10px;font-size:19px}
dl{display:flex;flex-wrap:wrap;gap:12px 36px;padding-bottom:28px;border-bottom:1px solid var(--line)}dl div{display:flex;flex-direction:column}dd{order:-1;font-size:32px;font-weight:650;line-height:1.1}dt{color:var(--soft);font-size:15px}
blockquote{padding:36px 0 8px;font-size:24px;line-height:1.45;white-space:pre-wrap}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:32px;padding:36px 0 0}.two h2{margin-bottom:12px;font-size:15px;color:var(--soft);font-weight:600}.two li{padding:7px 0}small{display:block;color:var(--soft);font-size:14px}
.best li::before{content:"\\2605";color:var(--accent);margin-right:8px}.best small{padding-left:24px}
section.day{padding-top:56px}.day .when{color:var(--accent);font-size:15px;font-weight:600}.day h2{margin-top:4px;font-size:32px;line-height:1.15;letter-spacing:-.02em}.day .text{margin-top:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.did{margin-top:14px;color:var(--soft);font-size:15px}.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}.row figure{flex:var(--r) 1 calc(var(--r)*200px);min-width:0;max-width:100%}.row img{display:block;width:100%;aspect-ratio:var(--r);object-fit:cover;border-radius:8px}.row.one figure{flex-grow:0;flex-basis:min(100%,calc(var(--r)*560px))}figcaption{padding-top:6px;color:var(--soft);font-size:14px}
@media print{body{font-size:12pt}.cover{min-height:60vh}.day,.row figure{break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

/** `pictures`: the address of each photo's own bytes, by its id. One that is not there is left out. */
export function storyFile(s: Story, pictures: ReadonlyMap<string, string>): string {
  const img = (p: PhotoRef | undefined, alt = ""): string => { const url = p && pictures.get(p.id); return url ? `<img src="${esc(url)}" alt="${esc(alt)}">` : ""; };
  const row = (photos: readonly PhotoRef[]): string => {
    const all = photos.filter((p) => pictures.get(p.id));
    return all.length ? `<div class="row${all.length === 1 ? " one" : ""}">${all.map((p) => `<figure style="--r:${Number(p.ratio)}">${img(p, p.caption)}${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ""}</figure>`).join("")}</div>` : "";
  };
  const best = s.best.length ? `<div><h2>Best moments</h2><ul class="best">${s.best.map((b) => `<li>${esc(b.text)}<small>${esc(b.name)}</small></li>`).join("")}</ul></div>` : "";
  const stops = s.stops.length ? `<div><h2>Where we slept</h2><ol>${s.stops.map((n) => `<li>${esc(n.title)}<small>${n.way ? "On the way" : `${n.nights} night${n.nights === 1 ? "" : "s"}`}</small></li>`).join("")}</ol></div>` : "";
  const days = s.days.map((d) => `<section class="day"><p class="when">${facts(dayName(d.day), d.number > 0 && `Day ${d.number}`)}</p>${d.page?.title ? `<h2>${esc(d.page.title)}</h2>` : ""}${d.page?.text ? `<p class="text">${esc(d.page.text)}</p>` : ""}${row(d.page?.photos ?? [])}${d.did.length ? `<p class="did">${facts(...d.did)}</p>` : ""}</section>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(s.name)}</title><style>${STYLE}</style></head>
<body><main><header class="cover">${img(s.cover)}<div><h1>${esc(s.name)}</h1><p>${facts(s.dates, s.places)}</p></div></header>
<dl>${s.facts.map((f) => `<div><dt>${esc(f.what)}</dt><dd>${f.count}</dd></div>`).join("")}</dl>
${s.words ? `<blockquote>${esc(s.words)}</blockquote>` : ""}${best || stops ? `<div class="two">${best}${stops}</div>` : ""}
${days}
</main></body></html>
`;
}
