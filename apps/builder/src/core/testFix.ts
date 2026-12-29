// Putting right what a test found (Test and fix, docs/design/builder-test.md). Some of it needs no model: words that are too faint
// get a colour that follows light and dark, a wide table gets its own scrolling, a small button grows, a button with no name gets
// one that the page itself gives away. `quickFixes` writes those into the page. None of them is kept on trust: the caller tests the
// changed page first (ui/useTestFix.ts), and one that did not help, or broke something else, is dropped. The rest is one change for
// Builder to make (`askFor`), like any that the person asks for. Pure.
import { TOUCH_UNDER, type Finding, type Seen, type SizeId } from "./testRun";

export interface QuickFix { html: string; say: string }

const BLOCK = '<style id="fit-and-finish">';

/** The page with one more rule, after its own. Rules a test wrote stand together, in one block. */
export function withRule(html: string, rule: string): string | null {
  const at = html.indexOf(BLOCK);
  if (at >= 0) {
    const end = html.indexOf("</style>", at);
    return end < 0 ? null : `${html.slice(0, end)}${rule}\n${html.slice(end)}`;
  }
  const head = html.search(/<\/head>/i);
  const last = html.toLowerCase().lastIndexOf("</style>");
  const put = head >= 0 ? head : last >= 0 ? last + "</style>".length : -1;
  return put < 0 ? null : `${html.slice(0, put)}${BLOCK}\n${rule}\n</style>\n${html.slice(put)}`;
}

const UNDER: Record<SizeId, number | null> = { phone: TOUCH_UNDER, tablet: 1023, wide: null, own: null };
/** The rule only for the sizes that need it, so the app looks the same everywhere else. */
function atSizes(f: Finding, body: string): string {
  const widest = f.sizes.map((s) => UNDER[s]).reduce<number | null>((a, b) => (a === null || b === null ? null : Math.max(a, b)), 0);
  return widest ? `@media (max-width: ${widest}px) { ${body} }` : body;
}

const ICON_WORDS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:del|delete|trash)\b/, "Delete"], [/\bremove\b/, "Remove"], [/\b(?:edit|pencil)\b/, "Edit"], [/\b(?:close|dismiss)\b/, "Close"], [/\b(?:add|plus)\b/, "Add"],
  [/\b(?:prev|previous|back)\b/, "Previous"], [/\bnext\b/, "Next"], [/\bsearch\b/, "Search"], [/\b(?:menu|more|options)\b/, "More"], [/\b(?:settings|gear)\b/, "Settings"],
  [/\b(?:save)\b/, "Save"], [/\b(?:copy)\b/, "Copy"], [/\b(?:play)\b/, "Play"], [/\b(?:pause)\b/, "Pause"], [/\b(?:reset)\b/, "Reset"], [/\b(?:done|check|complete)\b/, "Mark as done"],
];
const plain = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase();
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? "";

/** What a name is worked out from. */
export type Unnamed = Pick<Seen, "what" | "tag" | "near" | "glyph" | "inForm">;
/** The name the page itself gives away: the words beside a field, what its code calls it, the sign on a button. */
export function nameFor(s: Unnamed): string | null {
  const called = plain([attr(s.tag, "id"), attr(s.tag, "class"), attr(s.tag, "data-action"), attr(s.tag, "data-act"), attr(s.tag, "name")].join(" "));
  if (s.what === "button" || s.what === "link") {
    const known = ICON_WORDS.find(([re]) => re.test(called))?.[1];
    if (known) return known;
    if (s.glyph && /^[×✕✖]/.test(s.glyph)) return s.inForm ? "Close" : "Remove";
    return s.glyph && /^[⋯⋮…☰]/.test(s.glyph) ? "More" : null;
  }
  const near = (s.near ?? "").replace(/[:*]+\s*$/, "").trim();
  if (near && near.length <= 32 && /\p{L}/u.test(near)) return near;
  const by = plain(attr(s.tag, "name") || attr(s.tag, "id")).replace(/\b(?:input|field|new|txt|inp|sel|select|box)\b/g, "").trim();
  return /^[a-z][a-z ]{2,24}$/.test(by) ? by.charAt(0).toUpperCase() + by.slice(1) : null;
}

/** Every place the page writes this part, given the name. Null when it can't be told from other parts, or is not written as markup. */
export function withName(html: string, s: Pick<Seen, "tag">, name: string): string | null {
  const tag = /^<([a-z]+)/i.exec(s.tag)?.[1];
  const key = (["id", "data-action", "data-act", "name", "class"] as const).map((k) => [k, attr(s.tag, k)] as const).find(([, v]) => v && /^[\w -]+$/.test(v));
  if (!tag || !key || /["'<>\\&`$]/.test(name)) return null;
  const value = key[0] === "class" ? key[1].split(" ")[0] : key[1];
  let n = 0;
  // The quotes the page used there, also as they stand in a script's own words (\").
  const re = new RegExp(`<${tag}\\b(?=[^>]*\\s${key[0]}=(\\\\?["'])(?:[^"'>]*\\s)?${value}(?:\\s[^"'>]*)?\\1)(?![^>]*\\saria-label(?:ledby)?=)`, "gi");
  const out = html.replace(re, (m, quote: string) => { n += 1; return `${m} aria-label=${quote}${name}${quote}`; });
  return n ? out : null;
}

/** Changes that may put a problem right without a model, the likeliest first. Each is tested before it is kept. */
export function quickFixes(html: string, f: Finding): QuickFix[] {
  const s = f.first;
  if (!s) return [];
  const rules = (list: readonly (readonly [body: string, say: string])[]) => list.flatMap(([body, say]) => {
    const next = s.sel ? withRule(html, atSizes(f, `${s.sel} { ${body} }`)) : null;
    return next ? [{ html: next, say }] : [];
  });
  switch (f.kind) {
    case "side":
      if (s.what === "table") return rules([["display: block !important; width: 100% !important; max-width: 100% !important; overflow-x: auto !important;", "Gave the table its own scrolling, so the page stays in place."]]);
      return rules([
        ["min-width: 0 !important; max-width: 100% !important; box-sizing: border-box !important; overflow-wrap: anywhere;", "Made it as wide as the screen at most."],
        ...(s.grid ? [["min-width: 0 !important; max-width: 100% !important; box-sizing: border-box !important; flex-wrap: wrap !important; grid-template-columns: minmax(0, 1fr) !important;", "Let its parts go under each other where there is no room."] as const] : []),
      ]);
    case "cut": return rules([["white-space: normal !important; height: auto !important; max-height: none !important; overflow-wrap: anywhere;", "Gave the words the room they need."]]);
    case "tap": return rules([[`${s.line ? "display: inline-flex !important; align-items: center; justify-content: center; " : ""}min-height: 40px !important; min-width: 40px !important;`, "Made it large enough for a finger."]]);
    case "faint":
    case "vanish":
      // A rule that would also colour words nobody complained of is not certain to be right.
      return s.reach > f.count + 1 ? [] : rules((s.ok ?? []).map((v) => [`color: var(${v}) !important;`, "Gave the words a colour that can be read in light and dark."] as const));
    case "name": {
      const name = nameFor(s), next = name ? withName(html, s, name) : null;
      return next ? [{ html: next, say: `Named it “${name}” for people who listen to the screen.` }] : [];
    }
    default: return [];
  }
}

/** Whether there may be a way without a model. */
export const mayFixAlone = (html: string, f: Finding): boolean => quickFixes(html, f).length > 0;

const HOW: Partial<Record<Finding["kind"], string>> = {
  side: "Let it shrink, wrap or scroll inside itself, so the page never scrolls sideways.",
  cut: "Give the words room, let them wrap, or end them with an ellipsis.",
  tap: "Make it at least 40 px high and wide on a narrow screen.",
  faint: "Use var(--text) or var(--muted) on the page's own backgrounds and var(--on-accent) on accent fills, so it reads well in light and in dark.",
  vanish: "Use the colour variables instead of fixed colours, so it reads well in light and in dark.",
  name: "Give it a label or an aria-label that says what it is for.",
  blank: "Say what the screen is for and what to do first when it has nothing to show.",
  overlap: "Give each its own space.",
  error: "Find the cause and put it right, and make sure the button or screen does what it should.",
  start: "The app must start and show its first screen.",
  job: "Mend the app so that its own test passes. Change that test only if the app is right and the test asks for something it was never meant to show.",
  example: "Trace what the button does, the sum and what is drawn, and correct the code, not the expected answer.",
};
const PX: Record<Exclude<SizeId, "own">, string> = { phone: "a phone (390 px wide)", tablet: "a tablet (768 px wide)", wide: "a wide screen (1280 px wide)" };

/** The change Builder is asked for: what was found, where, and to leave the rest alone. The person can read it in the chat. */
export function askFor(f: Finding, again = false): string {
  const sizes = f.sizes.flatMap((s) => (s === "own" ? [] : [PX[s]]));
  const where = [
    f.screens.length ? `the screen ${f.screens.map((s) => `“${s}”`).join(", ")}` : "",
    f.first?.opener ? `after pressing “${f.first.opener}”` : "",
    ["side", "cut", "tap", "overlap"].includes(f.kind) && sizes.length ? `on ${sizes.join(" and ")}` : "",
    f.themes.length === 1 && (f.kind === "faint" || f.kind === "vanish") ? `in ${f.themes[0]} mode` : "",
  ].filter(Boolean).join(", ");
  return [
    `A test of the app found this: ${f.title}. Put it right and leave everything else as it is.`,
    where && `- Where: ${where}`,
    `- What was measured: ${f.exact.replace(/\n/g, " ")}`,
    HOW[f.kind] && `- ${HOW[f.kind]}`,
    f.fills?.includes("awkward") && "- It shows only with records that are right but hard to show: very long names, one very long word without spaces, empty fields, very large, zero and negative numbers, far dates, or a link to a record that was deleted.",
    f.fills?.includes("lot") && "- It shows when the app has a few hundred records.",
    again && "- An earlier change for this did not help: the next test still found it. Look for another cause.",
  ].filter(Boolean).join("\n");
}

/** What the version says it is, in the app's own story. */
export const fixTitle = (f: Finding): string => `Fix: ${f.title}`;

/** What to do when a fix did not hold. */
export function nextStep(o: { model: boolean; tried: "alone" | "model" }): string {
  if (!o.model) return "The quick way did not hold, so your app is as it was. Connect a model and Builder can change the app itself.";
  return o.tried === "alone" ? "The quick way did not hold. Try again and Builder changes the app itself." : "The change is kept as a version. Try again for another way, or undo it and say in the chat what you want instead.";
}
