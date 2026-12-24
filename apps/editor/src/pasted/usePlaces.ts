// The places a pasted error, trace or log names, as a list to walk through ("Paste an error", a paste of several lines in Quick
// open, and Terminal's "Open the places in this selection", CONTRACT § 3.8 `open.places`). The text stays in this view: it is not
// stored and goes nowhere. What reads it (./read) and the list (PlacesPanel.tsx) load with the first use.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { TextPlaces } from "@mini/kit/src/places";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import type { PlacesHere, Where } from "./here";

/** The most text the hand-off carries. */
export const MAX_SENT = 20_000;
/** The data of `open.places {text, cwd?}`, from outside. */
export function placesToOpen(data: unknown): { text: string; cwd?: string } | null {
  const d = data as { text?: unknown; cwd?: unknown } | null | undefined;
  if (typeof d?.text !== "string" || !d.text.trim()) return null;
  return { text: d.text.slice(0, MAX_SENT), ...(typeof d.cwd === "string" && d.cwd && d.cwd.length <= 4096 ? { cwd: d.cwd } : {}) };
}

/** Where a text came from, in the words after "3 places from". */
export type Source = "pasted text" | "Terminal" | "the check";
export interface PlacesDeps {
  /** The files of the workspace folder, as Quick open has them. */
  index: { files: string[]; loading: boolean; error?: string };
  loadIndex(retry?: boolean): Promise<void>;
  open(path: string, at: { line: number; column?: number }): Promise<unknown>;
  /** How many lines an open file has. */
  lines(path: string): number | undefined;
  /** Another panel is open over the text: this one goes, and comes back from the status bar. */
  other: boolean;
  /** Make room for the panel. */
  clearWay(): void;
  /** The folder was taken back on Mini's map: nothing is looked up until it is put back. */
  held: boolean;
  /** Another list has F8 now (a run's errors). */
  taken: boolean;
}
export interface Places {
  /** The panel is open; without a text it asks for one. */
  shown: boolean;
  asking: boolean;
  source: Source;
  /** Null while the files are being looked up. */
  here: PlacesHere | null;
  /** Which one was opened last. */
  at: number | null;
  /** Whether F8 goes through this list. */
  hasKey: boolean;
  ask(): void;
  show(): void;
  read(text: string, source?: Source, cwd?: string): void;
  goTo(i: number): void;
  /** A list another part of the Editor made already (./usePlacesIn): the one at `i` opens, and F8 goes on from there. */
  take(here: PlacesHere, source: Source, i: number): void;
  step(dir: 1 | -1): boolean;
  hide(): void;
  /** Done with the list. */
  drop(): void;
}

interface Asked { found: TextPlaces; where: Where }

export function usePlaces(d: PlacesDeps): Places {
  const [shown, setShown] = useState(false), [asking, setAsking] = useState(true), [source, setSource] = useState<Source>("pasted text");
  const [asked, setAsked] = useState<Asked | null>(null), [ready, setReady] = useState(false);
  const [here, setHere] = useState<PlacesHere | null>(null), [at, setAt] = useState<number | null>(null);
  const turn = useRef(0), now = useRef({ d, here, at });
  now.current = { d, here, at };

  const drop = useCallback(() => { turn.current++; setShown(false); setAsking(true); setAsked(null); setHere(null); setAt(null); }, []);
  useEffect(() => mini.on("context", drop), [drop]);
  const ask = useCallback(() => { turn.current++; now.current.d.clearWay(); setAsking(true); setAsked(null); setHere(null); setAt(null); setSource("pasted text"); setShown(true); void now.current.d.loadIndex(); }, []);
  const read = useCallback((text: string, from: Source = "pasted text", cwd?: string) => {
    const mine = ++turn.current;
    now.current.d.clearWay();
    setAsking(false); setAsked(null); setHere(null); setAt(null); setSource(from); setShown(true); setReady(false);
    void now.current.d.loadIndex(); // while the text is read
    void import("./read").then((m) => m.readPlaces(text, ((p) => mini.fs.stat(p)) as FolderStat, cwd)).then((a) => { if (turn.current === mine) setAsked(a); })
      .catch(() => { if (turn.current === mine) { drop(); mini.ui.toastError("Could not read that text. Try again."); } });
  }, [drop]);

  useEffect(() => {
    if (!asked || here || d.held) return;
    let dead = false;
    void now.current.d.loadIndex().then(() => { if (!dead) setReady(true); });
    return () => { dead = true; };
  }, [asked, here, d.held]);
  // Once, when both are there: a list that is being walked does not change under the person when the folder does.
  const { index } = d;
  useEffect(() => {
    if (!asked || here || !ready || d.held || index.loading || index.error) return;
    let dead = false;
    void import("./here").then((m) => { if (!dead) setHere(m.placesHere(asked.found, index.files, asked.where)); });
    return () => { dead = true; };
  }, [asked, here, ready, index, d.held]);

  const goTo = useCallback((i: number, among = now.current.here) => {
    const p = among?.list[i];
    if (!p) return;
    setAt(i); setShown(false);
    void now.current.d.open(p.file, { line: p.line, ...(p.column ? { column: p.column } : {}) }).then(() => {
      const lines = now.current.d.lines(p.file);
      // The text is from another version of the file: say so instead of leaving the person at some last line.
      if (lines !== undefined && p.line > lines) mini.ui.toast(`${p.file.split("/").pop()} has only ${lines} ${lines === 1 ? "line" : "lines"} here, so line ${p.line} is not in it. The text may be from another version.`);
    }, () => { /* the Editor said why it could not be opened */ });
  }, []);
  const take = useCallback((list: PlacesHere, from: Source, i: number) => {
    turn.current++;
    setAsking(false); setAsked(null); setHere(list); setSource(from);
    goTo(i, list);
  }, [goTo]);
  const step = useCallback((dir: 1 | -1) => {
    const { here, at } = now.current, n = here?.list.length ?? 0;
    if (!n) return false;
    goTo(at === null ? (dir > 0 ? 0 : n - 1) : (at + dir + n) % n);
    return true;
  }, [goTo]);

  // F8 while nothing else has it (a file's own problems and a run's errors come first), and Alt+F8 always. On the way down for
  // Alt+F8, so the text does not take it; on the way up for F8, so the others hear it first.
  const any = !!here?.list.length;
  useEffect(() => {
    if (!any) return;
    const go = (e: KeyboardEvent) => { if (step(e.shiftKey ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); } };
    const own = (e: KeyboardEvent) => { if (e.key === "F8" && e.altKey && !e.ctrlKey && !e.metaKey) go(e); };
    const free = (e: KeyboardEvent) => { if (e.key === "F8" && !e.defaultPrevented && !now.current.d.taken && !e.altKey && !e.ctrlKey && !e.metaKey) go(e); };
    window.addEventListener("keydown", own, true);
    window.addEventListener("keydown", free);
    return () => { window.removeEventListener("keydown", own, true); window.removeEventListener("keydown", free); };
  }, [any, step]);

  const show = useCallback(() => { now.current.d.clearWay(); setShown(true); }, []);
  const hide = useCallback(() => { setShown(false); if (!now.current.here?.list.length) drop(); }, [drop]);
  useEffect(() => { if (d.other) hide(); }, [d.other, hide]);
  return { shown, asking, source, here, at, hasKey: !d.taken, ask, show, read, goTo, take, step, hide, drop };
}
