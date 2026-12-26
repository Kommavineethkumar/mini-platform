// The looks a chat can leave the Agent in. One set of colours and faces for each, used by the web page, by paper and by the picture
// (ui/takeout/picture.ts), so all three look alike. They stand alone wherever they are opened, so none of Mini's own tokens belong
// here: a page that was sent to someone has no theme of Mini's to follow. Pure.

export type StyleId = "clean" | "letter" | "bubbles" | "night";
export interface Look {
  id: StyleId;
  name: string;
  /** What it is good for, in a few words. */
  says: string;
  /** The page behind everything: one colour, or two that run into each other from the top. */
  page: readonly [string, string];
  ink: string; soft: string; hair: string; accent: string;
  /** What the person said. */
  you: string; youInk: string;
  /** What the agent said, when it stands on something of its own. */
  card: string;
  code: string; codeInk: string;
  serif: boolean;
}

export const LOOKS: readonly Look[] = [
  { id: "clean", name: "Clean", says: "Plain and easy to read", page: ["#ffffff", "#ffffff"], ink: "#16181d", soft: "#5c616d", hair: "#e4e6eb", accent: "#c2500c", you: "#f4f5f7", youInk: "#16181d", card: "", code: "#f6f7f9", codeInk: "#22252c", serif: false }, // style-ok: a page that stands alone
  { id: "letter", name: "Letter", says: "Reads like an article", page: ["#faf6ee", "#f5eee1"], ink: "#2b241c", soft: "#6d6253", hair: "#ddd2bf", accent: "#8c3b1b", you: "", youInk: "#5a3622", card: "", code: "#efe6d6", codeInk: "#3a3127", serif: true }, // style-ok: a page that stands alone
  { id: "bubbles", name: "Bubbles", says: "Looks like messages", page: ["#e9edff", "#fdeee6"], ink: "#1b1d2a", soft: "#555a72", hair: "#d9dcec", accent: "#4a49c9", you: "#4a49c9", youInk: "#ffffff", card: "#ffffff", code: "#f2f3fb", codeInk: "#25283a", serif: false }, // style-ok: a page that stands alone
  { id: "night", name: "Night", says: "Dark, good on a screen", page: ["#1b1a22", "#0f0f13"], ink: "#eceaf0", soft: "#a9a5b4", hair: "#34323e", accent: "#f0a868", you: "#25232e", youInk: "#f7f4fb", card: "", code: "#191820", codeInk: "#dcd8e6", serif: false }, // style-ok: a page that stands alone
];
export const lookOf = (id: string | undefined): Look => LOOKS.find((l) => l.id === id) ?? (LOOKS[0] as Look);

export const SANS = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue','Noto Sans',Arial,sans-serif";
export const SERIF = "'Iowan Old Style','Palatino Linotype',Palatino,'Book Antiqua','Noto Serif',Georgia,serif";
export const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/** What every look shares. `.mini-chat` holds the whole document, in a page, on paper and in the preview. */
const BASE = [
  ".mini-chat{--w:46rem;box-sizing:border-box;min-height:100%;margin:0;padding:clamp(1.5rem,5vw,4rem) clamp(1rem,5vw,3rem);background:linear-gradient(180deg,var(--p1),var(--p2)) no-repeat,var(--p2);color:var(--ink);font:400 1rem/1.62 var(--face);overflow-wrap:break-word;-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility;print-color-adjust:exact;-webkit-print-color-adjust:exact}", // style-ok: a saved page has no tokens
  ".mini-chat *{box-sizing:border-box}.mini-chat main{max-width:var(--w);margin:0 auto}", // style-ok: a saved page has no tokens
  ".mini-chat h1{margin:0;font-size:clamp(1.6rem,1.2rem + 1.9vw,2.25rem);line-height:1.16;letter-spacing:-.022em;font-weight:680;text-wrap:balance}", // style-ok: a saved page has no tokens
  ".mini-chat .top{margin:0 0 2.5rem}.mini-chat .when{margin:.65rem 0 0;color:var(--soft);font-size:.9rem}", // style-ok: a saved page has no tokens
  ".mini-chat .turn{margin:0 0 1.75rem}.mini-chat .who{display:flex;align-items:baseline;gap:.6rem;margin:0 0 .45rem;font-size:.82rem;line-height:1.3;font-weight:650;color:var(--ink)}.mini-chat .who time{font-weight:400;color:var(--soft);font-variant-numeric:tabular-nums}", // style-ok: a saved page has no tokens
  ".mini-chat .words>:first-child{margin-top:0}.mini-chat .words>:last-child{margin-bottom:0}", // style-ok: a saved page has no tokens
  ".mini-chat p,.mini-chat ul,.mini-chat ol,.mini-chat pre,.mini-chat blockquote,.mini-chat .table,.mini-chat .md-math-block{margin:0 0 .95em}", // style-ok: a saved page has no tokens
  ".mini-chat h3,.mini-chat h4,.mini-chat h5,.mini-chat h6{margin:1.6em 0 .5em;line-height:1.3;font-weight:660;letter-spacing:-.01em}.mini-chat h3{font-size:1.3rem}.mini-chat h4{font-size:1.12rem}.mini-chat h5,.mini-chat h6{font-size:1rem}", // style-ok: a saved page has no tokens
  ".mini-chat a{color:var(--accent);text-decoration:underline;text-decoration-thickness:.06em;text-underline-offset:.16em}", // style-ok: a saved page has no tokens
  ".mini-chat ul,.mini-chat ol{padding-inline-start:1.45em}.mini-chat li{margin:.28em 0}.mini-chat li::marker{color:var(--soft)}.mini-chat li>ul,.mini-chat li>ol{margin:.28em 0}.mini-chat .loose>li{margin:.7em 0}", // style-ok: a saved page has no tokens
  ".mini-chat li.task{display:flex;gap:.55em;list-style:none;margin-inline-start:-1.45em}.mini-chat li.task .box{color:var(--soft)}.mini-chat li.task.on .box{color:var(--accent)}.mini-chat li.task>div{min-width:0}", // style-ok: a saved page has no tokens
  ".mini-chat code{font:.875em/1.5 var(--mono);background:var(--code);color:var(--code-ink);padding:.12em .36em;border-radius:.32em}.mini-chat pre{position:relative;padding:.95em 1.1em;border:1px solid var(--hair);border-radius:.7em;background:var(--code);overflow-x:auto}.mini-chat pre code{padding:0;background:none;font-size:.86em;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}", // style-ok: a saved page has no tokens
  ".mini-chat pre[data-lang]::before{content:attr(data-lang);display:block;margin:0 0 .5em;color:var(--soft);font:600 .7em/1 var(--mono);letter-spacing:.04em}", // style-ok: a saved page has no tokens
  ".mini-chat blockquote{padding:.1em 0 .1em 1.05em;border-inline-start:3px solid var(--hair);color:var(--soft)}.mini-chat hr{height:1px;margin:2em 0;border:0;background:var(--hair)}", // style-ok: a saved page has no tokens
  ".mini-chat .chart{margin:0 0 1.2em;break-inside:avoid}.mini-chat .chart svg{display:block;max-width:100%;height:auto}", // style-ok: a saved page has no tokens
  ".mini-chat .table{overflow-x:auto}.mini-chat table{border-collapse:collapse;min-width:60%;font-size:.94em;line-height:1.45}.mini-chat th,.mini-chat td{padding:.55em .85em;border-bottom:1px solid var(--hair);text-align:start;vertical-align:top}.mini-chat th{font-weight:640;border-bottom-width:2px}.mini-chat td{font-variant-numeric:tabular-nums}", // style-ok: a saved page has no tokens
  ".mini-chat kbd{padding:.1em .4em;border:1px solid var(--hair);border-bottom-width:2px;border-radius:.35em;font:.85em var(--mono)}.mini-chat .hid{padding:.05em .5em;border-radius:99em;background:var(--ink);color:var(--p2);font-size:.78em;font-weight:600;white-space:nowrap}", // style-ok: a saved page has no tokens
  ".mini-chat .did{margin:0 0 .9rem;padding:.7rem .95rem;border:1px solid var(--hair);border-radius:.7rem;color:var(--soft);font-size:.86rem;line-height:1.5}.mini-chat .did summary{cursor:pointer;font-weight:600}.mini-chat .did ol{margin:.55rem 0 0;padding-inline-start:1.4em}.mini-chat .did li{margin:.15em 0}", // style-ok: a saved page has no tokens
  ".mini-chat .from{margin:1.1rem 0 0;color:var(--soft);font-size:.86rem;line-height:1.5}.mini-chat .from b{display:block;color:var(--ink);font-size:.78rem}.mini-chat .from ol{margin:.25rem 0 0;padding-inline-start:1.5em}.mini-chat .from li{margin:.1em 0;overflow-wrap:anywhere}.mini-chat .kept{margin:.6rem 0 0;color:var(--soft);font-size:.86rem}", // style-ok: a saved page has no tokens
  ".mini-chat .notes{margin-top:1.4em;padding-top:.8em;border-top:1px solid var(--hair);color:var(--soft);font-size:.88em}.mini-chat .foot{margin:3rem 0 0;padding-top:1rem;border-top:1px solid var(--hair);color:var(--soft);font-size:.8rem}", // style-ok: a saved page has no tokens
  // Maths: the part of the chat's own drawing that has to line up (.md-math-* in ui/agent.css).
  ".mini-chat .md-math-block{text-align:center;font-size:1.12em;white-space:pre-wrap}.mini-chat .md-math-frac{display:inline-flex;flex-direction:column;margin-inline:.15em;vertical-align:middle;text-align:center;line-height:1.35}.mini-chat .md-math-rule{border-top:1px solid currentColor}.mini-chat .md-math-bar{display:inline-block;line-height:1.1;border-top:1px solid currentColor}.mini-chat .md-math-stack{display:inline-grid;justify-items:center;vertical-align:middle;line-height:1.15}.mini-chat .md-math-said,.mini-chat .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;opacity:0}.mini-chat .md-math-tall{position:relative;display:inline-block;padding-inline:.55em}.mini-chat .md-math-tall.root{padding-inline:.2em .1em;border-top:1px solid currentColor}.mini-chat .md-math-table{display:inline-flex;vertical-align:middle}.mini-chat .md-math-cells{display:grid;gap:.15em .8em;padding:.15em}.mini-chat .md-math-side{position:relative;width:.5em}.mini-chat .md-math-side>span{opacity:0;position:absolute}", // style-ok: a saved page has no tokens
].join("");

const OWN: Record<StyleId, string> = {
  clean: [
    ".s-clean .top{padding-bottom:1.5rem;border-bottom:1px solid var(--hair)}", // style-ok: a saved page has no tokens
    ".s-clean .you{padding:1rem 1.25rem;border-radius:.9rem;background:var(--you)}.s-clean .you .words{font-weight:520}", // style-ok: a saved page has no tokens
    ".s-clean .agent{padding:0 1.25rem .5rem;margin-bottom:2.75rem}.s-clean .agent .who::before{content:'';align-self:center;width:.5rem;height:.5rem;border-radius:50%;background:var(--accent)}", // style-ok: a saved page has no tokens
  ].join(""),
  letter: [
    ".s-letter{--w:39rem;font-size:1.1rem;line-height:1.72}.s-letter .top{text-align:center;margin-bottom:3.25rem}.s-letter h1{font-weight:500;font-size:clamp(2rem,1.4rem + 2.7vw,3rem);letter-spacing:-.018em;line-height:1.12}", // style-ok: a saved page has no tokens
    ".s-letter .when{font-style:italic;font-size:1rem}.s-letter .top::after{content:'';display:block;width:3.5rem;height:2px;margin:1.6rem auto 0;background:var(--accent)}", // style-ok: a saved page has no tokens
    ".s-letter .who{font-family:var(--sans);font-size:.74rem;color:var(--accent);letter-spacing:.02em}.s-letter .you{margin:3.25rem 0 1.25rem}.s-letter .you .words{color:var(--you-ink);font-size:1.34rem;line-height:1.42;font-style:italic}.s-letter .you .words code{font-style:normal}", // style-ok: a saved page has no tokens
    ".s-letter .agent .who{color:var(--soft)}.s-letter h3,.s-letter h4,.s-letter h5{font-weight:600}.s-letter .did,.s-letter .from,.s-letter .kept,.s-letter .foot{font-family:var(--sans)}.s-letter blockquote{font-style:italic}.s-letter .foot{text-align:center}", // style-ok: a saved page has no tokens
  ].join(""),
  bubbles: [
    ".s-bubbles{--w:44rem}.s-bubbles .top{text-align:center}.s-bubbles .turn{width:fit-content;max-width:88%;margin-bottom:1.1rem}.s-bubbles .who{padding-inline:.35rem;font-size:.76rem;color:var(--soft)}", // style-ok: a saved page has no tokens
    ".s-bubbles .words{padding:.85rem 1.15rem;border-radius:1.35rem;background:var(--card);box-shadow:0 1px 2px rgb(40 42 80/.08),0 10px 26px -14px rgb(40 42 80/.28)}", // style-ok: a page that stands alone
    ".s-bubbles .agent .words{border-end-start-radius:.4rem}.s-bubbles .you{margin-inline-start:auto}.s-bubbles .you .who{justify-content:flex-end}.s-bubbles .you .words{border-end-end-radius:.4rem;background:var(--you);color:var(--you-ink)}", // style-ok: a saved page has no tokens
    ".s-bubbles .you a{color:inherit}.s-bubbles .you code{background:rgb(255 255 255/.18);color:inherit}.s-bubbles .you pre{border-color:rgb(255 255 255/.25);background:rgb(255 255 255/.12)}.s-bubbles .you .hid{background:var(--you-ink);color:var(--you)}", // style-ok: a page that stands alone
    ".s-bubbles .did,.s-bubbles .from,.s-bubbles .kept{margin-inline:.35rem}.s-bubbles .did{background:rgb(255 255 255/.55)}.s-bubbles .you .kept{text-align:end}.s-bubbles .foot{text-align:center;border:0}", // style-ok: a page that stands alone
  ].join(""),
  night: [
    ".s-night{background:radial-gradient(60rem 30rem at 50% -12rem,rgb(240 168 104/.2),transparent) no-repeat,linear-gradient(180deg,var(--p1),var(--p2)) no-repeat,var(--p2)}", // style-ok: a page that stands alone
    ".s-night .top{padding-bottom:1.75rem;border-bottom:1px solid var(--hair)}.s-night .who{color:var(--accent)}.s-night .you{padding:1.1rem 1.35rem;border:1px solid var(--hair);border-radius:1rem;background:var(--you)}.s-night .you .who{color:var(--soft)}.s-night .you .words{color:var(--you-ink)}", // style-ok: a saved page has no tokens
    ".s-night .agent{padding:0 1.35rem .5rem;margin-bottom:2.75rem}.s-night .hid{background:var(--accent)}", // style-ok: a saved page has no tokens
  ].join(""),
};

/** The sheet itself: its margins, and a number at its foot where the print engine can write one. */
export const SHEET = (look: Look): string => `@page{margin:16mm 15mm 18mm;background:${look.page[1]};@bottom-center{content:counter(page) " / " counter(pages);font:8.5pt ${SANS};color:${look.soft}}}`;
/** How the document sits on it. */
export const PAPER = (look: Look): string => [
  "@media print{.mini-chat{padding:0;font-size:10.5pt;min-height:0}.mini-chat.s-letter{font-size:11.5pt}.mini-chat main{max-width:none}.mini-chat h1{font-size:22pt}.mini-chat.s-letter h1{font-size:26pt}", // style-ok: a saved page has no tokens
  ".mini-chat h3,.mini-chat h4,.mini-chat h5,.mini-chat h6,.mini-chat .who,.mini-chat summary{break-after:avoid}.mini-chat tr,.mini-chat pre,.mini-chat blockquote,.mini-chat .you{break-inside:avoid}.mini-chat p,.mini-chat li{orphans:3;widows:3}.mini-chat thead{display:table-header-group}", // style-ok: a saved page has no tokens
  // One flat ground: a slope would start again on every sheet.
  `html,body{background:${look.page[1]}}.mini-chat{background:${look.page[1]}!important}.mini-chat .foot{display:none}.mini-chat .table,.mini-chat pre{overflow:visible}}`,
].join("");

export const styleSheet = (look: Look): string => {
  const v = `--p1:${look.page[0]};--p2:${look.page[1]};--ink:${look.ink};--soft:${look.soft};--hair:${look.hair};--accent:${look.accent};--you:${look.you || "transparent"};--you-ink:${look.youInk};--card:${look.card || "transparent"};--code:${look.code};--code-ink:${look.codeInk};--sans:${SANS};--mono:${MONO};--face:${look.serif ? SERIF : SANS}`;
  return `${BASE}${OWN[look.id]}.mini-chat{${v}}`;
};
