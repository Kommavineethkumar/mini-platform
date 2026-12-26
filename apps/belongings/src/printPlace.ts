// What is in one place, on paper: a sheet for a box, a shelf or a landlord. Paper is white with dark ink in dark mode too, and stands in
// a shadow root, so neither the app's styles nor the paper's reach each other. The same way as Notes, Invoices and Check-in.
import { fullDate } from "./days";
import { toKept } from "./money";
import { type Place, thingsText } from "./placeList";

const PAPER = `
.p{--i:#1c1f23;--m:#59616b;--h:#dfe3e7;box-sizing:border-box;color:var(--i);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;overflow-wrap:anywhere}
.p *{box-sizing:border-box}
h1{margin:0;font-size:34px;line-height:1.1;font-weight:650;letter-spacing:-.02em}
.sum{margin:6px 0 22px;color:var(--m);font-size:15px}
table{width:100%;border-collapse:collapse}
tr{break-inside:avoid}
td{padding:9px 0;border-top:1px solid var(--h);vertical-align:middle}
td.pic{width:58px}
td.pic img,td.pic span{display:block;width:46px;height:46px;border-radius:9px;object-fit:cover;print-color-adjust:exact;-webkit-print-color-adjust:exact}
td.pic span{border:1px solid var(--h);line-height:44px;text-align:center;color:var(--m);font-size:18px;font-weight:600}
b{display:block;font-weight:600;font-size:15px}
small{color:var(--m);font-size:12.5px}
td.cost{width:7.5em;padding-inline-start:12px;text-align:end;font-variant-numeric:tabular-nums}
footer{margin:20px 0 0;color:var(--m);font-size:12px}
`;
const plain = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const picture = (url: string | undefined): string => (url && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : "");

/** `covers`: the small picture of each thing that has one, by its id. */
export function placePaper(p: Place, name: string, covers: ReadonlyMap<string, string>, today: string, say: (minor: number) => string): string {
  const rows = p.things.map((t) => {
    const url = picture(covers.get(t.id)), about = [[t.maker, t.model].filter(Boolean).join(" "), t.serial && `Serial number ${t.serial}`, t.lent && `Lent to ${t.lent.to}`].filter(Boolean).join(", ");
    return `<tr><td class="pic">${url ? `<img src="${url}" alt="">` : `<span>${plain([...t.name][0]?.toUpperCase() ?? "")}</span>`}</td><td><b>${plain(t.name)}</b>${about ? `<small>${plain(about)}</small>` : ""}</td><td class="cost">${t.price ? plain(say(toKept(t.price))) : ""}</td></tr>`;
  });
  return `<div class="p"><h1>${plain(name)}</h1><p class="sum">${plain([thingsText(p.things.length), p.worth && say(p.worth)].filter(Boolean).join(", "))}</p><table><tbody>${rows.join("")}</tbody></table><footer>${plain(fullDate(today))}</footer></div>`;
}

/** Some engines open the print window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux a page hears of a print only once Print is pressed, so the window going away and coming back stand in for it. */
const BACK_MS = 5000;
let clean: (() => void) | null = null;
/** Opens the computer's own print window, which can save a PDF too, with this paper alone in it. False when this window cannot print. */
export async function printPaper(name: string, paper: string): Promise<boolean> {
  clean?.();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "bl-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER}</style>${paper}`;
  sheet.textContent = "@page{margin:18mm 16mm}.bl-print{display:none}@media print{body>*:not(.bl-print){display:none!important}html,body{height:auto!important;overflow:visible!important;background:#fff!important}.bl-print{display:block}}";
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); }, away = (): void => { begun = true; wake(); }, here = (): void => { if (begun) setTimeout(() => { if (!printing) done(); }, BACK_MS); };
  const done = (): void => {
    if (clean !== done) return;
    clean = null;
    for (const [type, fn] of heard) window.removeEventListener(type, fn);
    page.remove(); sheet.remove();
    document.title = was;
    wake();
  };
  const heard: [string, () => void][] = [["beforeprint", before], ["afterprint", done], ...(navigator.userAgent.includes("X11") ? [["blur", away], ["focus", here]] as [string, () => void][] : [])];
  clean = done;
  for (const [type, fn] of heard) window.addEventListener(type, fn);
  document.head.append(sheet); document.body.append(page);
  document.title = name;
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (!begun) done();
  return begun;
}
