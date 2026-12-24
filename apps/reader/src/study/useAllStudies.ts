// All your excerpts across PDFs (Labs, `labsStudy`), the view's half: what the Study panel shows under All PDFs. Read from the
// Reader's own storage while the panel is open, with the open PDF's excerpts as they are on screen; what is searched and picked
// is kept while the Reader is open, so pressing an excerpt, which opens its PDF, comes back to the same list. The rules are in
// library.ts.
import { SAMPLE_PATH } from "../sample/start";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { hostPath } from "../policy";
import type { ReaderSession } from "../session";
import { loadStudies, pickKey, pickedFrom, searchStudies, withOpen, type PdfExcerpts } from "./library";
import type { Excerpt } from "./model";
import type { StudyApi } from "./useStudy";

export interface AllDeps {
  session: ReaderSession;
  tell(text: string): void;
  /** Open the PDF at `path` here, at this excerpt. */
  open(path: string, e: Excerpt): void;
  find(path: string): void;
}

export type Scope = "this" | "all";
export interface AllApi {
  /** More than one PDF of this workspace has excerpts, so there is something to choose between. */
  offered: boolean;
  scope: Scope;
  setScope(s: Scope): void;
  query: string;
  setQuery(q: string): void;
  /** The PDFs and excerpts found, the PDF excerpted from last first. */
  found: PdfExcerpts[];
  /** PDFs that are not in the folder any more: moved, renamed or deleted. Their excerpts stay. */
  missing: ReadonlySet<string>;
  /** The open PDF and the excerpt the person is on. */
  at: { path: string; id: string | null };
  picked: ReadonlySet<string>;
  pick(keys: readonly string[], on: boolean): void;
  /** The picked excerpts, by PDF. */
  chosen: PdfExcerpts[];
  go(path: string, e: Excerpt): Promise<void>;
  /** How many excerpts of the PDF at `path` are known here. */
  countOf(path: string): number;
  /** Look for a PDF that is missing, to put its excerpts with it again. */
  find(path: string): void;
}

/** Files looked for at a time, and at most in one opening of the list. */
const LOOK_AT_ONCE = 4, LOOK_MOST = 80;
const NO_KEYS: ReadonlySet<string> = new Set();

/** Whether the file is there: "gone" only when the host says so, since a refusal or a slow disk says nothing about the file. */
async function look(path: string): Promise<"there" | "gone" | "unknown"> {
  if (path === SAMPLE_PATH) return "there"; // it comes with the Reader
  try { return (await mini.fs.stat(hostPath(path))).exists === false ? "gone" : "there"; }
  catch (e) { return (e as { code?: unknown } | null)?.code === "not_found" ? "gone" : "unknown"; }
}

export function useAllStudies(study: StudyApi, s: { path: string; title: string; name: string }, workspace: string | undefined, deps: AllDeps, moves = 0): AllApi {
  const [read, setRead] = useState<{ workspace: string; list: PdfExcerpts[] } | null>(null);
  const [chosenScope, setChosenScope] = useState<Scope>("this");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(NO_KEYS);
  const [missing, setMissing] = useState<ReadonlySet<string>>(NO_KEYS);
  const now = useRef(deps);
  now.current = deps;
  const showing = study.on && study.open && chosenScope === "all";

  // Read when the panel opens, when All PDFs is chosen, and for another PDF or workspace; never with the lab off.
  useEffect(() => {
    if (!study.on || !study.open || !workspace) return;
    let live = true;
    let store: typeof mini.kv | undefined;
    try { store = mini.kv; } catch { return; }
    if (!store) return;
    void loadStudies(store, workspace).then((list) => { if (live) setRead({ workspace, list }); }, () => {
      if (live && showing) now.current.tell("Couldn't read the excerpts of your other PDFs. Try again.");
    });
    return () => { live = false; };
  }, [study.on, study.open, workspace, s.path, showing, moves]);
  useEffect(() => { setPicked(NO_KEYS); setMissing(NO_KEYS); setQuery(""); setChosenScope("this"); }, [workspace]);

  const { excerpts } = study.study;
  const list = useMemo(() => withOpen(read && read.workspace === workspace ? read.list : [], study.loaded ? { path: s.path, title: s.title || s.name, excerpts } : null), [read, workspace, study.loaded, s.path, s.title, s.name, excerpts]);
  const offered = study.on && list.length > 1;
  const scope: Scope = offered ? chosenScope : "this";
  const found = useMemo(() => (scope === "all" ? searchStudies(list, query) : []), [list, query, scope]);
  const chosen = useMemo(() => pickedFrom(list, picked), [list, picked]);

  // Which of the PDFs are still where they were. Asked once per showing, a few at a time, and not while the folder is taken back.
  const paths = scope === "all" ? list.map((d) => d.path).join("\n") : "";
  useEffect(() => {
    if (!paths || now.current.session.folder.closed) return;
    let live = true;
    const waiting = paths.split("\n").slice(0, LOOK_MOST);
    const worker = async () => {
      for (let p = waiting.shift(); p !== undefined && live; p = waiting.shift()) {
        const is = await look(p), path = p;
        if (live && is !== "unknown") setMissing((m) => (m.has(path) === (is === "gone") ? m : with_(m, path, is === "gone")));
      }
    };
    for (let i = 0; i < LOOK_AT_ONCE; i++) void worker();
    return () => { live = false; };
  }, [paths]);

  const pick = useCallback((keys: readonly string[], on: boolean) => setPicked((p) => keys.reduce<ReadonlySet<string>>((m, k) => with_(m, k, on), p)), []);
  const go = useCallback(async (path: string, e: Excerpt) => {
    const { session, open, tell } = now.current;
    // Looked for before the open PDF is put away for it.
    if (path !== session.state.path && !session.folder.closed && (await look(path)) === "gone") {
      setMissing((m) => with_(m, path, true));
      tell("That PDF is not in your folder any more. It may have been moved or renamed.");
      return;
    }
    open(path, e);
  }, []);

  const countOf = (path: string) => list.find((d) => d.path === path)?.excerpts.length ?? 0;
  const find = useCallback((path: string) => now.current.find(path), []);
  return { offered, scope, setScope: setChosenScope, query, setQuery, found, missing, at: { path: s.path, id: study.focus }, picked, pick, chosen, go, countOf, find };
}

/** The set with `key` in it or not, as a new set only when that changes it. */
function with_(set: ReadonlySet<string>, key: string, on: boolean): ReadonlySet<string> {
  if (set.has(key) === on) return set;
  const next = new Set(set);
  if (on) next.add(key); else next.delete(key);
  return next;
}

/** Every key of the excerpts in `list`, for "Select all". */
export const keysOf = (list: readonly PdfExcerpts[]): string[] => list.flatMap((d) => d.excerpts.map((e) => pickKey(d.path, e.id)));
