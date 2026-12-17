// Keeping the board in step (Trail, Labs; core/inStep.ts): when this app was put on a board and has changed since, one quiet
// line on its working screen, "The board shows an older version. Update the board". Update asks Canvas to bring that board up to
// date in place; the line then says what changed there ("Board updated: 3 new, 1 not in the app now.") for a few seconds and
// goes. When Canvas is not open, or would not, the line says so in plain words and the button stays for another try.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { WorkBoardUpdate, WorkOutline } from "@mini/sdk";
import {
  ABSENT_WORDS, BEHIND_WORDS, BOARD_UPDATED_MS, boardBehind, keepSent, readBoards, REFUSED_WORDS, sentFor, storedBoards, UPDATE_WORDS,
  updatedWords, type BoardsBook,
} from "../core/inStep";

/** What the line needs from Mini: a way to ask Canvas, and this device's kv for what was last put on a board. */
export interface BoardInStepHost {
  source: () => { update?(project: string, outline: WorkOutline): Promise<WorkBoardUpdate>; rest(): void } | null;
  boards?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
}

export type Said = { text: string; ok: boolean; at: number };

/**
 * The line for `project` while the lab is on: whether the board is behind `now`, what the last press said, and `sent` to note
 * what "Put on a board" just put there (any project, any screen).
 */
export function useBoardInStep(project: string | null | undefined, on: boolean, now: WorkOutline | null, host: BoardInStepHost | undefined) {
  const [book, setBook] = useState<BoardsBook>([]);
  const [said, setSaid] = useState<Said | null>(null);
  const active = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const live = on && !!host?.boards;
  // The device book belongs to all projects. Never write a partial book before its first read.
  const tail = useRef<Promise<BoardsBook | null>>(Promise.resolve(null));
  const follow = useCallback((task: Promise<BoardsBook | null>) => {
    tail.current = task;
    void task.then((next) => { if (next && tail.current === task) setBook(next); });
  }, []);
  useLayoutEffect(() => {
    const storage = host?.boards;
    if (!live || !storage) return;
    follow(tail.current.then(() => storage.get()).then(readBoards).catch(() => null));
    return () => { tail.current = tail.current.then(() => null); };
  }, [live, host, follow]);
  // A project switch retires the line, not a confirmed update for the original project.
  // Leaving Trail retires both the line and the device record handoff.
  const session = useRef(0);
  const visit = useRef(0);
  useLayoutEffect(() => {
    setPending((p) => (p.size ? new Set() : p));
    return () => { session.current++; active.current.clear(); };
  }, [live, host]);
  useLayoutEffect(() => {
    visit.current++;
    setSaid(null);
  }, [project, live, host]);
  // "Board updated" leaves on its own after a few seconds.
  useEffect(() => {
    if (!said?.ok) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), BOARD_UPDATED_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const keep = (projectId: string, outline: WorkOutline) => {
    setBook((prev) => keepSent(prev, projectId, outline));
    const storage = host?.boards;
    if (!storage) return;
    follow(tail.current.then(async (prev) => {
      if (!prev) return null; // An unreadable book is not empty: preserve existing storage.
      const next = keepSent(prev, projectId, outline);
      await storage.set(storedBoards(next)).catch(() => {});
      return next;
    }));
  };
  const behind = live && !!project && boardBehind(sentFor(book, project), now);
  return {
    behind,
    said: live && project ? said : null,
    busy: !!project && pending.has(project),
    sent: (p: string | null | undefined, outline: WorkOutline) => { if (live && p) keep(p, outline); },
    update: async () => {
      if (!behind || !project || active.current.has(project) || !now || !host) return;
      const source = host.source();
      if (!source?.update) { setSaid({ text: ABSENT_WORDS, ok: false, at: Date.now() }); return; }
      const started = session.current;
      const requested = visit.current;
      // Keep an in-flight update busy if you leave and return to this project; other projects can proceed.
      active.current.add(project);
      setPending(new Set(active.current));
      let out: WorkBoardUpdate = { state: "absent" };
      try { out = await source.update(project, now); } catch { /* said below */ } finally { source.rest(); }
      if (started !== session.current) return;
      active.current.delete(project);
      setPending(new Set(active.current));
      if (out.state === "updated") keep(project, now);
      if (requested !== visit.current) return;
      if (out.state === "updated") {
        setSaid({ text: updatedWords(out.added, out.gone), ok: true, at: Date.now() });
      } else setSaid({ text: out.state === "refused" ? REFUSED_WORDS : ABSENT_WORDS, ok: false, at: Date.now() });
    },
  };
}

export interface BoardInStepProps {
  behind: boolean;
  said: Said | null;
  busy: boolean;
  onUpdate: () => void;
}

/** One line at most. Drawn while the lab is on so a screen reader hears it when it changes; empty when there is nothing to say. */
export function BoardInStep({ behind, said, busy, onUpdate }: BoardInStepProps) {
  const done = said?.ok && !behind ? said : null;
  const problem = said && !said.ok && behind ? said : null;
  return (
    <p class="bd-instep" role="status">
      {done ? <span>{done.text}</span> : behind && <>
        <span>{problem ? problem.text : BEHIND_WORDS}</span>
        <Button kind="ghost" size="sm" class="bd-instep-update" disabled={busy} onClick={onUpdate}>{UPDATE_WORDS}</Button>
      </>}
    </p>
  );
}
