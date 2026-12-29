// What the look with a keyboard and a screen reader found (ease.ts), put right before the app is handed over
// (docs/design/builder-ease.md). Most of it needs no model: words that are too faint get a colour that reads well in light and in
// dark, a button that is only a sign gets the name the page itself gives away, a part whose focus nobody can see gets the ring.
// `easeByCode` writes those into the page. The rest is one short turn for the model (`easeMessages`). Neither is kept on trust: the
// engine (engine.ts `makeEasy`) looks again, and keeps a change only when the app works as before and less is wrong. Pure.
import { nameFor, withName, withRule } from "../testFix";
import { CLEAR_WEIGHT, isClear } from "./clear";
import { byWeight, type EaseFinding, type EaseKind, easeMessage } from "./ease";
import { EDIT_PROMPT_TOKEN_BUDGET, estimateTokens, type PromptMessage, systemPrompt } from "./prompt";

/** How much each kind counts: 3 shuts somebody out, 2 is in the way, 1 is a flaw. */
const WEIGHT: Readonly<Record<EaseKind, number>> = { reach: 3, keys: 3, dialog: 3, name: 3, field: 3, contrast: 2, ring: 2, lost: 2, said: 2, state: 2, picture: 1, order: 1, heading: 1, ...CLEAR_WEIGHT };
export const easeScore = (all: readonly EaseFinding[]): number => all.reduce((n, f) => n + WEIGHT[f.kind], 0);
/** A turn of the model is only worth its time when what is left adds up to at least this. */
export const EASE_MIN_SCORE = 2;
/** The most findings one turn is given, and the most it may write. */
export const MAX_EASE_POINTS = 12;
export const EASE_MAX_TOKENS = 6000;

/** The same finding in another version of the app. */
const same = (a: EaseFinding, b: EaseFinding): boolean => a.kind === b.kind && (a.sel || b.sel ? a.sel === b.sel && a.part === b.part : a.what === b.what && a.where === b.where);
/** What is wrong now and was not before: a change answers for what it brought, not for what the person already lives with. */
export const newFindings = (now: readonly EaseFinding[], before: readonly EaseFinding[]): EaseFinding[] => now.filter((f) => !before.some((b) => same(f, b)));

/** The person said how it should be coloured: the words keep that, and the person is told when they are hard to read. */
export const asksColour = (ask: string): boolean =>
  /\b(?:colou?rs?|grey|gray|white|black|red|blue|green|yellow|orange|pink|purple|teal|gold|silver|beige|brown|pale|faint|faded|pastel|light(?:er)?|dark(?:er)?|contrast)\b|#[0-9a-f]{3,8}\b/i.test(ask);

const paint = (ok: string): string => {
  const [colour = "", part] = ok.split(" ");
  const own = colour.startsWith("#") ? colour : `var(${colour})`;
  return part ? `color-mix(in srgb, ${own} ${part}%, var(--text))` : own;
};
/** The rule that makes words readable, or null when none is sure to be right for all the parts it would reach. */
function inkRule(f: EaseFinding): string | null {
  if (!f.sel) return null;
  // A mix keeps the part's own colour, so it does no harm to those like it that could be read. A plain colour would.
  const wide = (f.reach ?? 0) > (f.hits ?? 0) * 2 + 1;
  const ok = f.ok?.find((v) => v === "solid" || v.includes(" ") || !wide);
  if (!ok) return null;
  if (ok === "solid") return `${f.sel} { opacity: 1 !important; }`;
  return `${f.sel}${f.part === "placeholder" ? "::placeholder" : ""} { ${f.part === "fill" ? "fill" : "color"}: ${paint(ok)} !important; }`;
}
const RING = "outline: 2px solid var(--accent) !important; outline-offset: 2px;";

export interface EaseByCode {
  html: string;
  /** How many of the findings it wrote something for. */
  tried: number;
}
/** The page with what code can put right by itself. */
export function easeByCode(html: string, findings: readonly EaseFinding[]): EaseByCode {
  let page = html, tried = 0;
  const take = (next: string | null) => { if (next && next !== page) { page = next; tried += 1; } };
  const rules = new Set<string>();
  const rule = (text: string | null) => { if (text && !rules.has(text)) { rules.add(text); take(withRule(page, text)); } };
  for (const f of findings) {
    if (f.kind === "contrast") rule(inkRule(f));
    else if (f.kind === "ring") {
      // A box or a dot that is drawn by its label shows the ring there.
      const drawn = /^<input\b[^>]*\stype="(?:checkbox|radio)"/i.test(f.tag);
      rule(f.sel ? `${f.sel}:focus-visible${drawn ? `, label:has(${f.sel}:focus-visible)` : ""} { ${RING} }` : `:is(a, button, input, select, textarea, summary, [tabindex]):focus-visible { ${RING} }`);
    } else if (f.kind === "name" || f.kind === "field") {
      const seen = { what: f.kind === "field" ? "field" : f.note === "link" ? "link" : "button", tag: f.tag, ...(f.near ? { near: f.near } : {}), ...(f.glyph ? { glyph: f.glyph } : {}), ...(f.inForm ? { inForm: true } : {}) };
      const name = nameFor(seen);
      if (name) take(withName(page, seen, name));
    }
  }
  return { html: page, tried };
}

export const EASE_TEXT = `The app works. It was tried with a keyboard and no mouse, with a screen reader, and its colours were measured in light and in dark. Below is what somebody who works that way would trip over, and what puts each right.
Put every one right in the code that draws it, so that it also holds for parts drawn later. Change nothing else: how the app looks to a person with a mouse, its words, records, calculations, ids and functions stay as they are.
- A row or card that opens: put a real <button> round its title, or give the row tabindex="0", role="button" and a keydown handler for Enter and Space.
- A name for a button in a list says which one: aria-label="Delete \${item.name}", escaped like the other text.
- Do not touch the style element marked data-mini-style, or the header.
Reply with edit blocks only, at most ten, in exactly this format:
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE
SEARCH text must match the current file character for character and be unique in it. If nothing needs doing, reply @@OK.`;

/** Added when an empty, waiting or failed screen is among them (clear.ts). */
export const CLEAR_TEXT = `It was also opened with nothing in it, with a search that finds nothing, with a website that is slow and then away, and by somebody who may only look. Where a point below is about that, the words on the screen are what is to change:
- One line in everyday words on what is going on, and one button for what to do next, in the place where the content would be. No codes, no "error", no blame.
- A button that tries again runs the same function as the first time.`;

/** The turn on its own: the build prompt, the file and what was found. Null when it does not fit the budget. */
export function easeMessages(html: string, findings: readonly EaseFinding[]): PromptMessage[] | null {
  const worst = byWeight(findings).sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]).slice(0, MAX_EASE_POINTS);
  const points = worst.map((f) => `- ${easeMessage(f)}${f.tag && f.kind !== "heading" ? ` It is drawn as ${f.tag}` : ""}`);
  const messages: PromptMessage[] = [
    { role: "system", content: systemPrompt() },
    { role: "user", content: `The app's current file:\n${html}\n\n${EASE_TEXT}${worst.some((f) => isClear(f.kind)) ? `\n\n${CLEAR_TEXT}` : ""}\n\nWhat was found:\n${points.join("\n")}` },
  ];
  return messages.reduce((n, m) => n + estimateTokens(m.content), 0) <= EDIT_PROMPT_TOKEN_BUDGET ? messages : null;
}
