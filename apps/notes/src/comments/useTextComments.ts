// Comments on the text (labs, `labsNoteComments`), the part that holds it together: the room the team's comments are kept in,
// opened only while the switch is on and a shared note is on screen; which of them are about this note and where their words
// are in it now (anchor.ts); what is being written; and the writes. The panel (CommentsPanel.tsx) draws from what this returns.
import { mini, type CollabRoom } from "@mini/sdk";
import type { Person } from "@mini/sdk/conversations";
import { userAddress } from "@mini/types";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NotesRoom } from "../collab";
import { scopeName } from "../collab";
import { titleOf } from "../core";
import { useLabSwitch } from "../labSwitch";
import { bodyOf, channelFor, linkTo, wordsNaming } from "../notices/notice";
import { useNotices, type Missed } from "../notices/useNotices";
import { collabApi } from "../ui/collabApi";
import type { Announce, Mode, NoteJump, Ref } from "../ui/types";
import { capture, locate, type Anchor, type Place } from "./anchor";
import * as m from "./model";

type Room = CollabRoom<m.Value, unknown>;
const LIMITS = { entries: 2_000, bytes: 4 * 1024 * 1024 }, HEARD_MS = 1_200;
export const COMMENT_KEY = "Shift+Alt+N", NEXT_KEY = "F7", PREVIOUS_KEY = "Shift+F7";
export const LAB = "labsNoteComments";
export const COMMENTS_OFF = "Turn on “Comments on the text” in Settings › Labs to see the comment this is about.";

export interface Compose { about: Anchor; draft: m.Draft }
export interface Unsent { key: string; words: string; what: string }
export type Focus = "compose" | "thread" | "panel";

export interface TextComments {
  /** The team whose notes these are, in words. */
  team: string;
  me: string;
  state: "loading" | "failed" | "shut" | "ready";
  offline: boolean;
  canWrite: boolean;
  /** Every thread of this note, in the note's order; those whose words were removed last. */
  here: m.Here[];
  /** The open ones, and those of them where a teammate named me and waits. */
  open: number;
  mine: number;
  shown: boolean;
  active: string | null;
  compose: Compose | null;
  /** Where the words being commented on are now. */
  composeAt: Place | null;
  busy: boolean;
  space: m.Space & { old: number };
  unsent: Unsent[];
  /** Comments that are saved while the people named in them were not told. */
  missed: Missed | null;
  people: Person[];
  /** Rises when the panel should take the keyboard, to what `focus` names; and when the text should show the passage. */
  asked: { times: number; focus: Focus | null };
  show: (id: string | null, focus?: Focus | null) => void;
  toggle: () => void;
  close: () => void;
  /** Start a comment on the words chosen in the note, or say what to do first. */
  start: () => void;
  step: (by: 1 | -1) => void;
  write: (draft: m.Draft) => void;
  cancel: () => void;
  post: () => Promise<boolean>;
  reply: (t: m.Thread, draft: m.Draft) => Promise<boolean>;
  resolve: (t: m.Thread, resolved: boolean) => Promise<boolean>;
  remove: (t: m.Thread, note: m.Note) => Promise<boolean>;
  clearOld: () => Promise<boolean>;
  again: (key: string) => Promise<void>;
  letGo: (key: string) => Promise<void>;
  retry: () => void;
  /** A reply that was typed and not sent, kept while Notes is open. */
  kept: (thread: string) => m.Draft;
  keep: (thread: string, draft: m.Draft) => void;
}

/** What was typed and not sent, while Notes is open: a new comment by its note, a reply by its thread. */
const composing = new Map<string, Compose>(), replies = new Map<string, m.Draft>();

/** What went wrong, in words a person can use. Their own words are still in the box. */
function explain(e: unknown): string {
  const code = (e as { collabCode?: string } | null)?.collabCode;
  if (code === "collab_too_large") return "There is no room for more comments here. Clear old resolved ones, then try again.";
  if (code === "collab_forbidden") return "You can read comments here, but not write them.";
  if (code === "collab_closed") return "You left the workspace this was meant for, so it was not sent.";
  return "That did not work. Your words are still here, so you can try again.";
}

const PEOPLE = "teamboard.project.people.v1";
/** The team as Board lists it, when Board is there to ask. Without it only the people Notes has met are suggested. */
async function askBoard(): Promise<m.Author[]> {
  try {
    const got = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {});
    if (!Array.isArray(got?.actions) || !got.actions.some((a) => a?.id === PEOPLE)) return [];
    const r = await mini.invoke(PEOPLE, {});
    const list = r.status === "ok" ? (r.output as { people?: unknown } | null)?.people : null;
    return Array.isArray(list) ? list.flatMap((p: { id?: unknown; name?: unknown } | null) => (typeof p?.id === "string" && typeof p.name === "string" && p.name.trim() ? [{ id: p.id, name: p.name }] : [])) : [];
  } catch { return []; }
}

export function useTextComments({ notes, noteId, draft, text, mode, blocked, taRef, previewRef, announce, jump, onJumped }: {
  /** The room of the team's notes, when those are what is on screen: null for the person's own notes and a personal copy. */
  notes: NotesRoom | null;
  noteId: string | null;
  /** The note as it is typed, and as it was at the last pause (what the marks are drawn from). */
  draft: string; text: string;
  mode: Mode;
  /** The text on screen is not the note as it is now: an earlier version, or two versions to choose from. */
  blocked: boolean;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  announce: Announce;
  /** The comment a teammate's link leads to (`t.<id>`), until it is on screen; other parts of a note are not ours. */
  jump: NoteJump | null; onJumped: () => void;
}): TextComments | null {
  const lab = useLabSwitch(LAB);
  const scopeKey = lab && notes && notes.scope.kind !== "personal" ? notes.scope.key : null;
  const [room, setRoom] = useState<Room | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [version, bump] = useState(0);
  const [ui, setUi] = useState<{ shown: boolean; active: string | null; asked: TextComments["asked"] }>({ shown: false, active: null, asked: { times: 0, focus: null } });
  const [busy, setBusy] = useState(false);
  const [board, setBoard] = useState<{ key: string; people: m.Author[] } | null>(null);
  const changed = () => bump((n) => n + 1);

  // Opened with the first shared note, and closed with the switch or the place: a comment never comes along to another team.
  const want = scopeKey !== null && noteId !== null ? scopeKey : null, wanted = useRef<string | null>(null);
  if (scopeKey === null) wanted.current = null; else if (want) wanted.current = want;
  const target = wanted.current;
  useEffect(() => {
    setRoom(null); setFailed(false);
    const c = collabApi();
    if (!target || !c) return;
    let gone = false, mine: Room | null = null, offs: (() => void)[] = [];
    c.room<m.Value, unknown>(m.COMMENTS_ROOM, { validate: m.problemWith, notifySetConfirmation: true, presenceMs: 0 }).then((r) => {
      if (gone || r.scope.key !== target) { r.close(); if (!gone) setFailed(true); return; }
      mine = r;
      offs = (["change", "access", "status", "unsent"] as const).map((k) => r.subscribe(k, changed));
      setRoom(r);
    }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; for (const off of offs) off(); mine?.close(); };
  }, [target, tries]);

  const me = room?.scope.self?.id ?? "";
  const readable = !!room && room.status !== "closed" && room.status !== "access-removed";
  const { all, space } = useMemo(() => {
    if (!room || !readable) return { all: [] as m.Thread[], space: { near: false, full: false, old: 0 } };
    const entries = room.entries(), threads = m.threadsOf(entries, me), space = m.spaceOf(entries, LIMITS);
    return { all: threads, space: { ...space, old: space.near && notes ? m.clearable(entries, threads, (id) => notes.status !== "live" || !!notes.get(id), Date.now()).length : 0 } };
  }, [room, readable, version, me, notes]);
  const threads = useMemo(() => all.filter((t) => t.note === noteId), [all, noteId]);
  const here = useMemo(() => (blocked ? threads.map((thread) => ({ thread, at: null })) : m.inOrder(threads.map((thread) => ({ thread, at: locate(text, thread.about) })))), [threads, text, blocked]);

  const composeKey = `${scopeKey}|${noteId}`, compose = scopeKey && noteId ? composing.get(composeKey) ?? null : null;
  const composeAt = useMemo(() => (compose ? locate(text, compose.about) : null), [compose?.about, text]);
  const ready = readable && room?.status !== "loading", canWrite = ready && !room?.readOnly;

  const show: TextComments["show"] = (active, focus = null) => setUi((u) => ({ shown: true, active, asked: { times: u.asked.times + 1, focus } }));
  // Another note: its own comments, with none of them open. The panel stays where it was put.
  useEffect(() => { setUi((u) => (u.active ? { ...u, active: null } : u)); }, [noteId, scopeKey]);

  // What teammates write while the note is open is said once, all that came together in one line.
  const heard = useRef<{ of: string; keys: Set<string>; news: m.Note[] } | null>(null), timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!ready || !noteId) { heard.current = null; return; }
    const notesNow = threads.flatMap(m.notesOf), was = heard.current;
    const news = was?.of === composeKey ? [...was.news, ...notesNow.filter((n) => !n.mine && !was.keys.has(n.key))] : [];
    heard.current = { of: composeKey, keys: new Set(notesNow.map((n) => n.key)), news };
    if (!news.length) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const h = heard.current, came = h?.news.splice(0) ?? [], first = came[0];
      if (!first) return;
      const forMe = came.find((n) => n.to.some((p) => p.id === me));
      announce(forMe ? `${m.nameOf(forMe.by)} mentioned you in a comment on this note's text.` : came.length > 1 ? `${came.length} new comments on this note's text.` : `New ${first.key.startsWith("r.") ? "reply" : "comment"} from ${m.nameOf(first.by)} on this note's text.`);
    }, HEARD_MS);
  }, [threads, ready, composeKey]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Who "@" offers: whoever is in these notes now, who wrote here before, and the team as Board lists it. Board is
  // asked once, when there is a box to write in.
  const asking = ui.shown && canWrite && (compose || ui.active) ? scopeKey : null;
  useEffect(() => {
    if (!asking || board?.key === asking) return;
    let gone = false;
    void askBoard().then((people) => { if (!gone) setBoard({ key: asking, people }); });
    return () => { gone = true; };
  }, [asking]);
  const people = useMemo((): Person[] => {
    if (!asking) return [];
    const by = new Map<string, Person>();
    const met: m.Author[] = [...(notes?.presence() ?? []), ...all.flatMap((t) => [t.by, ...m.notesOf(t).flatMap((n) => [n.by, ...n.to])]), ...(board?.key === asking ? board.people : [])];
    for (const p of met) {
      const address = p.id && p.id !== me ? userAddress(p.id) : null, name = m.nameOf(p);
      if (address && !by.has(address) && p.name.trim()) by.set(address, { address, name });
    }
    return [...by.values()];
  }, [asking, all, board, me, notes, compose, ui.asked.times]);

  // A person named in a comment is told once it is saved (notices/).
  const missed = useNotices<m.Value>({
    room, one: "Your comment", several: "comments",
    seedOf: (e, self) => (e.value.t !== "state" && e.value.by.id === self && e.value.text && e.value.to?.some((p) => p.id !== self) ? e.id : null),
    notice: (e, seed, scope) => {
      const v = e.value;
      if (v.t === "state") return null;
      const id = v.t === "reply" ? v.on : e.id.slice(2), head = v.t === "reply" ? room?.get(m.threadKey(id))?.value : v;
      if (head?.t !== "thread") return null;
      const people = (v.to ?? []).filter((p) => p.id !== scope.self?.id);
      return {
        seed, people, channel: channelFor("comments on the note", titleOf(notes?.get(head.note)?.value.text ?? "")),
        body: bodyOf(head.about.quote, wordsNaming(v.text, people), linkTo(scope, head.note, m.threadKey(id))),
      };
    },
  });

  // Opened from such a notice: the comment it is about, once it can be read here.
  useEffect(() => {
    if (!jump?.part.startsWith("t.") || jump.note !== noteId || !notes || blocked) return;
    const say = (words: string) => void mini.ui.toast(words);
    if (!lab) say(COMMENTS_OFF);
    else if (failed) show(null, "panel");
    else if (!ready) return;
    else {
      const id = jump.part.slice(2);
      if (threads.some((t) => t.id === id)) show(id, "thread");
      else if (room?.status === "offline") { show(null, "panel"); say("You are offline and that comment is not on this device yet."); }
      else { show(null, "panel"); say("That comment was deleted."); }
    }
    onJumped();
  }, [jump, noteId, notes, blocked, lab, failed, ready, threads]);

  const writing = useRef(false);
  /** One write at a time. What is typed is only let go of once it is sent. */
  const send = async (what: (room: Room, by: m.Author) => Promise<unknown>): Promise<boolean> => {
    const self = room?.scope.self;
    if (!room || !self || !canWrite || writing.current) return false;
    writing.current = true; setBusy(true);
    try { await what(room, { id: self.id, name: self.name.slice(0, 400) }); return true; }
    catch (e) { mini.ui.toastError(explain(e)); return false; }
    finally { writing.current = false; setBusy(false); changed(); }
  };

  /** The words chosen in the note: in the text itself, or in Preview when they stand in the text only once. */
  const chosen = (): Anchor | string => {
    const ta = mode === "preview" ? null : taRef.current, long = "Choose fewer words to comment on.";
    if (ta) return ta.selectionStart === ta.selectionEnd ? "Choose the words in the note first." : capture(ta.value, ta.selectionStart, ta.selectionEnd) ?? (ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() ? long : "Choose the words in the note first.");
    const sel = window.getSelection(), words = sel && previewRef.current?.contains(sel.anchorNode) ? sel.toString().trim() : "";
    if (!words) return "Choose the words in the note first.";
    const at = draft.indexOf(words);
    return at < 0 || draft.indexOf(words, at + 1) >= 0 ? "Switch to Write and choose the words there." : capture(draft, at, at + words.length) ?? long;
  };

  const live = useRef<{ start: () => void; step: (by: 1 | -1) => void }>({ start: () => {}, step: () => {} });
  const start = () => {
    if (!noteId || !scopeKey) return;
    if (!canWrite) { show(null, "panel"); return; }
    const about = chosen();
    if (typeof about === "string") { if (compose) { show(null, "compose"); return; } mini.ui.toast(about); return; }
    if (space.full) { mini.ui.toastError("There is no room for more comments here. Clear old resolved ones first."); show(null, "panel"); return; }
    // Words already written stay: they are put on what is chosen now.
    composing.set(composeKey, { about, draft: compose?.draft ?? m.EMPTY });
    show(null, "compose");
  };
  const step = (by: 1 | -1) => {
    const list = here.filter((h) => !h.thread.resolved && h.at);
    if (!list.length) { announce("There are no open comments on this note's text."); return; }
    const at = list.findIndex((h) => h.thread.id === ui.active);
    const to = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length];
    if (to) show(to.thread.id, "thread");
  };
  live.current = { start, step };

  const on = scopeKey !== null && noteId !== null && !blocked;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      // On a Mac Alt changes the letter that is typed, so the key itself is read.
      if (e.altKey && e.shiftKey && (e.code === "KeyN" || e.key.toLowerCase() === "n")) live.current.start();
      else if (e.key === "F7" && !e.altKey) live.current.step(e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  if (!scopeKey || !notes || !noteId) return null;
  const openOnes = threads.filter((t) => !t.resolved);
  return {
    team: scopeName(notes.scope), me, canWrite, here, busy, space, people, compose, composeAt,
    state: failed ? "failed" : room && !readable ? "shut" : ready ? "ready" : "loading",
    offline: room?.status === "offline",
    open: openOnes.length, mine: openOnes.filter((t) => m.forMe(t, me)).length,
    shown: ui.shown && !blocked, active: ui.active, asked: ui.asked,
    unsent: readable && room ? room.unsent().map((w) => ({ key: w.id, words: m.drawn((w.value as { text?: string } | undefined)?.text ?? ""), what: w.op === "del" ? "Something you deleted" : w.id.startsWith("s.") ? "A comment you resolved or reopened" : w.id.startsWith("r.") ? "A reply" : "A comment" })) : [],
    missed, show, start, step,
    toggle: () => (ui.shown ? setUi((u) => ({ ...u, shown: false })) : show(null, "panel")),
    close: () => setUi((u) => ({ ...u, shown: false })),
    write: (draft) => { if (compose) { composing.set(composeKey, { ...compose, draft }); changed(); } },
    cancel: () => { composing.delete(composeKey); changed(); },
    post: async () => {
      if (!compose || m.roomLeft(compose.draft) < 0 || !compose.draft.text.trim()) return false;
      // The words may have moved, or been edited, while the comment was written: it is sent with how they stand now.
      const now = taRef.current?.value ?? draft, at = locate(now, compose.about), about = (at && capture(now, at.from, at.to)) ?? compose.about;
      const id = m.newId(), sent = m.toSend(compose.draft);
      const ok = await send((r, by) => r.update(m.threadKey(id), { t: "thread", v: 1, note: noteId, about, ...sent, by, at: Date.now() }));
      if (!ok) return false;
      composing.delete(composeKey);
      announce("Comment posted.");
      show(id, "thread");
      return true;
    },
    reply: async (t, d) => {
      if (m.roomLeft(d) < 0 || !d.text.trim()) return false;
      const ok = await send((r, by) => r.update(m.replyKey(t.id, m.newId()), { t: "reply", on: t.id, ...m.toSend(d), by, at: Date.now() }));
      if (ok) { replies.delete(t.id); announce("Reply posted."); }
      return ok;
    },
    resolve: async (t, resolved) => {
      const ok = await send((r, by) => r.update(m.stateKey(t.id), { t: "state", on: t.id, resolved, by, at: Date.now() }));
      if (ok) { announce(resolved ? "Resolved." : "Reopened."); show(resolved ? null : t.id, resolved ? "panel" : "thread"); }
      return ok;
    },
    remove: async (t, note) => {
      if (!note.mine) return false;
      const first = note === t.first, left = t.replies.filter((r) => r.key !== note.key).length;
      const ok = await send(async (r, by) => {
        const head = r.get(m.threadKey(t.id));
        // The replies of others stay, under the words they are about.
        if (first && left && head?.value.t === "thread") { const { to: _, ...rest } = head.value; await r.update(head.id, { ...rest, text: "", gone: true, by }); return; }
        const keys = [note.key, ...(first || (!t.first && !left) ? [m.threadKey(t.id), m.stateKey(t.id)] : [])];
        await r.batch([...new Set(keys)].filter((k) => r.get(k)).map((id) => ({ op: "del" as const, id })));
      });
      if (ok) { announce("Deleted."); show(first && !left ? null : t.id, "panel"); }
      return ok;
    },
    clearOld: async () => {
      if (notes.status !== "live") { mini.ui.toastError("Clearing old comments needs a connection. Try again when you are back online."); return false; }
      return send(async (r) => {
        const entries = r.entries(), keys = m.clearable(entries, m.threadsOf(entries, me), (id) => !!notes.get(id), Date.now());
        for (let i = 0; i < keys.length; i += 40) await r.batch(keys.slice(i, i + 40).map((id) => ({ op: "del" as const, id })));
      });
    },
    again: async (key) => {
      await send(async (r) => {
        const w = r.unsent().find((x) => x.id === key);
        if (!w) return;
        if (w.op === "del") { if (r.get(w.id)) await r.remove(w.id); } else if (w.op === "set") await r.update(w.id, w.value as m.Value);
        await r.discardUnsent([w]);
      });
    },
    letGo: async (key) => { const w = room?.unsent().find((x) => x.id === key); if (room && w) await room.discardUnsent([w]).catch(() => {}); changed(); },
    retry: () => setTries((n) => n + 1),
    kept: (id) => replies.get(id) ?? m.EMPTY,
    keep: (id, d) => { if (d.text) replies.set(id, d); else replies.delete(id); },
  };
}
