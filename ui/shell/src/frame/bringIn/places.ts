// Where each kind of file goes, in the words a person reads before they press. Pure. The first place is the one Mini
// proposes; the second, where there is one, is offered beside it. A list of passwords has one place, Vault, and is never
// copied into a folder: the copy would lie there in plain text.
import * as MINI from "@mini/types/appIds";
import type { FileKind, Found } from "./recognise";

export const APP = {
  reader: { id: MINI.reader, name: "Reader" }, schedule: { id: MINI.schedule, name: "Schedule" },
  vault: { id: MINI.vault, name: "Vault" }, browser: { id: MINI.browser, name: "Browser" },
  notes: { id: MINI.notes, name: "Notes" }, files: { id: MINI.files, name: "Files" },
  editor: { id: MINI.editor, name: "Editor" },
  board: { id: MINI.teamboard, name: "Board" }, spending: { id: MINI.spending, name: "Spending" },
  people: { id: MINI.keepintouch, name: "Keep in touch" },
  flashcards: { id: MINI.flashcards, name: "Flashcards" }, cookbook: { id: MINI.cookbook, name: "Cookbook" },
  belongings: { id: MINI.belongings, name: "Belongings" }, bills: { id: MINI.bills, name: "Bills" },
  tables: { id: MINI.tables, name: "Tables" }, trips: { id: MINI.trips, name: "Trips" }, sharedcosts: { id: MINI.sharedcosts, name: "Shared costs" },
  habits: { id: MINI.habits, name: "Habits" }, chores: { id: MINI.chores, name: "Chores" }, canvas: { id: MINI.canvas, name: "Canvas" },
  workouts: { id: MINI.workouts, name: "Workouts" }, watchread: { id: MINI.watchread, name: "Watch and read" }, vehicles: { id: MINI.vehicles, name: "Car and bike" },
  contacts: { id: MINI.people, name: "People" }, articles: { id: MINI.articles, name: "Articles" },
  agent: { id: MINI.agent, name: "Agent" },
} as const;
export type AppKey = keyof typeof APP;

export interface Place {
  id: "hand" | "note" | "bookmarks" | "keep" | "package" | "workspace" | "restore";
  /** The app that takes it. */
  app?: AppKey;
  /** What will happen, one or two short sentences. */
  will: string;
  /** Its content could be for more than one app: said also while the app it goes to is not here. */
  unsure?: true;
  /** The button that does it. */
  verb: string;
  /** The offer to switch to it, when it is not the one chosen. */
  instead?: string;
}

export interface FileWords { icon: string; what: string; places: Place[] }

const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const FOLDER = "your workspace folder";
const keep = (app: AppKey, tail = `opens in ${APP[app].name}`): Place =>
  ({ id: "keep", app, will: `A copy goes in ${FOLDER} and ${tail}.`, verb: `Open in ${APP[app].name}`, instead: "Keep it in the workspace folder" });
const JUST_KEEP: Place = { id: "keep", app: "files", will: `A copy goes in ${FOLDER}. Files lists it there.`, verb: "Keep it", instead: "Keep it in the workspace folder" };

/** Vault, and what a person should know about the file itself. */
export const vaultPlace = (): Place => ({ id: "hand", app: "vault", will: "Vault says what it found and asks before it seals them. Anyone who opens this file can read the passwords in it, so delete it afterwards.", verb: "Continue in Vault" });

/** What a file is called, and the places it can go. */
export function wordsFor(f: Found & { count?: number; unreadable?: true }): FileWords {
  if (f.unreadable) return { icon: "warn", what: "Mini could not read this file. Check that it is still there, and choose it again.", places: [] };
  const c = f.count;
  const table: Record<FileKind, () => FileWords> = {
    pdf: () => ({ icon: "book", what: "PDF", places: [
      { id: "hand", app: "reader", will: "Opens in Reader.", verb: "Open in Reader", instead: "Just open it in Reader" },
      { ...keep("reader", "opens in Reader, which then keeps your page"), instead: "Keep a copy in the workspace folder" }] }),
    calendar: () => c === 0 ? { icon: "cal", what: "Calendar file with no events in it.", places: [] } : ({ icon: "cal", what: c === undefined ? "Calendar" : n(c, "event"), places: [
      { id: "hand", app: "schedule", will: "Schedule shows them and asks before it adds any.", verb: "Continue in Schedule", instead: "Add to Schedule" }] }),
    passwords: () => c === 0 ? { icon: "key", what: "Password list with no logins in it.", places: [] } : ({ icon: "key", what: c === undefined ? "Passwords" : n(c, "login"), places: [vaultPlace()] }),
    passwordsOther: () => ({ icon: "key", what: "Passwords Vault can't read. Export a CSV file from your browser or password app, and bring that in instead. Nothing was kept.", places: [] }),
    bookmarks: () => c === 0 ? { icon: "bookmark", what: "Bookmarks file with no bookmarks in it.", places: [] } : ({ icon: "bookmark", what: c === undefined ? "Bookmarks" : n(c, "bookmark"), places: [
      { id: "bookmarks", app: "browser", will: "Added to the Browser's Bookmarks.", verb: "Add to Bookmarks" }] }),
    note: () => ({ icon: "note", what: "Note", places: [
      { id: "note", app: "notes", will: "Added to Notes.", verb: "Add to Notes", instead: "Add to Notes" }, { ...keep("editor"), instead: "Open it in Editor" }] }),
    text: () => ({ icon: "note", what: "Text", places: [
      { id: "note", app: "notes", will: "Added to Notes.", verb: "Add to Notes", instead: "Add to Notes" }, { ...keep("editor"), instead: "Open it in Editor" }] }),
    table: () => ({ icon: "columns", what: c === undefined ? "Table" : `Table, ${n(c, "row")}`, places: [
      keep("files", "opens as a table in Files"), { ...keep("editor", "opens as text in Editor"), instead: "Open it as text in Editor" }] }),
    picture: () => ({ icon: "image", what: "Picture", places: [JUST_KEEP] }),
    code: () => ({ icon: "code", what: "Text file", places: [keep("editor"), JUST_KEEP] }),
    package: () => ({ icon: "box", what: "Mini app", places: [{ id: "package", will: "Mini shows what it asks for before it is added.", verb: "Continue" }] }),
    sheet: () => (f.old ? { icon: "columns", what: "Spreadsheet of a kind Mini can't open; saved as .xlsx or CSV, it opens in Tables", places: [JUST_KEEP] }
      : { icon: "columns", what: "Spreadsheet", places: [keep("tables"), JUST_KEEP] }),
    folder: () => ({ icon: "folder", what: "Folder", places: [{ id: "workspace", will: "A folder becomes a workspace: you type where it is, and Files, Editor and Terminal start there.", verb: "Make a workspace" }] }),
    other: () => ({ icon: "file", what: "Mini has no app for this kind of file", places: [JUST_KEEP] }),
    empty: () => ({ icon: "file", what: "This file is empty, so there is nothing to bring in.", places: [] }),
    broken: () => ({ icon: "warn", what: f.encoding ? "This file isn't saved as UTF-8 text, so its letters could come out wrong. Save it as UTF-8 and choose it again."
      : `Named like a ${f.meant ?? "file"}, but it does not hold one. It may be damaged or cut off.`, places: [] }),
  };
  return table[f.kind]();
}

/** What stands in the way of a place now. An app that is not here comes before a folder that is not chosen. */
export type Needs = { app: AppKey } | { folder: true } | null;
export function needsOf(p: Place | undefined, has: { app: (id: string) => boolean; folder: boolean | null; makes?: boolean }): Needs {
  if (!p) return null;
  if (p.app && !has.app(APP[p.app].id)) return { app: p.app };
  // `null`: not known yet (nothing has asked the host), which is no reason to stop anyone.
  // Where Mini can make the folder, bringing the file in makes it, and the row says so (`madeWords`).
  return p.id === "keep" && has.folder === false && !has.makes ? { folder: true } : null;
}

/** Said with where a file goes when the press also makes the workspace's folder. */
export const madeWords = (place: string | null): string => `Mini makes that folder first${place ? `, at ${place}` : ""}, with two short notes in it.`;

/** "a.csv", "a 2.csv", "a 3.csv": the names tried when one is taken, so a file already there is never written over. */
export function freeName(name: string, tries: number): string {
  if (tries < 2) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} ${tries}${name.slice(dot)}` : `${name} ${tries}`;
}
/** A file's name as one part of a path: no separators or control characters, not hidden, not endless. */
export function plainName(name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
  const s = name.replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "-").replace(/^[.\s]+/, "").trim();
  if (!s) return "File";
  if (s.length <= 120) return s;
  const dot = s.lastIndexOf(".");
  return dot > 0 && s.length - dot <= 12 ? `${s.slice(0, 120 - (s.length - dot))}${s.slice(dot)}` : s.slice(0, 120);
}
