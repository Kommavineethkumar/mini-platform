// What "Page to share" looks like: on the screen, as a file, printed, and pasted into a mail. One stylesheet for all four, so what is
// sent is what was seen. Paper is white with dark ink in dark mode too. The file stands alone: no script, no address, nothing fetched.
import type { Page } from "./pageToShare";

/** Its own colours, as it has to look the same outside Mini. Every ink is at least 4.5:1 on what it stands on. */
export const PAPER_CSS = `
.sp{--i:#1c1f23;--m:#59616b;--h:#e4e7ea;--g:#0f6f86;--gs:#e3eff2;--ok:#1a6b3c;--oks:#e4f3e9;--wa:#7a5200;--was:#fbf0d9;--no:#a02a1c;--nos:#fbe7e4;--s:#8a5a00;
 box-sizing:border-box;max-width:760px;margin:0 auto;padding:44px 48px 36px;background:#fff;color:var(--i);color-scheme:light;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;overflow-wrap:anywhere;text-align:start}
.sp *{box-sizing:border-box}
.sp h1{margin:0;font-size:30px;line-height:1.15;font-weight:650;letter-spacing:-.02em;text-wrap:balance}
.sp .sp-when{margin:6px 0 0;color:var(--m);font-size:16px}
.sp .sp-open{margin:20px 0 0;font-size:17px;line-height:1.55;white-space:pre-wrap}
.sp section{margin:28px 0 0}
.sp h2{margin:0 0 10px;font-size:13px;line-height:1.3;font-weight:650;letter-spacing:.01em;color:var(--m);break-after:avoid}
.sp .sp-how{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:22px 0 0;padding:14px 18px;border-radius:14px;background:var(--b,var(--oks));break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.sp .sp-how strong{font-size:18px;font-weight:650;color:var(--c,var(--ok))}
.sp .sp-how p{flex:1 1 220px;margin:0}
.sp [data-k=warn]{--b:var(--was);--c:var(--wa)}
.sp [data-k=bad]{--b:var(--nos);--c:var(--no)}
.sp .sp-goals{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:12px;margin:0;padding:0;list-style:none}
.sp .sp-goal{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border:1px solid var(--h);border-radius:14px;break-inside:avoid}
.sp .sp-goal:last-child:nth-child(odd):not(:only-child){grid-column:1/-1}
.sp .sp-goal b{font-size:15px;font-weight:600;line-height:1.35}
.sp .sp-num{margin:auto 0 0;color:var(--m)}
.sp .sp-num span{color:var(--i);font-size:24px;font-weight:650;letter-spacing:-.02em}
.sp .sp-bar{display:block;height:7px;border-radius:4px;background:var(--gs);overflow:hidden;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.sp .sp-bar i{display:block;height:100%;border-radius:4px;background:var(--g)}
.sp .sp-meta{display:flex;flex-wrap:wrap;gap:2px 12px;margin:0;color:var(--m);font-size:13px}
.sp .sp-sure{color:var(--c,var(--ok));font-weight:600}
.sp ul.sp-lines{margin:0;padding:0;list-style:none}
.sp .sp-lines>li{position:relative;margin:0;padding:5px 0 5px 22px;break-inside:avoid}
.sp .sp-lines>li::before{content:"";position:absolute;left:4px;top:14px;width:6px;height:6px;border-radius:50%;background:var(--d,#aab2ba);print-color-adjust:exact;-webkit-print-color-adjust:exact}
.sp [data-part=highlights]>h2{color:var(--s)}
.sp [data-part=highlights] li{font-weight:600;font-size:16px}
.sp [data-part=highlights] li ul{font-weight:400;font-size:14px}
.sp [data-part=highlights]{--d:#d79a1e}
.sp [data-part=done]{--d:#3a9a62}
.sp [data-part=blockers]{--d:#c4563f}
.sp [data-part=next]{--d:var(--g)}
.sp .sp-lines ul{margin:2px 0 0;padding:0 0 0 16px;color:var(--m);font-size:14px}
.sp .sp-note{color:var(--m);font-size:13px;font-weight:400}
.sp .sp-more{padding:4px 0 0 22px;margin:0;color:var(--m);font-size:14px}
.sp footer{margin:34px 0 0;padding:14px 0 0;border-top:1px solid var(--h);color:var(--m);font-size:13px}
.sp footer p{margin:0}
@media(max-width:560px){.sp{padding:26px 20px 24px}.sp h1{font-size:25px}}
@media print{.sp{max-width:none;padding:0;font-size:13px}.sp h1{font-size:26px}.sp section{margin-top:20px}.sp [data-part=highlights] li{font-size:14px}.sp .sp-lines>li{padding-block:3px}.sp .sp-lines>li::before{top:10px}.sp footer{margin-top:22px}}
`;
const PAGE = "@page{margin:18mm 16mm}html,body{margin:0;background:#fff}@media screen{html{background:#f3f4f6}body{padding:28px 12px}.sp{border-radius:18px;box-shadow:0 1px 3px rgba(20,24,28,.12)}}";
const plain = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The page as it stands on the screen, without anything that is only there to change it. */
export function paperOf(shown: HTMLElement): string {
  const copy = shown.cloneNode(true) as HTMLElement;
  for (const el of copy.querySelectorAll("[data-only-here]")) el.remove();
  for (const el of copy.querySelectorAll("button")) { const s = document.createElement("span"); s.append(...el.childNodes); el.replaceWith(s); }
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) for (const { name } of [...el.attributes]) if (!(name === "class" ? /^sp/.test(el.className) : ["style", "data-part", "data-k", "dir", "aria-hidden"].includes(name))) el.removeAttribute(name);
  return copy.outerHTML;
}
export const paperFile = (p: Page, paper: string, lang: string): string =>
  `<!doctype html>\n<html lang="${plain(lang)}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">\n<title>${plain(`${p.title}, ${p.when}`)}</title>\n<style>${PAGE}${PAPER_CSS}</style>\n</head>\n<body>\n${paper}\n</body>\n</html>\n`;

/** For a mail or a document, which keep headings, lists and bold but no stylesheet. */
export function paperPaste(paper: string): string {
  const box = document.createElement("div");
  box.innerHTML = paper;
  for (const el of box.querySelectorAll(".sp-bar")) el.remove();
  for (const el of box.querySelectorAll<HTMLElement>("*")) for (const { name } of [...el.attributes]) if (name !== "dir") el.removeAttribute(name);
  return box.innerHTML;
}

/** Some engines open the print window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
let clean: (() => void) | null = null;
export const clearPrint = (): void => clean?.();
/** Opens the computer's own print window, which can save a PDF too, with this page alone in it (the same way as Notes and Invoices). */
export async function printPaper(name: string, paper: string): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "sp-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}</style>${paper}`;
  sheet.textContent = "@page{margin:18mm 16mm}.sp-print{display:none}@media print{body>*:not(.sp-print){display:none!important}html,body{height:auto!important;overflow:visible!important;background:#fff!important}.sp-print{display:block}}";
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); }, away = (): void => { begun = true; wake(); }, here = (): void => { if (begun) setTimeout(() => { if (!printing) done(); }, 5000); };
  const done = (): void => {
    if (clean !== done) return;
    clean = null;
    for (const [type, fn] of heard) window.removeEventListener(type, fn);
    page.remove(); sheet.remove();
    document.title = was;
    wake();
  };
  // On Linux the page hears of a print only once Print is pressed, so there the window going away and coming back stand in for it.
  const heard: [string, () => void][] = [["beforeprint", before], ["afterprint", done], ...(navigator.userAgent.includes("X11") ? [["blur", away], ["focus", here]] as [string, () => void][] : [])];
  clean = done;
  for (const [type, fn] of heard) window.addEventListener(type, fn);
  document.head.append(sheet); document.body.append(page);
  document.title = name;
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>(ok => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
