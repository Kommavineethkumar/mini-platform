// Everything a person chose or dropped in the shell's "Bring something in", as a short list of things: which app takes each, and the
// files to hand it. Files are only looked at (kinds.ts says what each is); nothing is kept, sent or changed. Runs in a window, as
// unpacking needs it. A ZIP is opened again when it is handed over, so what is unpacked is not held while the list is on screen.
import type { BroughtFile } from "./drop";
import { type BigZipLimits, openBigZip, type StreamedEntry } from "./bigZip";
import { amountOf, bare, CALENDARS_TOGETHER, CHATS_TOGETHER, HIGHLIGHTS_TOGETHER, isBesideChats, isChatsFile, type Kind, kindOfBytes, kindOfName, kindOfText, NOTES_TOGETHER, OTHER_TOGETHER, otherKind, PICTURES_TOGETHER, RECIPES_TOGETHER, type Taker } from "./kinds";
import { decodeText, FileRefusal, megabytes, readBytes, refusalWords } from "./text";
import { readWorkbook, tableText } from "./sheet";
import { isZip, openZip, type ZipEntry } from "./unzip";

const MB = 1024 * 1024;
export const LOOK_LIMITS = {
  /** Most files looked at in one go, those in folders counted. */
  files: 5000,
  /** The largest ZIP that is opened. */
  zip: 300 * MB,
  /** A text file up to this is read whole, so that what is in it can be counted. Of a larger one only the beginning is read. */
  whole: 30 * MB,
  head: 256 * 1024,
  /** The most that can be handed to an app at once (BROUGHT_BYTES in @mini/sdk/broughtFile). */
  handed: 1024 * MB,
  /** Most lines in the list. */
  things: 200,
} as const;
/** Files of one kind in one folder say the same after this many. */
const SAME_AFTER = 3;
/** One PDF opens in Reader. A pile of them goes to Files. */
const PDFS_APART = 8;

export interface Thing {
  key: string;
  /** What the person knows it by: the name of the file, the ZIP or the folder. */
  from: string;
  /** How many files it is, once unpacked. */
  count: number;
  kind: Kind;
  /** The files for this app, unpacked where they lie in a ZIP the app would not take whole. */
  files: (to: Taker) => Promise<BroughtFile[]>;
}
export interface LeftOut { name: string; why: string }
export interface Look { things: Thing[]; left: LeftOut[] }

interface Piece { path: string; size: number; file?: File; head: (most: number) => Promise<Uint8Array> }
interface Told { piece: Piece; kind: Kind }
export interface LookOptions { /** How many files were looked at so far. */ onProgress?: (n: number) => void; /** True once the person chose something else. */ stopped?: () => boolean }

const extension = (name: string): string => /\.[^./]*$/.exec(name)?.[0].toLowerCase() ?? "";
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const hidden = (path: string): boolean => path.split("/").some((p) => p.startsWith(".") || p === "__MACOSX") || /(^|\/)(thumbs\.db|desktop\.ini)$/i.test(path);
/** Notion ends every name in its export with 32 letters and digits. */
const NOTION = /[ -][0-9a-f]{32}(_all)?(\.[a-z]+|\/|$)/i;

async function kindOf(p: Piece): Promise<Kind> {
  const named = kindOfName(p.path);
  if (named) return named;
  // What banks call .xls is an old Excel file, a web page with a table, or plain text.
  if (/\.xls$/i.test(p.path) && p.size <= LOOK_LIMITS.whole) {
    try { return kindOfText("a.csv", await tableText(await p.head(p.size))); } catch { return { what: "Spreadsheet", to: ["files"], sure: true }; }
  }
  const bytes = await p.head(p.size <= LOOK_LIMITS.whole ? p.size : LOOK_LIMITS.head), byBytes = kindOfBytes(p.path, bytes);
  if (byBytes) return byBytes;
  // An empty note is still one of a folder's notes. Any other empty file says nothing of itself.
  if (!bytes.length && !/\.(md|markdown|txt)$/i.test(p.path)) return otherKind(bare(p.path));
  return kindOfText(p.path, decodeText(bytes), p.size <= LOOK_LIMITS.whole);
}

/** Says what each file is. In a folder of a thousand notes the first few speak for the rest. */
async function tell(pieces: readonly Piece[], opts: LookOptions, left: LeftOut[], done: { n: number }): Promise<Told[]> {
  const out: Told[] = [], same = new Map<string, { kind: Kind; times: number }>();
  for (const piece of pieces) {
    if (++done.n % 25 === 0) { opts.onProgress?.(done.n); await new Promise((go) => setTimeout(go, 0)); }
    if (opts.stopped?.()) break;
    const like = `${folderOf(piece.path)}|${extension(piece.path)}`, before = same.get(like);
    if (before && before.times >= SAME_AFTER) {
      const { amount: _one, ...kind } = before.kind;
      out.push({ piece, kind });
      continue;
    }
    try {
      const kind = await kindOf(piece);
      out.push({ piece, kind });
      if (kind.together && (!before || before.kind.what === kind.what)) same.set(like, { kind, times: (before?.times ?? 0) + 1 });
      else same.set(like, { kind, times: Number.NEGATIVE_INFINITY });
    } catch (e) { left.push({ name: piece.path, why: refusalWords(e) }); }
  }
  return out;
}

const COUNTED: Record<string, string> = { [NOTES_TOGETHER]: "note", [CALENDARS_TOGETHER]: "calendar", [RECIPES_TOGETHER]: "recipe", [PICTURES_TOGETHER]: "picture", [OTHER_TOGETHER]: "file" };
const MIXED: Record<string, string> = { [NOTES_TOGETHER]: "Notes", [CALENDARS_TOGETHER]: "Calendars", [RECIPES_TOGETHER]: "Recipes", [PICTURES_TOGETHER]: "Pictures", [OTHER_TOGETHER]: "Other files", [CHATS_TOGETHER]: "Chats" };

interface Group { kind: Kind; pieces: Piece[] }

/** Files that belong together as one line, everything else a line of its own. In the order they were found. */
function group(told: readonly Told[]): Group[] {
  const out: Group[] = [], at = new Map<string, Group>();
  const pdfs = told.filter((t) => t.kind.what === "PDF").length;
  for (const { piece, kind } of told) {
    const together = kind.what === "PDF" && pdfs > PDFS_APART ? "pdfs" : kind.together, was = together ? at.get(together) : undefined;
    if (!was) {
      const one: Group = { kind, pieces: [piece] };
      out.push(one);
      if (together) at.set(together, one);
      continue;
    }
    was.pieces.push(piece);
    const n = was.pieces.length;
    if (together === "pdfs") was.kind = { what: "PDFs", to: ["files"], sure: true, amount: amountOf(n, "file") };
    else {
      const sameKind = was.kind.what === kind.what;
      // A notebook or a page can hold many, so then the files are counted.
      const one = sameKind && /Evernote|page/.test(kind.what) ? "file" : COUNTED[together ?? ""] ?? "file";
      was.kind = { ...was.kind, what: sameKind ? was.kind.what : MIXED[together ?? ""] ?? was.kind.what, amount: amountOf(n, one), sure: was.kind.sure && kind.sure };
    }
  }
  // Pictures beside notes are the notes' own: Notes says itself what it does with them.
  const notes = out.find((g) => g.kind.together === NOTES_TOGETHER), pictures = out.find((g) => g.kind.together === PICTURES_TOGETHER);
  if (notes && pictures && notes.pieces.length * 2 >= pictures.pieces.length) { notes.pieces.push(...pictures.pieces); return finish(out.filter((g) => g !== pictures)); }
  return finish(out);
}
/** What no app takes comes last. */
function finish(groups: Group[]): Group[] {
  const rest = (g: Group): boolean => g.kind.together === OTHER_TOGETHER || g.kind.together === PICTURES_TOGETHER;
  return [...groups.filter((g) => !rest(g)), ...groups.filter(rest)];
}

// ------------------------------------------------------------------ a ZIP

const ZIP_CAPS = { each: 200 * MB, total: 600 * MB };
const depth = (path: string): number => path.split("/").length;
const openFile = async (file: File) => openZip(await readBytes(file, LOOK_LIMITS.zip), ZIP_CAPS).entries;

/** An export of chats is mostly pictures, so it may be larger than any other ZIP: only its list of names is read, and the beginning of the chats. */
const CHATS_ZIP: BigZipLimits = { file: 4096 * MB, packed: 1024 * MB, total: 64 * MB, entries: 65_000 };

/** The first bytes of something in a ZIP, or all of it when it is not long. */
async function beginning(e: StreamedEntry): Promise<{ text: string; whole: boolean }> {
  const max = e.packed <= LOOK_LIMITS.whole / 4 ? LOOK_LIMITS.whole : LOOK_LIMITS.head, reader = e.stream().getReader(), parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    parts.push(next.value as Uint8Array<ArrayBuffer>);
    size += next.value.length;
    if (size > max) { await reader.cancel().catch(() => undefined); break; }
  }
  return { text: decodeText(new Uint8Array(await new Blob(parts).arrayBuffer())), whole: size <= max };
}

/** The ZIP that ChatGPT, Claude or Mini made of a person's chats, or null when it is another one. The Agent takes it as it is. */
async function chatsZip(file: File, path: string): Promise<Thing | null> {
  let kind: Kind | null = null;
  try {
    const chats = (await openBigZip(file, CHATS_ZIP)).filter((e) => isChatsFile(e.path) && depth(e.path) <= 2), [first] = chats;
    if (!first) return null;
    const { text, whole } = await beginning(first);
    // Of several files only the first is looked at, so how many chats there are is not known.
    kind = kindOfText(first.path, text, whole && chats.length === 1);
  } catch { return null; } // Whatever is wrong with it is said where every ZIP is opened.
  return kind.together === CHATS_TOGETHER ? { key: path, from: bare(path), count: 1, kind: handable(kind, file.size), files: async () => [{ file, path }] } : null;
}
/** Chats too large to hand over: the Agent can still read them when they are chosen there. */
const handable = (kind: Kind, size: number): Kind => (kind.together === CHATS_TOGETHER && size > LOOK_LIMITS.handed
  ? { what: kind.what, to: [], sure: true, note: "This is too large to hand over from here. Open Agent, then More, then “Import or export chats”, and choose it there." } : kind);

/** Apps that take a ZIP as it is, and find in it what is theirs. */
const TAKES_ZIP: readonly Taker[] = ["notes", "schedule", "cookbook", "belongings", "habits"];

/** Apps whose import window reads a table out of a spreadsheet (`readTableText`). */
const TAKES_SHEETS: readonly Taker[] = ["spending", "bills", "chores", "sharedcosts", "belongings", "habits", "flashcards", "board", "people", "workouts", "watchread", "vehicles", "contacts"];

/** A spreadsheet is what its table is, as long as the app for that can read it. Otherwise it is kept whole. */
async function kindOfSheet(bytes: Uint8Array): Promise<Kind> {
  const whole: Kind = { what: "Spreadsheet", to: ["files"], sure: true };
  let told: Kind;
  try { told = kindOfText("a.csv", (await readWorkbook(bytes))?.text ?? ""); } catch { return whole; }
  if (told.secret) return { what: told.what, to: [], sure: true, secret: true, note: "Save this spreadsheet as CSV and bring that file: Vault can read it then. Anyone who opens either file can read the passwords in it, so delete both afterwards." };
  const to = told.to.filter((t) => TAKES_SHEETS.includes(t));
  return to.length ? { ...told, what: told.what === "Table" ? "Spreadsheet" : told.what, to: told.sure ? to : [...to, "files"] } : whole;
}

/** What the ZIP is as a whole, told by the names in it, or null when each file speaks for itself. */
async function wholeZip(entries: readonly ZipEntry[]): Promise<Kind | null> {
  const has = (re: RegExp): boolean => entries.some((e) => re.test(e.path));
  if (has(/^xl\/workbook\.bin$/)) return kindOfName("a.xlsb");
  if (has(/^word\/document\.xml$/)) return { what: "Word document", to: ["files"], sure: true };
  if (has(/^ppt\/presentation\.xml$/)) return { what: "Presentation", to: ["files"], sure: true };
  if (has(/^collection\.anki2/)) return kindOfName("a.apkg");
  if (has(/^export\.data$/) && has(/^export\.attributes$/)) return kindOfName("a.1pux");
  const packed = entries.filter((e) => /\.paprikarecipe$/i.test(e.name)).length;
  if (packed) return { what: "Recipes from Paprika", amount: amountOf(packed, "recipe"), to: ["cookbook"], sure: true };
  const top = (name: string): ZipEntry | undefined => entries.find((e) => e.name.toLowerCase() === name && depth(e.path) <= 2);
  const about = top("habits.csv");
  if (top("checkmarks.csv")) return { ...(about ? kindOfText("Habits.csv", await about.text()) : {}), what: "Habits from Loop", to: ["habits"], sure: true };
  const notes = entries.filter((e) => !hidden(e.path) && /\.(md|html?)$/i.test(e.name) && !/^index\.html$/i.test(e.name)).length;
  if (has(/(^|\/)\.obsidian\//)) return { what: "Obsidian notes", amount: amountOf(notes, "note"), to: ["notes"], sure: true };
  // Notion packs a large export as ZIPs inside the ZIP.
  if (has(/(^|\/)(ExportBlock|Export)-[0-9a-f-]{20,}.*\.zip$/i)) return { what: "Notion export", to: ["notes"], sure: true };
  if (entries.some((e) => /\.(md|html?|csv)$/i.test(e.name) && NOTION.test(e.path))) return { what: "Notion export", ...(notes ? { amount: amountOf(notes, "page") } : {}), to: ["notes"], sure: true };
  return null;
}

/** In a Google Takeout: each note is there as a page too, and each contact in several groups. Its own index pages say nothing. */
function takeout(entries: readonly ZipEntry[]): ZipEntry[] {
  const paths = new Set(entries.map((e) => e.path));
  const cards = entries.filter((e) => /\.vcf$/i.test(e.name)), book = cards.find((e) => /^all contacts/i.test(e.name)) ?? [...cards].sort((a, b) => b.size - a.size)[0];
  const jsons = new Set(entries.filter((e) => /\.json$/i.test(e.name)).map((e) => folderOf(e.path)));
  return entries.filter((e) => {
    if (/\.vcf$/i.test(e.name)) return e === book;
    if (/^archive_browser\.html$/i.test(e.name)) return false;
    if (/\.html$/i.test(e.name) && paths.has(e.path.replace(/\.html$/i, ".json"))) return false;
    return !(/^labels\.txt$/i.test(e.name) && jsons.has(folderOf(e.path)));
  });
}

async function lookInZip(file: File, path: string, opts: LookOptions, left: LeftOut[], done: { n: number }): Promise<Thing[]> {
  const original: BroughtFile[] = [{ file, path }], byName = kindOfName(path);
  const entries = byName ? [] : await openFile(file);
  if (entries.some((e) => /^xl\/workbook\.xml$/.test(e.path))) return [{ key: path, from: bare(path), count: 1, kind: await kindOfSheet(await readBytes(file, LOOK_LIMITS.zip)), files: async () => original }];
  // Many formats are a ZIP inside (documents, books, apps). Only one called .zip is a pile of files to look through.
  const whole = byName ?? await wholeZip(entries) ?? (/\.zip$/i.test(path) ? null : otherKind(bare(path)));
  if (whole) return [{ key: path, from: bare(path), count: 1, kind: whole, files: async () => original }];

  const google = entries.some((e) => e.path.startsWith("Takeout/"));
  let inside = (google ? takeout(entries) : entries).filter((e) => !hidden(e.path));
  if (inside.length > LOOK_LIMITS.files) {
    left.push({ name: bare(path), why: `Only the first ${LOOK_LIMITS.files.toLocaleString("en")} files in it were looked at.` });
    inside = inside.slice(0, LOOK_LIMITS.files);
  }
  const groups = group(await tell(inside.map((e) => ({ path: e.path, size: e.size, head: async (most) => (await e.bytes()).subarray(0, most) })), opts, left, done));
  const only = groups.filter((g) => g.kind.together !== PICTURES_TOGETHER || groups.length === 1);
  return groups.map((g, i) => {
    const [taker] = g.kind.to, mine = new Set(g.pieces.map((p) => p.path));
    const asIs = only.length === 1 && only[0] === g && taker !== undefined && TAKES_ZIP.includes(taker) && g.kind.together !== HIGHLIGHTS_TOGETHER;
    const kind = google && !/Google/.test(g.kind.what) ? { ...g.kind, what: GOOGLE[g.kind.what] ?? g.kind.what } : g.kind;
    return {
      key: `${path}#${i}`, from: bare(path), count: g.pieces.length, kind,
      files: async (to) => {
        if (asIs && to === taker) return original;
        const out: BroughtFile[] = [];
        for (const e of await openFile(file)) if (mine.has(e.path)) out.push({ file: new File([await e.bytes() as Uint8Array<ArrayBuffer>], e.name), path: e.path });
        return out;
      },
    };
  });
}
const GOOGLE: Record<string, string> = { Calendar: "Google Calendar", Contacts: "Google Contacts", "Browser bookmarks": "Chrome bookmarks" };

// ------------------------------------------------------------------ all of it

export async function lookAt(brought: readonly BroughtFile[], opts: LookOptions = {}): Promise<Look> {
  const left: LeftOut[] = [], things: Thing[] = [], done = { n: 0 };
  const seen = brought.filter((b) => !hidden(b.path));
  const files = seen.slice(0, LOOK_LIMITS.files);
  if (seen.length > files.length) left.push({ name: amountOf(seen.length - files.length, "more file"), why: `Mini looks at ${LOOK_LIMITS.files.toLocaleString("en")} files at a time. Bring the rest after these.` });

  // Loose files by the folder they came in, so a folder of notes is one line.
  const loose = new Map<string, Piece[]>();
  for (const b of files) {
    const { file, path } = b;
    try {
      if (/\.zip$/i.test(file.name) || await startsAsZip(file)) {
        const chats = await chatsZip(file, path);
        if (chats) { things.push(chats); continue; }
        if (file.size > LOOK_LIMITS.zip) throw new FileRefusal(`This ZIP file is larger than ${megabytes(LOOK_LIMITS.zip)}. Unpack it, then bring the folder.`, "too-big");
        things.push(...await lookInZip(file, path, opts, left, done));
        continue;
      }
    } catch (e) { left.push({ name: path, why: refusalWords(e) }); continue; }
    if (opts.stopped?.()) return { things: [], left: [] };
    const folder = path.includes("/") ? path.slice(0, path.indexOf("/")) : "";
    const piece: Piece = { path, size: file.size, file, head: async (most) => new Uint8Array(await file.slice(0, most).arrayBuffer()) };
    const beside = loose.get(folder);
    if (beside) beside.push(piece); else loose.set(folder, [piece]);
  }
  for (const [folder, pieces] of loose) {
    // Loop's two files say more together than apart.
    const checks = pieces.find((p) => /(^|\/)checkmarks\.csv$/i.test(p.path)), about = pieces.find((p) => p !== checks && /(^|\/)habits\.csv$/i.test(p.path));
    const pair = checks && about && folderOf(checks.path) === folderOf(about.path) ? [checks, about] : [];
    const told = await tell(pieces.filter((p) => !pair.includes(p)), opts, left, done), chats = new Set(told.filter((t) => t.kind.together === CHATS_TOGETHER).map((t) => folderOf(t.piece.path)));
    const groups = group(told.filter((t) => !(chats.has(folderOf(t.piece.path)) && isBesideChats(t.piece.path))));
    if (pair.length && about) groups.unshift({ kind: { ...await kindOf(about), what: "Habits from Loop", to: ["habits"], sure: true }, pieces: pair });
    for (const [i, g] of groups.entries()) {
      const [first] = g.pieces, n = g.pieces.length;
      const given: BroughtFile[] = g.pieces.flatMap((p) => (p.file ? [{ file: p.file, path: p.path }] : []));
      things.push({ key: `${folder}/${i}/${first?.path ?? ""}`, from: n === 1 ? bare(first?.path ?? "") : folder || amountOf(n, "file"), count: n, kind: handable(g.kind, g.pieces.reduce((all, p) => all + p.size, 0)), files: async () => given });
    }
  }
  if (things.length > LOOK_LIMITS.things) left.push({ name: amountOf(things.length - LOOK_LIMITS.things, "more thing"), why: "The list is full. Bring them after these." });
  return { things: things.slice(0, LOOK_LIMITS.things), left };
}

const startsAsZip = async (file: File): Promise<boolean> => file.size >= 22 && isZip(new Uint8Array(await file.slice(0, 3).arrayBuffer()));
