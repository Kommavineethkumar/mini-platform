// Customs (labs, moonshots.html#customs), round forty: walls on the workspace instruction files the Agent reads for itself.
//
// Round thirty-eight walled the workspace files a run writes in a Room, so a run in another Room never gets them from Files
// or the Editor. It left one way through, named in its "Not built": the instruction files (`AGENTS.md`, `.mini/AGENT.md`,
// `CLAUDE.md`, core/project-context.ts). The Agent reads those for itself, through the same read actions but outside any tool
// call, and puts them in front of the model on every run of every chat in the workspace. So a run in Client Atlas that wrote
// "quote Atlas's 12% off" into `AGENTS.md` put Atlas's words in front of every later run in Client Birch, the hallway and the
// background, without a single tool call to stop.
//
// Now, before the instructions reach the model (and before a reviewed run's preview shows them), each loaded file that the
// `customs:files` record says was written in another Room than the run's is taken out, whole. The run is told how many
// stayed in which Room, never the file's name or text, and the person sees the same "Kept at the border" chip as for any
// walled workspace file ("1 workspace file written in Client Atlas stays there."), with "Ask in Client Atlas instead".
// Nothing is brought across: the file belongs to the workspace, and the person can open it themselves.
//
// This only narrows what a run reads; nothing here widens it. A run with no Room (the lab off) is never walled. A record
// that cannot be read holds back every instruction file (a run that cannot tell reads less). The chat's cached copy
// (`conv.projectContext`) is left as read; the wall is applied to what each run sends, so the same chat reads its file again
// once it is back in the Room that wrote it.
import { type FileRoom, type FileRooms, type FilesHere, UNKNOWN_FILES_ROOM, fileItemId, fileKey, readFilesRooms, walledFile } from "./customs-files";
import type { CustomsStop } from "./memory/customs";
import { joinProjectInstructions, projectInstructionBodies } from "./project-context";
import type { KvStore, ProjectContextInfo } from "./types";

/** What the wall left of a run's instruction files, and what it held back. */
export interface InstructionsWall {
  /** The instructions the run may read (the same object when nothing was held back). */
  info: ProjectContextInfo | undefined;
  /** One stop per other Room (kind `files`, counted), in the order first met. */
  stops: CustomsStop[];
  /** How many files were held back in all. */
  held: number;
}

/**
 * Was this instruction file written in another Room? `path` is the file as loaded (workspace-relative), `root` the chat's
 * worktree when it has one (the loader then read `${root}/${path}`). Besides the record's own match (a relative record also
 * walls the absolute path that ends with it), a record kept under an absolute path walls the file it ends with: the loader
 * reads the root's file, and holding back a same-named file from a deeper folder only reads less.
 */
export function walledInstruction(rooms: FileRooms, path: string, here: FilesHere, root?: string): FileRoom | undefined {
  const rooted = root ? `${root.replace(/[\\/]+$/, "")}/${path}` : undefined;
  const direct = walledFile(rooms, path, here) ?? (rooted ? walledFile(rooms, rooted, here) : undefined);
  if (direct) return direct;
  const key = fileKey(path);
  if (!key) return undefined;
  for (const [k, r] of rooms) {
    if (!k.startsWith("/") || !k.endsWith(`/${key}`)) continue;
    if (r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace)) return r;
  }
  return undefined;
}

/**
 * The instructions with every file written in another Room than `here` taken out. `rooms` undefined (the record could not be
 * read) holds back every file. With no `here` (no Room) or nothing loaded, nothing changes.
 */
export function wallInstructions(info: ProjectContextInfo | undefined, rooms: FileRooms | undefined, here: FilesHere | undefined, root?: string): InstructionsWall {
  if (!here || !info?.files.length) return { info, stops: [], held: 0 };
  const kept = new Map<string, { roomName?: string; first: string; count: number }>();
  const bodies = projectInstructionBodies(info);
  const keep: typeof bodies = [];
  for (const b of bodies) {
    const r = rooms ? walledInstruction(rooms, b.path, here, root) : undefined;
    if (rooms && !r) {
      keep.push(b);
      continue;
    }
    const room = r?.room ?? UNKNOWN_FILES_ROOM;
    const k = kept.get(room);
    if (k) k.count++;
    else kept.set(room, { ...(r?.roomName ? { roomName: r.roomName } : {}), first: r?.path ?? b.path, count: 1 });
  }
  if (!kept.size) return { info, stops: [], held: 0 };
  const paths = new Set(keep.map((b) => b.path));
  const next: ProjectContextInfo = { ...info, files: info.files.filter((f) => paths.has(f.path)), text: joinProjectInstructions(keep) };
  const stops = [...kept.entries()].map(([room, k]): CustomsStop => ({ room, ...(k.roomName ? { roomName: k.roomName } : {}), itemId: fileItemId(k.first), kind: "files", count: Math.max(1, Math.min(k.count, 9999)) }));
  return { info: next, stops, held: bodies.length - keep.length };
}

/** The same, reading the record from the Agent's storage. Never throws. */
export async function walledInstructions(kv: Pick<KvStore, "get">, info: ProjectContextInfo | undefined, here: FilesHere | undefined, root?: string): Promise<InstructionsWall> {
  if (!here || !info?.files.length) return { info, stops: [], held: 0 };
  return wallInstructions(info, await readFilesRooms(kv), here, root);
}

/**
 * What the run reads in place of what stayed out, beside the instructions it may read. Names the Room (the person's own) and
 * how many, never a file's name or text. Empty when nothing was held back.
 */
export function instructionsCustomsNote(stops: readonly Pick<CustomsStop, "room" | "roomName" | "count">[]): string {
  if (!stops.length) return "";
  const lines = stops.map((s) => {
    if (s.room === UNKNOWN_FILES_ROOM) return "Mini could not tell which room some of the workspace's instruction files were written in, so they were left out.";
    const n = Math.max(1, s.count ?? 1);
    const where = s.roomName ? `another room (${s.roomName})` : "another room";
    return `${n === 1 ? "1 of the workspace's instruction files was" : `${n} of the workspace's instruction files were`} written in ${where} and ${n === 1 ? "stays" : "stay"} there.`;
  });
  return `Customs: ${lines.join(" ")} Do not try to reach ${stops.length === 1 && (stops[0].count ?? 1) === 1 ? "it" : "them"} another way; if they matter, suggest the person ask in that room.`;
}
