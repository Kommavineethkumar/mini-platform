// The tasks made from a review's comments: the shared room of the review's project, and the board of that project, for whoever
// draws them (ReviewTasks.tsx). model.ts holds the rules. Opened only for a review of the project in front.
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { factsOf } from "../looks/model";
import { useLooksScope } from "../looks/useLooks";
import type { Note, ReviewView } from "../review";
import { useSpace } from "../team/useSpace";
import { BOARD, commentLink, entryId, isTaskId, madeId, makeTask, MAKING_MS, type Mark, NOT_THERE, notesOf, type Outcome, type Person, readBoard, readMark, type Room, TASKS_ROOM, taskWith } from "./model";

export interface ReviewTasks {
  me: Person;
  /** The project, by name, for words on screen. */
  where: string;
  /** This person may add a task here, as far as the room can say. Being offline is said when they press. */
  mayMake: boolean;
  /** What the comment says; undefined while the team's word has not come. */
  mark(comment: string): Mark | null;
  /** Whether `mark` says what the team has, or had last. */
  known: boolean;
  /** The task a comment names was looked for, and is gone. */
  gone(comment: string): boolean;
  people(): Promise<{ people: Person[]; mayAdd: boolean }>;
  make(note: Note, title: string, to: Person | null): Promise<Outcome>;
  /** Null when the board opened, or the words for why it did not. */
  open(task: string): Promise<string | null>;
}

export function useReviewTasks(view: ReviewView): ReviewTasks | null {
  const { review } = view;
  const scope = useLooksScope(review.projectId);
  const { space, at } = useSpace(scope?.key ?? "", TASKS_ROOM);
  const names = useMemo(() => factsOf(view).names, [view]);
  const [lost, setLost] = useState<ReadonlySet<string>>(() => new Set());
  const now = useRef(space);
  now.current = space;

  const time = Date.now();
  const marks = new Map<string, Mark>();
  let until = Number.POSITIVE_INFINITY;
  if (space) for (const n of view.comments) {
    const e = space.get(entryId(review.id, n.id)), mark = readMark(e, time, names);
    if (e && mark) marks.set(n.id, mark);
    if (e && mark?.is === "making") until = Math.min(until, e.at + MAKING_MS);
  }
  // A "making" that never ends gives the button back by itself.
  const [, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (until === Number.POSITIVE_INFINITY) return;
    const wait = setTimeout(() => look(undefined), Math.min(MAKING_MS, Math.max(0, until - Date.now())) + 50);
    return () => clearTimeout(wait);
  }, [until]);

  if (!scope?.self?.id || !scope.account || at.status === "access-removed") return null;
  const { account, self } = scope;
  const read = <T = unknown>(path: string) => mini.request<T>("GET", `/api/v1/portal/${encodeURIComponent(account)}${path}`, undefined, { cache: "no-store" });
  const board = `/projects/${encodeURIComponent(review.projectId)}`;
  const known = !!space && at.status !== "loading" && at.status !== "closed";
  return {
    me: { id: self.id, name: self.name },
    where: (scope.label.project || scope.label.workspace || "this project").trim(),
    mayMake: known && !at.readOnly,
    known,
    mark: (comment) => marks.get(comment) ?? null,
    gone: (comment) => { const m = marks.get(comment); return m?.is === "made" && lost.has(m.task); },
    async people() {
      const b = readBoard(await read(`${board}/board?assignee=me`));
      if (!b) throw new Error("no board");
      return b;
    },
    async make(note, title, to) {
      const link = commentLink(view, note), room = now.current;
      if (!link || !room) return { is: "refused", why: "No task was made. Try again." };
      return makeTask({
        room: room as unknown as Room, id: entryId(review.id, note.id), name: self.name, gone: lost,
        // Every column, done tasks too: whoever finished it did not ask for another one.
        find: async () => {
          const got = await read(`${board}/board?q=${encodeURIComponent(note.id)}`);
          if (!readBoard(got)) throw new Error("no board");
          return taskWith(got, link);
        },
        create: async () => madeId(await mini.portal.request(account, "POST", `${board}/tasks`, { title, notes: notesOf(view, note, title, link), ...(to ? { assignee: `user:${to.id}` } : {}) })),
      });
    },
    async open(task) {
      if (!isTaskId(task)) return NOT_THERE;
      try { await read(`/tasks/${encodeURIComponent(task)}`); }
      catch (e) {
        if ((e as { status?: number } | null)?.status === 404) { setLost((s) => new Set(s).add(task)); return NOT_THERE; }
        // Anything else is for Board to say, which has its own words for being offline.
      }
      mini.ui.openView({ app: BOARD, view: "main", params: { task } });
      return null;
    },
  };
}
