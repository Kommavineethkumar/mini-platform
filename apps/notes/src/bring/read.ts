// Files chosen or dropped, read into notes: which tool they come from, each note as Notes would keep it, and what stays behind.
// Runs in the window. Nothing in a file is trusted, run or fetched; sizes and counts are held before and while reading. Nothing
// is written here: plan.ts says what an import would do, and the worker checks it all again.
import type { BroughtFile } from "@mini/bring/drop";
import { decodeText, FileRefusal, megabytes, readBytes, refusalWords } from "@mini/bring/text";
import { openZip } from "@mini/bring/unzip";
import { MAX_TEXT, titleOf } from "../core";
import { declaresEntities, isEvernote, noteParts, notePictures, readEvernote } from "./enex";
import { readFrontMatter } from "./frontMatter";
import { pageNote, PAGE_MOST } from "./html";
import { readKeep } from "./keep";
import { finder, mapLinks, PICTURE, pictureWords, type Mentions } from "./links";
import { FILE_BYTES, IMPORT_CHARS, READ_NOTES, TOO_LONG, ZIP_ENTRIES, type NewNote, type Tool } from "./model";
import { readMiniFile } from "./miniFile";
import { databaseText, isNotionPath, notionTimes, withoutId } from "./notion";
import { PICTURE_BYTES, Pictures } from "./pictures";

/** A note as it would come in, before the folder's tag is put on it. */
export interface Draft {
  note: NewNote;
  /** Its folders, outermost first. */
  folders: string[];
  tags: string[];
  /** One Notes wrote itself: nothing is added to its text. */
  exact?: true;
  /** The same file as earlier versions of Notes brought it in, where they read its properties another way. */
  before?: { text: string; tags: string[] }[];
  /** The same text with a place for each of its pictures (pictures.ts), when they come along and it has any. */
  shown?: string;
}
export interface LeftOut { name: string; reason: string }
export interface Behind { pictures: number; files: number; reminders: number; locked: number; archived: number; trashed: number; /** The text says where a picture or a file was. */ marked: boolean }
export interface Reading {
  tool: Tool; drafts: Draft[]; left: LeftOut[]; behind: Behind;
  /** Set when pictures come along: `behind` does not count them then. `unused`: files no note shows. `web`: ones that stay links. */
  pictures?: { found: Pictures; unused: number; web: number };
  /** Pictures did not come along, and the export itself holds some. */
  offer?: true;
}

/** One file, from the disk or from inside a ZIP. */
interface Piece { path: string; name: string; /** Which chosen ZIP it is in; 0 for loose files. */ group: number; size: number; modified?: number; chosen: boolean; bytes: () => Promise<Uint8Array>; /** The same bytes when a picture's turn comes, within what one picture may be. */ picture?: () => Promise<Uint8Array> }

/** ZIPs inside a ZIP: Notion packs a large export so. */
const INNER_ZIPS = 40;
/** The most that is unpacked or read in all, however many files are chosen at once. */
const READ_MOST = 1024 * 1024 * 1024;
/** The largest Markdown or text file looked into. A note's own limit is checked after: the header and pictures in it do not count. */
const TEXT_BYTES = 8 * 1024 * 1024;
const MARKDOWN = /\.(md|markdown|mdown)$/i, TEXT = /\.(txt|text)$/i, PAGE = /\.html?$/i;

export const ACCEPT = ".zip,.md,.markdown,.txt,.html,.htm,.enex,.json,.csv";
export const ACCEPT_PICTURES = ".png,.jpg,.jpeg,.webp,.gif,.heic,.avif";

const bare = (name: string): string => name.replace(/\.[^.]*$/, "");
const hidden = (path: string): boolean => path.split("/").some((p) => p.startsWith(".") || p === "__MACOSX");
/** A title's letters and digits alone: what is left of it when it has been a file's name. */
const loose = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** A title as the note's first line, unless the text says it already. A file's name may be a title cut short. `said`: the text in words alone. */
function titled(title: string, text: string, said = text): string {
  const want = oneLine(title), has = loose(titleOf(said)), key = loose(want);
  if (!want || (key && (has === key || (key.length >= 24 && has.startsWith(key))))) return text;
  return text ? `# ${want}\n\n${text}` : `# ${want}`;
}
const plain = (text: string): string => text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
const opensWithHeading = (text: string): boolean => /^\s*#{1,6}[ \t]+\S/.test(text);

interface Waiting { path: string; group: number; rawFolders: string[]; name: string; draft: Draft; body: string; title: string; links: boolean; /** Places that stand after its words. */ tail?: string; /** Its words and tags as earlier versions had them (frontMatter.ts). */ before?: { body: string; tags: string[] }[] }

export interface ReadOptions {
  /** How many notes were read so far, for the window to say. */
  onProgress?: (notes: number) => void;
  /** True once the person closed the window or chose something else. */
  stopped?: () => boolean;
  /** Find the pictures the notes show too ("Pictures in notes" is on). */
  pictures?: boolean;
}

/** Throws `FileRefusal` when nothing chosen can be opened at all; anything smaller is named in `left`. */
export async function readNotes(chosen: readonly BroughtFile[], opts: ReadOptions = {}): Promise<Reading> {
  const left: LeftOut[] = [], seen: Mentions & { locked: number } = { pictures: 0, files: 0, locked: 0 };
  const behind: Behind = { pictures: 0, files: 0, reminders: 0, locked: 0, archived: 0, trashed: 0, marked: false }, attached = { pictures: 0, files: 0 };
  let budget = READ_MOST, vault = false, unsafe = 0;
  const take = (bytes: Uint8Array): Uint8Array => {
    budget -= bytes.length;
    if (budget < 0) throw new FileRefusal(`These files hold more than ${megabytes(READ_MOST)}. Import them in parts.`, "too-big");
    return bytes;
  };

  // ---- every file, those inside ZIPs too
  const pieces: Piece[] = [];
  const add = (p: Piece): void => {
    if (/(^|\/)\.obsidian(\/|$)/.test(p.path)) vault = true;
    if (!hidden(p.path)) pieces.push(p);
  };
  let group = 0;
  const unpack = async (bytes: Uint8Array, deep: boolean): Promise<void> => {
    const zip = openZip(bytes, { entries: ZIP_ENTRIES, each: FILE_BYTES, total: FILE_BYTES });
    unsafe += zip.unsafe;
    // Read by themselves later, one at a time, so they do not count as what the notes took.
    const again = opts.pictures ? openZip(bytes, { entries: ZIP_ENTRIES, each: PICTURE_BYTES, total: READ_MOST }).entries : [];
    let inner = 0;
    for (const [at, e] of zip.entries.entries()) {
      if (deep && /\.zip$/i.test(e.name) && !hidden(e.path)) {
        if (++inner > INNER_ZIPS) throw new FileRefusal(`This file has more than ${INNER_ZIPS} ZIP files in it, so it was not opened.`, "too-many");
        await unpack(take(await e.bytes()), false);
      } else add({ path: e.path, name: e.name, group, size: e.size, chosen: false, bytes: async () => take(await e.bytes()), picture: again[at]?.bytes });
      if (pieces.length > ZIP_ENTRIES) throw new FileRefusal("There are too many files here. Import them in parts.", "too-many");
    }
  };
  for (const { file, path } of chosen) {
    if (!/\.zip$/i.test(file.name)) {
      add({ path, name: file.name, group: 0, size: file.size, modified: file.lastModified, chosen: chosen.length <= 200 && !path.includes("/"), bytes: async () => take(await readBytes(file, FILE_BYTES)), picture: () => readBytes(file, PICTURE_BYTES) });
      continue;
    }
    group++;
    try { await unpack(take(await readBytes(file, FILE_BYTES)), true); } catch (e) {
      if (chosen.length === 1) throw e;
      left.push({ name: file.name, reason: refusalWords(e) });
    }
  }

  // ---- what they are
  const paths = new Set(pieces.map((p) => p.path));
  const found = opts.pictures ? new Pictures(pieces.filter((p) => PICTURE.test(p.name))) : null;
  /** From here on, pictures are looked for from this file's folder. */
  const lookFrom = (p: { group: number }, folders: string[]): void => { if (found) seen.picture = (src, label, words) => found.named(p.group, folders, src, label, words); };
  const words = (text: string): string => found?.words(text) ?? text;
  const notion = pieces.some((p) => /\.(md|csv|html?)$/i.test(p.name) && isNotionPath(p.path));
  const jsonFolders = new Set(pieces.filter((p) => /\.json$/i.test(p.name)).map((p) => p.path.slice(0, -p.name.length)));
  const from = new Map<Tool, number>();
  const waiting: Waiting[] = [];
  /** Files that link to each other as Obsidian's do, by name. */
  let linked = false, chars = 0, full = 0;
  const many = pieces.length > 1;
  const later: { piece: Piece; title: string; text: string }[] = [];

  const put = (tool: Tool, w: Omit<Waiting, "draft"> & { note?: Partial<NewNote>; tags?: string[]; exact?: true }): void => {
    if (waiting.length + later.length >= READ_NOTES || chars + w.body.length > IMPORT_CHARS) { full++; return; }
    chars += w.body.length;
    from.set(tool, (from.get(tool) ?? 0) + 1);
    const { note, tags, exact, ...rest } = w;
    waiting.push({ ...rest, draft: { note: { ...note, text: "" }, folders: [], tags: tags ?? [], ...(exact ? { exact } : {}) } });
    if (waiting.length % 100 === 0) opts.onProgress?.(waiting.length);
  };
  const dates = (p: Piece): Partial<NewNote> => (p.modified ? { createdAt: p.modified, updatedAt: p.modified } : {});
  const foldersOf = (p: Piece): string[] => p.path.split("/").slice(0, -1);
  const refuse = (p: Piece, reason: string): void => { left.push({ name: notion ? withoutId(bare(p.name)) : p.name, reason }); };
  const textIn = async (p: Piece, most: number): Promise<string | null> => {
    if (p.size > most) { refuse(p, TOO_LONG); return null; }
    try {
      const bytes = await p.bytes();
      if (bytes.length > most) { refuse(p, TOO_LONG); return null; }
      return decodeText(bytes);
    } catch (e) {
      // One bad file in a pile is named; the budget for all of them ends the reading.
      if (budget < 0) throw e;
      refuse(p, refusalWords(e));
      return null;
    }
  };

  let turn = 0;
  for (const p of pieces) {
    // The window stays alive while thousands of files are read.
    if (++turn % 50 === 0) await new Promise((go) => setTimeout(go, 0));
    if (opts.stopped?.()) break;
    const folder = p.path.slice(0, -p.name.length), name = notion ? withoutId(p.name) : p.name;
    if (MARKDOWN.test(p.name) || TEXT.test(p.name)) {
      if (TEXT.test(p.name) && jsonFolders.has(folder) && /^labels\.txt$/i.test(p.name)) continue;
      const said = await textIn(p, TEXT_BYTES);
      if (said === null) continue;
      // Notes' own files come first: their text is taken to the letter, line ends too.
      const own = MARKDOWN.test(p.name) ? readMiniFile(said) : null, raw = plain(said);
      if (own) { put("mini", { path: p.path, group: p.group, rawFolders: foldersOf(p), name, body: own.text, title: titleOf(own.text), links: false, note: own, exact: true }); continue; }
      if (TEXT.test(p.name)) {
        if (!raw.trim()) { refuse(p, "It is empty"); continue; }
        put("files", { path: p.path, group: p.group, rawFolders: foldersOf(p), name, body: raw.trimEnd(), title: bare(name), links: false, note: dates(p) });
        continue;
      }
      const head = readFrontMatter(raw), body = head.body.trimEnd(), times = notion ? notionTimes(body) : {};
      if (!body.trim() && !head.rest) { refuse(p, "It is empty"); continue; }
      const note = { ...dates(p), ...times, ...(head.createdAt === undefined ? {} : { createdAt: head.createdAt }), ...(head.updatedAt === undefined ? {} : { updatedAt: head.updatedAt }), ...(head.look ? { look: head.look } : {}) };
      const wikis = /\[\[[^[\]\n]+\]\]/.test(body);
      linked ||= wikis && many && !notion;
      // A title that another line takes the place of is kept with the other properties.
      if (head.title && (wikis || opensWithHeading(body)) && ![titleOf(body), bare(name)].some((t) => loose(t) === loose(head.title ?? ""))) for (const h of [head, ...(head.before ?? [])]) h.rest = `title: ${head.title}${h.rest ? `\n${h.rest}` : ""}`;
      const under = (rest: string): string => (rest ? (opensWithHeading(body) ? body.replace(/^(\s*#[^\n]*\n?)/, (h) => `${h.trimEnd()}\n\n${rest}\n\n`).trimEnd() : `${rest}\n\n${body}`.trimEnd()) : body);
      put(notion ? "notion" : "files", {
        path: p.path, group: p.group, rawFolders: foldersOf(p), name, title: head.title ?? "", links: true, tags: head.tags, note,
        body: under(head.rest), ...(head.before ? { before: head.before.map((h) => ({ body: under(h.rest), tags: h.tags })) } : {}),
      });
    } else if (PAGE.test(p.name)) {
      // Keep writes each note as a page too: the JSON beside it says more.
      if (paths.has(p.path.replace(PAGE, ".json"))) continue;
      // The page each export puts in front of itself is no note.
      if (/^(archive_browser|index)\.html$/i.test(p.name) && (notion || /(^|\/)Takeout\//.test(p.path))) continue;
      const raw = await textIn(p, PAGE_MOST * 3);
      if (raw === null) continue;
      if (raw.length > PAGE_MOST) { refuse(p, TOO_LONG); continue; }
      lookFrom(p, foldersOf(p));
      const page = pageNote(raw, seen);
      if (!page?.text.trim()) { refuse(p, "It has no words in it"); continue; }
      put(notion ? "notion" : "files", { path: p.path, group: p.group, rawFolders: foldersOf(p), name, title: page.title, body: page.text, links: true, note: dates(p) });
    } else if (/\.enex$/i.test(p.name)) {
      let bytes: Uint8Array;
      try {
        bytes = await p.bytes();
        if (bytes[0] === 0xff || bytes[0] === 0xfe) bytes = new TextEncoder().encode(decodeText(bytes));
      } catch (e) { if (budget < 0) throw e; refuse(p, refusalWords(e)); continue; }
      if (!isEvernote(bytes)) { refuse(p, "It is not an Evernote export"); continue; }
      if (declaresEntities(bytes)) { refuse(p, "It declares parts of its own, which no Evernote export does, so it was not opened"); continue; }
      let n = 0;
      for (const part of noteParts(bytes)) {
        if (++n % 50 === 0) await new Promise((go) => setTimeout(go, 0));
        if (opts.stopped?.()) break;
        if (found) {
          // Only a note that shows a picture has its attachments looked at, and the window draws in between.
          const { own, large } = /<en-media[^>]+image/i.test(part.page) ? notePictures(bytes, part.attached) : { own: new Map() };
          if (own.size) await new Promise((go) => setTimeout(go, 0));
          seen.picture = (hash, label, said) => found.resource(own, large, hash, label, said);
        }
        const got = readEvernote(part, seen);
        if ("left" in got) { left.push({ name: got.left, reason: got.reason === "long" ? TOO_LONG : got.reason === "empty" ? "It is empty" : "This part of the file is damaged" }); continue; }
        if (got.note.reminder) behind.reminders++;
        put("evernote", { path: `${p.path}/${n}`, group: p.group, rawFolders: [...foldersOf(p), bare(p.name)], name: got.note.title, title: got.note.title, body: got.note.text, links: false, tags: got.note.tags, note: { createdAt: got.note.createdAt, updatedAt: got.note.updatedAt } });
      }
      if (!n) refuse(p, "There are no notes in it");
    } else if (/\.json$/i.test(p.name)) {
      const raw = await textIn(p, TEXT_BYTES), kept = raw === null ? null : readKeep(raw);
      if (raw === null) continue;
      if (!kept) { if (p.chosen) refuse(p, "It is not a Google Keep note"); else behind.files++; continue; }
      if (kept.trashed) { behind.trashed++; continue; }
      attached.pictures += kept.files.pictures;
      attached.files += kept.files.others;
      const shown = found && kept.pictures.length ? kept.pictures.map((file) => found.attached(p.group, foldersOf(p), file, pictureWords(file))).join("\n") : "";
      // One that is only pictures is a note when they come along.
      const alone = !kept.text && !kept.title && !!found?.of(shown).some((w) => !w.picture.stays);
      if (!kept.text && !kept.title && !alone) { refuse(p, kept.files.pictures + kept.files.others ? "It holds only pictures or recordings" : "It is empty"); continue; }
      if (kept.archived) behind.archived++;
      put("keep", { path: p.path, group: p.group, rawFolders: [], name: kept.title, title: kept.title || (/^- \[/.test(kept.text) ? "Untitled list" : ""), body: alone ? shown : kept.text, ...(alone || !shown ? {} : { tail: shown }), links: false, tags: kept.tags, note: { createdAt: kept.createdAt, updatedAt: kept.updatedAt, ...(kept.pinned ? { pinned: true } : {}) } });
    } else if (/\.csv$/i.test(p.name)) {
      if (!notion || !isNotionPath(p.path)) { if (p.chosen) refuse(p, "Notes can bring in a table only from a Notion export"); else behind.files++; continue; }
      // Notion writes the database as it was shown, and whole as `_all`: the whole one is enough.
      if (!/_all\.csv$/i.test(p.name) && paths.has(p.path.replace(/\.csv$/i, "_all.csv"))) continue;
      const raw = await textIn(p, TEXT_BYTES);
      if (raw !== null) later.push({ piece: p, title: bare(name).replace(/_all$/i, "").trim() || "Table", text: raw });
    } else if (PICTURE.test(p.name)) behind.pictures++;
    else if (p.chosen) refuse(p, "Notes can't read this kind of file");
    else behind.files++;
  }

  // ---- titles first, as links between the notes are written with them
  for (const w of waiting) {
    if (w.draft.exact) continue;
    // In a folder whose files link to each other by name, the name is the title: `[[Plan]]` then still finds Plan.
    const topped = (body: string): string => titled(linked && MARKDOWN.test(w.name) ? bare(w.name) : opensWithHeading(body) ? "" : w.title || bare(w.name), body, words(body));
    for (const old of w.before ?? []) old.body = topped(old.body);
    w.body = topped(w.body);
    w.title = titleOf(words(w.body));
  }
  const find = finder([...waiting, ...later.map((l) => ({ path: l.piece.path.replace(/_all(\.csv)$/i, "$1"), name: l.title, title: l.title }))]);
  for (const { piece, title, text } of later) {
    const made = databaseText(title, text, find);
    if ("reason" in made) left.push({ name: title, reason: made.reason });
    else put("notion", { path: piece.path, group: piece.group, rawFolders: foldersOf(piece), name: title, title, body: made.text, links: false, note: {} });
  }
  const drafts: Draft[] = [], groups = new Map<Draft, number>();
  for (const w of waiting) {
    if (w.links) lookFrom(w, w.rawFolders);
    const linkedUp = (body: string, count: Mentions): string => {
      const text = w.links ? mapLinks(body, w.rawFolders, find, count) : body;
      return notion ? text.replace(/^<\/?aside>[ \t]*\n?/gm, "").trimEnd() : text;
    };
    let text = linkedUp(w.body, seen);
    // What it was before says nothing of its own about what comes along.
    if (w.before) w.draft.before = w.before.map((old) => ({ text: words(linkedUp(old.body, { ...seen })), tags: old.tags }));
    const marked = w.tail ? `${text}\n\n${w.tail}` : text;
    text = words(text);
    if (text.length > MAX_TEXT) { left.push({ name: w.title, reason: TOO_LONG }); continue; }
    if (!text.trim()) { left.push({ name: w.name || "A note", reason: "It is empty" }); continue; }
    w.draft.note.text = text;
    if (marked !== text) w.draft.shown = marked;
    w.draft.folders = w.rawFolders.map((f) => (notion ? withoutId(f) : f));
    drafts.push(w.draft);
    groups.set(w.draft, w.group);
  }
  for (const g of new Set(groups.values())) shareFolders(drafts.filter((d) => groups.get(d) === g));
  if (full) left.push({ name: `${full} more ${full === 1 ? "note" : "notes"}`, reason: "There is too much here to read at once. Import it in parts" });
  if (unsafe) left.push({ name: `${unsafe} ${unsafe === 1 ? "file" : "files"}`, reason: "Its place in the ZIP file is not a safe one" });
  const offer = !found && (behind.pictures > 0 || !!seen.inside);
  // A picture is counted once: as a file of the export, or where the notes name it when the files are not there.
  behind.pictures = Math.max(behind.pictures, seen.pictures + attached.pictures);
  behind.files = Math.max(behind.files, seen.files + attached.files);
  behind.locked = seen.locked;
  behind.marked = seen.pictures + seen.files > 0;
  if (found) { behind.pictures = 0; behind.marked = seen.files > 0; }
  if (from.has("files") && (vault || linked)) { from.delete("files"); from.set("obsidian", 1); }
  // Plain files beside one tool's own are taken for a part of it; two tools' files together are just the person's files.
  const named = [...from.keys()].filter((t) => t !== "files"), [tool] = named;
  return { tool: tool && named.length === 1 ? tool : "files", drafts, left, behind,
    ...(found ? { pictures: { found, unused: found.unused(drafts.flatMap((d) => d.shown ?? [])), web: seen.web ?? 0 } } : {}), ...(offer ? { offer } : {}) };
}

/** Takes off the folders every note of one export is in: the export's own ("Takeout/Keep", the vault) say nothing about a note. */
function shareFolders(drafts: Draft[]): void {
  while (drafts.length && drafts.every((d) => d.folders.length && d.folders[0] === drafts[0]?.folders[0])) for (const d of drafts) d.folders.shift();
}
