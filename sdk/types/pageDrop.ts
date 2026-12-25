// Dropping a page into an app (CONTRACT § 5, "Pages dropped on a view"): an app says that what its view shows takes pages, and
// Mini draws one drop area over that pane while the person drags a Browser tab. On the drop, and only then, the shell sends that
// one view the pages. Shared by `@mini/sdk` (`mini.pages`) and the shell. The checks of the pages themselves need the address
// rules, so they are in sdk/js/src/pages.ts.
//
// An app may also say that it takes other rows of Mini's sidebar (a note, a task, a file, a chat): `rows`, all of them or only
// those of the apps it names. One that says nothing is never handed any.

/** What the pages would go into, which picks the words of the drop area: "Add to this board", "Add to this note", "Attach to this chat". */
export type PagesInto = "board" | "note" | "chat";
export const PAGES_INTO: readonly PagesInto[] = ["board", "note", "chat"];

/** Shell → app command name. No manifest declares it, so only the shell sends it. */
export const PAGES_TAKE = "pages.take";
/** The most pages one drop hands over. */
export const PAGES_MAX = 20;

export interface TakenPage {
  /** Cleaned as every source is: http or https, no password, session or advert fields, nothing after `#`. */
  url: string;
  title?: string;
  /** The Browser's id of the open tab, for an app that may read it. */
  tabId?: string;
}

/** The rows of the sidebar a view takes besides Browser tabs: any app's, or only those of these apps, by id. */
export type RowsInto = "any" | readonly string[];
/** The most apps a view may name. */
export const ROWS_APPS_MAX = 20;

/** The kinds a handed row can have (CONTRACT § 3.4). A tab is a page, and a run is its chat's. */
export type TakenRowKind = "item" | "task" | "chat" | "session";
export const TAKEN_ROW_KINDS: readonly TakenRowKind[] = ["item", "task", "chat", "session"];

/** A row as it is handed over: whose it is, its own id there, its kind and its title. Nothing else of it goes. */
export interface TakenRow { app: string; id: string; kind: TakenRowKind; title: string }

export interface PagesTaken {
  /** None when what was dropped is rows. */
  pages: TakenPage[];
  /** The rows, for a view that said it takes them. */
  rows?: TakenRow[];
  /** Where in the view they were let go, in its own CSS pixels. None from the menu. */
  at?: { x: number; y: number };
}

export type PagesAnswer = { ok: true } | { ok: false; reason: string };

const APP_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;
/** An app's id as a manifest has it. */
export const isAppId = (v: unknown): v is string => typeof v === "string" && v.length <= 100 && APP_ID.test(v);

/** Which rows a view says it takes, or null for none and for anything else. One bad name makes it no list. */
export function parseRowsInto(raw: unknown): RowsInto | null {
  if (raw === "any") return "any";
  return Array.isArray(raw) && raw.length > 0 && raw.length <= ROWS_APPS_MAX && raw.every(isAppId) ? [...new Set(raw as string[])] : null;
}
export const takesRowsOf = (rows: RowsInto | null | undefined, app: string): boolean => !!rows && (rows === "any" || rows.includes(app));

/** What a view says it takes, or null when it is not one of the three. */
export const parsePagesInto = (raw: unknown): PagesInto | null => PAGES_INTO.find((k) => k === raw) ?? null;
