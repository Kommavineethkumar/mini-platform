// A file from the phone as it is (a receipt, a PDF, a picture at its full size), and where what was sent goes next: a note, or another
// folder. Pure, but for the calls it is handed. A command carries under 1 MB on every kind of link, so a larger file goes in parts,
// which Files puts together under a hidden name (`files.phone.keep.v1`) and shows once it is whole. Only a phone paired straight with
// the computer sends parts: a portal would hold each of them on its way.
import type { RemoteCommandResult, RemoteSnapshot } from "./protocol";
import { isObj } from "./model";
import { MOST_BASE64, base64Of } from "./photo";

export const FILE_KEEP = "files.phone.keep.v1";
/** The folder of the workspace files from the phone go to. */
export const PHONE_FOLDER = "From your phone";
/** Bytes of a file in one command: a multiple of 3, so that each part is whole base64 of its own. */
export const PART_BYTES = 3 * Math.floor(MOST_BASE64 / 4);
export const FILE_MOST = 50 * 1024 * 1024;

const mb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${Math.round((n / 1024 / 1024) * 10) / 10} MB`);
/** Why a file of this size cannot go this way, or "". */
export function tooBig(bytes: number, via: string): string {
  if (!bytes) return "That file is empty.";
  if (bytes > FILE_MOST) return `That file is ${mb(bytes)}. At most ${mb(FILE_MOST)} goes from here: use a cable or a shared folder.`;
  return via === "direct" || bytes <= PART_BYTES ? "" : `That file is ${mb(bytes)}. Through a portal at most ${mb(PART_BYTES)} goes: pair this phone on the same network for a larger one.`;
}

/** A name every computer can hold. */
export function fileName(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control and direction characters are what this takes out
  const name = raw.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").replace(/[. ]+$/, "");
  if (name.length <= 120) return name || "File";
  const dot = name.lastIndexOf("."), end = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
  return name.slice(0, 120 - end.length).trimEnd() + end;
}

/** What Undo runs. */
export interface Call { action: string; input: Record<string, unknown> }
export interface SentFile { path: string; name: string; undo?: Call }
type Send = (c: Call) => Promise<RemoteCommandResult>;
const callOf = (v: unknown): Call | undefined => (isObj(v) && typeof v.action === "string" && v.action.startsWith("files.") && isObj(v.input) ? { action: v.action, input: v.input } : undefined);

/** Sends one file, a part at a time. `save`: the folder's earlier save this goes with. Throws the computer's own reason. */
export async function sendFile(file: File, send: Send, o: { save?: string; progress?(done: number): void } = {}): Promise<SentFile & { save: string }> {
  const name = fileName(file.name);
  let save = o.save, part: string | undefined;
  try {
    for (let at = 0; ; at += PART_BYTES) {
      const end = Math.min(file.size, at + PART_BYTES), more = end < file.size;
      const input = { ...(save ? { id: save } : { folder: PHONE_FOLDER }), name, data: await base64Of(file.slice(at, end)), ...(part ? { part } : {}), ...(more ? { more } : {}) };
      const r = await send({ action: FILE_KEEP, input });
      if (!r.ok) throw new Error(r.error?.message ?? "");
      const out = isObj(r.output) ? r.output : {};
      if (typeof out.id !== "string") throw new Error("Your computer did not keep it.");
      save = out.id;
      if (!more) return { save, path: String(out.path ?? ""), name: String(out.name ?? name), undo: callOf(out.undo) };
      part = typeof out.part === "string" ? out.part : undefined;
      if (!part) throw new Error("Your computer did not keep it.");
      o.progress?.(end / file.size);
    }
  } catch (e) {
    // What was half there goes: nobody would find it.
    if (part && save) void send({ action: FILE_KEEP, input: { id: save, part, drop: true } }).catch(() => {});
    throw e;
  }
}

// ---------------------------------------------------------------- where it goes next

const NOTES = "dev.mini.notes", NOTE_NEW = "notes.create.v1";
export const FILES_LIST = "files.list.v1", FILES_MOVE = "files.move.v1", FILES_TRASH = "files.trash.v1";
export const isPicture = (path: string): boolean => /\.(png|jpe?g|webp|gif)$/i.test(path);

/** A note that holds these pictures: one line of Markdown for each, as Notes writes it (apps/notes/src/pictures/model.ts `pictureLink`). */
export function noteWith(paths: readonly string[], at: Date): Call {
  const line = (path: string) => {
    const label = path.slice(path.lastIndexOf("/") + 1).replace(/\.[a-z]+$/i, "").replace(/[[\]\r\n]+/g, " ").trim();
    return `![${label}](${path.replace(/[\s%()<>[\]#?"`|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c)))})`;
  };
  const day = at.toLocaleDateString(undefined, { day: "numeric", month: "long" });
  return { action: NOTE_NEW, input: { text: `${paths.length === 1 ? "Photo" : "Photos"} from my phone, ${day}\n\n${paths.map(line).join("\n")}\n` } };
}
/** Whether Notes draws the pictures a note names ("Pictures in notes", in its Labs). Without it the note names them. */
export const notesDraw = (s: Pick<RemoteSnapshot, "apps">): boolean => s.apps.find((a) => a.id === NOTES)?.settingsValues?.labsPictures === true;

export interface Folder { path: string; name: string }
export const FOLDERS_MOST = 60;
/** The folders a listing names: none hidden, closed, or the one the thing is in already. */
export function foldersIn(output: unknown, except: string): Folder[] {
  const rows = isObj(output) && Array.isArray(output.entries) ? output.entries : [];
  return rows.filter(isObj).flatMap((e): Folder[] => (e.kind === "dir" && !e.hidden && !e.blocked && typeof e.path === "string" && e.path && e.path !== except && typeof e.name === "string" ? [{ path: e.path, name: e.name }] : []))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, FOLDERS_MOST);
}
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
