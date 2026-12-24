// Pages dropped on this view: a person drags a Browser tab onto the pane, and it lands in what the view shows, with its address
// (CONTRACT § 5, "Pages dropped on a view"; docs/design/cross-app-flow.md).
//
//   mini.pages.into(board ? "board" : null);            // what this view shows takes pages now, or nothing
//   mini.pages.onTake(({ pages, at }) => { … return { ok: true }; });
//
// App frames never see a tab's drag themselves: the shell takes the pointer from every frame while it lasts. So the shell draws
// the drop area over the pane, and only the person's drop, or the same row in the tab's menu, sends the pages. A private tab is
// never one of them. An answer of `{ ok: false, reason }` is shown to the person as it is written.
//
// The other rows of the sidebar (a note, a task, a file, a chat) come the same way to a view that says which it takes, as `rows`:
//
//   mini.pages.into("board", { rows: "any" });          // or only some apps': { rows: ["dev.mini.teamboard"] }
//   mini.pages.onTake(({ pages, rows, at }) => { … });  // rows: [{ app, id, kind, title }], when that is what was dropped
import {
  isAppId, PAGES_MAX, PAGES_TAKE, parseRowsInto, TAKEN_ROW_KINDS, takesRowsOf, type PagesAnswer, type PagesInto, type PagesTaken, type RowsInto, type TakenPage, type TakenRow,
} from "@mini/types/pageDrop";
import { parseSource } from "./source";

export {
  PAGES_INTO, PAGES_MAX, PAGES_TAKE, parsePagesInto, parseRowsInto, takesRowsOf, type PagesAnswer, type PagesInto, type PagesTaken, type RowsInto, type TakenPage, type TakenRow, type TakenRowKind,
} from "@mini/types/pageDrop";

export interface MiniPages {
  /**
   * What this view shows takes pages now, as a board, a note or a chat; `null` when it shows nothing that does. Safe on every render:
   * sent only when it changed. `rows`: it takes the sidebar's other rows too, any app's or only those of the apps named.
   */
  into(what: PagesInto | null, more?: { rows?: RowsInto | null }): void;
  /** Take the pages, or the rows, the person dropped. Answer `{ ok: false, reason }` in plain words when what is shown cannot take them now. Returns the stop function. */
  onTake(fn: (taken: PagesTaken) => PagesAnswer | Promise<PagesAnswer>): () => void;
}

const TAB_ID = /^[\x21-\x7e]{1,200}$/;
export const REASON_MAX = 200;

const bare = (s: string): string => s.replace(/^https?:\/\//i, "").replace(/^www\./i, "").toLowerCase();

/** One page as another side sent it, or null when its address is not one to keep. A page that has no title yet is named by its address as typed, with whatever the clean one leaves out, so that is not taken as a title. */
export function parseTakenPage(raw: unknown): TakenPage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const s = parseSource({ kind: "page", url: r.url, title: r.title });
  if (s?.kind !== "page") return null;
  return { url: s.url, ...(s.title && !bare(s.title).startsWith(bare(new URL(s.url).host)) ? { title: s.title } : {}), ...(typeof r.tabId === "string" && TAB_ID.test(r.tabId) ? { tabId: r.tabId } : {}) };
}

const ROW_ID_MAX = 200;
const ROW_TITLE_MAX = 200;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** One row as another side sent it, or null when any of the four is not what it should be. The title is one plain line. */
export function parseTakenRow(raw: unknown): TakenRow | null {
  if (!raw || typeof raw !== "object") return null;
  const { app, id, kind, title } = raw as Record<string, unknown>, is = TAKEN_ROW_KINDS.find((k) => k === kind);
  if (!is || !isAppId(app) || typeof id !== "string" || !id || id.length > ROW_ID_MAX || id !== id.trim() || CONTROL.test(id) || typeof title !== "string") return null;
  const words = title.slice(0, ROW_TITLE_MAX * 8).replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, ROW_TITLE_MAX).replace(/[\ud800-\udbff]$/, "").trimEnd();
  return words ? { app, id, kind: is, title: words } : null;
}

/** What was dropped, each address and each row once, or null when none of it can be kept. Any other field is left out. */
export function parsePagesTaken(raw: unknown): PagesTaken | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { pages?: unknown; rows?: unknown; at?: unknown }, given = r.rows ?? [];
  if (!Array.isArray(r.pages) || !Array.isArray(given) || r.pages.length + given.length > PAGES_MAX) return null;
  const seen = new Set<string>(), once = (key: string) => !seen.has(key) && !!seen.add(key);
  const pages = r.pages.map(parseTakenPage).filter((p): p is TakenPage => !!p && once(p.url));
  const rows = given.map(parseTakenRow).filter((e): e is TakenRow => !!e && once(`${e.app}\n${e.id}`));
  if (!pages.length && !rows.length) return null;
  const at = r.at && typeof r.at === "object" ? (r.at as { x?: unknown; y?: unknown }) : null;
  return { pages, ...(rows.length ? { rows } : {}), ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { at: { x: at.x as number, y: at.y as number } } : {}) };
}

/** An app's answer as the shell reads it: anything but a plain yes is a no, with the app's words cut to one line. */
export function parsePagesAnswer(raw: unknown): PagesAnswer {
  const r = (raw && typeof raw === "object" ? raw : {}) as { ok?: unknown; reason?: unknown };
  if (r.ok === true) return { ok: true };
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out
  const reason = typeof r.reason === "string" ? r.reason.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, REASON_MAX) : "";
  return { ok: false, reason };
}

const NOTHING = JSON.stringify([null, null]);

export interface PagesHost {
  /** Posts to the shell; false while there is no shell to hear it yet. */
  post(type: string, payload: Record<string, unknown>): boolean;
  handle(name: string, fn: (input: unknown) => unknown): () => void;
}

export function makePages(host: PagesHost): { api: MiniPages; connected(): void } {
  let into: PagesInto | null = null, rows: RowsInto | null = null;
  let sent = NOTHING;
  const say = () => {
    const now = JSON.stringify([into, rows]);
    if (now !== sent && host.post("pages.into", { into, ...(rows ? { rows } : {}) })) sent = now;
  };
  return {
    api: {
      into(what, more) { into = what; rows = what ? parseRowsInto(more?.rows) : null; say(); },
      onTake: (fn) => host.handle(PAGES_TAKE, async (input) => {
        const taken = parsePagesTaken(input);
        if (!taken) return { ok: false, reason: "That page has no address that can be kept." };
        // Only what this view said it takes: an app that never heard of rows is never handed one.
        const kept = taken.rows?.filter((r) => takesRowsOf(rows, r.app)) ?? [];
        if (!taken.pages.length && !kept.length) return { ok: false, reason: "That can't be added here." };
        const { rows: _, ...rest } = taken;
        return parsePagesAnswer(await fn({ ...rest, ...(kept.length ? { rows: kept } : {}) }));
      }),
    },
    // The shell knows nothing of this document yet.
    connected() { sent = NOTHING; say(); },
  };
}
