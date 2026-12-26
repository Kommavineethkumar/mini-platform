// Notes over `mini.collab` (docs/design/collaborative-sdk-and-accessibility.md § 3, § 7, § 10 phase 8).
//
// In a team workspace or project the notes are the entries of the room "notes" and the order of the pinned ones is
// the arrangement key "pinned". A personal workspace keeps using the worker actions (src/api.ts), so its notes never
// leave the device. "My personal copy" is a personal fork of the team room, stored in `mini.kv` on this device.
import type { CollabOp, CollabRoom } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { api } from "./api";
import { lookOf, lookPatch, patched, sameLook, withLook } from "./look/model";
import { MAX_TEXT, kindOf, newId, optionalKind, requireText, searchNotes, sortNotes, view, withKind, type Note } from "./core";

/** `pinned`: shared order of the pinned notes. `sort`: how the rest is sorted (each person's own, through `room.personal`). */
export type NotesArrangement = string[] | "recent" | "title";
export type NotesRoom = CollabRoom<Note, NotesArrangement>;
export type NotesStore = Pick<typeof api, "list" | "search" | "create" | "update" | "remove">;

export const NOTES_ROOM = "notes";
/** The personal fork of a workspace's team room. */
export const COPY_ROOM = "notes.personal";
/** The personal fork for `scope`. Each project has its own: what is personal is kept per workspace, and its projects share that. */
export function copyRoom(scope: Pick<CollabScope, "kind" | "projectId">): string {
  if (scope.kind !== "project" || !scope.projectId) return COPY_ROOM;
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(scope.projectId)) h = Math.imul(h ^ c, 0x01000193) >>> 0;
  return `${COPY_ROOM}.${h.toString(36)}`;
}
/** A note of `MAX_TEXT` characters does not fit one entry; the room says so in plain words when it is refused. */
export const NOTE_ENTRY_BYTES = 64 * 1024;

/** Refuse anything in the room that is not a note (a peer's bad write must not break the list). */
export function validNote(id: string, value: unknown): string | null {
  const n = value as Partial<Note> | null;
  if (!n || typeof n !== "object") return "a note is an object";
  if (n.id !== id) return "the note id must match its key";
  if (typeof n.text !== "string" || n.text.length > MAX_TEXT) return "the note text is missing or too long";
  if (typeof n.pinned !== "boolean" || typeof n.createdAt !== "number" || typeof n.updatedAt !== "number") return "the note is incomplete";
  return null;
}

/** Pinned notes first, in the shared `pinned` order (unlisted ones after, sorted); then the rest, sorted. */
export function arrangeNotes<T extends Note>(notes: T[], pinnedOrder: unknown, by: "recent" | "title" = "recent"): T[] {
  const sorted = sortNotes(notes, by);
  const order = Array.isArray(pinnedOrder) ? pinnedOrder : [];
  if (!order.length) return sorted;
  const at = (n: T) => { const i = order.indexOf(n.id); return i < 0 ? order.length : i; };
  return [...sorted.filter((n) => n.pinned).sort((a, b) => at(a) - at(b)), ...sorted.filter((n) => !n.pinned)];
}

/**
 * The same calls as `api`, answered by a room instead of the worker. `ifSeqOf` names the version an edit was made on, so
 * the room refuses (and reports a conflict for) a write that would overwrite a newer one, instead of last-writer-wins.
 */
export function roomStore(room: NotesRoom, ifSeqOf?: (id: string) => number | undefined): NotesStore {
  const all = (): Note[] => room.entries().map((e) => e.value);
  const pinnedOrder = (): string[] => { const p = room.arrangement().pinned; return Array.isArray(p) ? p : []; };
  /** The pinned order with `id` put first or taken out. Skipped for a role that may not rearrange. */
  const pinOp = (id: string, pinned: boolean): CollabOp<Note, NotesArrangement>[] => {
    if (!room.capabilities.canArrange) return [];
    const rest = pinnedOrder().filter((x) => x !== id);
    const next = pinned ? [id, ...rest] : rest;
    return [{ op: "arr", key: "pinned", value: next.length ? next : null }];
  };
  return {
    list: async () => all().map(view),
    // The kind narrows the notes before the best 100 are taken, as the worker's search does.
    search: async (query, kind) => searchNotes(kind ? all().filter((n) => kindOf(n) === kind) : all(), query, 100),
    async create(text, pinned = false, _expectedWorkspace, forkOf, kind, look) {
      const now = Date.now(), id = newId(now);
      // Match the worker: an explicit kind wins, otherwise a copy keeps its original kind and new notes are plain.
      const original = forkOf ? room.get(forkOf)?.value : undefined;
      const note = withKind<Note>({ id, text: requireText(text), pinned, createdAt: now, updatedAt: now }, optionalKind(kind) ?? kindOf(original));
      const asked = lookPatch(look), looks = asked ? patched({}, asked) : lookOf(original);
      if (looks.icon || looks.cover) note.look = looks;
      await room.batch([{ op: "set", id, value: note }, ...(pinned ? pinOp(id, true) : [])]);
      return { id, note: view(note) };
    },
    async update(id, patch) {
      const cur = room.get(id)?.value;
      if (!cur) throw new Error("That note no longer exists.");
      const text = patch.text === undefined ? cur.text : requireText(patch.text);
      const pinned = patch.pinned ?? cur.pinned;
      // Reclassifying, as in the worker: only when the kind asked for is not what the note already is. A plain note keeps
      // no `kind` key, and a kind this version does not know is left as stored by a text edit or a pin.
      const kind = optionalKind(patch.kind);
      const rekind = kind !== undefined && kind !== kindOf(cur);
      // Another icon or cover is no edit of the words: the note keeps the time it was last changed.
      const asked = lookPatch(patch.look), looks = asked && patched(lookOf(cur), asked), relook = !!looks && !sameLook(lookOf(cur), looks);
      if (text === cur.text && pinned === cur.pinned && !rekind && !relook) return view(cur);
      const edited: Note = { ...cur, text, pinned, updatedAt: text !== cur.text || rekind ? Date.now() : cur.updatedAt };
      const kinded = rekind ? withKind(edited, kind) : edited, next = relook ? withLook(kinded, looks) : kinded;
      const ifSeq = ifSeqOf?.(id), order = pinned !== cur.pinned ? pinOp(id, pinned) : [];
      // On top of an offline edit of mine whose version is not known here: the room names the one it was made on.
      if (ifSeqOf && ifSeq === undefined) { await room.update(id, next); if (order.length) await room.batch(order); return view(next); }
      await room.batch([{ op: "set", id, value: next, ...(ifSeq !== undefined ? { ifSeq } : {}) }, ...order]);
      return view(next);
    },
    async remove(id) {
      const cur = room.get(id)?.value;
      if (!cur) return false;
      // The note as it is seen here, and not with what a teammate writes in it before this arrives.
      const ifSeq = ifSeqOf?.(id);
      await room.batch([{ op: "del", id, ...(ifSeq !== undefined ? { ifSeq } : {}) }, ...(cur.pinned ? pinOp(id, false) : [])]);
      return true;
    },
  };
}

export const scopeName = (scope: CollabScope): string => (scope.kind === "project" ? scope.label.project ?? scope.label.workspace : scope.label.workspace);
export const askWhom = (scope: CollabScope): string => (scope.kind === "project" ? "a project manager" : "a workspace admin");

/** What is announced when the mode changes (design § 6.3). */
export function modeSentence(scope: CollabScope, personalCopy = false): string {
  if (scope.kind === "personal") return "Personal space. Only you can see changes here.";
  const name = scopeName(scope);
  if (personalCopy) return `My personal copy of ${name}. Only you can see changes here.`;
  const where = scope.kind === "project" ? "Team project" : "Team workspace";
  return scope.capabilities.canWrite ? `${where}: ${name}. You can edit as ${scope.role}.` : `${where}: ${name}. View only (${scope.role}).`;
}

/** What a blocked write says (the words of `CollabPermissionError`). */
export const deniedSentence = (scope: CollabScope): string => `You have view-only access to ${scopeName(scope)} (${scope.role}). Ask ${askWhom(scope)} for edit access.`;
