// Recall (Labs, the Reader's own `labsRecall` setting; works with Study): the view's half. The memories of the PDF that is open,
// kept in the Reader's storage on this device; a review that walks the due excerpts on their own pages with each passage
// covered where it was read; and the margin dots that show how well each passage is held. The rules are in recall.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Excerpt } from "./model";
import {
  EMPTY_RECALL, dueNow, nextDue, nextWords, rate, readRecall, recallKey, strength, waitWords, writeRecallOver,
  type Grade, type Recall, type Strength,
} from "./recall";
import { isUnread, onTop, UNREAD } from "../stored";
import type { StudyApi } from "./useStudy";
import type { ScrollerStudy } from "../view/PageScroller";

/** The Reader's Labs switch. Anything but `true` is off. */
export const recallOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsRecall === true;

const kvApi = () => { try { return mini.kv; } catch { return undefined; } };
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

export function useRecallLab(): boolean {
  const [on, setOn] = useState(() => recallOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(recallOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

/** One review under way: the excerpts still to go, how many are done, whether the passage is shown. */
export interface RecallRound { queue: string[]; done: number; total: number; shown: boolean; again: Record<string, number> }

export interface RecallApi {
  on: boolean;
  /** How many excerpts are due now. */
  due: number;
  round: RecallRound | null;
  /** The excerpt being recalled, or null. */
  current: Excerpt | null;
  /** What it is about, without giving it away: the person's own words on it, else its chapter, else its page. */
  cue: string;
  /** The words under each grade's button: when it would come back. */
  words: Record<Grade, string> | null;
  /** The memories, and the time they were last looked at: for the page view's dots (recallMarks). */
  recall: Recall;
  now: number;
  start(): void;
  show(): void;
  grade(g: Grade): void;
  end(): void;
}

/** Excerpts that come back in one review more than this after "Again" wait for the next review. */
const AGAIN_IN_ROUND = 2;
/** How often the count of due excerpts is looked at again while nothing changes. */
const TICK_MS = 60_000;

/** The cue for an excerpt: what reminds without telling. */
export function recallCue(e: Excerpt): string {
  const note = e.note.split("\n")[0]?.trim() ?? "";
  if (note) return note.length > 120 ? `${note.slice(0, 119)}…` : note;
  return e.chapter ? `${e.chapter} · page ${e.page}` : `Page ${e.page}`;
}

const STRENGTH_WORDS: Record<Strength, string> = { new: "not reviewed yet", due: "due for review", fading: "fading", held: "held" };

/** The page view's marks, with each passage's strength on its margin dot and the one being recalled covered. */
export function recallMarks(base: ScrollerStudy | null, r: Recall, now: number, covered: string | null, on: boolean): ScrollerStudy | null {
  if (!base || !on) return base;
  return {
    ...base,
    marks: base.marks.map((m) => {
      const held = strength(r[m.id], now) as Strength;
      if (m.id === covered) return { ...m, strength: held, covered: true, label: "The passage you are recalling, covered" };
      return { ...m, strength: held, label: `${m.label} (${STRENGTH_WORDS[held]})` };
    }),
  };
}

export function useRecall(study: StudyApi, s: { path: string; generation: number; status: string }, deps: { tell(text: string): void; say(text: string): void }, moves = 0): RecallApi {
  const lab = useRecallLab();
  const workspace = workspaceNow();
  const key = lab && study.on && study.keeps && s.status === "ready" && s.path && workspace ? recallKey(workspace, s.path) : null;
  const [loaded, setLoaded] = useState<{ key: string; recall: Recall } | null>(null);
  const [round, setRound] = useState<RecallRound | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const keyRef = useRef(key);
  keyRef.current = key;
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const recall = loaded && loaded.key === key ? loaded.recall : EMPTY_RECALL;
  const recallRef = useRef(recall);
  recallRef.current = recall;
  const studyRef = useRef(study);
  studyRef.current = study;
  const depsRef = useRef(deps);
  depsRef.current = deps;

  useEffect(() => {
    if (!key || !workspace) return;
    let live = true;
    const k = kvApi();
    if (!k) return;
    void k.get(key, workspace).then((raw) => { if (live && keyRef.current === key) setLoaded({ key, recall: readRecall(raw) }); })
      .catch(() => { if (live) depsRef.current.tell("Couldn't read when this PDF's excerpts are due. Try opening it again."); });
    return () => { live = false; };
  }, [key, workspace, s.generation, moves]);
  // A new PDF, or the lab turned off, ends a review.
  useEffect(() => { setRound(null); }, [key, s.generation]);
  // The count of due excerpts follows the clock while the lab is on.
  useEffect(() => {
    if (!key) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [key]);

  const change = useCallback((id: string, g: Grade, at: number) => {
    const k = kvApi(), where = keyRef.current, ws = workspaceNow();
    if (!k || !where || !ws) return;
    // The end of a review looks at this before anything is drawn again.
    recallRef.current = { ...recallRef.current, [id]: rate(recallRef.current[id], g, at) };
    setLoaded((l) => (l && l.key === where ? { key: where, recall: { ...l.recall, [id]: rate(l.recall[id], g, at) } } : l));
    writes.current = writes.current.then(async () => {
      let next: Recall = EMPTY_RECALL;
      await onTop(k, where, ws, (raw) => { const stored = readRecall(raw); next = { ...stored, [id]: rate(stored[id], g, at) }; return writeRecallOver(raw, next); });
      if (keyRef.current === where) setLoaded({ key: where, recall: next });
    }).catch((e: unknown) => { depsRef.current.tell(isUnread(e) ? UNREAD : "Couldn't save that review. It will come back next time."); });
  }, []);

  const due = useMemo(() => (key ? dueNow(study.study, recall, now).length : 0), [key, study.study, recall, now]);
  const byId = useMemo(() => new Map(study.study.excerpts.map((e) => [e.id, e])), [study.study]);
  const currentId = round?.queue[0] ?? null;
  const current = currentId ? byId.get(currentId) ?? null : null;

  // Each excerpt in turn: its page comes into view, the passage covered.
  useEffect(() => { if (currentId) studyRef.current.go(currentId); }, [currentId, round?.done]);

  const finish = useCallback((reviewed: number) => {
    setRound(null);
    const t = Date.now(), soon = nextDue(studyRef.current.study, recallRef.current, t);
    const after = soon ? ` The next one comes back in ${waitWords(soon - t)}.` : "";
    depsRef.current.say(`${reviewed === 1 ? "1 excerpt" : `${reviewed} excerpts`} reviewed.${after}`);
    if (reviewed) depsRef.current.tell(`Review done: ${reviewed === 1 ? "1 excerpt" : `${reviewed} excerpts`}.${after}`);
  }, []);

  // An excerpt removed while it waits its turn, or while it is covered on its page, leaves the review.
  useEffect(() => {
    if (!round || !study.loaded || round.queue.every((id) => byId.has(id))) return;
    const queue = round.queue.filter((id) => byId.has(id));
    if (!queue.length) { if (round.done) finish(round.done); else setRound(null); return; }
    setRound({ ...round, queue, total: round.total - (round.queue.length - queue.length), shown: round.shown && queue[0] === round.queue[0] });
  }, [round, byId, study.loaded, finish]);

  const start = useCallback(() => {
    if (!keyRef.current) return;
    const t = Date.now(), list = dueNow(studyRef.current.study, recallRef.current, t).map((e) => e.id);
    setNow(t);
    if (!list.length) {
      const soon = nextDue(studyRef.current.study, recallRef.current, t);
      depsRef.current.tell(soon ? `Nothing to review now. The next excerpt comes back in ${waitWords(soon - t)}.` : "Excerpt a passage first, then review it here.");
      return;
    }
    studyRef.current.setOpen(false);
    setRound({ queue: list, done: 0, total: list.length, shown: false, again: {} });
    depsRef.current.say(`Review of ${list.length === 1 ? "1 excerpt" : `${list.length} excerpts`}. Each passage is covered on its page; press Space to show it, then 1 to 4.`);
  }, []);

  const show = useCallback(() => {
    setRound((r) => (r && !r.shown ? { ...r, shown: true } : r));
    const e = currentId ? byId.get(currentId) : undefined;
    if (e) depsRef.current.say(e.quote);
  }, [currentId, byId]);

  const grade = useCallback((g: Grade) => {
    const r = round;
    const id = r?.queue[0];
    if (!r || !id || !r.shown) return;
    change(id, g, Date.now());
    const times = r.again[id] ?? 0;
    const back = g === 1 && times < AGAIN_IN_ROUND;
    const queue = back ? [...r.queue.slice(1), id] : r.queue.slice(1);
    const done = back ? r.done : r.done + 1;
    if (!queue.length) { finish(done); return; }
    setRound({ queue, done, total: r.total, shown: false, again: back ? { ...r.again, [id]: times + 1 } : r.again });
  }, [round, change, finish]);

  const end = useCallback(() => { if (round) finish(round.done); }, [round, finish]);

  // The keys of a review: Space or Enter shows, 1 to 4 rate, Escape ends. Not while typing.
  useEffect(() => {
    if (!round) return;
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (ev.key === "Escape") { ev.preventDefault(); end(); return; }
      if (!round.shown && (ev.key === " " || ev.key === "Enter")) {
        if (t?.tagName === "BUTTON" && ev.key === "Enter") return;
        ev.preventDefault(); show(); return;
      }
      if (round.shown && /^[1-4]$/.test(ev.key)) { ev.preventDefault(); grade(Number(ev.key) as Grade); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [round, show, grade, end]);

  return {
    on: !!key, due, round, current,
    cue: current ? recallCue(current) : "",
    words: current && round?.shown ? nextWords(recall[current.id], now) : null,
    recall, now, start, show, grade, end,
  };
}
