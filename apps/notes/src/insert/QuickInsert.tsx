// A menu at the caret: note titles after "[[" and, with "Type / to add" (labs, `labsQuickInsert`), the things Markdown needs
// marks for, and pastes that become a table or a link. Drawn while the note's text box is there; it
// listens to that box and lets go of it when it leaves. The keyboard never leaves the text box. The rules are in rules.ts;
// every change goes in as typing does (textEdit.ts), so saving, History and Undo see nothing unusual.
// "Give a to-do to a teammate" (labs, who/) uses the same menu for names after "@" in a to-do; either switch works alone.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Icon, Portal } from "@mini/kit";
import { findNoteByTitle, titleOf, type Note } from "../core";
import { caretBox } from "../placeView";
import { KindMark } from "../rich/RichViews";
import type { Ref } from "../ui/types";
import type { Mate } from "../who/model";
import { partsToPick } from "../liveparts/model";
import { ADD_CHOICES, MORE_CHOICES, asked, askedPart, askedWho, editFor, matchChoices, matchParts, matchPeople, matchTitles, NOTE_ROWS, pasteFor, showPart, showsNote, type AddChoice, type Asked } from "./rules";
import type { RecordCard } from "@mini/types/recordCard";
import { MENTION_ROWS, refKey } from "../teamrecords/model";
import type { RecordMentions } from "../teamrecords/useTeamRecords";
import { applyEdit } from "./textEdit";
import "./insert.css";

const LIST = "note-insert";
const WIDTH = { add: 240, note: 280, who: 260, part: 280 };
const LABEL = { add: "Add to the note", note: "Notes to link to", who: "Who does it", part: "Which part of the note" };
const COUNTED = { add: ["choice", "choices"], note: ["note", "notes"], who: ["person", "people"], part: ["part", "parts"] };
const EDGE = 8;

/** Titles after "[[" are for everybody; "/" needs its switch. */
const askedHere = (text: string, caret: number, adds: boolean): Asked | null => { const now = asked(text, caret); return adds || now?.kind === "note" ? now : null; };

type Row = { key: string; label: string; choice?: AddChoice; who?: Mate; /** Steps in from the left, for a part of a note; `whole`: all of the note. */ depth?: number; whole?: true; /** Brings in the choices that wait. */ more?: true; /** A record of an app the team made, named among the words. */ record?: RecordCard };
/** A note and the parts of it are asked for one after the other, at the same "[[". */
const kin = (a: Asked["kind"], b: Asked["kind"]) => a === b || (a === "note" && b === "part") || (a === "part" && b === "note");
type Place = { left: number; top: number; up: boolean; max: number };

const todayWords = (month: "long" | "short" = "long") => new Date().toLocaleDateString(undefined, { day: "numeric", month, year: "numeric" });

export interface QuickInsertProps {
  taRef: Ref<HTMLTextAreaElement | null>;
  notes: readonly Note[] | null;
  /** The open note: it is not offered as a link to itself. */
  noteId: string | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  blocked: boolean;
  /** Open "Your sources" at the caret (gather/). Absent: "Quote from a source" is not offered. */
  onSource?: () => void;
  /** Begin a drawing at the caret (pictures/draw/). Absent: not offered. */
  onDraw?: (() => void) | undefined;
  /** Record the voice at the caret (recordings/). Absent: not offered. */
  onRecord?: (() => void) | undefined;
  /** Choose a record of an app the team made, for the caret (teamrecords/). Absent: not offered. */
  onTeamRecord?: (() => void) | undefined;
  /** Records of the apps the team made, offered after "[[" under the notes (teamrecords/). Absent: notes alone. */
  records?: RecordMentions | undefined;
  /** Whether "/" and pastes are listened for (labs). Note titles after "[[" are always offered. */
  adds: boolean;
  /** The team, for names after "@" in a to-do. Absent: not offered. */
  mates?: readonly Mate[];
}

export function QuickInsert({ taRef, notes, noteId, blocked, onSource, onDraw, onRecord, onTeamRecord, records, adds, mates }: QuickInsertProps) {
  const [open, setOpen] = useState<Asked | null>(null);
  const [index, setIndex] = useState(0);
  /** "More…" was pressed. */
  const [all, setAll] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [said, setSaid] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const counted = useRef("");
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const noteCalled = (title: string) => findNoteByTitle(notes as Note[] ?? [], title);
  const look = (text: string, caret: number): Asked | null => { const now = askedHere(text, caret, adds); return askedPart(now, (title) => !!noteCalled(title) && !notes?.some((n) => titleOf(n.text).toLowerCase().startsWith(now?.query.trim().toLowerCase() ?? ""))) ?? now ?? (mates?.length ? askedWho(text, caret) : null); };
  const kind = open?.kind;

  // Titles are read only once "[[" is typed, and again only when the library changes.
  const titles = useMemo(() => (kind === "note" && notes
    ? [...notes].filter((n) => n.id !== noteId && n.text.trim()).sort((a, b) => b.updatedAt - a.updatedAt).map((n) => titleOf(n.text)) : []), [kind, notes, noteId]);
  const showing = !!open && showsNote(taRef.current?.value ?? "", open.at), wanted = records && kind === "note" && !showing ? (open?.query.trim() ?? "") : null;
  const named = useFound(records, wanted);
  const rows = useMemo((): Row[] => {
    if (!open) return [];
    // The person who writes comes last: Enter right after "@" gives the to-do to a teammate.
    if (open.kind === "who") return matchPeople(open.query, [...(mates ?? [])].sort((a, b) => Number(a.me) - Number(b.me))).map((who) => ({ key: who.id, label: who.name, who }));
    if (open.kind === "part") {
      const all = partsToPick(noteCalled(open.title ?? "")?.text ?? ""), whole: Row = { key: "", label: "The whole note", whole: true };
      return [...(open.query.trim() ? [] : [whole]), ...matchParts(open.query, all).map((p): Row => ({ key: p.heading, label: p.heading, depth: open.query.trim() ? 0 : p.depth }))];
    }
    if (open.kind === "note") return [
      ...matchTitles(open.query, titles, named.length ? NOTE_ROWS - MENTION_ROWS + 2 : NOTE_ROWS).map((t): Row => ({ key: t, label: t })),
      ...named.map((record): Row => ({ key: `record ${refKey(record)}`, label: record.title, record })),
    ];
    const found = matchChoices(open.query, [...ADD_CHOICES, ...(open.query ? MORE_CHOICES : [])].filter((c) => (c.id === "note" || c.id === "part" ? notes?.some((n) => n.id !== noteId) : c.id === "source" ? onSource : c.id === "recording" ? onRecord : c.id === "record" ? onTeamRecord : c.id !== "drawing" || onDraw))).map((c): Row => ({ key: c.id, label: c.label, choice: c }));
    if (open.query) return found;
    // The ones used most first; the rest open in place, under them.
    const first = found.filter((r) => !r.choice?.later), rest = found.filter((r) => r.choice?.later);
    return [...first, ...(all || !rest.length ? rest : [{ key: "more", label: "More…", more: true as const }])];
  }, [open, all, titles, notes, noteId, !!onSource, !!onDraw, !!onRecord, !!onTeamRecord, mates, named]);
  const shown = open !== null && rows.length > 0 && !blocked;
  const active = Math.min(index, rows.length - 1);
  useEffect(() => { if (!open) setAll(false); }, [!open]);

  const pick = (row: Row | undefined) => {
    const ta = taRef.current;
    if (!ta || !row || blocked || ta.selectionStart !== ta.selectionEnd) return;
    if (row.more) { setAll(true); setIndex(rows.length - 1); return; }
    // Read again from the box itself: only the "/", "[[" or "@" that is really there is replaced.
    const caret = ta.selectionStart, now = look(ta.value, caret);
    setOpen(null);
    if (!now || now.kind !== open?.kind || now.at !== open.at) return;
    if (row.who) {
      // What is written now still reads as a name being typed: the menu is done with it.
      live.current.open = null;
      const spaced = /^[ \t]/.test(ta.value.slice(caret)), insert = `@${row.label}${spaced ? "" : " "}`, to = now.at + insert.length + (spaced ? 1 : 0);
      applyEdit(ta, { from: now.at, to: caret, insert, selFrom: to, selTo: to });
      setSaid(row.who.me ? "This one is yours." : `Given to ${row.label}.`);
      return;
    }
    if (row.record) {
      const link = records?.link(row.record);
      if (!link) return;
      live.current.open = null;
      applyEdit(ta, { from: now.at, to: caret, insert: link, selFrom: now.at + link.length, selTo: now.at + link.length });
      setSaid(`Linked to ${row.label}.`);
      return;
    }
    const shows = showsNote(ta.value, now.at);
    if (now.kind === "part") {
      live.current.open = null;
      applyEdit(ta, showPart(ta.value, now.at, caret, now.title ?? "", row.whole ? undefined : row.label));
      setSaid(`${shows ? "Shows" : "Linked to"} ${row.whole ? now.title : `“${row.label}” of ${now.title}`}.`);
      return;
    }
    // To show a note, which part of it is asked next, where it has parts.
    if (!row.choice && shows && partsToPick(noteCalled(row.label)?.text ?? "").length) {
      const typed = `[[${row.label}#`, to = now.at + typed.length;
      applyEdit(ta, { from: now.at, to: caret, insert: typed, selFrom: to, selTo: to });
      setIndex(0); setOpen(look(ta.value, ta.selectionStart));
      return;
    }
    if (!row.choice) { live.current.open = null; applyEdit(ta, showPart(ta.value, now.at, caret, row.label)); setSaid(`${shows ? "Shows" : "Linked to"} ${row.label}.`); return; }
    const added = editFor(row.choice.id, ta.value, now.at, caret, todayWords());
    applyEdit(ta, added);
    reveal(ta);
    if (row.choice.id === "source") { onSource?.(); return; }
    if (row.choice.id === "drawing") { onDraw?.(); return; }
    if (row.choice.id === "recording") { onRecord?.(); return; }
    if (row.choice.id === "record") { onTeamRecord?.(); return; }
    if (row.choice.id === "note" || row.choice.id === "part") { setIndex(0); setOpen(asked(ta.value, ta.selectionStart)); }
    else setSaid(`${row.choice.label} added.`);
  };

  /** The pointer takes the lead by moving: a menu that opens or scrolls under a still one has not been pointed at. */
  const point = (e: MouseEvent, i: number) => {
    const was = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (was && (was.x !== e.clientX || was.y !== e.clientY)) setIndex(i);
  };

  // The listeners are put on once per box; what they need of the latest render is here.
  /** Escape at the parts of a note: the note as a whole, so no half of a link is left behind. */
  const leaveParts = () => { const ta = taRef.current; if (!ta || open?.kind !== "part") return false; pick({ key: "", label: "The whole note", whole: true }); return true; };
  const live = useRef({ leaveParts, shown, rows, active, open, blocked, pick, look, adds });
  live.current = { leaveParts, shown, rows, active, open, blocked, pick, look, adds };

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    let composing = false, plainPaste = false;
    const close = () => { live.current.open = null; setOpen(null); };
    /** `typed`: the characters that came in, when they were typed. Only typing "/", "[" or "@" opens the menu; the rest follows it. */
    const follow = (typed: string | null | undefined) => {
      if (composing || live.current.blocked || ta.selectionStart !== ta.selectionEnd) return close();
      const now = live.current.look(ta.value, ta.selectionStart);
      const was = live.current.open;
      if (!now) return close();
      const fresh = !!typed && typed.endsWith({ add: "/", note: "[", who: "@", part: "#" }[now.kind]) && !now.query;
      if (!fresh && !(was && kin(was.kind, now.kind) && was.at === now.at)) return close();
      if (was && was.kind === now.kind && was.at === now.at && was.query === now.query) return;
      // The words can be scrolled away from the caret: the box goes back to it as a letter is typed, but only after this.
      if (fresh) reveal(ta);
      setIndex(0);
      live.current.open = now;
      setOpen(now);
    };
    const onInput = (e: Event) => {
      const { inputType, data, isComposing } = e as InputEvent;
      if (isComposing || inputType === "historyUndo" || inputType === "historyRedo") return close();
      follow(inputType === "insertText" ? data : null);
    };
    const onCompositionStart = () => { composing = true; close(); };
    const onCompositionEnd = (e: CompositionEvent) => { composing = false; follow(e.data); };
    /** The caret went somewhere else (a click, an arrow key): the menu belongs to the word it was typed at. */
    const onSelection = () => {
      const was = live.current.open;
      if (!was) return;
      const now = document.activeElement === ta && ta.selectionStart === ta.selectionEnd ? live.current.look(ta.value, ta.selectionStart) : null;
      if (!now || !kin(now.kind, was.kind) || now.at !== was.at) close();
    };
    const onKey = (e: KeyboardEvent) => {
      plainPaste = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "v";
      const { shown: up, rows: list, active: at } = live.current;
      if (!up || composing || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") setIndex((at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
      else if (e.key === "Enter" || e.key === "Tab") live.current.pick(list[at]);
      else if (e.key === "Escape") { if (!live.current.leaveParts()) close(); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onPaste = (e: ClipboardEvent) => {
      const keep = plainPaste;
      plainPaste = false;
      if (!live.current.adds || keep || e.defaultPrevented || composing || live.current.blocked || ta.readOnly || ta.disabled) return;
      const raw = e.clipboardData?.getData("text/plain");
      const made = raw ? pasteFor(ta.value, ta.selectionStart, ta.selectionEnd, raw) : null;
      if (!made) return;
      e.preventDefault();
      // Two steps, so the first Undo leaves what an ordinary paste would have put there.
      applyEdit(ta, made.plain);
      applyEdit(ta, made.rich);
      reveal(ta);
      setSaid(made.said);
    };
    ta.addEventListener("input", onInput);
    ta.addEventListener("compositionstart", onCompositionStart);
    ta.addEventListener("compositionend", onCompositionEnd);
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("paste", onPaste);
    ta.addEventListener("blur", close);
    document.addEventListener("selectionchange", onSelection);
    return () => {
      ta.removeEventListener("input", onInput);
      ta.removeEventListener("compositionstart", onCompositionStart);
      ta.removeEventListener("compositionend", onCompositionEnd);
      ta.removeEventListener("keydown", onKey);
      ta.removeEventListener("paste", onPaste);
      ta.removeEventListener("blur", close);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [taRef]);
  const wasNote = useRef(noteId);
  useEffect(() => {
    // A new note that has just been kept gets its id while the person types in it: the menu they have open is still theirs.
    const kept = wasNote.current === null && noteId !== null, ta = taRef.current, was = live.current.open;
    wasNote.current = noteId;
    if (kept && was && ta && !blocked && look(ta.value, ta.selectionStart)?.at === was.at) return;
    setOpen(null);
  }, [noteId, blocked, adds]);

  // The text box says which list it works and which row it is on, while the menu is up.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !shown) return;
    ta.setAttribute("aria-autocomplete", "list");
    ta.setAttribute("aria-controls", LIST);
    ta.setAttribute("aria-activedescendant", `${LIST}-${active}`);
    menu.current?.querySelector(`#${LIST}-${active}`)?.scrollIntoView?.({ block: "nearest" });
    return () => { for (const a of ["aria-autocomplete", "aria-controls", "aria-activedescendant"]) ta.removeAttribute(a); };
  }, [shown, active, rows, taRef]);
  useEffect(() => {
    // How the menu is worked is said once, as it opens; after that only how many rows a word leaves.
    if (!shown) { setSaid((s) => (s === counted.current ? "" : s)); return; }
    counted.current = `${rows.length} ${COUNTED[kind === "note" && named.length ? "add" : kind ?? "add"][rows.length === 1 ? 0 : 1]}.${open?.query ? "" : " Arrow keys to move, Enter to add, Escape to close."}`;
    setSaid(counted.current);
  }, [shown, rows, kind]);

  // Under the "/" it was typed at, or above it where there is no room below; it follows the text as that scrolls.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !shown || !open) { setPlace(null); return; }
    const put = () => {
      const at = caretBox(ta, open.at, open.at + (open.kind === "part" ? 2 + (open.title?.length ?? 0) : open.query.length + (open.kind === "note" ? 2 : 1)));
      const box = ta.getBoundingClientRect();
      if (at.bottom < box.top || at.top > box.bottom) { setOpen(null); return; }
      const height = rowsHeight(menu.current);
      const below = window.innerHeight - at.bottom - 4 - EDGE, above = at.top - 4 - EDGE;
      const up = height > below && above > below;
      const max = Math.max(80, up ? above : below);
      setPlace({
        left: Math.max(EDGE, Math.min(at.left, window.innerWidth - (menu.current?.offsetWidth || WIDTH[open.kind]) - EDGE)),
        top: up ? at.top - 4 - Math.min(height, max) : at.bottom + 4, up, max,
      });
    };
    put();
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { ta.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [shown, open, rows.length, taRef]);

  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {shown && open && (
        <Portal>
          <div ref={menu} class={`mini-menu insert-menu${place?.up ? " up" : ""}`} data-keys="" style={{ left: place?.left ?? 0, top: place?.top ?? 0, width: `calc(${WIDTH[open.kind]}px * var(--text-scale))`, maxHeight: place?.max, visibility: place ? undefined : "hidden" }}>
            <div class="mini-menu-rows" id={LIST} role="listbox" aria-label={named.length ? "Notes and records to link to" : LABEL[open.kind]}>
              {rows.map((row, i) => (
                // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the text box, which names the row it is on (aria-activedescendant)
                // biome-ignore lint/a11y/useKeyWithClickEvents: the text box's Enter picks the row it is on
                <div key={row.key} id={`${LIST}-${i}`} class="mi" role="option" aria-selected={i === active} data-add={row.choice?.id}
                  onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onMouseMove={(e) => point(e, i)} onClick={() => live.current.pick(row)}>
                  <span class="mi-ic" aria-hidden="true">{row.choice && /^box(-|$)/.test(row.choice.id) ? <KindMark look={row.choice.id.slice(4) || "note"} size={14} /> : row.who ? <Avatar name={row.label} size={16} /> : row.choice?.glyph ? <span class="insert-glyph">{row.choice.glyph}</span> : row.depth === undefined ? <Icon name={row.more ? "more" : row.record ? "grid" : row.choice?.icon ?? "note"} size={14} /> : null}</span>
                  <span class="t" title={row.choice || row.whole ? undefined : row.record ? `${row.label} in ${row.record.appName}` : row.label} style={row.depth ? { paddingInlineStart: `${row.depth * 12}px` } : undefined}>{row.label}</span>
                  {row.record && <span class="mi-sub">{row.record.appName}</span>}
                  {row.who?.me && <span class="mi-sub">You</span>}
                  {row.choice?.id === "date" ? <span class="mi-sub">{todayWords("short")}</span> : row.choice?.hint && <span class="mi-k" aria-hidden="true">{row.choice.hint}</span>}
                </div>
              ))}
            </div>
            {open.kind === "who" && rows.some((row) => !row.who?.me) && <p class="who-told">They are told once, when the note is saved.</p>}
          </div>
        </Portal>
      )}
    </>
  );
}

const NO_RECORDS: RecordCard[] = [], REST_MS = 150;
/** The records a word finds once it rests, null for no question. Those of the word before stay while the next ones come, so the menu keeps still. */
function useFound(records: RecordMentions | undefined, query: string | null): RecordCard[] {
  const [found, setFound] = useState<RecordCard[]>(NO_RECORDS);
  useEffect(() => {
    if (!records || query === null) { setFound(NO_RECORDS); return; }
    let live = true;
    const timer = setTimeout(() => { void records.find(query).then((r) => { if (live) setFound(r.length ? r : NO_RECORDS); }, () => {}); }, query ? REST_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [records, query]);
  return found;
}

/** The whole menu's height, rows that scroll out of it included. */
function rowsHeight(el: HTMLElement | null): number {
  const rows = el?.firstElementChild;
  return el && rows ? el.offsetHeight - rows.clientHeight + rows.scrollHeight : 0;
}

/** After a longer insert, bring the caret's line back into the box when it went below or above it. */
export function reveal(ta: HTMLTextAreaElement): void {
  const at = caretBox(ta, ta.selectionStart), box = ta.getBoundingClientRect();
  if (at.bottom > box.bottom) ta.scrollTop += at.bottom - box.bottom + box.height / 4;
  else if (at.top < box.top) ta.scrollTop -= box.top - at.top + box.height / 4;
}
