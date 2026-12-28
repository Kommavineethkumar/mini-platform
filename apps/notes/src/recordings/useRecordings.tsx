// Voice recordings in the open note: make one where the caret is, and what its card may do. A recording goes into the note as a
// drawing does (pictures/useNotePictures.tsx keeps its place while the text changes). When another note is opened meanwhile, it
// ends there and goes to the end of the note it was made for.
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api";
import { titleOf } from "../core";
import { files } from "../pictures/host";
import type { Ref } from "../ui/types";
import { micWords, record, type Clip, type Take } from "./mic";
import { LONGEST_MS, SHORTEST_MS, SILENT, barsOf, newName, nameOf, recordingLink, recordingsOf, renamed, withWords, wordsUnder, type NoteRecording } from "./model";
import { hush, keepHeard, seedRecording } from "./player";
import { RecordingCard, type RecordingActs } from "./RecordingCard";
import { Recorder } from "../later";
import type { Making } from "./Recorder";
import { NoModel, wordsProblem, writtenOut } from "./words";

export interface RecordingsOptions {
  noteId: string | null; visit: number; draft: string; text: string; fixed: boolean; shared: boolean; writing: boolean;
  taRef: Ref<HTMLTextAreaElement | null>; flush: () => Promise<boolean>; announce: (text: string) => void;
  mark: () => string; hold: (pos: number) => number;
  put: (link: string, spot: number, visit: number, said: string) => void;
  retext: (next: string) => void;
}
export interface Recordings {
  /** Begin to record. Absent where the note cannot be changed. */
  start: (() => void) | undefined;
  /** Over the text, while one is made. */
  bar: ComponentChildren;
  /** Under the text while it is written. */
  strip: ComponentChildren;
  /** In the text. The same function until what a card may do changes. */
  card: (r: NoteRecording) => ComponentChildren;
}
type Writing = ReturnType<RecordingActs["writing"]>;
const here = (): string | undefined => mini.context?.workspace;

/** Keep the sound through Files. Answers its path. */
async function keepClip(clip: Clip, name: string): Promise<string> {
  const type = (clip.mime.split(";")[0] ?? "").trim().toLowerCase();
  const out = await files("files.recording.keep.v1", { name, mediaType: type, data: clip.audio }) as { path?: unknown } | null;
  if (typeof out?.path !== "string") throw new Error("Files answered something Notes cannot read.");
  seedRecording(out.path, clip.audio, type);
  return out.path;
}
function keepWords(e: unknown): { title: string; words: string } {
  const { code, message = "", detail } = (e ?? {}) as { code?: string; message?: string; detail?: { reason?: string } }, title = "The recording was not kept";
  if (code === "not_found" && /installed app/i.test(message)) return { title, words: "Recordings are kept by the Files app, which is not installed or is switched off here. Add it in the Library, then try again." };
  if (detail?.reason === "no_workspace_folder") return { title, words: "This workspace has no folder on this computer to keep recordings in. Choose one in Settings › Accounts › Workspaces, then try again." };
  if (code === "denied_by_rule") return { title, words: "One of your rules blocks this. You can change it in Settings, under Trust." };
  if (code === "request_denied" || code === "request_expired" || code === "timeout") return { title, words: "It needs your OK. Try again, and allow it when Mini asks." };
  return { title, words: message.replace(/^(Error|worker_error):\s*/i, "").trim() || "Try again." };
}

export function useRecordings(o: RecordingsOptions): Recordings {
  const { visit, fixed, text } = o;
  const live = useRef(o); live.current = o;
  /** The note of each opening, for one that was new and has been saved since. */
  const notes = useRef(new Map<number, string>());
  if (o.noteId) notes.current.set(visit, o.noteId);
  const [making, paint] = useState<Making | null>(null), making_ = useRef<Making | null>(null);
  const [writing, setWriting] = useState<ReadonlyMap<string, Writing>>(new Map());
  const alive = useRef(true), take = useRef<Take | null>(null), levels = useRef<number[]>([]), turn = useRef(0);
  /** Sound that could not be kept: Try again keeps it, and does not record anew. */
  const unkept = useRef<{ clip: Clip; keep: () => Promise<void> } | null>(null);
  const setMaking = (m: Making | null) => { making_.current = m; if (alive.current) paint(m); };

  const begin = async () => {
    const at = live.current, state = making_.current?.state;
    if (at.fixed || state === "asking" || state === "on" || state === "keeping") return;
    const mine = ++turn.current, ta = at.taRef.current, pos = ta?.selectionEnd ?? at.draft.length;
    hush();
    unkept.current = null; levels.current = [];
    setMaking({ state: "asking" });
    let open: Take;
    try { open = await record({ maxMs: LONGEST_MS, onLevel: (v) => { levels.current.push(v); } }); } catch (e) { if (mine === turn.current) setMaking({ state: "failed", ...micWords(e) }); return; }
    // It was called off, or another note was opened, while the system asked.
    if (mine !== turn.current || !alive.current || live.current.visit !== at.visit) { open.cancel(); if (mine === turn.current) setMaking(null); return; }
    take.current = open;
    const spot = at.hold(Math.min(pos, live.current.draft.length)), workspace = here(), made = new Date();
    setMaking({ state: "on", since: Date.now() });
    let clip: Clip;
    try { clip = await open.clip; } catch (e) { take.current = null; if (mine === turn.current) setMaking((e as { name?: string })?.name === "cancelled" ? null : { state: "failed", ...micWords(e) }); return; }
    take.current = null;
    if (clip.ms < SHORTEST_MS) { if (mine === turn.current) setMaking({ state: "failed", title: "That was too short", words: "Press Try again, speak, and then press Stop." }); return; }
    const bars = barsOf(levels.current);
    const keep = async () => {
      if (mine === turn.current) setMaking({ state: "keeping" });
      const name = newName(made);
      try {
        if (here() !== workspace) throw new Error("The workspace changed, so the recording could not be kept in it. Go back to it, then try again.");
        const path = await keepClip(clip, at.shared ? `${name} ${at.mark()}` : name);
        void keepHeard(path, { ms: clip.ms, bars });
        unkept.current = null;
        if (mine === turn.current) setMaking(null);
        const now = live.current, link = recordingLink(name, path);
        const said = clip.peak < SILENT ? "Recording added, but nothing was heard in it." : clip.why === "hidden" ? "Recording added. It stopped because Mini went to the background." : clip.why === "max" ? "Recording added. It reached the longest there is." : "Recording added.";
        if (alive.current && now.visit === at.visit) {
          now.put(link, spot, at.visit, said);
          if (clip.why !== "stop" || clip.peak < SILENT) mini.ui.toast(said);
        } else await atTheEnd(notes.current.get(at.visit) ?? null, link, workspace);
      } catch (e) {
        unkept.current = { clip, keep };
        const why = keepWords(e);
        if (mine === turn.current && alive.current) setMaking({ state: "failed", ...why }); else mini.ui.toastError(`${why.title}. ${why.words}`);
      }
    };
    await keep();
  };
  const drop = () => { turn.current++; const t = take.current; take.current = null; t?.cancel(); setMaking(null); live.current.taRef.current?.focus({ preventScroll: true }); };
  const again = () => { const had = unkept.current; if (had) void had.keep(); else void begin(); };

  // Another note, or Notes going away: what was said so far is kept, and playing ends.
  useEffect(() => () => { take.current?.stop(); hush(); if (making_.current?.state === "failed") setMaking(null); }, [visit]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const all = useMemo(() => recordingsOf(text), [text]);
  const mark = (path: string, now: Writing) => { if (alive.current) setWriting((was) => { const next = new Map(was); if (now) next.set(path, now); else next.delete(path); return next; }); };
  const write = async (r: NoteRecording) => {
    const at = live.current.visit;
    mark(r.path, { share: 0 });
    try {
      const words = await writtenOut(r.path, (share) => mark(r.path, { share }));
      if (!words) { mark(r.path, { problem: "No words were heard in it." }); return; }
      if (!alive.current || live.current.visit !== at || live.current.fixed) { mini.ui.toast(`The words of “${nameOf(r)}” are ready. Open its note and choose “Write out what was said” again.`); mark(r.path, null); return; }
      const next = withWords(live.current.taRef.current?.value ?? live.current.draft, r.path, words);
      if (next === null) { mark(r.path, { problem: "The recording is not on a line of its own in the note any more, so its words have no place." }); return; }
      live.current.retext(next);
      mark(r.path, null);
      live.current.announce("The words are under the recording.");
    } catch (e) { mark(r.path, e instanceof NoModel ? { problem: "To write out what was said without sending it anywhere, this computer needs a speech model. You can get one in Voice.", model: true } : { problem: wordsProblem(e) }); }
  };
  const run = useRef({ write, rename: (_r: NoteRecording, _to: string) => {} });
  run.current = { write, rename: (r, to) => { const next = renamed(live.current.taRef.current?.value ?? live.current.draft, r.path, to); if (next !== null) live.current.retext(next); } };
  const worded = useMemo(() => new Set(all.filter((r) => wordsUnder(text, r.path) !== null).map((r) => r.path)), [all, text]);
  const acts = useMemo((): RecordingActs => ({
    ...(fixed ? {} : { rename: (r: NoteRecording, to: string) => run.current.rename(r, to), write: (r: NoteRecording) => void run.current.write(r) }),
    writing: (path) => writing.get(path) ?? null, hasWords: (path) => worded.has(path), dismiss: (path) => mark(path, null),
  }), [fixed, writing, worded]);
  const card = useCallback((r: NoteRecording) => <RecordingCard key={r.path} recording={r} acts={acts} />, [acts]);

  return {
    start: fixed ? undefined : () => void begin(),
    bar: making && <Recorder making={making} levels={levels} onStop={() => { setMaking({ state: "keeping" }); take.current?.stop(); }} onDrop={drop} onAgain={again} onClose={() => { unkept.current = null; setMaking(null); live.current.taRef.current?.focus({ preventScroll: true }); }} />,
    strip: o.writing && all.length > 0 && (
      <section class="note-recs" aria-label="Recordings in this note" data-mini-region="editor/recordings" data-mini-region-label="Recordings">
        {all.map((r) => <RecordingCard key={r.path} recording={r} acts={acts} small />)}
        {o.shared && <p class="note-recs-shared">Kept on this computer. Others see the name, and can't play it.</p>}
      </section>
    ),
    card,
  };
}

/** The note it was made for is not open any more: its line goes at the end there. */
async function atTheEnd(noteId: string | null, link: string, workspace: string | undefined): Promise<void> {
  if (noteId) for (let i = 0; i < 3; i++) {
    try {
      const n = await api.get(noteId, workspace);
      await api.update(noteId, { text: `${n.text.trimEnd()}\n\n${link}\n` }, workspace, n.updatedAt);
      mini.ui.toast(`Your recording is at the end of “${titleOf(n.text)}”.`);
      return;
    } catch { /* changed at the same moment, or gone */ await new Promise((r) => setTimeout(r, 500)); }
  }
  mini.ui.toast("Your recording is in the Recordings folder. The note was closed before it could be added.");
}
