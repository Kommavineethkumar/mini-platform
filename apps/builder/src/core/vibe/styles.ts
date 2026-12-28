// App styles (docs/design/builder-styles.md): how the apps made in a place look and read. A style is a colour, a size and a
// heading face (app/look.ts writes the CSS from them) and a few short rules for the words and the way it works. Mini has four of
// its own; an organisation, a workspace and a project can each add theirs, and somebody working alone can too.
//
// They are kept as Builder's settings of the place, which only its admins change (crates/mini-portal/src/service/vibe.rs checks
// and stores them), so everything read here has been checked once; it is read as untrusted all the same.
// What a person asks for in their own words comes before any style. Pure: no I/O, no DOM.
import { ACCENTS, type Accent, DENSITIES, type Density, DISPLAYS, type Display, type Hex, isHex, type Style } from "../app/look";
import { isRecord, line } from "../teamText";
import type { VibeRule } from "@mini/types/vibe";

/** What a style says of the look. What it leaves out is Mini's standard. */
export interface HouseLook { accent?: Accent | Hex; density?: Density; display?: Display }
export type Level = "org" | "workspace" | "project";
export interface HouseStyle {
  id: string;
  name: string;
  about?: string;
  look: HouseLook;
  rules: readonly string[];
  /** Where it was set. Mini's own have none. */
  from?: Level;
  /** Mini standard only: each app gets the look that its plan chose for it, all from the same kit. */
  fit?: true;
  /** Mini standard only: the colour that the team chose for its apps (core/teamHabits.ts), in the place of the plan's own. */
  tint?: Hex;
}

export const MAX_STYLES = 12;
export const MAX_RULES = 12;
export const MAX_NAME = 40;
export const MAX_ABOUT = 120;
export const MAX_RULE = 160;

/** What Mini's own styles are checked for. */
const BASICS = [
  "Each screen has one main button",
  "Every button says what it does",
  "Words are plain and in sentence case",
  "An empty list says what to add first",
  "Something deleted can be brought back, or is asked about first",
];

/** Mini's own. The ids are the server's too (`OWN_STYLES`); test/vibe.test.ts keeps them equal. */
export const OWN_STYLES: readonly HouseStyle[] = [
  { id: "mini", name: "Mini standard", about: "Mini's own parts, in colours that fit each app", look: {}, fit: true, rules: BASICS },
  { id: "compact", name: "Compact", about: "More on the screen at once, for work with long lists", look: { accent: "blue", density: "compact", display: "sans" }, rules: BASICS },
  { id: "friendly", name: "Friendly", about: "Round and warm, for apps used now and then", look: { accent: "rust", density: "regular", display: "rounded" }, rules: [...BASICS, "Sentences are short and warm"] },
  { id: "document", name: "Document", about: "Reads like a page, for text and reports", look: { accent: "teal", density: "regular", display: "book" }, rules: [...BASICS, "The text comes first, with few boxes around it"] },
];
export const STANDARD = OWN_STYLES[0] as HouseStyle;

const STYLE_ID = /^[a-z0-9-]{1,40}$/;
const LEVELS: readonly Level[] = ["org", "workspace", "project"];
const oneOf = <T extends string>(v: unknown, table: readonly T[]): T | undefined => (table.includes(v as T) ? (v as T) : undefined);

export function readLook(raw: unknown): HouseLook {
  const r = isRecord(raw) ? raw : {};
  const accent = isHex(r.accent) ? (r.accent.toLowerCase() as Hex) : oneOf(r.accent, ACCENTS), density = oneOf(r.density, DENSITIES), display = oneOf(r.display, DISPLAYS);
  return { ...(accent ? { accent } : {}), ...(density ? { density } : {}), ...(display ? { display } : {}) };
}

/** Rules as kept: one line each, without blanks and repeats. */
export function readRules(raw: unknown): string[] {
  const out: string[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const text = line(r, MAX_RULE);
    if (text && !out.some((x) => x.toLowerCase() === text.toLowerCase())) out.push(text);
  }
  return out.slice(0, MAX_RULES);
}

export function readStyle(raw: unknown): HouseStyle | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || !STYLE_ID.test(raw.id)) return undefined;
  const own = OWN_STYLES.find((s) => s.id === raw.id);
  if (own) return own; // Mini's own are never somebody else's
  const name = line(raw.name, MAX_NAME), about = line(raw.about, MAX_ABOUT), from = oneOf(raw.from, LEVELS);
  return name ? { id: raw.id, name, ...(about ? { about } : {}), look: readLook(raw.look), rules: readRules(raw.rules), ...(from ? { from } : {}) } : undefined;
}

// ---------------------------------------------------------------- what a place has

export interface Place { styles: readonly HouseStyle[]; first: string; check: VibeRule }
export const NO_PLACE: Place = { styles: [], first: STANDARD.id, check: { mode: "off" } };

export function readCheck(raw: unknown): VibeRule {
  const r = isRecord(raw) ? raw : {}, mode = oneOf(r.mode, ["off", "maker", "admin", "bot"] as const) ?? "off";
  const must = mode !== "off" && r.mustPass === true ? { mustPass: true as const } : {};
  if (mode !== "bot") return { mode, ...must };
  const bot = line(r.bot, 200), botName = line(r.botName, 80);
  return bot ? { mode, bot, ...(botName ? { botName } : {}), whenClear: r.whenClear === "publish" ? "publish" : "wait", ...must } : { mode: "admin", ...must };
}

/** Builder's settings of a place: `values` of the config that applies there, or of one level. */
export function readPlace(values: unknown): Place {
  const v = isRecord(values) ? values : {}, items = isRecord(v.styles) && Array.isArray(v.styles.items) ? v.styles.items : [];
  const styles = items.map(readStyle).filter((s): s is HouseStyle => Boolean(s) && !OWN_STYLES.includes(s as HouseStyle));
  return { styles: styles.filter((s, i) => styles.findIndex((x) => x.id === s.id) === i), first: typeof v.defaultStyle === "string" && STYLE_ID.test(v.defaultStyle) ? v.defaultStyle : STANDARD.id, check: readCheck(v.vibeCheck) };
}

/**
 * The styles somebody making an app here chooses from, the one they start with first. A place with styles of its own offers those,
 * and one of Mini's only where it is the one to start with.
 */
export function choices(place: Place): HouseStyle[] {
  const all = place.styles.length ? [...place.styles, ...OWN_STYLES.filter((s) => s.id === place.first)] : [...OWN_STYLES];
  const first = all.find((s) => s.id === place.first) ?? all[0] ?? STANDARD;
  return [first, ...all.filter((s) => s !== first)];
}

/** The chosen style where the place has it, else the one people start with there. */
export const chosenOf = (place: Place, id: string | undefined): HouseStyle => {
  const all = choices(place);
  return all.find((s) => s.id === id) ?? (all[0] as HouseStyle);
};

/** The style that an ask names, like "a visitor log in our House style". */
export function namedIn(place: Place, ask: string): HouseStyle | undefined {
  const said = ` ${ask.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  if (!said.includes(" style ")) return undefined;
  return choices(place).find((s) => { const name = s.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return name && (said.includes(` ${name} style `) || said.includes(` style ${name} `) || (name.endsWith(" style") && said.includes(` ${name} `))); });
}

/** The style an app says it was made in, where it is still known here. */
export const madeIn = (place: Place, of: string | undefined): HouseStyle | undefined => (of ? [...place.styles, ...OWN_STYLES].find((s) => s.id === of) : undefined);

// ---------------------------------------------------------------- an app in a style

const HOUSE_LOOK = { accent: "blue", density: "regular", display: "sans" } as const satisfies Required<HouseLook>;
export const fullLook = (s: Pick<HouseStyle, "look">): Required<HouseLook> => ({ ...HOUSE_LOOK, ...s.look });

// Words that say somebody named a colour, a size or a typeface themselves. A plan's own idea of one is not a wish.
const COLOUR = /#[0-9a-f]{6}\b|\b(?:colou?r(?:s|ful|ed)?|dark|light|bright|pastel|palette|theme|brand|red|rust|orange|amber|yellow|gold(?:en)?|lime|green|olive|mint|teal|turquoise|cyan|aqua|blue|navy|indigo|violet|purple|magenta|pink|rose|coral|maroon|burgundy|brown|beige|cream|gr[ae]y|silver|black|white)\b/i;
const SIZE = /\b(?:compact|dense|tight|small(?:er)?|condensed|spacious|roomy|airy|large(?:r)?|big(?:ger)?|more on (?:the )?screen)\b/i;
const FACE = /\b(?:fonts?|typefaces?|lettering|serif|sans|book(?:ish)?|rounded|elegant|classic|playful|editorial|newspaper|bold|heavy|mono(?:space)?|typewriter|poster)\b/i;
/** Written in letters that the lists above cannot read: then the plan is believed about what the person named. */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;

/** Every new app is drawn with the kit's soft look (app/kitLook.ts), whatever its style. */
const NEW = { soft: true } as const;

/**
 * The look of a new app. In Mini standard it is the one its plan chose to fit the app, in the team's colour where it has one. In any other style the plan chooses the
 * layout for the job and the style everything else, except what the person named in their own words, where the plan's reading
 * of it stands.
 */
export function styleFor(planned: Style, said: string, house: HouseStyle): Style {
  if (house.fit) return { ...NEW, ...planned, ...(house.tint && !OTHER_SCRIPT.test(said) && !COLOUR.test(said) ? { accent: house.tint } : {}), of: house.id };
  const look = fullLook(house), all = OTHER_SCRIPT.test(said);
  return {
    layout: planned.layout,
    accent: all || COLOUR.test(said) ? planned.accent : look.accent,
    density: all || SIZE.test(said) ? planned.density : look.density,
    display: all || FACE.test(said) ? planned.display : look.display,
    ...NEW,
    of: house.id,
  };
}

/**
 * The app's look brought over to a style: its layout stays, and so does the older or newer way it is drawn. An app that was in no
 * other style keeps its look in Mini standard.
 */
export function restyled(now: Style | null, house: HouseStyle): Style {
  if (house.fit && now && (!now.of || now.of === house.id)) return { ...now, of: house.id };
  return { layout: now?.layout ?? "focus", ...fullLook(house), ...(!now || now.soft ? NEW : {}), of: house.id };
}

/** The ask that brings the words and the workings of an app in line with a style, once its look has been. */
export const inLineAsk = (house: Pick<HouseStyle, "name" | "rules">): string =>
  `Go through the rules of the style “${house.name}” and change what doesn't keep to them. Leave everything else as it is.\n${house.rules.map((r) => `- ${r}`).join("\n")}`;

/** In a few words, for a row under a style's name. */
export function lookWords(s: Pick<HouseStyle, "look" | "fit">): string {
  if (s.fit) return "A look that fits each app";
  const l = fullLook(s), colour = isHex(l.accent) ? "Its own colour" : l.accent[0]?.toUpperCase() + l.accent.slice(1);
  return [colour, l.density === "compact" ? "compact" : "", l.display === "book" ? "bookish headings" : l.display === "rounded" ? "round headings" : ""].filter(Boolean).join(", ");
}

/** A new id for a style called `name`, unlike those there are. */
export function idFor(name: string, taken: readonly string[]): string {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "style";
  const used = new Set([...taken, ...OWN_STYLES.map((s) => s.id)]);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}
