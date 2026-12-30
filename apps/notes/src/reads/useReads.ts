// "Ask people to read this" (labs, `labsNoteReads`), the part that holds it together: the room the requests and answers are
// kept in, opened while the switch is on and a team's notes are on screen; the notes that wait for me, for the list; what is
// asked of the open note and who has read it; the writes; and one notice to each person who is asked (notices/).
import { mini, type CollabRoom } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NotesRoom } from "../collab";
import { scopeName } from "../collab";
import { spaceOf, type Author } from "../comments/model";
import { titleOf } from "../core";
import { useLabSwitch } from "../labSwitch";
import { channelFor, linkTo, plain, wordsNaming } from "../notices/notice";
import { askBoard } from "../notices/people";
import { useNotices, type Missed } from "../notices/useNotices";
import { dayOf } from "../todos/model";
import { collabApi } from "../ui/collabApi";
import type { Announce, NoteJump } from "../ui/types";
import * as m from "./model";

type Room = CollabRoom<m.Value, unknown>;
type ReadOwner = { notes: NotesRoom; key: string; actor: string };
const LIMITS = { entries: 2_000, bytes: 4 * 1024 * 1024 }, HIDDEN_KEPT = 200;
export const LAB = "labsNoteReads";
export const READS_OFF = "Turn on “Ask people to read this” in Settings › Advanced › Labs to answer here.";
const NONE: ReadonlyMap<string, string> = new Map();

export interface Unshared { text: string; retry: () => void; letGo: () => void }
export interface Reads {
  team: string;
  me: string;
  canWrite: boolean;
  offline: boolean;
  busy: boolean;
  /** For the list: the notes that wait for me, with the words that say so. */
  marks: ReadonlyMap<string, string>;
  /** The open note: who is asked to read it and who has. Null when nobody is. */
  reading: m.Reading | null;
  /** Whether the open note is one people can be asked to read. */
  canAsk: boolean;
  /** What waits for my answer on the open note, in words, and who asks. */
  line: { words: string; asker: string; hide?: () => void } | null;
  missed: Missed | null;
  /** A request or an answer the team's room refused. */
  unshared: Unshared | null;
  /** The people who can be asked, and whether that is the whole team (Board said) or only those met here. */
  people: () => Promise<{ people: Author[]; whole: boolean }>;
  ask: (more: Author[], day: string | undefined) => Promise<boolean>;
  takeBack: () => Promise<boolean>;
  answer: () => Promise<boolean>;
  unanswer: () => Promise<boolean>;
}

function explain(e: unknown): string {
  const code = (e as { collabCode?: string } | null)?.collabCode;
  if (code === "collab_too_large") return "There is no room for more requests here. Take back ones that are done, then try again.";
  if (code === "collab_forbidden") return "You can view here, not write, so this was not saved.";
  if (code === "collab_closed") return "You left the workspace this was meant for, so it was not saved.";
  return "That did not work. Try again.";
}

/** Requests a person who can only view has put away, on this device. */
function useHidden(scopeKey: string | null, me: string): { keys: readonly string[]; add: (keys: string[]) => void } {
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const at = scopeKey && me ? `readhidden:${encodeURIComponent(scopeKey)}:${encodeURIComponent(me)}` : null;
  useEffect(() => {
    setHidden([]);
    if (!at) return;
    let gone = false;
    mini.kv.get<unknown>(at).then((v) => { if (!gone && Array.isArray(v)) setHidden(v.filter((x): x is string => typeof x === "string")); }, () => {});
    return () => { gone = true; };
  }, [at]);
  return {
    keys: hidden,
    add: (keys) => {
      const next = [...hidden.filter((k) => !keys.includes(k)), ...keys].slice(-HIDDEN_KEPT);
      setHidden(next);
      // Not kept: the line shows once more after a restart.
      if (at) void Promise.resolve(mini.kv.set(at, next)).catch(() => {});
    },
  };
}

export function useReads({ notes, noteId, text, announce, jump, onJumped }: {
  /** The room of the team's notes, when those are on screen: null for the person's own notes and a personal copy. */
  notes: NotesRoom | null;
  noteId: string | null;
  /** The open note as it stood at the last pause in typing. */
  text: string;
  announce: Announce;
  /** Opened from a notice (`read`), until it is answered to. */
  jump: NoteJump | null; onJumped: () => void;
}): Reads | null {
  const lab = useLabSwitch(LAB);
  const scopeKey = lab && notes && notes.scope.kind !== "personal" ? notes.scope.key : null;
  const actor = notes?.scope.self?.id ?? "";
  const owner = useMemo<ReadOwner | null>(() => scopeKey && notes ? { notes, key: scopeKey, actor } : null, [notes, scopeKey, actor]);
  const currentOwner = useRef(owner); currentOwner.current = owner;
  const [joined, setJoined] = useState<{ owner: ReadOwner; room: Room | null; failed: boolean } | null>(null);
  // A replacement view must never paint or read the previous room while the new one is opening.
  const room = owner && joined?.owner === owner && joined.room && joined.room.scope.key === owner.key && (joined.room.scope.self?.id ?? "") === owner.actor ? joined.room : null;
  const failed = !!owner && joined?.owner === owner && joined.failed;
  const [version, bump] = useState(0);
  const [busy, setBusy] = useState(false);
  const changed = () => bump((n) => n + 1);

  useEffect(() => {
    setJoined(null);
    const c = collabApi();
    if (!owner || !c) return;
    let gone = false, mine: Room | null = null, offs: (() => void)[] = [];
    const retired = () => gone || currentOwner.current !== owner;
    const fail = () => { if (!retired()) setJoined({ owner, room: null, failed: true }); };
    c.room<m.Value, unknown>(m.READS_ROOM, { validate: m.problemWith, notifySetConfirmation: true, presenceMs: 0 }).then((r) => {
      if (retired() || r.scope.key !== owner.key || (r.scope.self?.id ?? "") !== owner.actor) { r.close(); fail(); return; }
      mine = r;
      offs = (["change", "access", "status", "unsent"] as const).map((k) => r.subscribe(k, changed));
      setJoined({ owner, room: r, failed: false });
    }, fail);
    return () => { gone = true; for (const off of offs) off(); mine?.close(); };
  }, [owner]);

  const me = room?.scope.self?.id ?? "";
  const readable = !!room && room.status !== "closed" && room.status !== "access-removed";
  const ready = readable && room?.status !== "loading", canWrite = ready && !room?.readOnly && !!me;
  const today = dayOf(new Date());
  const all = useMemo(() => m.readAll(room && readable ? room.entries() : []), [room, readable, version]);
  const hidden = useHidden(scopeKey, me);
  /** A request is put away until its asker asks again. */
  const askSeed = (note: string, a: m.Ask) => `${m.askKey(note, a.by.id)}@${a.to.find((p) => p.id === me)?.at ?? a.at}`;
  const shownOf = (note: string, r: m.Reading | null): m.Ask[] => (r && !canWrite ? r.waiting.filter((a) => !hidden.keys.includes(askSeed(note, a))) : r?.waiting ?? []);

  // A note is only looked through while somebody asks for it, and again only when its text is another one.
  const sketches = useRef(new Map<string, { text: string; sketch: string }>());
  const sketch = (id: string, now: string): string => {
    const had = sketches.current.get(id);
    if (had?.text === now) return had.sketch;
    const next = { text: now, sketch: m.sketchOf(now) };
    sketches.current.set(id, next);
    return next.sketch;
  };
  const reading = useMemo(() => (noteId && all.get(noteId)?.asks.length ? m.readingOf(all.get(noteId), sketch(noteId, text), me) : null), [all, noteId, text, me]);
  const marks = useMemo(() => {
    const out = new Map<string, string>();
    for (const [id, of] of all) {
      if (!of.asks.some((a) => a.v.by.id !== me && a.v.to.some((p) => p.id === me))) continue;
      const row = notes?.get(id), r = row && m.readingOf(of, sketch(id, row.value.text), me), waiting = shownOf(id, r ?? null);
      if (waiting.length) out.set(id, m.askedWords(waiting, today));
    }
    return out.size ? out : NONE;
  }, [all, me, notes, today, canWrite, hidden.keys, text]);

  const waiting = noteId ? shownOf(noteId, reading) : [];
  const words = waiting.length ? m.askedWords(waiting, today) : null;
  // Said once when the note is opened, and when a teammate asks while it is open.
  useEffect(() => { if (words) announce(`${words}.`); }, [noteId, words]);

  const missed = useNotices<m.Value>({
    room, one: "Your request", several: "requests",
    seedOf: (e, self) => { const v = e.value; return v.t === "ask" && v.by.id === self && v.to.some((p) => p.at === v.at && p.id !== self) ? `${e.id}@${v.at}` : null; },
    notice: (e, seed, scope) => {
      const v = e.value;
      if (v.t !== "ask") return null;
      const people = v.to.filter((p) => p.at === v.at && p.id !== scope.self?.id), title = titleOf(notes?.get(v.note)?.value.text ?? ""), link = linkTo(scope, v.note, "read");
      return {
        seed, people: people.map(({ id, name }) => ({ id, name })), channel: channelFor("a request to read the note", title),
        body: `Please read “${plain(title, 60) || "Untitled"}”${v.day ? ` by ${m.dateWords(v.day, dayOf(new Date()))}` : ""}: ${wordsNaming("", people)}${link ? `\n${link}` : ""}`,
      };
    },
  });

  useEffect(() => {
    if (jump?.part !== "read" || jump.note !== noteId || !notes) return;
    if (!lab) mini.ui.toast(READS_OFF);
    else if (!ready && !failed) return;
    else if (failed) mini.ui.toastError("The request could not be opened. Check your connection, then open the note again.");
    else if (!reading?.people.some((p) => p.id === me)) mini.ui.toast(room?.status === "offline" ? "You are offline and that request is not on this device yet." : "That request was taken back.");
    onJumped();
  }, [jump, noteId, notes, lab, ready, failed, reading]);

  const writing = useRef(false);
  const send = async (what: (room: Room, by: Author, now: number) => Promise<unknown>): Promise<boolean> => {
    const self = room?.scope.self;
    if (!room || !self || !canWrite || writing.current) return false;
    writing.current = true; setBusy(true);
    try { await what(room, { id: self.id, name: self.name.slice(0, 400) }, Date.now()); return true; }
    catch (e) { mini.ui.toastError(explain(e)); return false; }
    finally { writing.current = false; setBusy(false); changed(); }
  };

  /** Saved, so what the room refused of the same thing before is over. */
  const put = async (r: Room, id: string, value: m.Value) => {
    await r.update(id, value);
    const old = r.unsent().filter((w) => w.id === id);
    if (old.length) await r.discardUnsent(old).catch(() => {});
  };

  if (!scopeKey || !notes) return null;
  const lost = readable && room ? room.unsent() : [], first = lost[0];
  return {
    team: scopeName(notes.scope), me, canWrite, offline: room?.status === "offline", busy, marks, reading, missed,
    canAsk: canWrite && !!noteId && !!notes.get(noteId),
    line: words && noteId ? { words, asker: waiting.length === 1 && waiting[0] ? m.nameOf(waiting[0].by) : "them", ...(canWrite ? {} : { hide: () => hidden.add(waiting.map((a) => askSeed(noteId, a))) }) } : null,
    unshared: room && first ? {
      text: (first.value as m.Value | undefined)?.t === "read" || first.id.startsWith("r.") ? "Your answer could not be shared, so nobody sees it yet." : "Your request to read a note could not be shared, so nobody was asked.",
      retry: () => void send(async (r) => { if (first.op === "del") { if (r.get(first.id)) await r.remove(first.id); } else if (first.op === "set") await r.update(first.id, first.value as m.Value); await r.discardUnsent([first]); }),
      letGo: () => { void room.discardUnsent([first]).catch(() => {}).finally(changed); },
    } : null,
    people: async () => {
      const board = await askBoard(), met = new Map<string, Author>();
      const seen = room ? room.entries().flatMap((e) => [e.value.by, ...(e.value.t === "ask" ? e.value.to : [])]) : [];
      for (const p of [...(board ?? []), ...notes.presence(), ...seen]) if (p.id && p.id !== me && p.name.trim() && !met.has(p.id)) met.set(p.id, { id: p.id, name: m.nameOf(p) });
      return { people: [...met.values()].sort((a, b) => a.name.localeCompare(b.name)), whole: board !== null };
    },
    ask: (more, day) => send(async (r, by, now) => {
      if (!noteId) return;
      const was = reading?.asks.find((a) => a.mine), at = Math.max(now, (was?.at ?? 0) + 1), to = m.withPeople(was, more, at);
      if (to.length > m.MAX_ASKED) throw Object.assign(new Error("too many"), { collabCode: "collab_too_large" });
      const entries = r.entries();
      if (notes.status === "live" && spaceOf(entries, LIMITS).near) {
        const old = m.clearable(entries, (id) => !!notes.get(id), now);
        for (let i = 0; i < old.length; i += 40) await r.batch(old.slice(i, i + 40).map((id) => ({ op: "del" as const, id })));
      }
      await put(r, m.askKey(noteId, by.id), { t: "ask", v: 1, note: noteId, to, ...(day ? { day } : {}), by, at });
    }),
    takeBack: () => send(async (r, by) => { const key = noteId && m.askKey(noteId, by.id); if (key && r.get(key)) await r.remove(key); }),
    answer: () => send(async (r, by, at) => { if (noteId) await put(r, m.readKey(noteId, by.id), { t: "read", v: 1, note: noteId, text: m.sketchOf(text), by, at }); }),
    unanswer: () => send(async (r, by) => { const key = noteId && m.readKey(noteId, by.id); if (key && r.get(key)) await r.remove(key); }),
  };
}
