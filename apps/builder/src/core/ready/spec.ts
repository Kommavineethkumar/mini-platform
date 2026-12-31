// What a ready-made app is written from (docs/design/builder-ready.md): plain data, with a few short pieces of script where an app
// works something out. compose.ts turns one into a whole app in the format a model writes, so it can be changed by asking afterwards.
// Types, two small makers and the looks.

/** A piece of the app's script, printed as it is. */
export interface Js { readonly js: string }
export const js = (text: string): Js => ({ js: text });
/** A date in the examples, `n` days from the day the app is opened, so examples never look old. */
export const on = (n: number): Js => js(`inDays(${n})`);
/** The same with a time: `at(1, "09:00")` is nine tomorrow. */
export const at = (n: number, time: string): Js => js(`inDays(${n}) + "T${time}"`);
/** Dated notes written on the page of one record: the table for them, and how a note looks. */
export const NOTES = (one: string) => ({ one: "note", many: "notes", title: "text", fields: { [one]: `link!: ${one}s`, date: "date", text: "long!" } });
export const NOTE_LOOK = { words: true, sub: js("(r) => line(dateWords(r.date), r.addedBy)") };

/** Each app's STYLE line (core/app/look.ts): a layout, its colour, a density and a heading face. The colour is that of its picture on Start, where it has one. */
// style-ok: the colours of the apps that are made, not Builder's look
export const STYLES = { tracker: "board #6d4fd8 regular sans soft", desk: "list-detail #c2410c regular sans soft", leave: "board #0e7490 regular sans soft", follow: "focus #a21caf regular sans soft", accounts: "list-detail #2f6690 regular sans soft", customers: "list-detail #15803d regular sans soft", decisions: "focus #1d63d8 regular rounded soft", equipment: "list-detail teal regular sans soft", hiring: "board #4338ca regular sans soft", content: "board #c2410c regular rounded soft", shopping: "focus #15803d regular rounded soft", budget: "dashboard #0b7069 regular sans soft", reading: "board rust regular rounded soft", jobsearch: "board #0369a1 regular sans soft", rota: "list-detail #7c3aed regular sans soft", lessons: "focus #b45309 regular rounded soft", guests: "list-detail #be185d regular rounded soft", stock: "list-detail #0f766e regular sans soft", orders: "board #9a3412 regular sans soft", hours: "dashboard #1e40af regular sans soft", contracts: "list-detail #475569 regular sans soft", feedback: "list-detail #4d7c0f regular sans soft", visits: "list-detail #155e75 regular sans soft", plants: "focus #166534 regular rounded soft", goals: "focus #6d28d9 regular sans soft", members: "list-detail #2b6777 regular rounded soft",
  // style-ok: the tools and games (pages/), as above
  meeting: "list-detail #2f4fb5 regular sans soft", retro: "board #a63d64 regular rounded soft", price: "list-detail #9a4a14 regular rounded soft", quiz: "focus #6a3bd1 regular rounded soft", workout: "focus #c2410c regular rounded soft", score: "dashboard #0f6b4f regular rounded soft", wheel: "focus #a21caf regular rounded soft", mood: "dashboard #1f6f8b regular rounded soft", till: "list-detail #8a6600 regular sans soft", register: "list-detail #a11d33 regular rounded soft", sums: "focus #7b2d72 regular rounded soft", room: "canvas #7b5132 regular sans soft", kitchen: "focus #b5333b regular rounded soft", palette: "canvas #6b3f69 regular sans soft",
  // style-ok: as above
  invoice: "list-detail #24507a regular rounded soft", split: "dashboard #0e6d78 regular rounded soft", habits: "focus #35713b regular rounded soft",
  // style-ok: the apps for a team (together.ts), as above
  launch: "dashboard #4560c4 regular sans soft", garage: "list-detail #3a6b8c regular sans soft", clienttrips: "list-detail #0b7285 regular sans soft", campaigns: "list-detail #a5456a regular sans soft", courses: "focus #3a6ea5 regular sans soft", starters: "list-detail #127d58 regular sans soft", incident: "focus #52678c regular sans soft", runsheet: "list-detail #95479f regular sans soft", access: "list-detail #22728a regular sans soft", interviews: "list-detail #1a7386 regular sans soft", support: "list-detail #b83a66 regular sans soft", helpers: "focus #a34a1c regular sans soft", purchases: "list-detail #8c5a1f regular sans soft", signoffs: "list-detail #6a55c9 regular sans soft", legal: "list-detail #3f6476 regular sans soft", branches: "dashboard #3f7a4a regular sans soft", daily: "dashboard #8a5a14 regular sans soft", shifts: "dashboard #3d62a8 regular sans soft", oncall: "focus #5a6b16 regular sans soft", frontdesk: "dashboard #8a4f7d regular sans soft", notices: "focus #35639c regular sans soft", matches: "list-detail #2f7d4f regular sans soft", jobs: "list-detail #a8501a regular sans soft", clientwork: "list-detail #2c6e63 regular sans soft", rooms: "dashboard #2f7d78 regular sans soft", research: "list-detail #8a4a9e regular sans soft", roadmap: "board #8b4a6b regular sans soft", homes: "list-detail #a0522d regular sans soft", sitelog: "dashboard #7d6608 regular sans soft", articles: "list-detail #2c5f8f regular sans soft", hotel: "dashboard #4a6aa5 regular sans soft", samples: "list-detail #6f6a12 regular sans soft", machines: "dashboard #4a5f8f regular sans soft" } as const;

/** Places on the colour wheel, by what they are for. Status words use the same ones in every app: grey is not begun, blue is under way, amber waits, green is done. */
export const HUE = { grey: null, red: 25, orange: 50, amber: 75, lime: 125, green: 150, teal: 190, blue: 250, indigo: 275, violet: 300, pink: 350 } as const;

export interface ReadyTable {
  /** One and many of them, in words. */
  one: string;
  many: string;
  /** The field that names a record. */
  title: string;
  /** As the declaration in the page has them (core/app/records.ts): "text!", "choice: New | Done", "link!: projects". */
  fields: Readonly<Record<string, string>>;
  /** What a record gets by itself when it reaches a stage (sdk/types/recordRules.ts): { "status: Done": { "finished?": "today" } }. */
  rules?: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
  /** What the person calls a field, when its name cannot say it. */
  labels?: Readonly<Record<string, string>>;
}

interface AnyView {
  /** The word on its tab. */
  label: string;
  /** What it is for, in one line: the plan and the map say it. */
  about: string;
  table: string;
  /** Which records it shows. Absent: all of them. */
  keep?: Js;
  /** What it says with nothing in it: a heading and one line on what to add. */
  empty?: readonly [string, string];
  /** What stands above it: the week with who is on each day (weekStrip), or how many there are of each kind (mixBar). null: nothing. */
  top?: Js;
}
export interface ListView extends AnyView {
  kind: "list";
  search: Js;
  /** A filter's name and what it goes by. It shows only while there is more than one answer. */
  filters?: Readonly<Record<string, Js>>;
  /** The order of a filter's answers, by its name. Absent: from A to Z. */
  order?: Readonly<Record<string, readonly string[]>>;
  sort: Js;
  group?: Js;
  /** Each is a card, side by side: for people and things that are looked up, not worked through. */
  cards?: boolean;
  /** Only the records of one person, picked above the list and remembered. */
  whose?: Js;
  /** A line to type into above the list: its label, its hint, and the record a typed line becomes. */
  quick?: { label: string; hint: string; makes: Js };
  /** A button under the list that removes what is ticked off. */
  sweep?: string;
}
export interface BoardView extends AnyView { kind: "board"; by: string; sort: Js; sub: Js }
export interface MonthView extends AnyView { kind: "month"; date: string; end?: string; day: Js; /** What an entry's colour goes by. */ tint?: Js }
export interface SummaryView extends AnyView { kind: "summary"; of: Js }
export type ReadyView = ListView | BoardView | MonthView | SummaryView;

/** How a record of a table looks in a list. */
export interface ReadyShow {
  /** Its name is a longer text (a note), shown as one. */
  words?: boolean;
  /** Its picture: a person's initials (face), a kind of thing (mark), a date (leaf), how far along it is (ring), a book (cover). `from` is
   * the table whose page it stands on, "board" on a board and "page" on its own page. Decoration: what it says is in the words too. */
  lead?: Js;
  title?: Js;
  sub?: Js;
  tag?: Js;
  /** A date that can be late. */
  due?: Js;
  side?: Js;
  /** How far along it is, from 0 to 1, drawn as a line under it. */
  bar?: Js;
  /** A number changed one at a time in the list and on its page: what + and − are called. Without `less` it only counts up. */
  steps?: { field: string; less?: string; more: string };
  done?: Js;
  /** What ticking a record changes, with the word for it ("Done"). */
  tick?: Js;
  /** `tick` does the whole step by itself, with its Undo: what a tick means is kept in another table (a payment). */
  ticks?: boolean;
  tickWord?: string;
  /** The one view where the box stands, when ticking makes no sense in the others (who is here, at the door). */
  tickOn?: string;
}

export interface ReadyLinked {
  table: string;
  /** Its field that points at the record. */
  by: string;
  sort: Js;
  empty?: string;
  /** What stands under those words, given the record: a way to fill the list with one press. */
  start?: Js;
  /** One button that changes all of those `keep` picks ("Mark all as invoiced"). */
  every?: { words: string; keep: Js; makes: Js };
  /** Dated notes, written on the page itself. */
  notes?: boolean;
  /** They are there without the record too: removing it leaves them. */
  stays?: boolean;
}
export interface ReadyPage {
  sub?: Js;
  /** Choices changed on the page itself. */
  quick?: readonly string[];
  /** Which of those there are for this record, where one can say nothing more: how an order is paid, once its payments say so. */
  picks?: Js;
  figures?: Js;
  /** Fields shown beside their names, or a name and what it says. */
  facts: readonly (string | readonly [string, Js])[];
  /** Fields with longer words. */
  texts: ReadyPage["facts"];
  /** The next steps as buttons, the likely one first: [words, what it changes, whether it goes on to the comments to say why]. */
  acts?: Js;
  lists?: readonly ReadyLinked[];
  /** What another app keeps about a record of this table, found by the names it goes by and only read. */
  others?: ReadyOthers;
}
export interface ReadyOthers {
  /** What it looks for in the person's other apps (core/app/recordKinds.ts): "request". */
  kind: string;
  /** What they are called over the list: "requests". */
  many: string;
  /** Asked once, before it looks: "Do your customers ask for help in Support?", with what is then there. The app's name is put in for {app}. */
  ask: readonly [string, string];
  /** A name of a person at this record, beside its own: whoever is called there. */
  person: Js;
  /** The fields of the other app that say who a record is from, the likely one first. */
  by: readonly string[];
  /** The words of its status that mean it is over. */
  over: readonly string[];
  sub: Js;
  sort: Js;
  empty: string;
}

export interface ReadySpec {
  id: string;
  name: string;
  description: string;
  icon: string;
  /** The plan's STYLE line (core/app/look.ts). */
  style: string;
  tables: Readonly<Record<string, ReadyTable>>;
  /** The table the app is about. */
  main: string;
  /** By the name it has in the page. The first is where the app opens. */
  views: Readonly<Record<string, ReadyView>>;
  show: Readonly<Record<string, ReadyShow>>;
  pages: Readonly<Record<string, ReadyPage>>;
  /** Words that are not in the accent: "hot" needs attention, "wait" is held up, "calm" is over. */
  tones?: Readonly<Record<string, "hot" | "wait" | "calm">>;
  /** The colour of a word, as a place on the colour wheel (HUE); null is grey. */
  hues?: Readonly<Record<string, number | null>>;
  /** The picture of a kind of thing: a symbol of picture.ts (THINGS) or core/appIcon.ts. */
  marks?: Readonly<Record<string, string>>;
  /** The line under the app's name. */
  headline: Js;
  /** Script of its own: what this app works out. */
  helpers?: Js;
  /** What a new record starts with, by table. */
  fresh?: Readonly<Record<string, Js>>;
  /** A sentence when what was typed cannot be right, by table. */
  check?: Readonly<Record<string, Js>>;
  /** What else changes with a change, by table. */
  after?: Readonly<Record<string, Js>>;
  /** The field that says whose a record is, by table: it follows when the record is handed over in Mini, whoever had it before. */
  hands?: Readonly<Record<string, string>>;
  /** Fields the form leaves out, by table, since the app fills them in itself (`after`). */
  own?: Readonly<Record<string, readonly string[]>>;
  widget: Js;
  /** Each reminder: { date, set, text }. */
  reminders?: Js;
  examples: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
  /** For the plan kept with the app: who it is for, what a person can do, what is worked out, how to tell it works. */
  plan: { who: string; features: readonly string[]; rules: readonly string[]; widget: string; doneWhen: readonly string[] };
}
