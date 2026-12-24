// Look inside a zip (Labs): from the names a zip holds to paths that are safe to write. A name is never repaired into a place it did
// not mean: one that points outside the folder is left out, with the reason. Pure.
import { pathSafety } from "../policy";
import { closedWhy, type Entry } from "./format";

export interface Item {
  entry: Entry;
  /** Where it goes, from the top of what is unpacked. Different from every other one, on any disk. */
  path: string;
  /** It runs when it is opened. */
  program: boolean;
  /** Why it stays packed, when it does. It is listed all the same. */
  why?: string;
}
export interface Left { name: string; why: string }
export interface Layout {
  items: Item[];
  /** Every folder, the outer ones first; `empty` are the ones the zip lists that no file goes into. */
  folders: string[];
  empty: string[];
  /** The one folder everything is in, when there is one. */
  top?: string;
  /** Left out, because of its name or what it is. */
  left: Left[];
  /** Files a system keeps for itself, which nobody misses. */
  junk: number;
}

export const isJunk = (name: string): boolean => /^(\.DS_Store|Thumbs\.db|ehthumbs\.db|desktop\.ini|__MACOSX|\._.*)$/i.test(name);
const PROGRAM = /\.(exe|msi|msix|appx|com|scr|pif|cpl|bat|cmd|ps1|psm1|vbs|vbe|wsf|wsh|hta|jse|lnk|reg|jar|app|pkg|mpkg|dmg|command|workflow|sh|bash|zsh|csh|run|deb|rpm|appimage|desktop|apk|ipa|docm|xlsm|pptm)$/i;
/** An app from a Mac is a folder: what runs is the file deep inside it. */
export const isProgram = (path: string): boolean => PROGRAM.test(path) || /\.app\/Contents\/MacOS\/[^/]+$/i.test(path);

/** Turns text around, or cannot be seen: a name could look like another file's. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;
const OUTSIDE = "Its name points to a place outside the folder.", LONG = "Its name is too long.";
const MAX_NAME_BYTES = 250, MAX_DEPTH = 32, MAX_PATH = 1000;
const encoder = new TextEncoder();

/** The name to show for something left out: what the zip says, without what cannot be seen. */
export const shownName = (raw: string): string => { const name = raw.replace(UNSEEN, "�"); return name.length > 120 ? `${name.slice(0, 80)}…${name.slice(-30)}` : name || "(no name)"; };

/** One name as this computer can keep it. */
function safePart(part: string, platform: string): string {
  let name = part.normalize("NFC").replace(UNSEEN, "").trim();
  if (platform === "windows") {
    name = name.replace(/[<>:"|?*]/g, "_").replace(/[. ]+$/, "");
    name = name.replace(DEVICE, "$1_");
  }
  return name;
}

/** A path inside the folder, or why there is none. */
export function safePath(raw: string, platform: string): { path: string } | { why: string } {
  // A backslash is a folder's mark in zips made by older Windows programs, and never something Files keeps in a name.
  const name = raw.replace(/\\/g, "/");
  if (/^\/|^[a-z]:/i.test(name.trim())) return { why: OUTSIDE };
  const parts: string[] = [];
  for (const part of name.split("/")) {
    if (part === "" || part === ".") continue;
    const safe = safePart(part, platform);
    // Looked at after what cannot be seen is gone, so nothing turns into a way out.
    if (part.trim() === ".." || /^\.{1,2}$/.test(safe)) return { why: OUTSIDE };
    if (!safe) return { why: "Its name can't be kept on this computer." };
    if (encoder.encode(safe).length > MAX_NAME_BYTES) return { why: LONG };
    parts.push(safe);
  }
  if (!parts.length) return { why: "It has no name." };
  const path = parts.join("/");
  return parts.length > MAX_DEPTH || path.length > MAX_PATH ? { why: LONG } : { path };
}

/** The same name to a disk that does not tell capitals apart. */
export const keyOf = (path: string): string => path.normalize("NFC").toLowerCase();

export function layOut(entries: readonly Entry[], platform: string): Layout {
  const left: Left[] = [], files: { entry: Entry; parts: string[]; why?: string }[] = [], spelling = new Map<string, string>(), listed: string[] = [];
  let junk = 0;
  /** The folder as it was first spelled, so “Docs” and “docs” are one. */
  const folderOf = (parts: readonly string[]): string => {
    let path = "";
    for (const part of parts) {
      const next = path ? `${path}/${part}` : part, key = keyOf(next);
      path = spelling.get(key) ?? next;
      if (!spelling.has(key)) spelling.set(key, path);
    }
    return path;
  };
  for (const entry of entries) {
    const safe = safePath(entry.raw, platform);
    if ("path" in safe && safe.path.split("/").some(isJunk)) { junk++; continue; }
    if ("why" in safe) { if (!entry.folder || !/^[./\\]*$/.test(entry.raw)) left.push({ name: shownName(entry.raw), why: safe.why }); continue; }
    if (entry.special) { left.push({ name: safe.path, why: "It is a link to another place, not a file." }); continue; }
    const blocked = pathSafety(safe.path);
    if (blocked.blocked) { left.push({ name: safe.path, why: blocked.reason ?? "Files keeps this kind of file closed." }); continue; }
    const parts = safe.path.split("/");
    if (entry.folder) { listed.push(folderOf(parts)); continue; }
    folderOf(parts.slice(0, -1));
    files.push({ entry, parts, why: closedWhy(entry) });
  }
  const taken = new Set(spelling.keys()), numbers = new Map<string, number>(), used = new Set<string>();
  const items = files.map(({ entry, parts, why }): Item => {
    const folder = folderOf(parts.slice(0, -1)), leaf = parts.at(-1) ?? "", put = (name: string) => folder ? `${folder}/${name}` : name;
    let path = put(leaf);
    if (taken.has(keyOf(path))) {
      // Two files of one name are both kept: the second gets a number.
      const key = keyOf(path), dot = leaf.lastIndexOf("."), stem = dot > 0 ? leaf.slice(0, dot) : leaf, ending = dot > 0 ? leaf.slice(dot) : "";
      let n = numbers.get(key) ?? 2;
      while (taken.has(keyOf(put(`${stem} ${n}${ending}`)))) n++;
      numbers.set(key, n + 1);
      path = put(`${stem} ${n}${ending}`);
    }
    taken.add(keyOf(path));
    for (let at = folder; at && !used.has(at); at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) used.add(at);
    return { entry, path, program: isProgram(path), ...(why ? { why } : {}) };
  });
  const folders = [...spelling.values()], first = (path: string) => path.split("/")[0] ?? "";
  const tops = new Set([...items.map((item) => item.path.includes("/") ? first(item.path) : ""), ...folders.map(first)]), [only] = tops;
  return { items, folders, empty: [...new Set(listed)].filter((path) => !used.has(path)), left, junk, ...(tops.size === 1 && only && items.length ? { top: only } : {}) };
}

/** A zip's own name without its ending: what its folder is called. */
export const stemOf = (zip: string): string => zip.slice(zip.lastIndexOf("/") + 1).replace(/\.zip$/i, "").trim() || "Unpacked";
