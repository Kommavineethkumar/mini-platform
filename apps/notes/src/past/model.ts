// The earlier versions of a shared note, and the way back to a passage of one (docs/design/shared-history.md). A personal
// workspace's notes have theirs in the worker (core.ts recordRevision); a team's are kept beside the notes, in the room
// "notes-past" (@mini/past). Pure: useNotePast.tsx has the room, SharedVersion.tsx draws.
import type { Past, Version } from "@mini/past";
import { lineHunks, linesOf, type Hunk } from "@mini/types/textMerge";
import type { NotesRoom, NotesStore } from "../collab";
import { kindOf, titleOf, wordCount, type Note, type RevisionView } from "../core";

/** A pin is no other version of a note; its words and its kind are. */
export const sameNote = (a: Note, b: Note): boolean => a.text === b.text && kindOf(a) === kindOf(b);

/** A name as it is drawn: one line, with nothing hidden in it. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
export const nameOf = (v: Pick<Version<unknown>, "mine" | "by">): string => (v.mine ? "You" : v.by.name.replace(HIDDEN, " ").replace(/\s+/g, " ").trim() || "A teammate");
const whoOf = (v: Version<Note>): string => (!v.before ? nameOf(v) : `Before ${v.mine ? "you" : nameOf(v)} changed it`);

/** The kept versions of a note for its History, oldest first, and who left it as it is now, where a version says so. */
export function noteVersions(past: Past<Note>, id: string, now: string): { revisions: RevisionView[]; by?: string } {
  const all = past.versions(id);
  let by: string | undefined;
  while (all.length && all[all.length - 1]?.value.text === now) { const v = all.pop(); if (v && !v.before) by ??= nameOf(v); }
  return { revisions: all.map((v) => ({ id: v.id, text: v.value.text, at: v.at, savedAt: v.at, title: titleOf(v.value.text), words: wordCount(v.value.text), who: whoOf(v) })), by };
}

/** The room's store, which keeps what an edit or a delete takes away. Without a past it is the store as it was. */
export function keepingStore(store: NotesStore, room: NotesRoom, past: () => Past<Note> | null, kept: (note: Note) => void = () => {}): NotesStore {
  return {
    ...store,
    async create(...a: Parameters<NotesStore["create"]>) {
      const made = await store.create(...a), value = room.get(made.id)?.value;
      if (value) past()?.edited(made.id, undefined, value);
      return made;
    },
    async update(...a: Parameters<NotesStore["update"]>) {
      const id = a[0], before = room.get(id)?.value;
      const saved = await store.update(...a), now = room.get(id)?.value;
      // A teammate's newer text may be there already; what is kept is what this person saved.
      if (before && now) past()?.edited(id, before, now.text === saved.text ? now : { ...now, text: saved.text, updatedAt: saved.updatedAt });
      return saved;
    },
    async remove(...a: Parameters<NotesStore["remove"]>) {
      const id = a[0], p = past(), note = room.get(id)?.value;
      if (!note || !p || !canKeep(p, note)) return store.remove(...a);
      await p.keep(id, note);
      try {
        const gone = await store.remove(...a);
        if (gone) kept(note); else await p.back(id);
        return gone;
      } catch (e) { await p.back(id); throw e; }
    },
  };
}

/** Whether a delete can promise a way back: the note fits, and what is kept could be read. */
export const canKeep = (past: Past<Note>, note: Note): boolean => past.state !== "failed" && (past.state !== "ready" || past.canWrite) && past.fits(note.id, note);

export type PassageRow = { kind: "added" | "removed" | "same"; text: string };
/** One change since a version: the lines around it, and what taking it back does to the note as it is now. */
export interface Passage { key: string; rows: PassageRow[]; /** Unchanged lines before it that are not drawn. */ skipped: number; back: Hunk; does: "back" | "swap" | "out" }

/** Lines drawn on either side of a change. */
const AROUND = 1;

/** What changed since `then`, passage by passage, and the unchanged lines after the last one. */
export function passagesSince(then: string, now: string): { passages: Passage[]; rest: number } {
  const lines = linesOf(now), hunks = lineHunks(now, then), passages: Passage[] = [];
  let drawn = 0;
  hunks.forEach((h, i) => {
    const from = Math.max(drawn, h.start - AROUND), to = Math.min(hunks[i + 1]?.start ?? lines.length, h.end + AROUND);
    const same = (a: number, b: number): PassageRow[] => lines.slice(a, b).map((text) => ({ kind: "same", text }));
    passages.push({
      key: `${h.start}:${h.lines.join("\n")}`, skipped: from - drawn, back: h, does: !h.lines.length ? "out" : h.start === h.end ? "back" : "swap",
      rows: [...same(from, h.start), ...h.lines.map((text): PassageRow => ({ kind: "removed", text })), ...lines.slice(h.start, h.end).map((text): PassageRow => ({ kind: "added", text })), ...same(h.end, to)],
    });
    drawn = to;
  });
  return { passages, rest: lines.length - drawn };
}

/** The note as it is now with one passage as it was; every other line stays. */
export function takeBack(now: string, h: Hunk): string {
  const lines = linesOf(now);
  return [...lines.slice(0, h.start), ...h.lines, ...lines.slice(h.end)].join("\n");
}
