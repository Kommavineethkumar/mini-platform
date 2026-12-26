// Emoji and symbols for the command palette (flow SRC-11): a static list kept in the repo, nothing downloaded. Each entry has
// a searchable name, a few aliases (what people type: "->", "ne", "alt", "rupee") and its group; the group and the code point
// are searchable too ("greek", "U+2192"). The palette's Emoji scope lists them all; the All scope shows only a few strong matches.
import { asciiMask, tokenScore } from "../../state/rank";
import { fold } from "../../state/words";

export type SymbolGroup = "Emoji" | "Arrows" | "Maths" | "Currency" | "Typography" | "Keyboard" | "Greek";
export interface SymbolEntry { name: string; value: string; aliases: string[]; group: SymbolGroup }

/** `[value, name, aliases separated by spaces]`, by group. */
type Row = readonly [string, string, string?];

const EMOJI: readonly Row[] = [
  ["😄", "Smile", ":smile happy"],
  ["😀", "Grinning face", ":grin happy"],
  ["🙂", "Slightly smiling face", ":slight_smile smile"],
  ["😂", "Face with tears of joy", ":joy lol laugh"],
  ["😉", "Winking face", ":wink"],
  ["😅", "Grinning face with sweat", ":sweat_smile phew"],
  ["🤔", "Thinking face", ":thinking hmm"],
  ["😢", "Crying face", ":cry sad"],
  ["❤️", "Heart", ":heart love"],
  ["👍", "Thumbs up", ":thumbsup :+1 yes ok"],
  ["👎", "Thumbs down", ":thumbsdown :-1 no"],
  ["👏", "Clapping hands", ":clap applause"],
  ["🙏", "Folded hands", ":pray thanks please"],
  ["👋", "Waving hand", ":wave hi hello bye"],
  ["👀", "Eyes", ":eyes looking"],
  ["🎉", "Party", ":tada celebration"],
  ["🔥", "Fire", ":fire lit"],
  ["🚀", "Rocket", ":rocket launch"],
  ["🚢", "Ship", ":ship shipped boat"],
  ["✨", "Sparkles", ":sparkles new"],
  ["💡", "Light bulb", ":bulb idea"],
  ["💯", "Hundred points", ":100 perfect"],
  ["✅", "Check mark button", ":white_check_mark done"],
  ["❌", "Cross mark", ":x wrong"],
  ["⚠️", "Warning", ":warning caution"],
  ["📌", "Pushpin", ":pushpin pin"],
  ["📎", "Paperclip", ":paperclip attach"],
  ["🐛", "Bug", ":bug"],
  ["🎯", "Direct hit", ":dart target"],
  ["⭐", "Star emoji", ":star"],
];

const ARROWS: readonly Row[] = [
  ["→", "Right arrow", "-> arrow"],
  ["←", "Left arrow", "<- arrow"],
  ["↑", "Up arrow", "arrow"],
  ["↓", "Down arrow", "arrow"],
  ["↔", "Left right arrow", "<-> arrow"],
  ["↕", "Up down arrow", "arrow"],
  ["↖", "North west arrow", "up-left arrow"],
  ["↗", "North east arrow", "up-right arrow"],
  ["↘", "South east arrow", "down-right arrow"],
  ["↙", "South west arrow", "down-left arrow"],
  ["⇒", "Right double arrow", "=> implies"],
  ["⇐", "Left double arrow", "<== implied"],
  ["⇑", "Up double arrow"],
  ["⇓", "Down double arrow"],
  ["⇔", "Left right double arrow", "<=> iff equivalent"],
  ["⇕", "Up down double arrow"],
  ["⟶", "Long right arrow", "--> arrow"],
  ["⟵", "Long left arrow", "<-- arrow"],
  ["⟷", "Long left right arrow", "<--> arrow"],
  ["⟹", "Long right double arrow", "==> implies"],
  ["⟸", "Long left double arrow"],
  ["⟺", "Long left right double arrow", "iff"],
  ["↩", "Left arrow with hook", "return back"],
  ["↪", "Right arrow with hook", "forward"],
  ["↻", "Clockwise arrow", "refresh reload redo"],
  ["↺", "Anticlockwise arrow", "undo counterclockwise"],
  ["⤴", "Arrow curving up"],
  ["⤵", "Arrow curving down"],
  ["➜", "Heavy round-tipped right arrow", "arrow"],
  ["➔", "Heavy wide right arrow", "arrow"],
  ["⇄", "Right over left arrows", "swap exchange"],
  ["⇆", "Left over right arrows", "swap"],
  ["⇅", "Up down arrows", "sort"],
  ["↦", "Maps to", "|-> mapsto"],
  ["↠", "Two-headed right arrow", "surjection onto"],
  ["↣", "Right arrow with tail", "injection"],
  ["⇢", "Dashed right arrow"],
  ["⇠", "Dashed left arrow"],
  ["⇉", "Right paired arrows"],
  ["⇇", "Left paired arrows"],
  ["▶", "Right triangle", "play"],
  ["◀", "Left triangle", "reverse"],
  ["▲", "Up triangle"],
  ["▼", "Down triangle"],
  ["▸", "Small right triangle", "disclosure"],
  ["▾", "Small down triangle", "disclosure dropdown"],
];

const MATHS: readonly Row[] = [
  ["±", "Plus minus", "+- plusminus"],
  ["∓", "Minus plus", "-+"],
  ["×", "Multiplication sign", "times multiply x"],
  ["÷", "Division sign", "divide"],
  ["−", "Minus sign", "minus subtract"],
  ["⋅", "Dot operator", "cdot multiply"],
  ["∗", "Asterisk operator", "convolution"],
  ["√", "Square root", "sqrt radical"],
  ["∛", "Cube root", "cbrt"],
  ["∜", "Fourth root"],
  ["∞", "Infinity", "inf infinite"],
  ["≈", "Almost equal to", "approx ~="],
  ["≠", "Not equal to", "!= ne neq"],
  ["≡", "Identical to", "equiv congruent"],
  ["≢", "Not identical to"],
  ["≤", "Less than or equal to", "<= le leq"],
  ["≥", "Greater than or equal to", ">= ge geq"],
  ["≪", "Much less than", "<< ll"],
  ["≫", "Much greater than", ">> gg"],
  ["∝", "Proportional to", "propto"],
  ["∼", "Tilde operator", "sim similar"],
  ["≅", "Approximately equal to", "cong"],
  ["≃", "Asymptotically equal to", "simeq"],
  ["≔", "Colon equals", ":= defined assign"],
  ["∑", "Summation", "sum sigma"],
  ["∏", "Product", "prod"],
  ["∐", "Coproduct", "coprod"],
  ["∫", "Integral", "int"],
  ["∬", "Double integral", "iint"],
  ["∭", "Triple integral", "iiint"],
  ["∮", "Contour integral", "oint"],
  ["∂", "Partial differential", "partial derivative"],
  ["∇", "Nabla", "del gradient"],
  ["∆", "Increment", "change delta"],
  ["∀", "For all", "forall"],
  ["∃", "There exists", "exists"],
  ["∄", "There does not exist", "nexists"],
  ["∅", "Empty set", "emptyset null"],
  ["∈", "Element of", "in member"],
  ["∉", "Not an element of", "notin"],
  ["∋", "Contains as member", "ni"],
  ["⊂", "Subset of", "subset"],
  ["⊃", "Superset of", "supset"],
  ["⊆", "Subset of or equal to", "subseteq"],
  ["⊇", "Superset of or equal to", "supseteq"],
  ["⊄", "Not a subset of"],
  ["∩", "Intersection", "cap"],
  ["∪", "Union", "cup"],
  ["∧", "Logical and", "and wedge"],
  ["∨", "Logical or", "or vee"],
  ["¬", "Not sign", "not negation"],
  ["⊕", "Circled plus", "xor oplus"],
  ["⊗", "Circled times", "otimes tensor"],
  ["⊥", "Up tack", "perpendicular bottom false"],
  ["⊤", "Down tack", "top true"],
  ["⊢", "Right tack", "proves turnstile"],
  ["⊨", "True", "models entails"],
  ["∥", "Parallel to", "parallel"],
  ["∠", "Angle"],
  ["∘", "Ring operator", "compose circ"],
  ["∴", "Therefore"],
  ["∵", "Because", "since"],
  ["°", "Degree sign", "deg degrees"],
  ["′", "Prime", "minutes feet"],
  ["″", "Double prime", "seconds inches"],
  ["‰", "Per mille sign", "permille"],
  ["‱", "Per ten thousand sign", "basis point"],
  ["½", "One half", "1/2 half"],
  ["⅓", "One third", "1/3 third"],
  ["⅔", "Two thirds", "2/3"],
  ["¼", "One quarter", "1/4 quarter"],
  ["¾", "Three quarters", "3/4"],
  ["⅛", "One eighth", "1/8"],
  ["⁰", "Superscript zero", "^0"],
  ["¹", "Superscript one", "^1"],
  ["²", "Superscript two", "^2 squared"],
  ["³", "Superscript three", "^3 cubed"],
  ["⁴", "Superscript four", "^4"],
  ["⁵", "Superscript five", "^5"],
  ["⁶", "Superscript six", "^6"],
  ["⁷", "Superscript seven", "^7"],
  ["⁸", "Superscript eight", "^8"],
  ["⁹", "Superscript nine", "^9"],
  ["⁺", "Superscript plus", "^+"],
  ["⁻", "Superscript minus", "^-"],
  ["ⁿ", "Superscript n", "^n"],
  ["₀", "Subscript zero", "_0"],
  ["₁", "Subscript one", "_1"],
  ["₂", "Subscript two", "_2"],
  ["₃", "Subscript three", "_3"],
  ["₄", "Subscript four", "_4"],
  ["₅", "Subscript five", "_5"],
  ["₆", "Subscript six", "_6"],
  ["₇", "Subscript seven", "_7"],
  ["₈", "Subscript eight", "_8"],
  ["₉", "Subscript nine", "_9"],
  ["ℕ", "Natural numbers", "naturals"],
  ["ℤ", "Integers", "integers"],
  ["ℚ", "Rational numbers", "rationals"],
  ["ℝ", "Real numbers", "reals"],
  ["ℂ", "Complex numbers", "complex"],
  ["ℵ", "Alef symbol", "aleph"],
  ["⌊", "Left floor", "floor"],
  ["⌋", "Right floor", "floor"],
  ["⌈", "Left ceiling", "ceil ceiling"],
  ["⌉", "Right ceiling", "ceil ceiling"],
  ["⟨", "Left angle bracket", "langle"],
  ["⟩", "Right angle bracket", "rangle"],
  ["‖", "Double vertical line", "norm"],
  ["ℓ", "Script small l", "ell litre"],
  ["ℏ", "Planck constant over two pi", "hbar"],
];

const CURRENCY: readonly Row[] = [
  ["€", "Euro sign", "eur euro"],
  ["£", "Pound sign", "gbp pound sterling"],
  ["¥", "Yen sign", "jpy yen yuan cny"],
  ["$", "Dollar sign", "usd dollar"],
  ["¢", "Cent sign", "cent"],
  ["₹", "Indian rupee sign", "inr rupee"],
  ["₩", "Won sign", "krw won"],
  ["₽", "Ruble sign", "rub ruble rouble"],
  ["₺", "Turkish lira sign", "try lira"],
  ["₴", "Hryvnia sign", "uah hryvnia"],
  ["₦", "Naira sign", "ngn naira"],
  ["₱", "Peso sign", "php peso"],
  ["₫", "Dong sign", "vnd dong"],
  ["₪", "New shekel sign", "ils shekel"],
  ["₸", "Tenge sign", "kzt tenge"],
  ["₡", "Colon sign", "crc colon"],
  ["₲", "Guarani sign", "pyg guarani"],
  ["₵", "Cedi sign", "ghs cedi"],
  ["₭", "Kip sign", "lak kip"],
  ["₮", "Tugrik sign", "mnt tugrik"],
  ["₼", "Manat sign", "azn manat"],
  ["₾", "Lari sign", "gel lari"],
  ["₿", "Bitcoin sign", "btc bitcoin"],
  ["฿", "Baht sign", "thb baht"],
  ["៛", "Riel sign", "khr riel"],
  ["﷼", "Rial sign", "rial riyal"],
  ["₣", "French franc sign", "franc"],
  ["₤", "Lira sign", "lira"],
  ["₧", "Peseta sign", "peseta"],
  ["¤", "Currency sign", "generic money"],
];

const TYPOGRAPHY: readonly Row[] = [
  ["…", "Ellipsis", "... dots"],
  ["–", "En dash", "-- ndash range"],
  ["—", "Em dash", "--- mdash"],
  ["‑", "Non-breaking hyphen", "nbhyphen"],
  [" ", "Non-breaking space", "nbsp"],
  ["•", "Bullet", "bullet point"],
  ["◦", "White bullet", "bullet"],
  ["‣", "Triangular bullet", "bullet"],
  ["·", "Middle dot", "interpunct centre dot"],
  ["¶", "Pilcrow", "paragraph"],
  ["§", "Section sign", "section"],
  ["†", "Dagger", "dagger footnote"],
  ["‡", "Double dagger", "footnote"],
  ["©", "Copyright sign", "(c) copyright"],
  ["®", "Registered sign", "(r) registered"],
  ["™", "Trade mark sign", "tm trademark"],
  ["℠", "Service mark", "sm"],
  ["℗", "Sound recording copyright", "(p)"],
  ["“", "Left double quotation mark", "quote ldquo"],
  ["”", "Right double quotation mark", "quote rdquo"],
  ["‘", "Left single quotation mark", "quote lsquo"],
  ["’", "Right single quotation mark", "apostrophe rsquo"],
  ["„", "Low double quotation mark", "quote german"],
  ["‚", "Low single quotation mark", "quote"],
  ["«", "Left guillemet", "quote french laquo"],
  ["»", "Right guillemet", "quote french raquo"],
  ["‹", "Single left guillemet", "quote"],
  ["›", "Single right guillemet", "quote"],
  ["¡", "Inverted exclamation mark", "spanish"],
  ["¿", "Inverted question mark", "spanish"],
  ["‽", "Interrobang", "?!"],
  ["№", "Numero sign", "number no"],
  ["℃", "Degree Celsius", "celsius centigrade"],
  ["℉", "Degree Fahrenheit", "fahrenheit"],
  ["µ", "Micro sign", "micro"],
  ["℅", "Care of", "c/o"],
  ["⁂", "Asterism"],
  ["※", "Reference mark", "komejirushi"],
  ["⁄", "Fraction slash", "fraction"],
  ["✓", "Check mark", "check tick"],
  ["✔", "Heavy check mark", "check tick"],
  ["✗", "Ballot x", "cross x"],
  ["✘", "Heavy ballot x", "cross x"],
  ["★", "Black star", "star"],
  ["☆", "White star", "star"],
  ["♥", "Heart suit", "heart"],
  ["♦", "Diamond suit", "diamond"],
  ["♣", "Club suit", "club"],
  ["♠", "Spade suit", "spade"],
  ["☐", "Ballot box", "checkbox empty todo"],
  ["☑", "Ballot box with check", "checkbox checked done"],
  ["☒", "Ballot box with x", "checkbox crossed"],
];

const KEYBOARD: readonly Row[] = [
  ["⌘", "Command", "cmd command mod"],
  ["⌥", "Option", "alt option"],
  ["⇧", "Shift", "shift"],
  ["⌃", "Control", "ctrl control"],
  ["⇪", "Caps Lock", "capslock"],
  ["⇥", "Tab", "tab"],
  ["⇤", "Back tab", "shift-tab"],
  ["↵", "Return", "enter return"],
  ["⏎", "Return symbol", "enter"],
  ["⌤", "Enter key", "enter numpad"],
  ["⌫", "Delete", "backspace delete"],
  ["⌦", "Forward delete", "del delete"],
  ["⎋", "Escape", "esc escape"],
  ["⏏", "Eject", "eject"],
  ["␣", "Space key", "space spacebar"],
  ["⇞", "Page up", "pgup"],
  ["⇟", "Page down", "pgdn"],
  ["⇱", "Home", "home"],
  ["⇲", "End", "end"],
  ["⌧", "Clear", "clear"],
  ["⏻", "Power", "power on off"],
  ["⌨", "Keyboard", "keyboard"],
  ["⏯", "Play or pause", "media play pause"],
  ["⏸", "Pause", "media"],
  ["⏹", "Stop", "media"],
  ["⏺", "Record", "media"],
  ["⏮", "Previous track", "media rewind"],
  ["⏭", "Next track", "media skip"],
  ["⏪", "Rewind", "media"],
  ["⏩", "Fast forward", "media"],
];

/** Greek letters, capital and small, plus the common variant forms. */
const GREEK_NAMES = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega"];
const GREEK: Row[] = GREEK_NAMES.flatMap((n, i): Row[] => {
  // Α (U+0391) to Ω (U+03A9); U+03A2 is unassigned (there is no capital final sigma), so the capitals from sigma on skip it.
  const cap = 0x391 + i + (i >= 17 ? 1 : 0);
  const word = n[0].toUpperCase() + n.slice(1);
  return [[String.fromCodePoint(cap), `Greek capital ${n}`, `${word} ${n}`], [String.fromCodePoint(cap + 0x20), `Greek small ${n}`, n]];
});
GREEK.push(
  ["ς", "Greek small final sigma", "sigma final"],
  ["ϑ", "Greek theta symbol", "theta vartheta"],
  ["ϕ", "Greek phi symbol", "phi varphi"],
  ["ϵ", "Greek lunate epsilon", "epsilon varepsilon"],
  ["ϖ", "Greek pi symbol", "pi varpi"],
);

const GROUPS: readonly [SymbolGroup, readonly Row[]][] = [
  ["Emoji", EMOJI], ["Arrows", ARROWS], ["Maths", MATHS], ["Currency", CURRENCY], ["Typography", TYPOGRAPHY], ["Keyboard", KEYBOARD], ["Greek", GREEK],
];

export const SYMBOLS: readonly SymbolEntry[] = GROUPS.flatMap(([group, rows]) =>
  rows.map(([value, name, aliases]) => ({ value, name, group, aliases: aliases ? aliases.split(" ") : [] })));

/** "U+2192" for the first code point of a symbol (the emoji's own, before any variation selector). */
export const codePoint = (value: string) => `U+${(value.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/** What a symbol is found by: its name, its aliases, its group, its code point and the character itself. */
export const symbolWords = (s: SymbolEntry): string[] => [s.name, ...s.aliases, s.group, codePoint(s.value), s.value];

/** The least a word must match by (a word starts with it, or it is inside) for a symbol to show in the All scope. */
const STRONG = 45;

/** The words of every symbol with the letters each has: made at the first search, then kept, since no key changes them. */
let read: { words: { text: string; mask: number }[] }[] | null = null;
const readSymbols = () => (read ??= SYMBOLS.map((s) => ({ words: symbolWords(s).map((text) => ({ text, mask: asciiMask(fold(text)) })) })));

/**
 * Symbols every typed word matches strongly (each word starts or is inside the name, an alias, the group or the code point),
 * best first, at most `limit`: what the All scope shows, so a few hundred symbols never crowd out apps and actions. Needs two
 * characters, or the symbol itself.
 */
export function symbolMatches(query: string, limit = 5): SymbolEntry[] {
  const q = query.trim();
  if (!q) return [];
  // A word without one of the letters typed cannot match as well as `STRONG` asks, so it is not scored.
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean).map((text) => ({ text, mask: asciiMask(text) }));
  const symbols = readSymbols();
  const scored: { s: SymbolEntry; score: number; i: number }[] = [];
  SYMBOLS.forEach((s, i) => {
    if (q === s.value) { scored.push({ s, score: 1000, i }); return; }
    if (q.length < 2) return;
    const { words } = symbols[i];
    let total = 0;
    for (const tk of tokens) {
      let best = 0;
      for (const w of words) if ((w.mask & tk.mask) === tk.mask) best = Math.max(best, tokenScore(tk.text, w.text));
      if (best < STRONG) return;
      total += best;
    }
    scored.push({ s, score: total, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit).map((r) => r.s);
}
