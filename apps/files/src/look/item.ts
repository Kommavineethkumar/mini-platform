// Quick look and details (Labs): one thing looked at, and what sort of thing it is by its name. Pure.
import { isImage, isPdf } from "../core";
import { kindOf } from "../kinds/kind";
import { formatWord } from "../previews/pictures";

export interface LookItem { path: string; kind: string; size: number; mtime?: number | null; blocked?: boolean; blockReason?: string; /** Changes when it should be read again though nothing else about it did. */ stamp?: string }

export type Sort = "folder" | "picture" | "pdf" | "word" | "sheet" | "slides" | "sound" | "video" | "zip" | "table" | "text" | "other";

export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1) || "Workspace";
export const endingOf = (path: string): string => /[^.]\.([^.]+)$/.exec(nameOf(path))?.[1]?.toLowerCase() ?? "";

const ZIP = new Set(["zip"]);
const PACKED = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "dmg", "iso"]);
/** Pictures Files can't draw, but knows as pictures. */
const PHOTO = new Set(["heic", "heif", "tif", "tiff", "ico", "psd", "raw", "cr2", "cr3", "nef", "arw", "dng", "orf", "rw2", "raf"]);
const FILM = new Set(["mkv", "avi", "wmv", "mpg", "mpeg", "3gp"]);
const NOISE = new Set(["aiff", "aif", "wma", "mid", "midi", "amr", "caf"]);
const PROSE = new Set(["txt", "md", "markdown", "mdx", "rtf", "log", "org", "rst", "tex"]);
const PAPER = new Set(["odt", "pages", "epub", "odp", "key"]);
const CELLS = new Set(["ods", "numbers"]);
const FONT = new Set(["ttf", "otf", "woff", "woff2"]);

const LANGUAGES: Record<string, string> = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript", ts: "TypeScript", tsx: "TypeScript", rs: "Rust", py: "Python", go: "Go", rb: "Ruby", java: "Java",
  kt: "Kotlin", swift: "Swift", c: "C", h: "C", cpp: "C++", cs: "C#", sh: "Shell script", css: "CSS", scss: "CSS", vue: "Vue", svelte: "Svelte", sql: "SQL", php: "PHP", lua: "Lua",
  html: "Web page", htm: "Web page", json: "JSON", jsonc: "JSON", yaml: "YAML", yml: "YAML", toml: "TOML", xml: "XML", ini: "Settings file", lock: "Lock file",
};
const own = (map: Record<string, string>, key: string): string | undefined => Object.hasOwn(map, key) ? map[key] : undefined;

export function sortOf(item: Pick<LookItem, "path" | "kind">): Sort {
  if (item.kind === "dir") return "folder";
  const name = nameOf(item.path), end = endingOf(item.path);
  if (isImage(name)) return "picture";
  if (isPdf(name)) return "pdf";
  if (ZIP.has(end)) return "zip";
  if (end === "csv" || end === "tsv") return "table";
  const kind = kindOf(name);
  if (kind) return kind.family;
  if (PROSE.has(end) || own(LANGUAGES, end)) return "text";
  return "other";
}

/** "Picture (PNG)", "Word document", "TypeScript": what a person would call it. */
export function kindWords(item: Pick<LookItem, "path" | "kind">): string {
  if (item.kind === "dir") return "Folder";
  if (item.kind !== "file") return "Link";
  const name = nameOf(item.path), end = endingOf(item.path), up = end.toUpperCase();
  if (isImage(name)) return `Picture (${formatWord(name)})`;
  if (isPdf(name)) return "PDF document";
  const kind = kindOf(name);
  if (kind) return kind.word;
  if (end === "csv" || end === "tsv") return `Table (${up})`;
  if (end === "md" || end === "markdown" || end === "mdx") return "Markdown";
  if (end === "txt") return "Plain text";
  if (end === "log") return "Log";
  if (ZIP.has(end)) return "Zip";
  const language = own(LANGUAGES, end);
  if (language) return language === "JSON" || language === "Web page" || / /.test(language) ? language : `${language} code`;
  if (PHOTO.has(end)) return `Picture (${up})`;
  if (FILM.has(end)) return `Video (${up})`;
  if (NOISE.has(end)) return `Sound (${up})`;
  if (PACKED.has(end)) return `Packed files (${up})`;
  if (PAPER.has(end)) return `Document (${up})`;
  if (CELLS.has(end)) return `Spreadsheet (${up})`;
  if (FONT.has(end)) return `Font (${up})`;
  return end && end.length <= 8 ? `${up} file` : "File";
}

/** The few groups a folder's files are counted in, by the names Find a file and the start page have for them (finder/model.ts), each with its own colour (look.css). */
export type Group = "pictures" | "documents" | "tables" | "sound" | "video" | "code" | "packed" | "other";
export const GROUPS: Readonly<Record<Group, { many: string; one: string }>> = {
  pictures: { many: "Pictures", one: "picture" }, documents: { many: "Documents", one: "document" }, tables: { many: "Spreadsheets", one: "table" }, sound: { many: "Sound", one: "sound" },
  video: { many: "Video", one: "video" }, code: { many: "Code", one: "code" }, packed: { many: "Zip files", one: "packed" }, other: { many: "Other", one: "other" },
};
export function groupOf(path: string): Group {
  const end = endingOf(path), sort = sortOf({ path, kind: "file" });
  switch (sort) {
    case "picture": return "pictures";
    case "pdf": case "word": case "slides": return "documents";
    case "sheet": case "table": return "tables";
    case "sound": return "sound";
    case "video": return "video";
    case "text": return PROSE.has(end) ? "documents" : "code";
  }
  return PHOTO.has(end) ? "pictures" : FILM.has(end) ? "video" : NOISE.has(end) ? "sound" : PACKED.has(end) ? "packed" : PAPER.has(end) ? "documents" : CELLS.has(end) ? "tables" : "other";
}
