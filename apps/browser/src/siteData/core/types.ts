// Website data: a website as a source of rows that the person, the Agent, widgets and other apps can ask for, without its page being open
// (docs/design/website-data.md). A source is data, never code: which address is asked, where in the answer the rows stand, and what they
// looked like when it was set up. So it can be checked before it is used, compared after each read, carried by an app and taken back.
//
// Types and limits only.
import type { PartRef } from "../../core/pagePart";
import type { TableRef } from "../../watch/table/ref";
import type { ProblemCode } from "../../watch/core/types";

/** What a value is. "text" is what everything is that Mini is not sure of. */
export type FieldKind = "text" | "number" | "money" | "percent" | "date" | "link" | "flag";
export const FIELD_KINDS: readonly FieldKind[] = ["text", "number", "money", "percent", "date", "link", "flag"];

export interface Field {
  /** What a program calls it: `price`, `team_home`. */
  id: string;
  /** What a person calls it. The site's own words, until somebody changes them. */
  name: string;
  kind: FieldKind;
  /** The code or sign of the money, when all rows have the same one. */
  unit?: string;
  /** Some rows had none when the source was set up, so one without it is no surprise. */
  some?: true;
}

/** A step into JSON: the name of a member, or a place in a list. */
export type Path = readonly (string | number)[];

/** An element inside a row of a list on a page: from the row inwards, each step a tag, its lasting class if it has one, and which of those. */
export type Spot = string;

/**
 * One way to get the rows. They are kept in the order they are tried: the lightest first. `pick` says for each field where it stands in a row.
 */
export type Way =
  /** An address of the site that answers with JSON: what the page's own script asks for, or an open data service. */
  | { from: "json"; url: string; rows: Path; pick: Record<string, Path> }
  /** JSON written into the page itself. */
  | { from: "inside"; url: string; block: Block; rows: Path; pick: Record<string, Path> }
  /** The site's feed. `pick`: which of `FEED_PARTS`. */
  | { from: "feed"; url: string; pick: Record<string, string> }
  /** A table on the page. `pick`: the name of a column. */
  | { from: "table"; url: string; table: TableRef; pick: Record<string, string>; drawn?: true }
  /** Things of one kind that the page lists. `row` says which elements they are. */
  | { from: "list"; url: string; row: ListRef; pick: Record<string, Spot>; drawn?: true }
  /** One part of a page that a person pointed at: a price, a score, a status. It has one field, `value`. */
  | { from: "part"; url: string; part: PartRef; drawn?: true };
export type WayKind = Way["from"];
export const FEED_PARTS = ["title", "link", "date", "summary", "author"] as const;

/** Which piece of JSON in a page: a script by its id, search engine data by its type, or what a script gives a name to. */
export type Block = { id: string } | { ld: string } | { name: string } | { n: number };
/** The rows of a list: the element around them and what each of them is, both as `Spot`-like steps. */
export interface ListRef { box: string; item: string }

/** Something the asker fills in: a city, a day, a search. It goes into the address and nowhere else. */
export interface Input {
  id: string;
  name: string;
  /** What stood there when the source was set up. Also what is used when nothing is given. */
  example: string;
  /** Only these. */
  choices?: string[];
}

/** What the data looked like when it was right: every later read is held against it (core/check.ts). */
export interface Look {
  /** How many rows there were, the fewest and the most of the good reads. */
  few: number; many: number;
  /** For each field, what share of the rows had a value, in per cent. */
  had: Record<string, number>;
  /** The first field's values of the last good read, folded: tells the same list from another one. */
  keys: string[];
}

/** What the top bar shows of a source: one row, by what names it, and one of its values. */
export interface Live { field: string; key?: string }

export interface Version { at: number; ways: Way[]; fields: Field[]; look: Look; why: "made" | "changed" | "mended" }

export interface Source {
  v: 1;
  id: string;
  name: string;
  /** The page a person opens to see it. May hold `{input}`. */
  page: string;
  ways: Way[];
  fields: Field[];
  /** It is one thing (a price, a score), not a list. */
  one?: true;
  inputs: Input[];
  look: Look;
  /** Minutes an answer may be old before the site is asked again. */
  every: number;
  /** Mini's Agent may read it. */
  agent: boolean;
  owner: { kind: "person" | "agent" | "app"; appId?: string };
  /** Earlier ways, the newest first, to go back to. */
  past: Version[];
  createdAt: number;
  changedAt: number;
  /** When Mini last found the data in a new place by itself: said to the person, who can go back. */
  mendedAt?: number;
  /** Shown in the top bar while it changes (../live.ts). */
  live?: Live;
  /** The site's rules for programs (robots.txt) ask them to stay away from the page: read only when the person presses. */
  shy?: true;
}

/** A value as programs get it. A date is `YYYY-MM-DD` or a full time with its offset; money and per cents are plain numbers. */
export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;

/**
 * `site_changed`: the site answers, but not with this data any more. `other_money`: the prices are in another currency than before.
 * `only_you`: the site's rules ask programs to stay away. `held`: Mini has to wait, for its own limits. `no_window`: the page has to be
 * opened, and this Mini has no window to do it in. `too_many`: more different inputs in an hour than a visitor would ask.
 */
export type DataProblem = ProblemCode | "site_changed" | "other_money" | "only_you" | "held" | "no_window" | "too_many";

/** What was read last and was right, for one set of inputs. */
export interface Kept {
  rows: Row[];
  /** When the site said so. */
  at: number;
  /** When it last said something else than before. */
  changedAt: number;
  way: WayKind;
  /** The site has more than Mini takes. */
  more?: true;
  /** For asking "anything new?" without the whole answer. */
  etag?: string; modified?: string;
  /** The last read brought nothing: why, since when, how many times in a row, when it was tried, and when the site may be asked again. */
  problem?: { code: DataProblem; since: number; n: number; tried: number; next: number };
}

export const DATA_LIMITS = {
  sources: 60, name: 80, fields: 24, rows: 500, text: 600, inputs: 4, inputText: 120, past: 5, choices: 60,
  /** Bytes of the rows kept of one read. */
  keptBytes: 400_000,
  /** Sets of inputs whose rows are kept, over all of one source. */
  sets: 24,
  /** Different sets of inputs asked of the site in an hour, for one source. */
  setsAnHour: 60,
  /** JSON of one answer that is looked at. */
  jsonBytes: 4_000_000,
} as const;

/** The least minutes between two reads, by how much one costs the site and the computer. */
export const LEAST_EVERY: Record<WayKind | "drawn", number> = { json: 1, inside: 2, feed: 5, table: 5, list: 5, part: 5, drawn: 15 };
export const leastEvery = (w: Way): number => ("drawn" in w && w.drawn ? LEAST_EVERY.drawn : LEAST_EVERY[w.from]);

/** Where the sources are kept. */
export const DATA_LIST = "browser.data.list";
/** Where it stands which source a widget shows until another is chosen on it: the one it was added from (../../websiteData.ts). */
export const WIDGET_SHOWS = "browser.data.widget";
