// Find in all PDFs, the view's half: what is typed on the start screen, the search it starts (run.ts) and what is on the list. The
// question and its answers stay while the Reader is open, so a person who opened a passage finds the list again when they close
// that PDF. The search waits for a pause in typing, ends at the next question, and never holds up opening a PDF: opening one ends
// it, and it goes on (from what it read already) once the start screen is back.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { refusedAccess } from "../accessTaken";
import { explain } from "../api";
import type { DocRecord } from "../core";
import { pdfsUnder, type Entry } from "../home/folderPdfs";
import { shareText } from "../notesHandoff";
import { basename, hostPath, WORKSPACE } from "../policy";
import type { ReaderSession } from "../session";
import { termsOf, type Passage, type Term } from "./match";
import { readWords } from "./read";
import { AllPdfs, type FoundDoc, type Progress } from "./run";
import type { WordsKv } from "./saved";

/** PDFs listed before "Show more". */
const ROWS = 30;
const PAUSE_MS = 220;

export interface FindAllDeps {
  session: ReaderSession;
  /** The start screen is showing. */
  idle: boolean;
  /** Looked in first: what a person read lately is what they most often look for. */
  recent: readonly DocRecord[];
  open(path: string, at?: Passage): void;
  /** Where on the web a PDF came from, for the note's source. */
  webOf(path: string): string | undefined;
}

export interface FindAllApi {
  typed: string;
  type(v: string): void;
  /** Something is asked: the list stands in the place of Continue reading. */
  asking: boolean;
  /** The list answers what is typed now, not the words before. */
  current: boolean;
  looking: boolean;
  /** What the list answers, and its words, for marking them. */
  progress: Progress | null;
  terms: Term[];
  rows: number;
  more(): void;
  failed: string;
  again(): void;
  open(doc: FoundDoc, at?: Passage): void;
  /** The row that was opened last, to come back to; "" with none. */
  last: string;
  toNotes(doc: FoundDoc, at: Passage): Promise<void>;
}

export const rowKey = (path: string, page = 0): string => `${page}:${path}`;
/** What a PDF is called: its own title, else its file name. */
export const nameOf = (d: Pick<FoundDoc, "path" | "title">): string => d.title || basename(d.path).replace(/\.pdf$/i, "");

const list = (folder: string) => mini.fs.list(folder ? hostPath(folder) : WORKSPACE) as Promise<Entry[]>;
/** Every PDF of the folder. The top is asked for by itself, so a folder that can't be read is not taken for an empty one. */
export async function listPdfs(live: () => boolean) {
  const top = await list("");
  return pdfsUnder((f) => (f ? list(f) : Promise.resolve(top)), live);
}
const putAway = () => Object.assign(new Error("The folder was taken back."), { name: "AbortError" });

export function useFindAll(d: FindAllDeps): FindAllApi {
  const now = useRef(d);
  now.current = d;
  let workspace: string | undefined;
  try { workspace = mini.context?.workspace || undefined; } catch { /* the SDK names none yet */ }
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<{ of: string; progress: Progress } | null>(null);
  const [looking, setLooking] = useState(false);
  const [failed, setFailed] = useState("");
  const [rows, setRows] = useState(ROWS);
  const [tries, setTries] = useState(0);
  const last = useRef("");

  const all = useMemo(() => {
    if (!workspace) return null;
    let kv: WordsKv | undefined;
    try { kv = mini.kv as unknown as WordsKv | undefined; } catch { /* nothing is kept then */ }
    const { session } = now.current;
    return new AllPdfs({
      list: listPdfs, workspace, kv: kv ?? { get: async () => undefined },
      read: async (path) => {
        try { return await readWords(session, path); }
        // The folder taken back says nothing about the PDF.
        catch (e) { throw session.folder.closed || refusedAccess(e) ? putAway() : e; }
      },
    });
  }, [workspace]);
  useEffect(() => { setTyped(""); setState(null); setFailed(""); last.current = ""; return () => all?.stop(); }, [all]);

  const question = typed.trim(), terms = useMemo(() => termsOf(state?.of ?? ""), [state?.of]);
  const { idle } = d, taken = d.session.folder.closed;
  const looked = useRef(""), shown = useRef(state);
  shown.current = state;
  useEffect(() => {
    if (!all) return;
    if (!question || !termsOf(question).length || !idle || taken) { all.stop(); setLooking(false); if (!question) { setState(null); setFailed(""); looked.current = ""; } return; }
    let live = true;
    setLooking(true);
    setFailed("");
    const go = () => {
      if (looked.current !== question) setRows(ROWS);
      looked.current = question;
      // The same words again (back from a passage): the list stays as it was, in its order, until the whole answer is there.
      const before = shown.current?.of === question && shown.current.progress.done ? shown.current.progress.found.map((f) => f.path) : [];
      all.search(question, [...before, ...now.current.recent.map((r) => r.path).filter((p) => !before.includes(p))], (progress) => { if (live && (!before.length || progress.done)) setState({ of: question, progress }); }).then(
        () => { if (live) setLooking(false); },
        (e) => { if (live) { setLooking(false); setState(null); setFailed(explain(e)); } },
      );
    };
    // Back at the start screen with the same words: at once.
    const wait = setTimeout(go, looked.current === question ? 0 : PAUSE_MS);
    return () => { live = false; clearTimeout(wait); all.stop(); };
  }, [all, question, idle, taken, tries]);

  const type = useCallback((v: string) => { last.current = ""; setTyped(v); }, []);
  const more = useCallback(() => setRows((n) => n + ROWS), []);
  const again = useCallback(() => { all?.refresh(); setTries((n) => n + 1); }, [all]);
  const open = useCallback((doc: FoundDoc, at?: Passage) => { last.current = rowKey(doc.path, at?.page); now.current.open(doc.path, at); }, []);
  const toNotes = useCallback(async (doc: FoundDoc, at: Passage) => {
    const tell = (t: string) => mini.ui.toast(t);
    const web = now.current.webOf(doc.path);
    try {
      const r = await mini.intents.send(shareText({ title: nameOf(doc), path: doc.path, page: at.page, ...(web ? { web } : {}) }, at.text, "", ""));
      if (r.ok || r.status === "cancelled") return;
      tell(r.status === "pending" ? "Saving to Notes is waiting for approval in Requests." : r.status === "none" ? "No Notes app is installed to save this to." : r.status === "denied" ? "The handoff was declined." : "Couldn't save this to Notes. Try again.");
    } catch { tell("Couldn't save this to Notes. Try again."); }
  }, []);

  return { typed, type, asking: !!question, current: state?.of === question, looking, progress: state?.progress ?? null, terms, rows, more, failed, again, open, last: last.current, toNotes };
}
