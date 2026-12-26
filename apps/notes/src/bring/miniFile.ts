// A note as a file that comes back exactly as it was: its text untouched under a small header that any tool can read (title,
// tags, when it was made and last edited), with what only Notes knows beside it. Pure: the worker writes, the window reads.
import { agentsOnlyRead, extractTags, kindOf, titleOf, type Note, NOTE_KINDS, type NoteKind } from "../core";
import { hasLook, lookFromHeader, lookLines } from "../look/model";
import type { BackupFile } from "../backup";
import { exportFileName } from "../portable";
import type { NewNote } from "./model";

const iso = (ms: number): string | undefined => {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
};

/** One line in the header says the file is Notes' own, so its text is taken as it is and never tidied. */
const OWN = "mini: note";

export function miniFile(note: Note): BackupFile {
  const title = titleOf(note.text), created = iso(note.createdAt), updated = iso(note.updatedAt), kind = kindOf(note);
  const head = [
    "---",
    `title: ${JSON.stringify(title)}`,
    `tags: [${extractTags(note.text).join(", ")}]`,
    ...(created ? [`created: ${created}`] : []),
    ...(updated ? [`updated: ${updated}`] : []),
    ...(note.pinned ? ["pinned: true"] : []),
    ...(kind === "note" ? [] : [`kind: ${kind}`]),
    ...(agentsOnlyRead(note) ? ["agents: read"] : []),
    ...lookLines(note),
    OWN,
    "---",
  ];
  // Always one line break at the end, which reading takes off again: so a text that ends in one keeps it.
  return { name: exportFileName(title, "md"), content: `${head.join("\n")}\n\n${note.text}\n` };
}

const HEAD = /^---\n([\s\S]*?)\n---\n\n/;
const time = (v: string | undefined): number | undefined => {
  const at = v ? Date.parse(v) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
};

/** The note a file of `miniFile` holds, or null when the file is anyone else's. */
export function readMiniFile(raw: string): NewNote | null {
  // Another program may have saved the file with Windows line ends; a note's own ones inside a plain file are left alone.
  const file = /^---\r\n/.test(raw) ? raw.replace(/\r\n/g, "\n") : raw;
  const m = HEAD.exec(file);
  const lines = m?.[1]?.split("\n") ?? [];
  if (!m || !lines.includes(OWN)) return null;
  const of = (key: string): string | undefined => lines.find((l) => l.startsWith(`${key}: `))?.slice(key.length + 2).trim();
  const kind = NOTE_KINDS.find((k): k is NoteKind => k === of("kind"));
  const { look } = lookFromHeader(of);
  const createdAt = time(of("created")), updatedAt = time(of("updated"));
  return {
    text: file.slice(m[0].length).replace(/\n$/, ""),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(of("pinned") === "true" ? { pinned: true } : {}),
    ...(kind && kind !== "note" ? { kind } : {}),
    ...(of("agents") === "read" ? { agentAccess: "read" as const } : {}),
    ...(hasLook(look) ? { look } : {}),
  };
}
