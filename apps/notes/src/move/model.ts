// "Move or copy to another workspace" (docs/design/move-work.md), what a note is while it is on its way, and its links on the other side.
// Pure: steps.ts has the storage.
//
// A link to another note is a name, `[[Kitchen]]`, and names mean something in one workspace only. So on the way each becomes a link to
// that very note, `[Kitchen](mini://open?…)`, which opens it where it stayed. Where nobody but this person could follow one, because it
// leads to a note of their own, it becomes the words it showed.
import type { Context } from "@mini/types";
import { itemLink, parseItemLink } from "@mini/types/itemLink";
import type { MoveParcel } from "@mini/types/moveWork";
import { NOTE_ENTRY_BYTES } from "../collab";
import { linksIn } from "../connections/model";
import { APP_ID, kindOf, MAX_TEXT, type Note, type Revision, scanLines, titleOf } from "../core";
import { linkedFile } from "../files/model";
import { isPictureCover, lookOf } from "../look/model";
import { markOf } from "../mark";
import { pictureLink, picturePath, picturesOf } from "../pictures/model";

/** A note the moved one links to: its name as the link has it (lowercase), and its key for Mini. */
export interface LinkTo { name: string; key: string }
/** The parcel's `body`. */
export interface NoteBody { v: 1; note: Note; /** Only of a note this person had alone. */ revs: Revision[]; links: LinkTo[]; /** The team had it. */ team: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** What was handed over, read again: only what is a note, and only the parts of one that belong anywhere. */
export function bodyOf(v: unknown): NoteBody | null {
  const n = isObj(v) && v.v === 1 && isObj(v.note) ? v.note : null;
  if (!n || !isObj(v) || typeof n.id !== "string" || typeof n.text !== "string" || n.text.length > MAX_TEXT || !isTime(n.createdAt) || !isTime(n.updatedAt)) return null;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isObj) : []);
  return {
    v: 1, note: n as unknown as Note, team: v.team === true,
    revs: list(v.revs).filter((r) => typeof r.id === "string" && typeof r.text === "string" && r.text.length <= MAX_TEXT && isTime(r.at) && isTime(r.savedAt)).slice(-10) as unknown as Revision[],
    links: list(v.links).filter((l) => typeof l.name === "string" && typeof l.key === "string").slice(0, 2000) as unknown as LinkTo[],
  };
}

/** The same for two notes that say the same and look the same, whoever stored them and in whatever order. */
export const stateOf = (n: Note): string => { const l = lookOf(n); return markOf(JSON.stringify([n.text, kindOf(n), n.pinned === true, n.trashedAt ?? 0, n.agentAccess ?? "", l.icon ?? "", l.cover ?? "", l.at ?? 50])); };

/** The note a link's name is of: `[[Kitchen#Floor]]` is a part of Kitchen, unless a note has all of that as its title. */
export function nameOf(key: string, has: (name: string) => boolean): string | undefined {
  if (has(key)) return key;
  const at = key.indexOf("#"), note = at > 0 ? key.slice(0, at).trim() : "";
  return note && has(note) ? note : undefined;
}
/** The notes of its workspace that a note links to. A link to itself stays as it is: it finds itself there too. */
export function linksTo(n: Note, notes: ReadonlyMap<string, string>): LinkTo[] {
  const own = titleOf(n.text).toLowerCase(), found = new Map<string, LinkTo>();
  for (const l of linksIn(n.text)) {
    const name = nameOf(l.key, (k) => notes.has(k)), key = name === undefined ? undefined : notes.get(name);
    if (name !== undefined && key && name !== own) found.set(name, { name, key });
  }
  return [...found.values()];
}

const LINK = /(!?)\[([^\]\n]*)\]\(([^)\s]+)\)/g;
export interface Way {
  from: Context;
  links: readonly LinkTo[];
  /** Nobody else there could follow a link back: it becomes the words it showed. */
  words: boolean;
  /** Where its pictures are there, by where they were. One that is not among them is not there. */
  pictures: Readonly<Record<string, string>>;
}
/** The text of a note as it reads there. What is in code, and every link to the web, stays as it was written. */
export function textThere(text: string, way: Way): string {
  const names = new Map(way.links.map((l) => [l.name, l.key]));
  let out = "", at = 0;
  for (const l of linksIn(text)) {
    const name = nameOf(l.key, (k) => names.has(k)), key = name === undefined ? undefined : names.get(name);
    if (!key) continue;
    // `![[Kitchen]]` shows the other note here. It can't from another workspace, so there it is a link to it.
    const start = text.charAt(l.start - 1) === "!" ? l.start - 1 : l.start, link = way.words ? null : itemLink({ app: APP_ID, key, workspace: way.from.workspace, project: way.from.project }, true);
    out += text.slice(at, start) + (link ? `[${l.words}](${link})` : l.words);
    at = l.end;
  }
  const code = scanLines(out + text.slice(at)), lines = (out + text.slice(at)).split("\n");
  return lines.map((line, i) => {
    if (code[i]?.code || !line.includes("](")) return line;
    const clean = line.includes("`") ? line.replace(/(`+)[\s\S]*?\1/g, (m) => " ".repeat(m.length)) : line;
    let said = "", from = 0;
    for (const m of clean.matchAll(LINK)) {
      const to = there(m[1] === "!", line.slice(m.index + (m[1]?.length ?? 0) + 1, m.index + (m[1]?.length ?? 0) + 1 + (m[2]?.length ?? 0)), m[3] ?? "", way);
      if (to === null) continue;
      said += line.slice(from, m.index) + to;
      from = m.index + m[0].length;
    }
    return said + line.slice(from);
  }).join("\n");
}
/** One link as it is written there, or null to leave it. */
function there(shown: boolean, words: string, url: string, way: Way): string | null {
  if (shown) {
    const path = picturePath(url), to = path ? way.pictures[path] : undefined;
    return path ? (to ? pictureLink(words, to) : words || "Picture") : null;
  }
  // A file of the first workspace: there the same path may be another file.
  if (linkedFile(url)) return words;
  const link = parseItemLink(url);
  if (!link || (link.workspace && !link.workspace.startsWith("local:"))) return null;
  if (way.words) return words;
  if (link.workspace) return null;
  const whole = itemLink({ ...link, workspace: way.from.workspace, project: way.from.project }, true);
  return whole ? `[${words}](${whole})` : words;
}
/** Links to other apps' things in the same workspace, and files of it. */
function otherLinks(text: string): { items: number; files: number } {
  const seen = { items: 0, files: 0 };
  scanLines(text).forEach(({ text: line, code }) => {
    if (!code && line.includes("](")) for (const m of line.matchAll(LINK)) {
      if (m[1]) continue;
      if (linkedFile(m[3])) { seen.files++; continue; }
      const link = parseItemLink(m[3]);
      if (link && !link.workspace) seen.items++;
    }
  });
  return seen;
}

/** The pictures a note needs there: the ones in it, and its cover. */
export function picturesIn(n: Note): string[] {
  const cover = lookOf(n).cover;
  return [...new Set([...picturesOf(n.text).map((p) => p.path), ...(isPictureCover(cover) ? [cover] : [])])];
}

/** The note as it is there. Always the same for the same body, way and id, so asking twice makes one note. */
export function noteThere(body: NoteBody, id: string, way: Way, team: boolean): Note {
  const n = body.note, look = lookOf(n), cover = isPictureCover(look.cover) ? way.pictures[look.cover] : look.cover;
  const looks = { ...(look.icon ? { icon: look.icon } : {}), ...(cover ? { cover, ...(look.at === undefined ? {} : { at: look.at }) } : {}) };
  // Where it was saved from and which chat made it are ids of the first workspace. A pin is about the list it was in.
  return {
    id, text: textThere(n.text, way), pinned: !team && !body.team && n.pinned === true, createdAt: n.createdAt, updatedAt: n.updatedAt,
    ...(n.kind ? { kind: n.kind } : {}), ...(n.agentAccess === "read" ? { agentAccess: "read" as const } : {}), ...(looks.icon || looks.cover ? { look: looks } : {}),
  };
}
export const revsThere = (body: NoteBody, way: Way): Revision[] => body.revs.map(({ id, text, at, savedAt }) => ({ id, text: textThere(text, way), at, savedAt }));

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** What the team's "Recently deleted" writes around a note it keeps. */
const AROUND = 1024;
/** With room for its links, which are longer as addresses. */
export const fitsTeam = (n: Note, links: number): boolean => bytes(n) + links * 160 <= NOTE_ENTRY_BYTES;
export const fitsPast = (n: Note): boolean => bytes(n) + AROUND <= NOTE_ENTRY_BYTES;

const some = (n: number, one: string, more = `${one}s`): string[] => (n ? [n === 1 ? `1 ${one}` : `${n} ${more}`] : []);
/** What Mini's window says of it. */
export function parcelOf(body: NoteBody, key: string): MoveParcel {
  const n = body.note, other = otherLinks(n.text), pictures = picturesIn(n), linksHere = body.links.length + other.items;
  return {
    key, title: titleOf(n.text), kind: "note", shared: body.team, mark: stateOf(n),
    goes: ["The words", ...(lookOf(n).icon || lookOf(n).cover ? ["Its look"] : []), ...(n.agentAccess === "read" ? ["That agents may only read it"] : [])],
    stays: [...(body.team ? ["Comments", "Earlier versions"] : []), ...some(other.files, "file it links to", "files it links to")],
    mine: body.revs.length ? ["Earlier versions"] : [], pictures, linksHere, body,
    ...(body.team && !fitsPast(n) ? { copyOnly: "It is too long to bring back after a move, so it can only be copied." } : {}),
    ...(fitsTeam(n, linksHere) ? {} : { notTeam: "It is too long to share with everyone. You can have it there for yourself." }),
  };
}
