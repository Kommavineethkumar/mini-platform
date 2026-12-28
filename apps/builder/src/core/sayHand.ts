// Plain asks about a picked part, done at once (docs/design/builder-point.md, "Say it and it happens"): "make it red", "bigger and
// bold", "move it up" or "change it to “Save”" typed in the part's panel are the changes that the panel's own controls make, so they
// need no model, show at once and are undone like any other change by hand. What is said is read by a few fixed patterns, never guessed
// at: every word has to fit, or the ask goes to the model as it stands. The panel says what will happen before Enter is pressed.
// Pure: no DOM, no Preact.
import { contrast, hexRgb } from "./contrast";
import { isHex } from "./app/look";
import { type HandLook, LOOK_RANGE } from "./hand";

export type LookOver = { [K in keyof HandLook]?: HandLook[K] | undefined };
export type SayPlace = { do: "move"; by: "up" | "down" } | { do: "copy" | "remove" };
/** What an ask does to the part, and the same in words: "makes the text red and moves it up". */
export interface SayHand { look?: LookOver; words?: string; place?: SayPlace; says: string }

/** What there is to know of the part. */
export interface SayPart {
  kind: string;
  /** The app draws it as it runs, so a change is for all of its kind, and it has no place of its own. */
  drawn: boolean;
  /** It shows words. */
  texty: boolean;
  /** It stands in a line of text, as wide as its words. */
  inline: boolean;
  /** The parts beside it stand to its left and right. */
  row: boolean;
  /** The look it has by hand, and as it is drawn. */
  look: HandLook;
  now: { size: number; pad: number; around: number; corners: number; color: string; background: string };
  palette: readonly { name: string; label: string; drawn: string }[];
  /** Its one piece of text, when the person can change that here. */
  words?: string;
  canPlace: boolean;
  before: boolean;
  after: boolean;
}

/** For words: each reads on a light page and on a dark one. As a background each is the same, but for yellow. */
// style-ok: colors a person asks for by name in their own app
const COLOURS: Record<string, string> = { red: "#d92d20", orange: "#c2570c", yellow: "#8f6a00", green: "#1f8241", teal: "#0f7f79", blue: "#2f6fdb", purple: "#8a4fd8", violet: "#8a4fd8", pink: "#cf3a85", brown: "#96633b", gray: "#737780", grey: "#737780", black: "#000000", white: "#ffffff" }; // style-ok: as above
const YELLOW_FILL = "#f5cd47"; // style-ok: as above
/** How much of a color goes behind a part that holds others (as #rrggbbaa): the words and boxes in it have colors of their own, which
 *  a full one would drown. */
const SOFT = "2e";
/** Under this, words are hard to make out: then it is not done by itself. */
const LEAST = 3;

const KINDS: Record<string, string> = {
  button: "button", link: "link", heading: "heading|title|header", text: "text|paragraph|line|sentence", label: "label|text", picture: "picture|image|photo|icon", drawing: "drawing|chart|picture",
  row: "row|item|card|line", area: "area|box|card|section|part|panel|block", list: "list", table: "table", form: "form", menu: "menu", header: "header|bar|section", footer: "footer|bar|section", "text box": "text box|box|field|input", choice: "choice|field|dropdown", dialog: "dialog|window",
};
const WORDS = "(?:the |its |this |that )?(?:words?|text|label|title|name|wording|caption|heading)";
const QUOTE = /[“"„]([^“”"„]+)[”"]|(?<![\p{L}\d])[‘']([^‘’']+)[’'](?![\p{L}\d])/gu;
/** Words that ask for thinking, not for themselves. */
const ASKS = /\b(?:something|anything|shorter|longer|clearer|friendlier|nicer|better|simpler|more|less|like|instead|when|if|unless|depending|based|whatever|how|what|which|who|number|count|total|sum|name|current|today|date|time|user|than|as)\b|^(?:the|a|an|my|their|each|every|its|his|her|our)\b/i;
const FILLS = ["button", "area", "row", "header", "footer", "dialog"];
const INKS = ["heading", "text", "label", "link", "button"];

const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, Math.round(v)));

interface One { look?: LookOver; words?: string; place?: SayPlace; says: string }

export function sayHand(typed: string, p: SayPart): SayHand | null {
  const text = typed.replace(/\s+/g, " ").trim();
  if (!text || text.length > 160 || p.look.hidden && !/show/i.test(text)) return null;
  // What is in quotes is kept as it was typed and is not read as an ask.
  const kept: string[] = [];
  const plain = text.replace(QUOTE, (_all, a?: string, b?: string) => `\u0001${kept.push((a ?? b ?? "").trim()) - 1}\u0001`)
    .replace(/^(?:(?:please|just|now|can you|could you)[ ,]+)+/i, "").replace(/(?:,? (?:please|now))?[.!]*$/i, "");
  if (/[?“”"„:;()]/.test(plain)) return null;
  const all: One[] = [];
  for (const clause of plain.split(/,? (?:and then|and|then) |, /i)) {
    const one = clauseOf(clause.trim(), kept, p);
    if (!one) return null;
    all.push(one);
  }
  const out: SayHand = { says: "" };
  for (const [i, one] of all.entries()) {
    // The same thing asked for twice is not plain, and a part that moved or went has another place for what comes after.
    if (out.place || (one.words !== undefined && out.words !== undefined)) return null;
    if (one.look) { if (Object.keys(one.look).some((k) => out.look && k in out.look)) return null; out.look = { ...out.look, ...one.look }; }
    if (one.words !== undefined) out.words = one.words;
    if (one.place) out.place = one.place;
    out.says += `${i === 0 ? "" : i === all.length - 1 ? " and " : ", "}${i > 0 && one.says.startsWith("makes the text ") && all[i - 1]?.says.startsWith("makes the text ") ? one.says.slice(15) : one.says}`;
  }
  // The words have to be read on what is behind them.
  if (out.look && (out.look.color !== undefined || out.look.background !== undefined)) {
    const look = { ...p.look, ...out.look }, drawn = (v: string | undefined) => (!v || v === "transparent" ? "" : isHex(v) ? hexRgb(v) : p.palette.find((c) => v === `var(${c.name})`)?.drawn ?? "");
    const page = p.palette.find((c) => c.name === "--page")?.drawn ?? "", own = look.background === "transparent" ? page : drawn(look.background) || (contrast(p.now.background, p.now.background) ? p.now.background : page);
    if (look.color && (contrast(drawn(look.color), own) ?? 21) < LEAST) return null;
  }
  if (p.drawn) out.says += ", for all of them";
  return out;
}

function clauseOf(raw: string, kept: readonly string[], p: SayPart): One | null {
  if (!raw) return null;
  const kind = KINDS[p.kind] ?? p.kind, IT = `(?:(?:the|this|that) (?:${kind})|this one|that one|it|this|that)`;
  const is = (pattern: string) => new RegExp(`^(?:${pattern})$`, "i").exec(raw);

  // ---- what it says
  const quote = "\\u0001(\\d+)\\u0001", said = is(`(?:(?:make|let|have) ${IT} |${IT} should |change ${IT} to |it )?(?:say|read)s? ${quote}`) ?? is(`(?:change|rename|relabel|set|switch|turn) (?:${IT}|${WORDS})(?: to| as)? ${quote}`)
    ?? is(`(?:rename|relabel) (?:to |as )?${quote}`) ?? is(`(?:call|name|label) ${IT} ${quote}`);
  if (said) return wordsTo(kept[Number(said[1])] as string, p);
  if (raw.includes("\u0001")) return null;
  const free = is(`(?:(?:make|let|have) ${IT} |${IT} should |change ${IT} to )?(?:say|read) (.+)`) ?? is(`(?:change|set|switch) ${WORDS} to (.+)`) ?? is(`(?:rename|relabel) (?:${IT} )?(?:to |as )?(.+)`) ?? is(`(?:call|name|label) ${IT} (.+)`);
  if (free && !(colourOf(free[1] as string, p) && /^(?:change|set|switch)/i.test(raw))) {
    const to = free[1] as string;
    if (to.length > 40 || ASKS.test(to)) return null;
    return wordsTo(/^\p{Lu}/u.test(p.words ?? "") ? to.charAt(0).toUpperCase() + to.slice(1) : to, p);
  }

  // ---- where it stands
  const placed = (place: SayPlace, says: string): One | null => (p.canPlace && !p.drawn ? { place, says } : null);
  if (is(`(?:remove|delete|take out|get rid of|drop) ${IT}`)) return placed({ do: "remove" }, "takes it out");
  if (is(`(?:copy|duplicate|clone) ${IT}|(?:make|add) (?:a|another) copy(?: of ${IT})?`)) return placed({ do: "copy" }, "makes a copy of it");
  const move = is(`(?:move|put|bring|push) ${IT} (up|down|left|right|to the left|to the right)(?: (?:by )?(?:one|once|a|1)(?: (?:place|spot|step|bit))?)?`);
  if (move) {
    const way = (move[1] as string).toLowerCase().replace("to the ", ""), by = way === "up" || way === "left" ? "up" : "down";
    if ((way === "left" || way === "right") !== p.row || !(by === "up" ? p.before : p.after)) return null;
    return placed({ do: "move", by }, p.row ? `moves it to the ${way}` : `moves it ${way}`);
  }
  if (is(`hide ${IT}`)) return { look: { hidden: true }, says: "hides it" };
  if (is(`(?:show|unhide) ${IT}(?: again)?`)) return p.look.hidden ? { look: { hidden: undefined }, says: "shows it again" } : null;

  // ---- how it looks
  return lookOf(raw.toLowerCase().replace(/^(round|square) (?:off )?(?:the |its )?(corners|edges)$/, "$2 $1"), IT, p);
}

function wordsTo(to: string, p: SayPart): One | null {
  if (p.words === undefined || !to || to === p.words) return null;
  return { words: to, says: `changes the words to “${to}”` };
}

/** A color by its name: the app's own come first, then the usual ones. */
function colourOf(name: string, p: SayPart): { ink: string; fill: string; soft?: string; says: string } | null {
  const whole = name.toLowerCase().trim(), n = whole.replace(/^(?:the |my )?(?:app[’']?s )?/, "").replace(/ colou?r$/, "");
  // "Card" or "text" alone is a part, not a color.
  const own = /colou?r$/.test(whole) || n === "accent" || n in COLOURS ? p.palette.find((c) => c.label.toLowerCase() === n || c.name.toLowerCase() === `--${n.replace(/ /g, "-")}`) : undefined;
  if (own) return { ink: `var(${own.name})`, fill: `var(${own.name})`, says: n in COLOURS ? n : `the app’s ${own.label.toLowerCase()} color` };
  if (/^#[0-9a-f]{6}$/.test(n)) return { ink: n, fill: n, says: n };
  const hex = COLOURS[n];
  return hex ? { ink: hex, fill: n === "yellow" ? YELLOW_FILL : hex, ...(n === "black" || n === "white" ? {} : { soft: `${n === "yellow" ? YELLOW_FILL : hex}${SOFT}` }), says: n } : null; // style-ok: a color by its name
}

type Scope = "text" | "background" | "corners" | "size" | "";

function lookOf(raw: string, it: string, p: SayPart): One | null {
  const { look, now } = p, ink = p.texty && INKS.includes(p.kind), fill = FILLS.includes(p.kind) || (p.texty && INKS.includes(p.kind));

  // Said of the whole part, and only where it can be seen: words in a part that is as wide as they are cannot stand elsewhere in it.
  const at = new RegExp(`^(?:(center|centre) (?:${it}|the (?:text|words))|(?:align|put|move) (?:${it}|the (?:text|words)) (?:to the |in the |on the )?(left|right|cent(?:er|re)|middle)|(?:make (?:${it}|the (?:text|words)) )?(?:(left|right|cent(?:er|re))[- ]aligned|(center|centre)d))$`).exec(raw);
  if (at) {
    const way = at[1] ?? at[2] ?? at[3] ?? at[4] ?? "", to = way === "left" ? "start" : way === "right" ? "end" : "center";
    if (!["heading", "text", "label"].includes(p.kind) || !p.texty || p.inline || (p.row && /^(?:put|move)/.test(raw))) return null;
    return { look: { align: to }, says: to === "center" ? "centers the words" : `puts the words on the ${way}` };
  }

  const m = new RegExp(`^(?:(?:make|turn|set|change|give|paint|color|colour|let) )?(?:(${it})|(?:the |its )?(text colou?r|font colou?r|text size|font size|size|text|words|letters|font|background colou?r|background|fill|colou?r|corners|edges))? ?(?:(?:to be|to|be|in|an|with|a(?! (?:little|tiny|small|bit|tad|touch|lot))) )*(.+)$`).exec(raw);
  if (!m) return null;
  const named = m[2] ?? "", of = named.replace(/ colou?r$/, ""), scope: Scope = /size/.test(named) ? "size" : /background|fill/.test(of) ? "background" : /corners|edges/.test(of) ? "corners" : /text|words|letters|font/.test(of) ? "text" : "";
  const onlyColour = /colou?r$/.test(named), rest = m[3] as string;

  // Colors: of the words, or of what is behind them.
  const c = /^(.+?)(?: (text|words|letters|background|fill))?$/.exec(rest) as RegExpExecArray, lead = /^(text|background)(?: to| in)? (.+)$/.exec(rest);
  const colour = colourOf(c[1] as string, p) ?? (lead ? colourOf(lead[2] as string, p) : null);
  if (colour && scope !== "size" && scope !== "corners") {
    const what = colourOf(c[1] as string, p) ? c[2] : lead?.[1], where = scope || (what ? (/background|fill/.test(what) ? "background" : "text") : "");
    if (scope && what && scope !== where) return null;
    const back = where === "background" || (where === "" && FILLS.includes(p.kind));
    if (back ? !fill : !ink) return null;
    if (back && p.kind !== "button" && FILLS.includes(p.kind)) {
      if (colour.soft) return { look: { background: colour.soft }, says: `makes the background a soft ${colour.says}` };
      const under = p.palette.find((x) => colour.fill === `var(${x.name})`)?.drawn;
      return under && (contrast(now.color, under) ?? 0) >= 4.5 ? { look: { background: colour.fill }, says: `makes the background ${colour.says}` } : null;
    }
    if (back) return { look: { background: colour.fill }, says: `makes the background ${colour.says}` };
    // On a button whose own background is set by hand, both are the person's to choose.
    return { look: { color: colour.ink }, says: `makes the text ${colour.says}` };
  }
  if (onlyColour) return null;
  if (/^(?:no|without a?) ?background$/.test(rest) || (scope === "background" && /^(?:transparent|clear|none)$/.test(rest))) {
    // Words that were light on the background it had would be gone with it.
    const page = p.palette.find((x) => x.name === "--page")?.drawn ?? "", faint = !look.color && (contrast(now.color, page) ?? 21) < LEAST;
    return fill ? { look: { background: "transparent", ...(faint ? { color: "var(--text)" } : {}) }, says: "takes the background away" } : null;
  }
  if (scope === "background") return null;

  // Size and weight of the words.
  const how = /^(?:(a (?:little |tiny |small )?(?:bit|tad|little|touch)|little|slightly|much|a lot|way|even) )?(.+)$/.exec(rest) as RegExpExecArray, word = how[2] as string;
  const far = !how[1] || how[1] === "even" ? 1 : /much|lot|way/.test(how[1]) ? 2 : 0.5;
  const px = /^(\d{1,2})(?: ?(?:px|pixels|pt))?$/.exec(rest) ?? /^(?:size|text size|font size) (?:to )?(\d{1,2})(?: ?px)?$/.exec(rest);
  const size = look.size ?? now.size;
  if (px && (scope === "size" || rest !== px[1])) {
    const to = Number(px[1]);
    return ink && scope !== "corners" && to >= LOOK_RANGE.size[0] && to <= LOOK_RANGE.size[1] ? { look: { size: to }, says: `makes the text size ${to}` } : null;
  }
  const grow = /^(bigger|larger|smaller)(?: (?:text|font|words|letters))?$/.exec(word);
  if (grow && scope !== "corners") {
    const up = grow[1] !== "smaller", step = Math.max(1, size * 0.2 * far), to = clamp(up ? size + step : size - step / 1.2, LOOK_RANGE.size);
    return ink && to !== size ? { look: { size: to }, says: `makes the text ${grow[1]}, from ${size} to ${to}` } : null;
  }
  if (scope === "size") return null;
  if (/^(?:bold|bolder|heavier|in bold)(?: (?:text|font|words|letters))?$/.test(rest) && scope !== "corners") return ink ? { look: { weight: 700 }, says: "makes the text bold" } : null;
  if (/^(?:not bold|less bold|thinner|regular|normal weight)$/.test(rest) && scope !== "corners") return ink ? { look: { weight: 400 }, says: "makes the text regular, not bold" } : null;
  if (scope === "text") return null;

  // Corners.
  const corners = look.corners ?? now.corners, more = corners < 4 ? 8 : corners < 12 ? 16 : 999, boxed = FILLS.includes(p.kind) || p.kind === "picture" || p.kind === "drawing";
  const corner = (to: number, says: string): One | null => (boxed && to !== corners ? { look: { corners: to }, says } : null);
  if (scope === "corners" ? /^(?:round|rounded|rounder|more rounded?|softer|soft)$/.test(rest) : /^(?:rounder|more rounded|rounded|(?:round|rounded|rounder|softer) (?:corners|edges))$/.test(rest)) return corner(more, "rounds its corners");
  if (scope === "corners" ? /^(?:square|sharp|straight|sharper)$/.test(rest) : /^(?:square|sharp|straight) (?:corners|edges)$/.test(rest)) return corner(0, "makes its corners square");
  if (scope === "corners") return null;
  if (/^(?:pill|pill[- ]shaped?|fully round|completely round)$/.test(rest)) return corner(999, "makes its ends fully round");

  // Room.
  const around = /^more (?:room|space) (?:around(?: it)?|above and below(?: it)?)$/.test(word), pad = look.pad ?? Math.min(64, now.pad);
  if (around) { const was = look.around ?? Math.min(96, now.around), to = clamp(was + 12 * far, LOOK_RANGE.around); return to !== was && !p.inline ? { look: { around: to }, says: "gives it more room above and below" } : null; }
  const room = /^(?:(roomier|airier|more (?:room|space|padding)(?: inside(?: it)?)?)|(tighter|more compact|less (?:room|space|padding)(?: inside(?: it)?)?))$/.exec(word);
  if (room) { const to = clamp(pad + (room[1] ? 8 : -8) * far, LOOK_RANGE.pad); return boxed && to !== pad ? { look: { pad: to }, says: room[1] ? "gives it more room inside" : "gives it less room inside" } : null; }

  // Width.
  if (/^(?:full width|the full width|as wide as (?:the (?:page|screen|app)|possible)|all the way across)$/.test(rest)) return { look: { width: "full" }, says: "makes it as wide as there is room" };
  if (/^(?:half width|half the width)$/.test(rest)) return { look: { width: "half" }, says: "makes it half as wide as there is room" };
  return null;
}
