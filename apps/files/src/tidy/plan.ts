// Tidy a folder (Labs): which loose files go together, and what would happen to each one. Pure; nothing here touches the disk.
import { joinPath, requireLeafName } from "../policy";
import { splitEnding } from "../pick/names";

export type TidyWay = "kind" | "month" | "name";

/** One row of the folder's listing, as Files' list action gives it. */
export interface Entry { path: string; name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }

export interface Group { id: string; name: string; files: Entry[] }

/** Two names a disk may treat as one: case and the way accents are stored do not count. */
export const fold = (name: string) => name.normalize("NFC").toLowerCase();

/** A download that has not finished, the mark an app leaves beside a file it has open, or what Windows keeps for the folder itself. */
export const inUse = (name: string) => /\.(?:crdownload|part|partial|download|tmp)$|^~\$|^(?:desktop\.ini|thumbs\.db)$/i.test(name);

/** The files that may be moved: not a folder or a link, not hidden, not one Files keeps closed or another app is still using. */
export const looseFiles = (entries: readonly Entry[]): Entry[] =>
  entries.filter((e) => e.kind === "file" && !e.hidden && !e.blocked && !e.name.startsWith(".") && !inUse(e.name));

/** A file of no kind below stays where it is. The sheet and the tidy actions (tidy.ts) make the same folders. */
const KINDS: readonly [name: string, endings: string][] = [
  ["Pictures", "png jpg jpeg gif webp svg avif bmp ico tif tiff heic heif raw cr2 nef arw dng psd ai eps sketch fig xcf"],
  ["Documents", "md mdx markdown txt text rtf pdf doc docx docm odt pages tex epub org rst"],
  ["Spreadsheets", "csv tsv xls xlsx xlsm xlsb ods numbers parquet"],
  ["Presentations", "ppt pptx pptm pps ppsx odp keynote"],
  ["Videos", "mp4 m4v mov mkv webm avi wmv mpg mpeg srt vtt"],
  ["Music", "mp3 wav m4a aac flac ogg oga opus aif aiff mid midi"],
  ["Archives", "zip tar gz tgz bz2 xz zst 7z rar iso dmg jar"],
  ["Code", "ts tsx js jsx mjs cjs rs py ipynb go rb java kt swift c h cpp hpp cc cs m php pl lua r dart scala sh bash zsh ps1 bat cmd css scss less html htm vue svelte sql graphql proto json jsonc yaml yml toml xml ini cfg conf lock diff patch"],
];
const kindByEnding = new Map(KINDS.flatMap(([name, endings]) => endings.split(" ").map((ending) => [ending, name] as const)));

/** The folder this file's kind goes in, or nothing when its ending says too little. */
export const kindOf = (name: string): string => kindByEnding.get(splitEnding(name, "file")[1].slice(1).toLowerCase()) ?? "";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-01 January", or nothing when the listing has no changed time. */
export function monthOf(mtime: number | null | undefined): string {
  if (typeof mtime !== "number" || !Number.isFinite(mtime) || mtime <= 0) return "";
  const date = new Date(mtime), month = date.getMonth();
  return Number.isNaN(month) ? "" : `${date.getFullYear()}-${String(month + 1).padStart(2, "0")} ${MONTHS[month]}`;
}

/** The start of a name that says nothing about what the file belongs to. */
const VAGUE = new Set(["a", "an", "the", "my", "our", "new", "old", "copy", "copy of", "draft", "final", "untitled", "to", "for", "of", "and", "in", "on", "from", "re", "file", "document", "doc", "scan"]);
/** A group by name needs this many files, so a pair that happens to match is left where it is. */
export const NAME_GROUP = 3;

interface Named { file: Entry; stem: string; words: { key: string; end: number }[] }

/** The words of a name and where each ends in it. A project code such as "NW-104" is one word; a year is not a code. */
function named(file: Entry): Named {
  const stem = splitEnding(file.name, "file")[0];
  const code = /^[a-z]{2,5}[-_ ]?(?!(?:19|20)\d\d(?!\d))\d{2,6}(?![\p{L}\p{N}])/iu.exec(stem)?.[0];
  const words: Named["words"] = [];
  // A code counts however it is written: NW-104, NW_104 and nw 104 are the same project.
  if (code) words.push({ key: `#${fold(code).replace(/[-_ ]/g, "")}`, end: code.length });
  for (const m of stem.slice(code?.length ?? 0).matchAll(/[\p{L}\p{N}'’&]+/gu)) words.push({ key: fold(m[0]), end: (code?.length ?? 0) + (m.index ?? 0) + m[0].length });
  return { file, stem, words };
}

const clear = (key: string) => key.startsWith("#") || (/\p{L}/u.test(key) && [...key].length > 1 && !VAGUE.has(key));

/** One more in the group `key`. */
function put<T>(by: Map<string, T[]>, key: string, one: T) { const group = by.get(key); if (group) group.push(one); else by.set(key, [one]); }

/** The groups at word `depth`: the longest shared start, split further only when every file still lands in a group of its own size. */
function split(all: readonly Named[], depth: number): Named[][] {
  const by = new Map<string, Named[]>();
  for (const one of all) put(by, one.words[depth]?.key ?? "", one);
  if (by.has("") || [...by.values()].some((group) => group.length < NAME_GROUP)) return [[...all]];
  return [...by.values()].flatMap((group) => split(group, depth + 1));
}

/** How many words from the start every one of these names shares. */
function shared(group: readonly Named[]): number {
  let n = 0;
  while (group.every((one) => one.words[n] !== undefined && one.words[n]?.key === group[0]?.words[n]?.key)) n++;
  return n;
}

function byName(files: readonly Entry[]): Group[] {
  const starts = new Map<string, Named[]>();
  const add = (key: string, one: Named) => put(starts, key, one);
  const all = files.map(named);
  for (const one of all) { const key = one.words[0]?.key; if (key && clear(key)) add(key, one); }
  // A code only one or two files carry may just be a counter (IMG_2041): those files group by the word before it.
  for (const [key, group] of [...starts]) {
    if (!key.startsWith("#") || group.length >= NAME_GROUP) continue;
    starts.delete(key);
    for (const one of group) {
      const word = /^\p{L}+/u.exec(one.stem)?.[0];
      if (word && clear(fold(word))) add(fold(word), { ...one, words: [{ key: fold(word), end: word.length }] });
    }
  }
  return [...starts.values()].filter((group) => group.length >= NAME_GROUP).flatMap((group) => split(group, 1)).map((group) => {
    const first = group[0], n = shared(group);
    const name = first ? first.stem.slice(0, first.words[n - 1]?.end ?? 0).trim() : "";
    return { id: `name:${fold(name)}`, name, files: group.map((one) => one.file) };
  }).filter((group) => group.name).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
}

/**
 * The loose files in groups. A file in no group stays where it is, and so does one that is already in the folder it would go to: `home`
 * is the name of the folder they are in, so a picture in "Pictures" does not end up in "Pictures/Pictures".
 */
export function groupFiles(files: readonly Entry[], way: TidyWay, home = ""): Group[] {
  return grouped(files, way).filter((group) => !home || fold(group.name) !== fold(home));
}
function grouped(files: readonly Entry[], way: TidyWay): Group[] {
  if (way === "name") return byName(files);
  const by = new Map<string, Entry[]>();
  for (const file of files) { const name = way === "kind" ? kindOf(file.name) : monthOf(file.mtime); if (name) put(by, name, file); }
  const order = way === "kind" ? KINDS.map(([name]) => name) : [...by.keys()].sort().reverse();
  return order.flatMap((name) => { const files = by.get(name); return files ? [{ id: `${way}:${name}`, name, files }] : []; });
}

export interface PlannedFile { path: string; name: string; /** Why it cannot go there, in words. */ clash?: string; /** The person left it out. */ out: boolean }
export interface PlannedGroup {
  id: string;
  /** The name as typed. */
  name: string;
  /** Where its files go: the folder's path, by the name it already has when it is there. */
  to: string;
  /** The folder is there already. */
  exists: boolean;
  /** Why the whole group cannot go, in words. */
  problem?: string;
  files: PlannedFile[];
  /** How many of its files would move. */
  moving: number;
}

export interface Choices {
  names: ReadonlyMap<string, string>;
  out: ReadonlySet<string>;
}

/** The folder a group's name stands for: the one of that exact name, or one that differs only in case. */
export const standing = (entries: readonly Entry[], name: string) => entries.find((e) => e.name === name) ?? entries.find((e) => fold(e.name) === fold(name));

const wrongName = (typed: string): string | undefined => {
  const name = typed.trim();
  if (!name) return "Give this folder a name.";
  if (name.startsWith(".")) return "A name that starts with a dot is hidden. Choose another.";
  if (/[\\/]/.test(name)) return "A folder name cannot contain / or \\.";
  try { requireLeafName(name); return undefined; } catch (e) { return e instanceof Error ? e.message : "This name is not allowed."; }
};

/** The folders of this name that are there already, so what is in them can be read before anything is promised. */
export function existingFolders(groups: readonly Group[], entries: readonly Entry[], names: ReadonlyMap<string, string>): string[] {
  const found = groups.map((group) => standing(entries, (names.get(group.id) ?? group.name).trim())).filter((e): e is Entry => e?.kind === "dir" && !e.blocked);
  return [...new Set(found.map((e) => e.path))];
}

/** What would happen. `inside` holds every name in the folders that are there already; one not read yet is `undefined`. */
export function planTidy(groups: readonly Group[], folder: string, entries: readonly Entry[], inside: ReadonlyMap<string, readonly string[]>, choices: Choices): PlannedGroup[] {
  const taken = new Map<string, Map<string, string>>(), spelled = new Map<string, string>();
  return groups.map((group) => {
    const typed = choices.names.get(group.id) ?? group.name, name = typed.trim();
    const there = standing(entries, name), exists = there?.kind === "dir";
    const wanted = exists && there ? there.path : joinPath(folder, name), to = spelled.get(fold(wanted)) ?? wanted;
    spelled.set(fold(to), to);
    const problem = wrongName(typed) ?? (there && !exists ? `Something else here is called “${there.name}”. Give this folder another name.` : there?.blocked ? `Files keeps “${there.name}” closed. Choose another name.` : undefined);
    // Two groups given one name share one folder, so they must not share a file name either.
    const names = taken.get(fold(to)) ?? new Map((inside.get(to) ?? []).map((held) => [fold(held), ""]));
    taken.set(fold(to), names);
    const files = group.files.map((file): PlannedFile => {
      const out = choices.out.has(file.path), held = names.get(fold(file.name));
      if (!problem && held !== undefined) return { path: file.path, name: file.name, out, clash: held ? `“${held}” goes there too` : `Already in “${there?.name ?? name}”` };
      if (!problem && !out) names.set(fold(file.name), file.name);
      return { path: file.path, name: file.name, out };
    });
    return { id: group.id, name: typed, to, exists, ...(problem ? { problem } : {}), files, moving: problem ? 0 : files.filter((file) => !file.out && !file.clash).length };
  });
}

/** Files worth a word under the list: fewer than this are quicker to move by hand. */
const WORTH = 8;
/** How many files a tidy by kind would move, when that is worth offering: enough files, of more than one kind, and no project. */
export function worthTidying(entries: readonly Entry[]): number {
  if (looksLikeCode(entries)) return 0;
  const groups = groupFiles(looseFiles(entries), "kind"), files = groups.reduce((n, group) => n + group.files.length, 0);
  return groups.length > 1 && files >= WORTH ? files : 0;
}

/** Every move, in the order shown. */
export const movesOf = (plan: readonly PlannedGroup[]): { path: string; to: string }[] =>
  plan.flatMap((group) => group.problem ? [] : group.files.filter((file) => !file.out && !file.clash).map((file) => ({ path: file.path, to: group.to })));

/** Files next to these are looked for by name, so moving them can stop a project from working. */
const PROJECT = new Set([".git", "package.json", "cargo.toml", "pyproject.toml", "requirements.txt", "go.mod", "pom.xml", "build.gradle", "makefile", "cmakelists.txt", "gemfile", "composer.json", "dockerfile", "tsconfig.json",
  ".hg", ".svn", "setup.py", "pipfile", "build.gradle.kts", "settings.gradle", "deno.json", "pubspec.yaml", "package.swift", "mix.exs"]);
/** What an editor for Apple or Windows apps keeps beside the code. */
export const PROJECT_ENDING = /\.(?:xcodeproj|xcworkspace|sln|csproj|vcxproj|fsproj)$/i;
export const looksLikeCode = (entries: readonly Entry[]) => entries.some((e) => PROJECT.has(e.name.toLowerCase()) || PROJECT_ENDING.test(e.name));

/** A folder that is one thing to the app that made it: an app, a photo library, a music project. The app looks for what is inside by name. */
const PACKAGE = /[^/]\.(?:app|appex|bundle|framework|plugin|kext|photoslibrary|photolibrary|aplibrary|musiclibrary|tvlibrary|imovielibrary|theater|fcpbundle|logicx|band|rtfd|xcodeproj|xcworkspace|playground|mpkg|sparsebundle|scriv|pages|numbers)$/i;
/** The outermost such folder that `path` is or lies in, or nothing. */
export function packageOf(path: string): string | undefined {
  const parts = path.split("/"), at = parts.findIndex((part) => PACKAGE.test(part));
  return at < 0 ? undefined : parts.slice(0, at + 1).join("/");
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The main button: "Move 34 files into 5 folders". */
export function moveWords(moves: readonly { to: string }[]): string {
  const folders = new Set(moves.map((move) => fold(move.to))).size;
  return moves.length ? `Move ${plural(moves.length, "file")} into ${plural(folders, "folder")}` : "Move";
}
