// "How your notes connect" (labs, setting `labsConnections`): the way in from the notes list and from an open note, the page
// that takes the editor's place, the fixes it offers, and the notice after a title changed. Off, it draws, reads and changes nothing.
// Links name a note by its title, so a changed title leaves them behind: the old titles are remembered here (a short list, for
// this workspace, on this device), which is how the notice and the page know what such a link means now.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, formatShortcut } from "@mini/kit";
import type { NotesRoom } from "../collab";
import { titleSpan, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { showSpot } from "../placeView";
import { linkAtEnd } from "../related/model";
import type { NotesRefs, Ref, Sel } from "../ui/types";
import { ConnectionsPage } from "./ConnectionsPage";
import { NOTHING_KEPT, keptOf, keyOf, leftBehind, leftKey, linksIn, relink, startAt, withLeft, withOld, type Kept, type Link, type Missing, type Read } from "./model";
import { useAllNotes, useBelongs, useChecked, useLibrary } from "./useLibrary";
import { usePeek } from "./usePeek";
import { useWriter, type Changed } from "./write";
import "./connections.css";

export const CONNECTIONS_LAB = "labsConnections";
const KEPT_KEY = "connections";
/** How long a finished change offers Undo once the page is closed. */
const UNDO_MS = 12_000;

/** Where the person is on the page. `link`: the link that led from the stop before to this note, when it stands in this one. */
/** `tidy`, `map`: reached from To tidy or the map, so Back returns there. */
export interface Stop { id: string; link?: Link; tidy?: true; map?: true }
export type PageView = "around" | "map" | "tidy";
/** What the page can do about what it shows. Absent where the notes are view only. */
export interface Fixes {
  change: (m: Missing, to: string | null) => Promise<void>;
  make: (m: Missing) => Promise<void>;
  link: (from: Read, to: string) => Promise<void>;
  leave: (key: string) => void;
  undo: () => Promise<void>;
}
/** A change that was made, in words, and what takes it back. */
interface Done { words: string; texts: { id: string; title: string; before: string; after: string }[]; made?: { id: string; title: string; text: string }; left?: string; problem?: string }

export interface Connections {
  shown: boolean;
  /** Close the page: another one takes its place. */
  hide: () => void;
  row: ComponentChildren; page: ComponentChildren;
  /** One line at the foot of the app: links left on an old title, or what was just changed, with Undo. */
  notice: ComponentChildren;
  /** The card beside a link, with the note it leads to (LinkPeek.tsx). */
  peek: ComponentChildren;
  /** For an open note's More menu; absent while the switch is off. */
  show?: (id: string) => void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function useConnections(
  refs: NotesRefs,
  { sel, notes, blocked, others, closeOthers, compact, readOnly, roomRef, composing, upsert, onInput, flush, openNote, leaveNote, dropped, followLink }: {
    sel: Sel; notes: NoteView[] | null; compact: boolean; readOnly: boolean;
    /** Trash or another app's source is in view. */
    blocked: boolean;
    /** Another page (To-dos) is in the editor's place, and how to close it. */
    others: boolean; closeOthers: () => void;
    roomRef: Ref<NotesRoom | null>; composing: () => boolean;
    upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
    openNote: (id: string, byId?: boolean) => Promise<boolean>; leaveNote: () => Promise<boolean>; dropped: (id: string) => void;
    /** What pressing a `[[link]]` does. */
    followLink: (title: string) => void;
  },
): Connections {
  const { selRef, draftRef, taRef, previewRef, workspace } = refs;
  const on = useLabSwitch(CONNECTIONS_LAB);
  /** Open. `from`: the note opened from the page (closing it returns here), `back`: the note whose menu opened the page. */
  const [open, setOpen] = useState<{ view: PageView; trail: Stop[]; from?: string; back?: string; landing?: string } | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const [renamed, setRenamed] = useState<{ id: string; old: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const shown = on && !!open && sel.kind === "none" && !blocked && !others;
  const selId = sel.kind === "note" ? sel.id : null;
  const lastOpen = useRef<string | null>(null);
  if (selId) lastOpen.current = selId;
  useEffect(() => {
    if (open && (!on || blocked || others || (sel.kind !== "none" && selId !== open.from))) setOpen(null);
  }, [open, on, blocked, others, sel.kind, selId]);

  // ---- what is kept on this device for these notes
  const where = roomRef.current ? `${roomRef.current.scope.key}:${roomRef.current.name}` : `ws:${workspace.current}`;
  const keptKey = roomRef.current ? `${KEPT_KEY}:${where}` : KEPT_KEY;
  const [kept, setKept] = useState<{ where: string } & Kept>({ where: "", ...NOTHING_KEPT });
  const keptNow = useRef(kept); keptNow.current = kept;
  useEffect(() => {
    if (!on) return;
    let live = true;
    const take = (v: unknown) => { if (live) setKept({ where, ...keptOf(v) }); };
    setDone([]); setRenamed(null); lastOpen.current = selId;
    // The page stays, as To-dos does, and begins again among the notes that are here now.
    setOpen((o) => o && { view: o.view, trail: [] });
    Promise.resolve().then(() => mini.kv.get(keptKey, workspace.current)).then(take, () => take(null));
    return () => { live = false; };
  }, [on, where]);
  const keep = (next: Partial<Kept>) => {
    const cur = keptNow.current;
    if (cur.where !== where) return;
    const all = { ...cur, ...next };
    keptNow.current = all; setKept(all);
    void Promise.resolve().then(() => mini.kv.set(keptKey, { v: 1, old: all.old, left: all.left }, workspace.current)).catch(() => { /* only asked again another day */ });
  };
  const mine = kept.where === where ? kept : NOTHING_KEPT;

  // ---- the notes
  const all = useAllNotes({ on, again: shown, notes, workspace, roomRef });
  const read = useLibrary({ on, soon: shown, notes: all.notes, old: mine.old });
  const lib = useChecked(read, all.more, workspace);
  const about = useBelongs(shown, all.notes);
  const left = useMemo(() => new Set(mine.left), [mine.left]);
  const missing = useMemo(() => lib?.missing.filter((m) => !left.has(leftKey.missing(m))) ?? [], [lib, left]);
  const twins = useMemo(() => lib?.twins.filter((t) => !left.has(leftKey.twins(t))) ?? [], [lib, left]);
  const toTidy = readOnly ? 0 : missing.length + twins.length;

  // ---- a title that changed. A note keeps the title it was opened with until it is left; one just made has none yet.
  const titles = useRef<{ where: string; of: Map<string, string | null>; was: Sel["kind"]; open: string | null }>({ where: "", of: new Map(), was: "none", open: null });
  useEffect(() => {
    if (!on || !all.notes || kept.where !== where) return;
    const seen = titles.current;
    if (seen.where !== where) { seen.where = where; seen.of = new Map(); }
    let old = mine.old, offer: typeof renamed = null;
    for (const n of all.notes) {
      const was = seen.of.get(n.id);
      if (was === undefined) { seen.of.set(n.id, n.id === selId && seen.was === "new" ? null : n.title); continue; }
      if (was === n.title) continue;
      if (was !== null && keyOf(was) !== keyOf(n.title)) old = withOld(old, n.id, was);
      if (n.id === selId) continue;
      if (was !== null && n.id === seen.open) offer = { id: n.id, old: was };
      seen.of.set(n.id, n.title);
    }
    seen.was = sel.kind; seen.open = selId;
    if (old.length !== mine.old.length || old.some((o, i) => o.id !== mine.old[i]?.id || o.title !== mine.old[i]?.title)) keep({ old });
    if (offer) { setDone([]); setRenamed(offer); }
  }, [on, all.notes, sel.kind, selId, kept.where]);
  const now = renamed && lib?.byId.get(renamed.id);
  // Worked out from the notes as they are, so an offer that no longer holds is gone.
  const behind = renamed && lib && !readOnly && selId !== renamed.id ? leftBehind(lib, renamed.id, renamed.old) : [];

  // ---- changes, each with Undo
  const writer = useWriter(refs, { roomRef, composing, upsert, onInput, flush, leaveNote, dropped });
  const working = useRef(false);
  const once = async (run: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(true);
    const at = where;
    try { await run(); } finally { working.current = false; setBusy(false); if (at !== whereNow.current) setDone([]); }
  };
  const whereNow = useRef(where); whereNow.current = where;
  const titleOfId = (id: string) => lib?.byId.get(id)?.title ?? "Untitled";
  const say = (d: Done) => { setRenamed(null); setDone((l) => [...l.filter((x) => x.texts.length || x.made || x.left), d].slice(-20)); };
  /** Change several notes, one after the other, and say how it went. */
  const changeAll = async (ids: readonly string[], make: (text: string) => string | null, words: (n: number) => string) => {
    const texts: Done["texts"] = [], why: string[] = [];
    for (const id of ids) {
      const r: Changed = await writer.change(id, titleOfId(id), make);
      if ("why" in r) why.push(r.why); else texts.push({ ...r, title: titleOfId(id) });
    }
    say({ words: texts.length ? words(texts.length) : "", texts, ...(why.length ? { problem: why[0] } : {}) });
  };
  const toTitle = (ids: readonly string[], key: string, to: string) =>
    changeAll(ids, (t) => relink(t, key, to), (n) => `The ${n === 1 ? "link" : "links"} in ${count(n, "note")} now ${n === 1 ? "says" : "say"} “${to}”.`);
  const undo = () => once(async () => {
    const last = done[done.length - 1];
    if (!last) return;
    const why: string[] = [];
    for (const t of [...last.texts].reverse()) {
      const r = await writer.change(t.id, t.title, (text) => (text === t.after ? t.before : null));
      if ("why" in r) why.push(r.why);
    }
    if (last.made) { const no = await writer.unmake(last.made.id, last.made.title, last.made.text); if (no) why.push(no); }
    if (last.left) keep({ left: keptNow.current.left.filter((k) => k !== last.left) });
    setDone((l) => [...l.slice(0, -1), ...(why[0] ? [{ words: "", texts: [], problem: why[0] }] : [])]);
  });
  const fixes: Fixes | undefined = readOnly ? undefined : {
    undo,
    change: (m, to) => once(() => {
      const ids = m.places.map((p) => p.note.id);
      return to !== null ? toTitle(ids, m.key, to) : changeAll(ids, (t) => relink(t, m.key, null), (n) => `“${m.title}” is plain words now in ${count(n, "note")}.`);
    }),
    make: (m) => once(async () => {
      const text = `${m.title}\n\n`, r = await writer.create(text);
      say("why" in r ? { words: "", texts: [], problem: r.why } : { words: `Made the note “${m.title}”.`, texts: [], made: { id: r.id, title: m.title, text: r.text } });
    }),
    link: (from, to) => once(() => changeAll([from.id], (t) => {
      if (linksIn(t).some((l) => l.key === keyOf(to))) return null;
      const c = linkAtEnd(t, to);
      return t.slice(0, c.from) + c.insert + t.slice(c.to);
    }, () => `Linked “${from.title}” to “${to}”, at the end of the note.`)),
    leave: (key) => { keep({ left: withLeft(keptNow.current.left, key) }); say({ words: "Left as it is.", texts: [], left: key }); },
  };
  // Away from the page, the line with Undo goes after a while, but never from under the keyboard or the pointer.
  const strip = useRef<HTMLDivElement>(null);
  const top = done[done.length - 1];
  useEffect(() => {
    if (!top || shown || busy) return;
    const t = setInterval(() => { if (!strip.current?.contains(document.activeElement) && !strip.current?.matches(":hover")) setDone([]); }, UNDO_MS);
    return () => clearInterval(t);
  }, [top, shown, busy]);

  // ---- opening the page, and notes from it
  const show = async (view: PageView, id?: string) => {
    const back = selRef.current.kind === "note" ? selRef.current.id : undefined, start = id ?? lastOpen.current ?? undefined;
    if (selRef.current.kind !== "none" && !await leaveNote()) return;
    closeOthers();
    setOpen({ view, trail: start ? [{ id: start }] : [], ...(id && back ? { back } : {}) });
  };
  const openAt = async (id: string, landing: string, place?: Link | "title") => {
    setOpen((o) => o && { ...o, from: id, landing });
    if (!await openNote(id, true) || !place) return;
    setTimeout(() => {
      const s = selRef.current, text = draftRef.current;
      if (s.kind !== "note" || s.id !== id) return;
      const same = place === "title" ? [] : linksIn(text).filter((l) => l.key === place.key);
      const at = place === "title" ? titleSpan(text) : same.find((l) => l.line === place.line) ?? same[0];
      if (at) showSpot(text, at.start, at.end, taRef.current, previewRef.current);
    }, 0);
  };
  const close = () => {
    const back = open?.back;
    setOpen(null);
    if (back) void openNote(back, true); else setTimeout(() => (row.current ?? document.querySelector<HTMLElement>(".notes .list-head input"))?.focus(), 0);
  };
  const trail = useMemo(() => {
    const here = open?.trail.filter((s) => lib?.byId.has(s.id)) ?? [];
    const start = !here.length && lib ? startAt(lib) : undefined;
    return start ? [{ id: start }] : here;
  }, [open?.trail, lib]);

  // The row is there once a note links to another, or something is to be tidied. Until the notes are read, by whether one holds a link.
  const linked = useMemo(() => (on && notes?.some((n) => n.text.includes("[["))) ?? false, [on, notes]);
  const some = lib ? lib.out.size > 0 || toTidy > 0 : linked;
  const peek = usePeek(refs, {
    on, notes, room: !!roomRef.current, readOnly, here: `${where} ${sel.kind} ${selId ?? ""}`, openId: selId, composing, openNote, followLink, writer, onUndo: () => void undo(),
    say: (words, change) => { if (whereNow.current === where) say(change ? { words, texts: [change] } : { words: "", texts: [], problem: words }); },
  });
  if (!on) return { shown: false, row: null, page: null, notice: null, peek: null, hide: () => {} };
  return {
    hide: () => setOpen(null),
    shown, peek,
    show: (id) => void show("around", id),
    row: notes && (some || shown) && (
      <div class="links-way" data-mini-region="note-list/connections" data-mini-region-label="Connections">
        <button ref={row} type="button" class="rail-row" aria-pressed={shown} onClick={() => { if (shown) setOpen(null); else void show("around"); }}>
          <Icon name="link" size={14} /><span class="rail-label">Connections</span>
          {toTidy > 0 && <span class="rail-count" title={`${count(toTidy, "thing")} to tidy`}><span class="sr-only">, to tidy: </span>{toTidy}</span>}
        </button>
      </div>
    ),
    page: shown && open && (
      <ConnectionsPage key={where} lib={lib} about={about} missing={missing} twins={twins} left={left} toTidy={missing.length + twins.length} more={all.more}
        compact={compact} busy={busy} fixes={fixes} view={open.view} setView={(view) => setOpen((o) => o && { ...o, view })} trail={trail}
        setTrail={(next) => setOpen((o) => o && { ...o, trail: next })} landing={open.landing} fromNote={!!open.back}
        onShowLeft={mine.left.length ? () => keep({ left: [] }) : undefined} openAt={(id, landing, place) => void openAt(id, landing, place)} onClose={close} />
    ),
    notice: (top || (now && behind.length > 0)) && (
      <div ref={strip} class="links-notice mini-settle-sm" data-mini-region="links-notice" data-mini-region-label="Links notice">
        <p role="status">{top ? [top.words, top.problem].filter(Boolean).join(" ") : <>“{renamed?.old}” is now “{now?.title}”. {count(behind.length, "note")} {behind.length === 1 ? "links" : "link"} to the old title.</>}</p>
        {top ? (top.texts.length > 0 || top.made || top.left) && (
          <Button size="sm" title={shown ? `Undo (${formatShortcut("Mod+Z")})` : undefined} onClick={() => void undo()}>Undo</Button>
        ) : <Button size="sm" onClick={() => { if (now && renamed) void once(() => toTitle(behind.map((n) => n.id), keyOf(renamed.old), now.title)); }}>{behind.length === 1 ? "Update it" : "Update them"}</Button>}
        <IconButton icon="x" size={14} label="Dismiss" onClick={() => { if (top) setDone([]); else setRenamed(null); }} />
      </div>
    ),
  };
}
