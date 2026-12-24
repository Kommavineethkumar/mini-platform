// Changing a setting right from the launcher: how a setting (settingRows.ts) becomes a row that says its present value, how
// "text size large" is read as that row with a value, and where the row stands in the list. Pure: settingUse.ts reads the
// settings, runs the presses and says what changed.
import { titleMatch, type PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { strongMatch } from "./pins";

/** One value a setting can have. */
export interface SettingOption {
  value: string;
  label: string;
  /** Other words for it, typed after the setting's name ("purple" for Violet). */
  words?: readonly string[];
  /** Words that say the setting and this value at once ("light mode"). */
  alone?: readonly string[];
  /** What is said once it is chosen, when the label does not read well after the setting's name. */
  said?: string;
}

/** What a setter answers, now or later. `false`: the choice was not kept, and the person has been told why. */
export type Kept = unknown;

/** One setting a person can change in the launcher. To add one, add it to `SETTINGS` (settingRows.ts). */
export interface SettingEntry {
  /** The row's id. A `command:` id, so it takes a pin, an alias and a key as any command does. */
  id: `command:${string}`;
  title: string;
  icon: string;
  /** What else people call it. Typed exactly, or before a value, each names this setting. */
  names: readonly string[];
  /** Its own row in Settings: the section, and the row's `data-setting`. */
  at: { section: string; row: string };
  /** Where the choice is kept, as Settings keeps it: a core setting on the host, or a key on this device. */
  stored: { core: string } | { device: string };
  /** One plain line about what it does. */
  about: string;
  /** The value now, or null while it is not known yet: Return opens Settings then. */
  value: () => string | null;
  options: () => readonly SettingOption[];
  /** Choose a value, by the setter Settings itself uses. */
  set: (value: string) => Kept;
  /** An on/off setting: Return flips it. Without this, Return opens the short list of values. */
  toggle?: { on: () => boolean; turn: (on: boolean) => Kept; /** "Shown" and "Hidden" in place of "On" and "Off". */ shows?: boolean };
  /** Turning it off throws something away, so Return opens the list, whose words say so, in place of flipping. */
  loses?: boolean;
  /** The present value in words, where the option's own label does not say it all. */
  now?: () => string;
  /** The organisation chose it: the row says so, and Return opens Settings. */
  locked?: () => boolean;
  /** Whether Settings has this row here now. */
  here?: () => boolean;
  /** Kept by the main window for itself: from another window the row opens Settings. */
  mainOnly?: boolean;
  /** Values with a number in them ("30 min"). `null`: not one; "more": not finished. */
  typed?: (rest: string, now: number) => SettingOption | null | "more";
  /** Rows this one takes the place of. */
  covers?: readonly string[];
}

/** What a setting's row carries: enough to open its row in Settings, as every settings row does, and which setting it is. */
export interface SettingData { route: string; row: string; entry: SettingEntry; option?: SettingOption; /** Return opens Settings: locked, not read yet, or another window's. */ opens?: boolean; /** The words name it, though not a value yet. */ named?: boolean; command: string }

export const SETTING_GROUP_KEY = "settings:here";
export const SETTING_GROUP_TITLE = "Change it here";
export const LOCKED_LINE = "Set by your organisation";
/** The most settings listed together while something is typed. */
const MAX_TYPED = 4;
/** Fewer letters than this name no setting. */
const MIN_CHARS = 3;

export const settingOf = (it: PaletteItem | undefined): SettingData | null => {
  const d = it?.kind === "setting" ? (it.data as Partial<SettingData> | undefined) : undefined;
  return d?.entry ? (d as SettingData) : null;
};

// ---------------------------------------------------------------- values in words

/** "On" / "Off", or "Shown" / "Hidden". */
export const onOffWord = (on: boolean, shows?: boolean): string => (shows ? (on ? "Shown" : "Hidden") : on ? "On" : "Off");
/** The present value, as the row's second line says it. */
export function valueLine(e: SettingEntry): string {
  if (e.now) return e.now();
  if (e.toggle) return onOffWord(e.toggle.on(), e.toggle.shows);
  const v = e.value();
  return e.options().find((o) => o.value === v)?.label ?? "";
}

/** Return on this row flips it at once. */
export const flips = (d: SettingData): boolean => !d.opens && !d.option && !!d.entry.toggle && !(d.entry.loses && d.entry.toggle.on());

/** What Return does with the row, for the foot, the button and the Actions menu. */
export function settingVerb(d: SettingData): string {
  if (d.opens) return "open";
  if (d.option) return "set it";
  const t = d.entry.toggle;
  if (!t || !flips(d)) return "choose";
  return t.shows ? (t.on() ? "hide" : "show") : t.on() ? "turn off" : "turn on";
}

// ---------------------------------------------------------------- reading what was typed

const plain = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "")
  .replace(/[=,;"“”!?]|[.:](?!\d)/g, " ").replace(/\bcolour/g, "color").replace(/\s+/g, " ").trim();
const FILL = /^(?:(?:to|as|is) )*(?:(?:to|as|is)$)?/;
/** "turn on …", "hide …": the value is in the verb. */
const VALUE_VERB = /^(?:please )?(?:(?:turn|switch) (on|off)|(enable|disable)|(show|hide))(?: (?:the|my))? (.+)$/;
const VERB = /^(?:please )?(?:turn|switch|set|change|make|use|put)(?: (?:the|my))? (?=\S)/;

export interface TypedSetting { entry: SettingEntry; /** Null while the value is not finished: the setting is named, and the row stays. */ option: SettingOption | null }

const sayings = (o: SettingOption): string[] => [o.label, o.value, ...(o.words ?? [])].map(plain);
/** The value `rest` names among `options`; "more" while it is only the start of one. */
function optionOf(e: SettingEntry, rest: string, now: number): SettingOption | null | "more" {
  if (!rest) return "more";
  const options = e.options();
  const exact = options.find((o) => sayings(o).includes(rest));
  if (exact) return exact;
  const typed = e.typed?.(rest, now) ?? null;
  if (typed && typed !== "more") return typed;
  const starts = options.filter((o) => sayings(o).some((s) => s.startsWith(rest)));
  if (starts.length === 1 && starts[0] && rest.length >= MIN_CHARS) return starts[0];
  return starts.length || typed === "more" ? "more" : null;
}

/**
 * The setting and the value the words name: "dark mode on", "text size large", "green accent", "turn off do not disturb".
 * Every word has to be used, so a search that only holds a setting's name among others is left to the search.
 */
export function typedSetting(query: string, entries: readonly SettingEntry[], now: number): TypedSetting | null {
  const text = plain(query);
  if (text.length < MIN_CHARS) return null;
  for (const e of entries) {
    const o = e.options().find((x) => x.alone?.some((a) => plain(a) === text || plain(a) === text.replace(VERB, "")));
    if (o) return { entry: e, option: o };
  }
  const v = VALUE_VERB.exec(text);
  const verb = v ? (v[1] ?? (v[2] ? (v[2] === "enable" ? "on" : "off") : v[3] === "show" ? "on" : "off")) : null;
  const said = v?.[4] ?? text.replace(VERB, "");
  let best: { length: number; found: TypedSetting } | null = null;
  for (const e of entries) {
    // "Hide the clipboard history" is not a way to turn it off.
    if (v?.[3] && !e.toggle?.shows) continue;
    for (const name of [e.title, ...e.names].map(plain)) {
      if (best && name.length <= best.length) continue;
      const rest = said === name ? "" : said.startsWith(`${name} `) ? said.slice(name.length + 1).replace(FILL, "") : said.endsWith(` ${name}`) ? said.slice(0, -name.length - 1) : null;
      if (rest === null || (verb && rest)) continue;
      if (!verb && said === name) continue; // The setting itself, with no value: its plain row.
      const o = optionOf(e, verb ?? rest, now);
      if (o) best = { length: name.length, found: { entry: e, option: o === "more" ? null : o } };
    }
  }
  return best?.found ?? null;
}

// ---------------------------------------------------------------- rows

/** A setting as a row. `from`: which window lists it. `typed`: the words name it, with or without a value. */
export function settingItem(e: SettingEntry, from: { main: boolean }, typed?: { option: SettingOption | null; query: string }): PaletteItem {
  const locked = e.locked?.() === true, value = e.value();
  const opens = locked || value === null || (e.mainOnly === true && !from.main);
  const option = !opens && typed?.option ? typed.option : undefined;
  const now = opens ? "" : valueLine(e);
  const data: SettingData = { route: `settings/${e.at.section}`, row: e.at.row, entry: e, command: e.id.slice("command:".length), ...(option ? { option } : {}), ...(opens ? { opens } : {}), ...(typed ? { named: true } : {}) };
  return {
    id: e.id, kind: "setting", icon: e.icon, data,
    title: option ? `${e.title}: ${option.label}` : e.title,
    sub: locked ? LOCKED_LINE : opens ? "Opens in Settings" : option ? (option.value === value ? "In use now" : `Now: ${now}`) : now,
    keywords: [...e.names, ...e.options().flatMap((o) => o.alone ?? []), ...(typed ? typed.query.split(/\s+/) : [])],
  };
}

/** Every setting this window can list, with the one the words name carrying its value. */
export function settingItems(entries: readonly SettingEntry[], from: { main: boolean }, query: string, now: number): PaletteItem[] {
  const here = entries.filter((e) => e.here?.() !== false);
  const typed = query.trim() ? typedSetting(query, here, now) : null;
  return here.map((e) => settingItem(e, from, typed?.entry === e ? { option: typed.option, query } : undefined));
}

/** How well the words name the setting: 3 with a value or in full, 2 by the start of its words, 1 somewhere in them. */
function named(it: PaletteItem, query: string): number {
  const d = settingOf(it);
  if (!d) return 0;
  if (d.option) return 3;
  return Math.max(d.named ? 2 : 0, ...[d.entry.title, ...d.entry.names].map((n) => titleMatch(query, n)), strongMatch(it, query) ? 1 : 0);
}

const LEADING: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/** Rows that are offered for any words. */
const LAST: ReadonlySet<string> = new Set(["typed", "verb", "agent", "web"]);

/**
 * The settings under a heading of their own. Named by what was typed they come early, after an answer and after anything named
 * as well by it (an app, a command or a note called that); named a little, they stay where the settings are, a few at most. With
 * nothing typed they follow the Settings pages. `keep`: how many groups lead whatever they hold. `all`: the list holds every
 * kind, so what is hardly named is left out.
 */
export function placeSettings(groups: PaletteGroup[], query: string, o: { keep?: number; all?: boolean } = {}): PaletteGroup[] {
  const q = query.trim(), keep = o.keep ?? 0;
  const mine = groups.flatMap((g, i) => (i >= keep && g.kind === "setting" && !g.key ? g.items.filter((it) => settingOf(it)) : []));
  if (!mine.length) return groups;
  const taken = new Set(mine);
  const from = groups.findIndex((g) => g.items.some((it) => taken.has(it)));
  const without = (g: PaletteGroup): PaletteGroup => ({ ...g, items: g.items.filter((it) => !taken.has(it)) });
  const group = (items: PaletteItem[]): PaletteGroup => ({ kind: "setting", key: SETTING_GROUP_KEY, title: SETTING_GROUP_TITLE, items });
  const put = (at: number, items: PaletteItem[]): PaletteGroup[] =>
    [...groups.slice(0, at).map(without), ...(items.length ? [group(items)] : []), ...groups.slice(at).map(without)].filter((g) => g.items.length);
  if (!q) return put(from + 1, mine);
  const ranked = mine.map((it) => ({ it, n: named(it, q) })).filter((x) => !o.all || (x.n > 0 && q.length >= MIN_CHARS)).sort((a, b) => b.n - a.n);
  const best = ranked[0]?.n ?? 0;
  // One that is named in full stands alone among the settings; the others that share a word come with it otherwise.
  const items = ranked.filter((x) => !o.all || best < 3 || x.n === 3).slice(0, o.all ? MAX_TYPED : ranked.length).map((x) => x.it);
  if (best < 2) return put(from + 1, items);
  let at = keep;
  groups.forEach((g, i) => {
    if (i < keep) return;
    if (LEADING.has(g.kind)) { if (at === i) at = i + 1; }
    else if (!LAST.has(g.kind) && g.items.some((it) => !taken.has(it) && titleMatch(q, it.title) >= best)) at = i + 1;
  });
  return put(at, items);
}
