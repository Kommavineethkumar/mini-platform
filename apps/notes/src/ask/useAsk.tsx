// "Ask your notes" (labs, setting `labsAsk`): the way in from the search box, finding the lines, asking the person's model, and
// opening a source at its line. With the switch off it draws nothing and reads nothing.
//
// The page takes the editor's place only while no note is open, as To-dos does. The answer is kept in this view while Notes is
// open, so a source can be read and come back from; nothing of it is stored, and it goes with its workspace.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Kbd, Spinner, formatShortcut } from "@mini/kit";
import { api } from "../api";
import type { NotesRoom } from "../collab";
import { LISTED, type NoteView } from "../core";
import { boxText } from "../find/matches";
import { useLabSwitch } from "../labSwitch";
import { showSpot } from "../placeView";
import { dayOf } from "../todos/model";
import type { Announce, NotesRefs, Ref, Sel } from "../ui/types";
import { AskPage } from "./AskPage";
import { ANSWER_TOKENS, WORDS_TOKENS, answerNote, answerPrompt, howMany, named, plural, readAnswer, readWords, titleLine, wordsPrompt, type Answer, type Sent } from "./answer";
import { cleanQuestion, findLines, isThin, placeOf, rareWords, readNote, type Doc, type Found, type NoteIn, type Passage } from "./model";
import { complete } from "./complete";
import { modelTrouble } from "./trouble";
import "./ask.css";

export const ASK_LAB = "labsAsk";
const SENDS = "Sends your question, and the lines of your notes that may answer it, to the model you chose in Settings › Models";
/** The most the list action gives at once; in a larger library, notes with a word of the question are looked up too. */
const MOST = 500;
/** How long a step of the search may take before the page gets its turn. */
const STEP_MS = 8;

/** One question and how far it has come. */
export interface Asked {
  q: string;
  phase: "looking" | "words" | "asking" | "answered" | "lines";
  /** The lines that may answer it, best first. */
  lines: Passage[];
  /** What the model was given, and whether it was. */
  sent: Sent[]; wasSent: boolean;
  /** Other words that were looked for too. */
  also: string[];
  answer: Answer | null;
  /** Why there are only lines, in words. */
  why: string;
}

export interface Ask {
  /** The page is in the editor's place. */
  shown: boolean;
  /** For the notes list: the offer while a question is typed, else the way back to the last answer. */
  row: ComponentChildren;
  page: ComponentChildren;
  /** For the search box: what it says while it is empty, its keys, and the way in that stands where a search found nothing. */
  search?: { placeholder: string; onKeyDown: (e: KeyboardEvent) => void; offer: ComponentChildren };
  /** The line a source was opened at, marked in the note (find/FoundMarks.tsx) until the note changes. */
  mark?: { id: string; query: string; times: number; line: Passage };
  unmark: () => void;
  /** Another page takes the editor's place. */
  hide: () => void;
  /** Put a question in the box without asking it: any app can hand Notes view params. */
  fill: (question: unknown) => void;
}

/** Work through a slow generator a little at a time; null when it is not wanted any more. */
async function inSteps<T>(work: Generator<void, T>, live: () => boolean): Promise<T | null> {
  let last = performance.now();
  for (;;) {
    if (!live()) return null;
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - last > STEP_MS) { await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }
  }
}

export function useAsk(
  { selRef, draftRef, taRef, previewRef, notesRef, workspace, store }: NotesRefs,
  { sel, notes, query, setQuery, found, blocked, compact, readOnly, roomRef, openNote, leaveNote, startFrom, setError, announce, focusSearch }: {
    sel: Sel; notes: NoteView[] | null; query: string; setQuery: (query: string) => void;
    /** What the search has for `query`: "nothing" in every note (no filter is in the way), or it is still looking. */
    found: "nothing" | "looking" | "some";
    /** Trash or another app's source is in view. */
    blocked: boolean; compact: boolean; readOnly: boolean;
    roomRef: Ref<NotesRoom | null>;
    openNote: (id: string, byId?: boolean) => Promise<boolean>;
    /** Save and close the open note; false when it could not be saved and stays open. */
    leaveNote: () => Promise<boolean>;
    /** A new note that holds this text, opened. */
    startFrom: (text: string) => Promise<boolean>;
    setError: (e: string | null) => void; announce: Announce; focusSearch: () => void;
  },
): Ask {
  const on = useLabSwitch(ASK_LAB);
  /** Open, with the note last opened from the page (Back from it returns here) and the source that was pressed. */
  const [open, setOpen] = useState<{ from?: string; at?: string } | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [mark, setMark] = useState<Ask["mark"]>(undefined);
  const request = useRef<AbortController | null>(null);
  /** What was read of each note, kept so that a second question only reads the notes that changed. */
  const docs = useRef(new Map<string, Doc>());
  const shown = on && !!open && sel.kind === "none" && !blocked;
  const selId = sel.kind === "note" ? sel.id : null;
  useEffect(() => {
    if (open && (!on || blocked || (sel.kind !== "none" && selId !== open.from))) setOpen(null);
  }, [open, on, blocked, sel.kind, selId]);

  const whereNow = () => (roomRef.current ? `room:${roomRef.current.scope.key}:${roomRef.current.name}` : `ws:${workspace.current}`);
  const where = whereNow();
  const forget = () => { request.current?.abort(); request.current = null; setAsked(null); setTyped(""); setNotice(null); setMark(undefined); };
  // An answer belongs to the notes it was made from: another workspace or space, or the switch turned off, takes it away.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    docs.current.clear(); setOpen(null); forget();
  }, [where, on]);
  useEffect(() => () => { request.current?.abort(); }, []);

  /** Every note there is to look through, Trash left out. */
  const library = async (q: string): Promise<NoteIn[]> => {
    const listed = notesRef.current ?? await store.current.list();
    if (roomRef.current || listed.length < LISTED) return listed;
    const all = new Map<string, NoteIn>(listed.map((n) => [n.id, n]));
    const more = (list: readonly NoteIn[]) => { for (const n of list) if (!all.has(n.id)) all.set(n.id, n); };
    // What was listed is still looked through when more cannot be read.
    try {
      const older = await api.list(undefined, MOST);
      more(older);
      if (older.length >= MOST) for (const found of await Promise.all(rareWords(q).map((w) => api.search(w)))) more(found);
    } catch { /* the listed ones */ }
    return [...all.values()];
  };

  const ask = async (question: string) => {
    const q = cleanQuestion(question);
    if (!q || !on) return;
    if (selRef.current.kind !== "none" && !await leaveNote()) return;
    request.current?.abort();
    const abort = new AbortController(), at = whereNow(), today = dayOf(new Date());
    request.current = abort;
    const live = () => request.current === abort && !abort.signal.aborted && whereNow() === at && workspace.current === mini.context?.workspace;
    let now: Asked = { q, phase: "looking", lines: [], sent: [], wasSent: false, also: [], answer: null, why: "" };
    const put = (next: Partial<Asked>) => { now = { ...now, ...next }; if (live()) setAsked(now); };
    setQuery(""); setTyped(q); setNotice(null); setMark(undefined); setOpen({}); put({});
    announce("Looking through your notes.");
    const model = (prompt: string, maxTokens: number) => complete(prompt, maxTokens, abort.signal);
    const only = (why: string) => { put({ phase: "lines", why }); if (live()) announce(why); };
    try {
      const all = await library(q);
      const read: { doc: Doc }[] = [], kept = new Map<string, Doc>();
      for (const n of all) {
        const had = docs.current.get(n.id), doc = had?.text === n.text ? had : await inSteps(readNote(n), live);
        if (!doc) return;
        kept.set(n.id, doc); read.push({ doc });
      }
      docs.current = kept;
      const look = async (also: string[]): Promise<Found | null> => inSteps(findLines(read, q, also, today), live);
      let found = await look([]);
      if (!found) return;
      put({ lines: found.lines });
      if (isThin(found)) {
        // Little was found: the model is asked for other words, from the question alone, and they are looked for too.
        put({ phase: "words" });
        const also = readWords((await model(wordsPrompt(q), WORDS_TOKENS)).text, q);
        if (!live()) return;
        const again = also.length ? await look(also) : found;
        if (!again) return;
        found = again;
        put({ lines: found.lines, also });
      }
      if (!found.sent.length) {
        put({ phase: "answered", answer: { found: "no", parts: [], missing: "", left: 0 } });
        if (live()) announce("Your notes don't say.");
        return;
      }
      const sent = named(found.sent);
      put({ phase: "asking", sent });
      announce(`Reading ${howMany(sent)}.`);
      const reply = await model(answerPrompt(q, sent, today), ANSWER_TOKENS);
      if (!live()) return;
      put({ wasSent: true });
      const answer = readAnswer(reply.text, sent, q, today);
      if (!answer) { only(reply.cut ? "Your model's answer was cut off before it was finished." : "Your model's answer could not be read."); return; }
      if (!answer.parts.length && answer.left) { only("Your model answered, but no line in your notes backs what it said, so it is not shown."); return; }
      put({ phase: "answered", answer });
      announce(answer.parts.length && answer.found !== "no" ? `Answer ready: ${plural(answer.parts.length, "sentence")}, each with its line.` : "Your notes don't say.");
    } catch (e) {
      if (!live()) return;
      const t = modelTrouble(e);
      // The lines went out when the model was reached and failed after that.
      put({ wasSent: t.sent && now.phase === "asking" });
      only(t.why);
    } finally { if (request.current === abort) request.current = null; }
  };
  const stop = () => {
    request.current?.abort(); request.current = null;
    setAsked((a) => a && { ...a, phase: "lines", why: "Stopped.", wasSent: a.phase === "asking" });
    announce("Stopped.");
  };

  const times = useRef(0);
  const openLine = async (l: Passage, at: string) => {
    setNotice(null);
    setOpen({ from: l.noteId, at });
    if (!await openNote(l.noteId, true)) {
      // Said here, where the person is looking, and not in the list as well.
      if (selRef.current.kind === "none") { setError(null); setNotice(`“${l.note}” could not be opened. It may be in Trash or gone.`); }
      return;
    }
    setTimeout(() => {
      const s = selRef.current;
      if (s.kind !== "note" || s.id !== l.noteId) return;
      const text = boxText(draftRef.current), from = placeOf(text, l);
      if (from < 0) { void mini.ui.toast("That line has changed since you asked, so the note is open at its start."); return; }
      // The words are marked, not the dash or the box before them.
      const lead = /^(?:(?:>|#{1,6}|[-*+]|\d+[.)])\s+)*(?:\[[ xX]\]\s+)?/.exec(l.raw)?.[0].length ?? 0;
      setMark({ id: l.noteId, query: "", times: --times.current, line: { ...l, raw: l.raw.slice(lead), from: from + lead } });
      const to = from + l.raw.length;
      showSpot(text, to, to, taRef.current, previewRef.current);
    }, 0);
  };

  /** What became of the lines since: a line that reads differently now, or a note that is gone. */
  const since = useMemo(() => {
    const by = new Map(notes?.map((n) => [n.id, n]));
    const known = new Map<string, "changed" | "gone" | null>();
    return (l: Passage): "changed" | "gone" | null => {
      if (!notes) return null;
      let s = known.get(l.key);
      if (s === undefined) {
        const n = by.get(l.noteId);
        // One older than the listed notes cannot be told from here.
        s = n ? (placeOf(n.text, l) < 0 ? "changed" : null) : roomRef.current || notes.length < LISTED ? "gone" : null;
        known.set(l.key, s);
      }
      return s;
    };
  }, [notes]);

  // Enter asks where the search has nothing. Pressed before the search has answered, it waits for that answer, for these words alone.
  const early = useRef<string | null>(null);
  useEffect(() => {
    if (early.current === null || (early.current === query && found === "looking")) return;
    const go = on && early.current === query && found === "nothing";
    early.current = null;
    if (go) void ask(query);
  }, [query, found, on]);
  // The offer is drawn once: over the list, or in the place of its rows while these words, or more of them, find nothing.
  const none = useRef("");
  if (found === "nothing") none.current = query;
  else if (found === "some" || !query.startsWith(none.current)) none.current = "";

  const hide = () => setOpen(null);
  const fill = (v: unknown) => {
    const q = typeof v === "string" ? cleanQuestion(v) : "";
    if (!on || !q) return;
    void (async () => { if (selRef.current.kind !== "none" && !await leaveNote()) return; setTyped(q); setNotice(null); setOpen({}); })();
  };
  const unmark = () => setMark(undefined);
  if (!on) return { shown: false, row: null, page: null, unmark, hide, fill };

  const wanted = cleanQuestion(query), busy = !!asked && asked.phase !== "answered" && asked.phase !== "lines";
  const back = async () => { if (selRef.current.kind !== "none" && !await leaveNote()) return; setOpen((o) => ({ ...(o?.at ? { at: o.at } : {}) })); };
  const day = () => new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const keep = readOnly ? undefined : async (text: string, said: string) => { const ok = await startFrom(text); if (ok) void mini.ui.toast(said); return ok; };
  return {
    shown, hide, fill, unmark,
    ...(mark ? { mark } : {}),
    search: {
      placeholder: "Search or ask",
      onKeyDown: (e) => {
        if (e.key !== "Enter" || e.isComposing || e.repeat || !wanted) return;
        // Enter alone counts in the box itself: the button in it that clears the search is pressed with it too.
        const alone = !e.shiftKey && !e.altKey && (e.target as Element).tagName === "INPUT";
        if (e.metaKey || e.ctrlKey || (alone && found === "nothing")) { e.preventDefault(); void ask(query); }
        else if (alone && found === "looking") early.current = query;
      },
      offer: found === "nothing" && wanted && (
        <>
          <Button size="sm" kind="primary" icon="chat" describedBy="ask-sends" shortcut="Enter" onClick={() => void ask(query)}>Ask your notes</Button>
          <p id="ask-sends" class="ask-sends">{SENDS}.</p>
        </>
      ),
    },
    row: wanted ? !none.current && (
      <div class="ask-way" data-mini-region="note-list/ask" data-mini-region-label="Ask your notes">
        <button type="button" class="rail-row" title={SENDS} onClick={() => void ask(query)}>
          <Icon name="chat" size={14} />{/* Beside a note the list is too narrow for the question as well, and it is in the box just above. */}
          <span class="rail-label">Ask your notes{compact ? `: “${wanted}”` : <span class="sr-only">: “{wanted}”</span>}</span><Kbd silent>{formatShortcut("Mod+Enter")}</Kbd>
        </button>
      </div>
    ) : asked && (
      <div class="ask-way" data-mini-region="note-list/ask" data-mini-region-label="Ask your notes">
        <button type="button" class="rail-row" aria-pressed={shown} title={asked.q} onClick={() => { if (shown) hide(); else void back(); }}>
          <Icon name="chat" size={14} /><span class="rail-label"><span class="sr-only">Your question: </span>{asked.q}</span>{busy && <Spinner label="Working" />}
        </button>
      </div>
    ),
    page: shown && (
      <AskPage key={where} asked={asked} typed={typed} setTyped={setTyped} compact={compact} busy={busy} notice={notice} landing={open?.at} since={since}
        ask={(q) => void ask(q)} stop={stop} openLine={(l, at) => void openLine(l, at)} onBack={() => { hide(); setTimeout(focusSearch, 0); }}
        onClose={() => { hide(); forget(); setTimeout(focusSearch, 0); }}
        save={keep && asked?.answer ? () => keep(answerNote(asked.q, asked.answer as Answer, notes ?? [], day()), "Saved as a new note") : undefined}
        write={keep && asked ? () => keep(`${titleLine(asked.q)}\n\n`, "New note started") : undefined} />
    ),
  };
}
