// Dropping a page into an app (CONTRACT § 5, "Pages dropped on a view"): an app says that what its view shows takes pages, and
// Mini draws one drop area over that pane while the person drags a Browser tab. On the drop, and only then, the shell sends that
// one view the pages. Shared by `@mini/sdk` (`mini.pages`) and the shell. The checks of the pages themselves need the address
// rules, so they are in sdk/js/src/pages.ts.

/** What the pages would go into, which picks the words of the drop area: "Add to this board", "Add to this note", "Attach to this chat", "Pin to Dashboard". */
export type PagesInto = "board" | "note" | "chat" | "dashboard";
export const PAGES_INTO: readonly PagesInto[] = ["board", "note", "chat", "dashboard"];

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

export interface PagesTaken {
  pages: TakenPage[];
  /** Where in the view they were let go, in its own CSS pixels. None from the menu. */
  at?: { x: number; y: number };
}

export type PagesAnswer = { ok: true } | { ok: false; reason: string };

/** What a view says it takes, or null when it is not one of these. */
export const parsePagesInto = (raw: unknown): PagesInto | null => PAGES_INTO.find((k) => k === raw) ?? null;
