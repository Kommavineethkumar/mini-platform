// "Pictures in notes" (labs, `labsPictures`): what the editor needs of it. A picture pasted or dropped into the note is kept by
// Files, then its line is written where it was put, as typing does (insert/textEdit.ts), so saving, History and Undo see nothing
// unusual. Off, it listens to nothing and draws nothing but the drawings made in Notes (draw/), which are there for everybody.
import { mini } from "@mini/sdk";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { titleOf } from "../core";
import { reveal } from "../insert/QuickInsert";
import { applyEdit, applyEditInPlace } from "../insert/textEdit";
import type { PictureDraw } from "../markdown";
import { caretTop, lineStart } from "../placeView";
import type { Mode, Ref } from "../ui/types";
import { PictureProblem, keepPicture } from "./host";
import { useDrawings } from "./draw/useDrawings";
import { dropPlace, follow, isDrawing, newPictureName, pastedPictures, pictureLink, picturePath, picturesOf, placePictures, shownRow, type NotePicture } from "./model";
import { LargePicture } from "../later";
import { PictureBlock, PictureInLine, PictureStrip, type OpenPicture, type PictureJob } from "./PictureViews";
import { seedPicture } from "./shown";
import { recordingPath, recordingRow } from "../recordings/model";
import { RecordingInLine } from "../recordings/RecordingCard";
import { useRecordings } from "../recordings/useRecordings";

/** A picture is usually kept sooner than this: only a longer wait is shown. */
const SLOW_MS = 300;

interface Job {
  id: number; files: File[];
  /** Which opening of a note it was put into, and where in it, kept beside the same words as the text changes. */
  visit: number; at: number;
  state: "keeping" | "slow" | "failed" | "kept";
  words: string; retry: boolean;
  /** Said once it is in the note, when that is not "Picture added." */
  said?: string;
  /** The lines of the pictures that are kept already. */
  links: string[];
}

export interface NotePictures {
  /** For `Markdown`. While the switch is off it shows drawings alone. */
  draw: PictureDraw;
  /** Over the text, while a file is dragged there. */
  drop: ComponentChildren;
  /** Under the text. */
  strip: ComponentChildren;
  /** The large view. */
  large: ComponentChildren;
  /** Begin a drawing at the caret. Absent where the note cannot be changed. */
  startDrawing: (() => void) | undefined;
  /** Record the voice at the caret (recordings/). Absent where the note cannot be changed. */
  startRecording: (() => void) | undefined;
  /** Over the text, while a recording is made. */
  recording: ComponentChildren;
}

export interface NotePicturesOptions {
  on: boolean;
  editor: RefObject<HTMLElement>;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  composition: Ref<HTMLTextAreaElement | null>;
  /** The note's text now, and the text the preview shows. */
  draft: string; text: string;
  /** Changes when another note is opened, and not when a new one is saved for the first time. */
  visit: number;
  mode: Mode;
  /** The text is there, and it is not the person's to change now (view only, being deleted, two versions to choose from). */
  fixed: boolean;
  /** Others read this note on their own computers. */
  shared: boolean;
  /** The note, once it was saved. */
  noteId: string | null;
  flush: () => Promise<boolean>;
  onInput: (text: string) => void;
  announce: (text: string) => void;
}

const mark = (): string => Math.random().toString(36).slice(2, 6).padEnd(4, "0");
const many = (n: number, one: string, more: string): string => (n === 1 ? one : more);

export function useNotePictures(o: NotePicturesOptions): NotePictures {
  const { on, editor, taRef, draft, text, visit, mode, fixed, shared } = o;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [over, setOver] = useState(false);
  const [large, setLarge] = useState<NotePicture | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const ids = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const live = useRef(o);
  live.current = o;

  // Where each picture on its way goes, kept beside the same words while the text changes under it.
  const spots = useRef(new Map<number, number>());
  const seen = useRef({ text: draft, visit });
  const keepUp = (now: string) => {
    for (const [id, pos] of spots.current) spots.current.set(id, follow(pos, seen.current.text, now));
    seen.current.text = now;
  };
  useLayoutEffect(() => {
    if (seen.current.visit !== visit) { seen.current = { text: draft, visit }; spots.current.clear(); return; }
    if (seen.current.text !== draft) keepUp(draft);
  }, [draft, visit]);

  const change = (id: number, to: Partial<Job> | null) => { if (alive.current) setJobs((all) => (to ? all.map((j) => (j.id === id ? { ...j, ...to } : j)) : all.filter((j) => j.id !== id))); };

  /** Write the pictures' lines at `pos`, the way typing would, and leave the person where they were if they had moved on. */
  const write = (links: string[], pos: number) => {
    const ta = taRef.current;
    if (!ta) { const was = live.current.draft, e = placePictures(was, Math.min(pos, was.length), links); live.current.onInput(was.slice(0, e.from) + e.insert + was.slice(e.to)); return; }
    const e = placePictures(ta.value, Math.min(pos, ta.value.length), links);
    const { selectionStart: a, selectionEnd: b, scrollTop } = ta, back = document.activeElement as HTMLElement | null;
    const stayed = a === b && a === pos && (back === ta || back === document.body);
    const moved = (p: number) => (p >= e.to ? p + e.insert.length - (e.to - e.from) : Math.min(p, e.from));
    if (document.hasFocus()) applyEdit(ta, stayed ? e : { ...e, selFrom: moved(a), selTo: moved(b) });
    else {
      // The person is in another pane: the keyboard is not taken from them, at the cost of the text box's own Undo.
      ta.value = ta.value.slice(0, e.from) + e.insert + ta.value.slice(e.to);
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
      ta.setSelectionRange(stayed ? e.selFrom : moved(a), stayed ? e.selTo : moved(b));
    }
    if (stayed) reveal(ta);
    else { ta.scrollTop = scrollTop; if (back?.isConnected && back !== ta && back !== document.body) back.focus({ preventScroll: true }); }
  };

  /** All of a job's pictures are kept: put them in the note, or offer to when it is not this note's turn. */
  const settle = (job: Job) => {
    if (!alive.current) return;
    const { visit: now, fixed: shut, composition, announce } = live.current;
    // Mid-word in another script, the text box is not to be touched.
    if (job.visit === now && !shut && composition.current) { setTimeout(() => settle(job), 200); return; }
    if (job.visit !== now || shut) {
      const names = recordingRow(job.links[0] ?? "") ? "The recording is in your Recordings folder" : `${job.links.length === 1 ? "The picture is" : "The pictures are"} in your Pictures folder`;
      const kept: Job = { ...job, state: "kept", words: `${names}, but ${shut && job.visit === now ? "this note could not be changed" : "the note was closed"} before it was added.` };
      setJobs((all) => (all.some((j) => j.id === job.id) ? all.map((j) => (j.id === job.id ? kept : j)) : [...all, kept]));
      return;
    }
    if (taRef.current) keepUp(taRef.current.value);
    write(job.links, spots.current.get(job.id) ?? job.at);
    spots.current.delete(job.id);
    change(job.id, null);
    announce(job.said ?? many(job.links.length, "Picture added.", `${job.links.length} pictures added.`));
  };

  const run = async (job: Job) => {
    const slow = setTimeout(() => change(job.id, { state: "slow" }), SLOW_MS);
    const workspace = mini.context?.workspace ?? "", title = titleOf(live.current.draft);
    const links: string[] = [], left: File[] = [];
    let why: PictureProblem | null = null;
    // One after the other, so that two of one name do not meet, and the order they came in is the order they stand in.
    for (const file of job.files) {
      try {
        if ((mini.context?.workspace ?? "") !== workspace) throw new PictureProblem("The workspace changed. Add it again.", false);
        const name = newPictureName(file.name, title);
        const { path, blob } = await keepPicture(file, shared ? newPictureName(file.name, title, mark()) : name);
        await seedPicture(workspace, path, blob);
        links.push(pictureLink(name, path));
      } catch (e) {
        why ??= e instanceof PictureProblem ? e : new PictureProblem("Something went wrong. Try again.");
        left.push(file);
      }
    }
    clearTimeout(slow);
    // Those that are kept go in; those that are not stay in the row under the text, with the reason.
    if (left.length && why && alive.current) {
      const id = links.length ? ++ids.current : job.id, total = job.files.length;
      const failed: Job = { ...job, id, files: left, state: "failed", retry: why.retry, words: `${links.length ? `${left.length} of ${total} pictures were not added.` : many(total, "The picture was not added.", "The pictures were not added.")} ${why.message}` };
      spots.current.set(id, spots.current.get(job.id) ?? job.at);
      setJobs((all) => (links.length ? [...all, failed] : all.map((j) => (j.id === id ? failed : j))));
    }
    if (links.length) settle({ ...job, links });
  };

  const start = (job: Job) => {
    spots.current.set(job.id, job.at);
    // A new try is an answer to the last failure.
    setJobs((all) => [...all.filter((j) => j.state !== "failed"), job]);
    void run(job);
  };
  const add = (files: File[], pos: number) => start({ id: ++ids.current, files, visit: live.current.visit, at: pos, state: "keeping", words: "", retry: true, links: [] });
  /** The same pictures again: where they were put, or at the end when another note is open now. */
  const again = (job: Job) => add(job.files, job.visit === visit ? spots.current.get(job.id) ?? draft.length : draft.length);
  const refuse = () => setJobs((all) => [...all.filter((j) => j.state !== "failed"), { id: ++ids.current, files: [], visit, at: 0, state: "failed", retry: false, links: [], words: "Only pictures can be dropped into a note." }]);

  const put = useRef({ add, refuse });
  put.current = { add, refuse };
  useEffect(() => {
    const root = editor.current;
    if (!on || !root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ours = (t: EventTarget | null) => { const { previewRef } = live.current; return t instanceof Node && !!(taRef.current?.contains(t) || previewRef.current?.contains(t)); };
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !ours(e.target) || live.current.fixed) return;
      const pictures = pastedPictures([...(e.clipboardData?.files ?? [])], e.clipboardData?.getData("text/plain") ?? "");
      if (!pictures.length) return;
      e.preventDefault();
      put.current.add(pictures, taRef.current?.contains(e.target as Node) ? taRef.current.selectionEnd : (taRef.current?.value ?? live.current.draft).length);
    };
    const holdsFiles = (e: DragEvent) => !live.current.fixed && ours(e.target) && !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const onOver = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setOver(true);
      // A drag that leaves the window says nothing: it is over when it stops moving over the text.
      clearTimeout(timer);
      timer = setTimeout(() => setOver(false), 400);
    };
    const onDrop = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      clearTimeout(timer);
      setOver(false);
      const pictures = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/") || /\.(heic|heif|avif)$/i.test(f.name));
      if (!pictures.length) { put.current.refuse(); return; }
      const { previewRef, draft: now } = live.current, ta = taRef.current;
      if (ta?.contains(e.target as Node)) {
        const pos = placeAt(ta, e.clientY);
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(pos, pos);
        put.current.add(pictures, pos);
      } else put.current.add(pictures, blockAt(previewRef.current, ta?.value ?? now, e.clientY));
    };
    root.addEventListener("paste", onPaste, true);
    root.addEventListener("dragover", onOver);
    root.addEventListener("drop", onDrop);
    return () => { clearTimeout(timer); setOver(false); root.removeEventListener("paste", onPaste, true); root.removeEventListener("dragover", onOver); root.removeEventListener("drop", onDrop); };
  }, [on]);

  /** Make the text `next`: only the stretch that differs is replaced, so Undo takes back just that. */
  const retext = (next: string) => {
    const ta = taRef.current, was = ta?.value ?? live.current.draft;
    if (!ta) { live.current.onInput(next); return; }
    let head = 0, tail = 0;
    const most = Math.min(was.length, next.length);
    while (head < most && was[head] === next[head]) head++;
    while (tail < most - head && was[was.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
    applyEditInPlace(ta, { from: head, to: was.length - tail, insert: next.slice(head, next.length - tail), selFrom: head, selTo: head });
  };
  const ways = {
    noteId: o.noteId, visit, draft, fixed, shared, taRef, flush: o.flush, announce: o.announce, mark, retext,
    hold: (pos: number) => { const id = ++ids.current; spots.current.set(id, pos); return id; },
    put: (link: string, spot: number, was: number, said: string) => settle({ id: spot, files: [], visit: was, at: live.current.draft.length, state: "keeping", words: "", retry: false, links: [link], said }),
  };
  const drawings = useDrawings(ways);
  const recordings = useRecordings({ ...ways, text, writing: mode === "write" });

  const pictures = useMemo(() => picturesOf(text).filter((p) => on || isDrawing(p.path)), [on, text]);
  // While writing, the picture whose line the caret is on is the one marked in the row.
  useEffect(() => {
    if (mode !== "write" || !pictures.length) { setAt(null); return; }
    const look = () => {
      const ta = taRef.current;
      if (!ta || document.activeElement !== ta) return;
      const from = ta.value.lastIndexOf("\n", ta.selectionEnd - 1) + 1, to = ta.value.indexOf("\n", ta.selectionEnd);
      setAt(picturesOf(ta.value.slice(from, to < 0 ? undefined : to))[0]?.path ?? null);
    };
    look();
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, [on, mode, pictures]);
  useEffect(() => { setLarge(null); }, [visit, on]);

  const open = useRef<OpenPicture>(() => {});
  open.current = (p) => { if (!drawings.open(p)) setLarge(p); };
  const card = recordings.card, draw = useMemo((): PictureDraw => {
    const show: OpenPicture = (p) => open.current(p);
    return {
      row: (line) => recordingRow(line) ?? shownRow(line, on),
      block: (all, line) => (recordingPath(all[0]?.path) ? <div class="recs" data-block-line={line}>{all.map((r) => card(r))}</div> : <PictureBlock pictures={all} line={line} open={show} />),
      inline: (label, url) => { const sound = recordingPath(url); if (sound) return <RecordingInLine recording={{ label: label.trim(), path: sound }} />; const path = picturePath(url); return path && (on || isDrawing(path)) ? <PictureInLine picture={{ label: label.trim(), path }} open={show} /> : null; },
    };
  }, [on, card]);

  const shown: PictureJob[] = jobs.filter((j) => j.state !== "keeping").map((j) => {
    if (j.state === "slow") return { id: j.id, failed: false, words: j.files.length > 1 ? "Keeping the pictures…" : "Keeping the picture…" };
    const close = () => { spots.current.delete(j.id); change(j.id, null); };
    if (j.state === "kept") return { id: j.id, failed: true, words: j.words, close, ...(fixed ? {} : { action: { label: "Add to this note", run: () => { write(j.links, taRef.current?.selectionEnd ?? draft.length); close(); } } }) };
    return { id: j.id, failed: true, words: j.words, close, ...(j.retry ? { action: { label: "Try again", run: () => again(j) } } : {}) };
  });
  return {
    draw,
    drop: over ? <div class="pic-drop" aria-hidden="true"><span>Drop to add the picture</span></div> : null,
    strip: <>{recordings.strip}<PictureStrip pictures={mode === "write" ? pictures : []} at={at} jobs={drawings.waiting ? [...shown, drawings.waiting] : shown} shared={shared} open={(p) => open.current(p)} /></>,
    large: large ? <LargePicture picture={large} among={pictures.some((p) => p.path === large.path) ? pictures : [large]} onMove={setLarge} onClose={() => setLarge(null)} onChange={fixed ? undefined : (p) => { setLarge(null); drawings.open(p); }} /> : drawings.page,
    startDrawing: drawings.start,
    startRecording: recordings.start,
    recording: recordings.bar,
  };
}

/** The place between two lines of the text box nearest to `y` in the window. */
export function placeAt(ta: HTMLTextAreaElement, y: number): number {
  const text = ta.value, lines = text.split("\n").length, down = y - ta.getBoundingClientRect().top + ta.scrollTop;
  let line = 0, past = lines;
  while (past - line > 1) { const mid = (line + past) >> 1; if (caretTop(ta, lineStart(text, mid)) <= down) line = mid; else past = mid; }
  const top = caretTop(ta, lineStart(text, line)), bottom = line + 1 < lines ? caretTop(ta, lineStart(text, line + 1)) : top + 22;
  return dropPlace(text, line, down > (top + bottom) / 2);
}

/** The start of the first block of the preview whose middle is under `y`, or the end of the text. */
export function blockAt(preview: HTMLElement | null, text: string, y: number): number {
  for (const b of preview?.querySelectorAll<HTMLElement>(".md > [data-block-line], .md > .md-list > li:first-child") ?? []) {
    const r = b.getBoundingClientRect();
    if ((r.top + r.bottom) / 2 > y) return lineStart(text, Number(b.dataset.blockLine));
  }
  return text.length;
}
