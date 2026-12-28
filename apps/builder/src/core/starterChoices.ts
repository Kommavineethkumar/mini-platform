// The few choices a person makes about a ready-made app before they use it (ui/StarterPage.tsx, docs/design/builder-ready.md): its name,
// its colour, the screens and fields it starts with, the words of a choice, and whether it shows examples. Every one of them is a
// change Builder can already make to an app by hand (core/fieldsEdit.ts, core/screensEdit.ts, core/app/look.ts), so nothing here
// knows one app from another and no model takes part. What an app cannot change by hand is not offered. Pure: no DOM, no Preact.
import type { AppHeader } from "./app/format";
import { applyStyle, type Display, type Hex, isHex, readStyle } from "./app/look";
import type { FieldWord } from "./fieldRows";
import { applyFields, readFields } from "./fieldsEdit";
import { renameInPage } from "./naming";
import { applyScreens } from "./screensEdit";
import { readScreens } from "./screensRead";

export interface StarterPage { html: string; header: AppHeader }

/** A field that may be left out, or a choice whose words may be changed, by `table.field`. */
export interface FieldOffer { key: string; label: string }
export interface WordsOffer extends FieldOffer { words: readonly FieldWord[] }
/** What can be chosen in one app, read from its page. */
export interface StarterOffers {
  name: string;
  accent: Hex | null;
  display: Display;
  /** None: the app has one screen, or draws them in a way of its own. */
  screens: readonly { id: string; name: string }[];
  fields: readonly { many: string; fields: readonly FieldOffer[] }[];
  words: readonly WordsOffer[];
  /** It shows examples until the person adds something. */
  examples: boolean;
}

/** What was chosen. Whatever is absent stays as the app has it. */
export interface StarterChoices {
  name?: string;
  accent?: Hex;
  display?: Display;
  /** Ids of the screens to start without. */
  without?: readonly string[];
  /** Fields to start without, by `table.field`. */
  hidden?: readonly string[];
  words?: Readonly<Record<string, readonly FieldWord[]>>;
  /** Start with nothing in it. */
  empty?: boolean;
}

/** Choices whose words are offered: more would be a form, and Edit has all of them afterwards. */
const MAX_WORD_LISTS = 2;
/** The part of the script with an app's examples (core/ready/compose.ts), up to the part after it. */
const EXAMPLES = /\n\/\/ ---- Examples -[\s\S]*?(?=\n\/\/ ---- Views -)/;

export function starterOffers(page: StarterPage): StarterOffers {
  const { html, header } = page, style = readStyle(html);
  const screens = readScreens(html)?.screens ?? [], fields = readFields(html);
  const tables = fields?.byHand ? fields.tables : [];
  const main = /\nconst MAIN = "(\w+)";/.exec(html)?.[1] ?? tables[0]?.name;
  return {
    name: header.name,
    accent: isHex(style?.accent) ? style.accent : null,
    display: style?.display ?? "sans",
    screens: screens.length > 1 ? screens.map((s) => ({ id: s.id, name: s.name })) : [],
    fields: tables.map((t) => ({ many: t.many, fields: t.rows.filter((r) => !r.stays).map((r) => ({ key: `${t.name}.${r.id}`, label: r.label })) })).filter((t) => t.fields.length > 0),
    words: tables.filter((t) => t.name === main).flatMap((t) => t.rows.filter((r) => r.type === "choice" && !r.fixed).map((r) => ({ key: `${t.name}.${r.id}`, label: r.label, words: r.options ?? [] }))).slice(0, MAX_WORD_LISTS),
    examples: EXAMPLES.test(html),
  };
}

const sameWords = (a: readonly FieldWord[], b: readonly FieldWord[]) => a.length === b.length && a.every((w, i) => w.id === b[i]?.id && w.word === b[i]?.word);

/** The choices that say something other than what the app has. None: null. */
export function chosen(offers: StarterOffers, c: StarterChoices): StarterChoices | null {
  const name = c.name?.replace(/\s+/g, " ").trim();
  const words = Object.entries(c.words ?? {}).filter(([key, w]) => { const was = offers.words.find((x) => x.key === key); return was && !sameWords(was.words, w); });
  const out: StarterChoices = {
    ...(name && name !== offers.name ? { name } : {}),
    ...(c.accent && c.accent !== offers.accent ? { accent: c.accent } : {}),
    ...(c.display && c.display !== offers.display ? { display: c.display } : {}),
    ...(c.without?.length ? { without: c.without } : {}),
    ...(c.hidden?.length ? { hidden: c.hidden } : {}),
    ...(words.length ? { words: Object.fromEntries(words) } : {}),
    ...(c.empty && offers.examples ? { empty: true } : {}),
  };
  return Object.keys(out).length ? out : null;
}

export type StarterMade = StarterPage | { problem: string };

/** The app as it was chosen. Says what is wrong instead when a choice cannot be made. */
export function withChoices(page: StarterPage, c: StarterChoices): StarterMade {
  let { html } = page;
  if (c.hidden?.length || c.words) {
    const hidden = new Set(c.hidden), tables = readFields(html)?.tables ?? [];
    const got = applyFields(html, tables.map((t) => ({
      ...t, rows: t.rows.filter((r) => r.stays || !hidden.has(`${t.name}.${r.id}`)).map((r) => { const w = c.words?.[`${t.name}.${r.id}`]; return w ? { ...r, options: w } : r; }),
    })));
    if ("problem" in got) return got;
    html = got.html;
  }
  if (c.without?.length) {
    const screens = readScreens(html)?.screens ?? [];
    const got = applyScreens(html, screens.filter((s) => !c.without?.includes(s.id)));
    if ("problem" in got) return got;
    html = got.html;
  }
  if (c.empty) html = html.replace(EXAMPLES, "");
  const style = readStyle(html);
  if (style && (c.accent || c.display)) html = applyStyle(html, { ...style, ...(c.accent ? { accent: c.accent } : {}), ...(c.display ? { display: c.display } : {}) });
  return c.name ? { html: renameInPage(html, [page.header.name], c.name), header: { ...page.header, name: c.name } } : { html, header: page.header };
}
