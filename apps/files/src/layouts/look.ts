// Folder layouts (Labs): looks through a folder whose layout is to be kept: its subfolders, its files, which files look like starters,
// and what never goes into a layout. Reads names only. Pure but for the list it is handed.
import { fileNameProblem } from "@mini/kit/src/nativePath";
import { TRASH_DIR } from "../core";
import { joinPath, pathSafety } from "../policy";
import { cut, type Changing } from "./blanks";
import { amount, MOST, type Layout, type LayoutFile, type LayoutFolder } from "./model";

export interface Seen {
  path: string;
  /** Its name, as a layout keeps it: one that Windows would refuse is mended, and `was` is what it is called here. */
  name: string; was?: string;
  kind: "dir" | "file";
  size: number;
  kids: Seen[];
  /** Why this file looks like one that every new folder starts with. */
  starter?: string;
  /** Why it cannot be kept. */
  cannot?: string;
}
export interface Left { secret: number; system: number; links: number; hidden: number; unread: number }
export interface Look { root: Seen; folders: number; files: number; left: Left; /** There was more than Files looks through. */ more: boolean }
export interface Listed { name: string; kind: string; size: number }

const SCAN = { items: 6000, atOnce: 6 };
/** What a computer or a program leaves behind, on any system. */
const CLUTTER = /^(?:\.ds_store|\._.*|\.localized|icon\r|desktop\.ini|thumbs\.db|ehthumbs\.db|~\$.*|\.~lock\..*#|\$recycle\.bin|system volume information|\.git|\.hg|\.svn|node_modules|__pycache__|\.mini-making-.*)$/i;

const WORDS = /^(template|templates|checklist|starter|boilerplate|readme|agenda|todo|plantilla|modelo|modèle|modele|vorlage|checkliste|sjabloon|szablon|modello|lisez|leeme|liesmich)$/iu;
const RUN_ON = /テンプレート|チェックリスト|模板|清单|检查表|서식|체크리스트/u;
const ENDINGS: Record<string, string> = { dotx: "Word", dotm: "Word", dot: "Word", xltx: "Excel", xltm: "Excel", xlt: "Excel", potx: "PowerPoint", potm: "PowerPoint", ott: "document", ots: "spreadsheet", otp: "slides" };

/** Why a file looks like a starter, in words, or nothing. */
export function starterWhy(name: string): string | undefined {
  const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, kind = ENDINGS[name.slice(dot + 1).toLowerCase()];
  if (kind) return `It is a ${kind} template`;
  const said = /\bto[- ]do\b/i.exec(stem)?.[0] ?? stem.split(/[\s\-_.()[\]]+/u).find((word) => WORDS.test(word)) ?? RUN_ON.exec(stem)?.[0];
  return said && (/^readme$/i.test(said) ? "A README explains the folder" : `“${said}” in its name`);
}

/** The name as every system takes it. */
export function safeName(name: string): string {
  const clean = name.normalize("NFC");
  if (!fileNameProblem(clean, "windows")) return clean;
  // “10:30” reads “10-30”, and “Notes: Oslo” reads “Notes - Oslo”.
  const mended = clean.replace(/\s*[:|]\s+/g, " - ").replace(/["*?<>]/g, "").replace(/[:|\\/\p{Cc}]/gu, "-").replace(/[. ]+$/u, "").trim();
  return !mended ? "Untitled" : fileNameProblem(mended, "windows") ? `${mended} -` : mended;
}

export async function lookThrough(folder: string, list: (path: string) => Promise<readonly Listed[]>, go: () => boolean): Promise<Look | undefined> {
  const leaf = folder.slice(folder.lastIndexOf("/") + 1), made = (path: string, name: string, kind: Seen["kind"], size = 0): Seen => {
    const safe = safeName(name);
    return { path, name: safe, kind, size, kids: [], ...(safe === name.normalize("NFC") ? {} : { was: name }) };
  };
  const look: Look = { root: made(folder, leaf, "dir"), folders: 0, files: 0, left: { secret: 0, system: 0, links: 0, hidden: 0, unread: 0 }, more: false }, { left } = look;
  let level = [look.root], seen = 0;
  for (let depth = 1; level.length; depth++) {
    const next: Seen[] = [];
    for (let i = 0; i < level.length; i += SCAN.atOnce) {
      const batch = level.slice(i, i + SCAN.atOnce);
      // The folder itself has to answer; one further down that does not is told.
      const lists = await Promise.all(batch.map((at) => depth === 1 ? list(at.path) : list(at.path).catch(() => { left.unread++; return []; })));
      if (!go()) return undefined;
      for (const [k, at] of batch.entries()) for (const entry of lists[k] ?? []) {
        const path = joinPath(at.path, entry.name);
        if (CLUTTER.test(entry.name) || entry.name.toLowerCase() === TRASH_DIR) { left.system++; continue; }
        if (pathSafety(path).blocked) { left.secret++; continue; }
        if (entry.kind !== "dir" && entry.kind !== "file") { left.links++; continue; }
        if (entry.name.startsWith(".")) { left.hidden++; continue; }
        if (++seen > SCAN.items || (entry.kind === "dir" && depth > MOST.depth)) { look.more = true; continue; }
        const one = made(path, entry.name, entry.kind, entry.kind === "file" ? entry.size : 0);
        at.kids.push(one);
        if (entry.kind === "dir") { look.folders++; next.push(one); continue; }
        look.files++;
        if (one.size > MOST.fileBytes) one.cannot = "Larger than 500 KB, the most a layout keeps of one file";
        else one.starter = starterWhy(entry.name);
      }
    }
    level = next;
  }
  const inOrder = (at: Seen) => { at.kids.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })); for (const kid of at.kids) inOrder(kid); };
  inOrder(look.root);
  return look;
}

/** Every item below the folder, the ones in a folder right after it. */
export const allSeen = (at: Seen): Seen[] => at.kids.flatMap((kid) => [kid, ...allSeen(kid)]);

/** What was left out, in a line, or nothing. */
export function leftWords(left: Left): string {
  const some = (n: number, one: string, many: string) => n ? [`${n === 1 ? "1" : n.toLocaleString("en-US")} ${n === 1 ? one : many}`] : [];
  const said = [...some(left.secret, "item that may hold passwords or keys", "items that may hold passwords or keys"), ...some(left.hidden, "hidden item", "hidden items"),
    ...some(left.system, "item your computer or a program made", "items your computer or a program made"), ...some(left.links, "link", "links"), ...some(left.unread, "folder Files could not read", "folders Files could not read")];
  const last = said.pop();
  return last ? `Never kept: ${said.length ? `${said.join(", ")} and ${last}` : last}.` : "";
}

/** The first choice: every folder, and the files that look like starters, as many as a layout holds. */
export function firstPicks(look: Look): Set<string> {
  const picks = new Set<string>();
  let folders = 0, files = 0, bytes = 0;
  const visit = (at: Seen) => {
    for (const kid of at.kids) {
      if (kid.kind === "dir") { if (++folders <= MOST.folders) { picks.add(kid.path); visit(kid); } continue; }
      if (kid.starter && !kid.cannot && files < MOST.files && bytes + kid.size <= MOST.totalBytes) { files++; bytes += kid.size; picks.add(kid.path); }
    }
  };
  visit(look.root);
  return picks;
}

/** Why these cannot be kept as they are ticked, or nothing. */
export function tooMuch(root: Seen, picks: ReadonlySet<string>): string {
  const chosen = allSeen(root).filter((one) => picks.has(one.path)), files = chosen.filter((one) => one.kind === "file"), folders = chosen.length - files.length;
  if (folders > MOST.folders) return `A layout holds up to ${MOST.folders} folders. ${folders.toLocaleString("en-US")} are ticked.`;
  if (files.length > MOST.files) return `A layout holds up to ${MOST.files} files. ${files.length} are ticked.`;
  if (files.reduce((n, one) => n + one.size, 0) > MOST.totalBytes) return "The ticked files come to more than 2 MB, the most a layout keeps. Untick a large one.";
  return "";
}

/** The layout of the ticked items. `body` gives each file the place its contents are kept in. */
export function layoutFrom(root: Seen, picks: ReadonlySet<string>, blanks: readonly Changing[], body: (file: Seen) => Pick<LayoutFile, "body" | "size" | "inside">): Layout["root"] {
  const folder = (at: Seen): LayoutFolder => ({
    name: cut(at.name, blanks),
    folders: at.kids.filter((kid) => kid.kind === "dir" && picks.has(kid.path)).map(folder),
    files: at.kids.filter((kid) => kid.kind === "file" && picks.has(kid.path)).map((file) => ({ name: cut(file.name, blanks), ...body(file) })),
  });
  return folder(root);
}

/** Tick or untick one item. A folder takes all that is in it along: every folder, but only the files that look like starters. */
export function togglePick(root: Seen, picks: ReadonlySet<string>, one: Seen, on: boolean): Set<string> {
  const next = new Set(picks);
  if (!on) { next.delete(one.path); for (const kid of allSeen(one)) next.delete(kid.path); return next; }
  next.add(one.path);
  for (const kid of allSeen(one)) if (kid.kind === "dir" || (kid.starter && !kid.cannot)) next.add(kid.path);
  // A file stands in its folder, so the folders around it come too.
  for (const other of allSeen(root)) if (other.kind === "dir" && one.path.startsWith(`${other.path}/`)) next.add(other.path);
  return next;
}
export const pickedWords = (root: Seen, picks: ReadonlySet<string>): string => { const chosen = allSeen(root).filter((one) => picks.has(one.path)), files = chosen.filter((one) => one.kind === "file").length; return amount(chosen.length - files, files); };
