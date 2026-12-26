// One line of the person's own check-in becomes one task on the Board: the only way this app does it for the blockers in the list
// (BlockerLines.tsx) and for Up next after posting (NextToTasks.tsx), so both share what was kept, the look at the board, Mini's
// receipt and one undo. blockerTasks.ts says what an answer means. (In a shared project other people press too: see blockerTask.ts.)
import { useEffect, useRef, useState } from "preact/hooks";
import { mayWriteHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Entry } from "./checkinBody";
import { doneTask, explain, personal, type Context, type Task } from "./core";
import { keep, key, readBoard, type Client, type NamedBoard } from "./service";
import { lineKey, MAKE_ACTION, readFailure, readKept, readMade, REMOVE_ACTION, retryKey, taskInput, taskNamed, withKept, type BoardTask, type Kept, type Made } from "./blockerTasks";

/** How long a press waits for the person's own answer when a rule of theirs asks first. */
const ASK_MS = 10 * 60_000;
/** The Board's own action answers this many tasks at most, so a shorter list is the whole board. */
const LIST_MAX = 200;
/** `mayAdd`: false for somebody who may only look at the board. A line's task still opens. */
export type LineBoard = NamedBoard & { whole: boolean; canRemove: boolean; mayAdd: boolean };
type Doing = "making" | "asking" | "removing";
type Added = { line: string; text: string; task: BoardTask };
/** `unsure`: Mini cannot say whether the task was made, so the same ask goes out again. */
export interface Problem { line?: string; text: string; unsure?: true }

export interface LineTasks {
  /** Null until the Board is known to be here and has been read. */
  board: LineBoard | null;
  doing: Readonly<Record<string, Doing>>;
  said: string; problems: readonly Problem[];
  /** How many tasks the last press added and can take back. */
  undo: number;
  taskOf(entry: Entry): string | undefined;
  /** One after another; `more` is what else a line's task is given. */
  make(entries: readonly Entry[], more?: (entry: Entry) => Record<string, unknown>): Promise<void>;
  takeBack(): Promise<void>;
  open(task: string): void;
}

const short = (text: string) => `“${text.length > 44 ? `${text.slice(0, 43).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : text}”`;
const without = <T,>(all: Record<string, T>, line: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([l]) => l !== line));

/** `fresh` changes whenever the check-ins are read again, and the board is then read again too. `unfinished`: a finished task is not the line's any more, so the same plan can be made again. */
export function useLineTasks({ ctx, client, fresh, unfinished = false }: { ctx: Context; client: Client; fresh: unknown; unfinished?: boolean }): LineTasks {
  const own = personal(ctx);
  const [seen, setSeen] = useState<LineBoard | null>(null), [kept, setKept] = useState<Record<string, Kept>>({});
  const [doing, setDoing] = useState<Record<string, Doing>>({});
  const [said, setSaid] = useState(""), [problems, setProblems] = useState<Problem[]>([]), [undo, setUndo] = useState<Added[]>([]);
  const running = useRef(new Set<string>()), alive = useRef(true), latest = useRef({ kept, seen });
  latest.current = { kept, seen };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** The same workspace and project are still in front, so what is sent goes to their board. */
  const still = () => { const c = mini.context as Context | undefined; return alive.current && (!c || (c.workspace === ctx.workspace && c.project === ctx.project && c.account === ctx.account)); };

  const read = async (canRemove: boolean): Promise<LineBoard> => {
    const b = await readBoard(client, ctx);
    return { ...b, whole: own && b.tasks.length < LIST_MAX, canRemove, mayAdd: mayWriteHere(mini) };
  };
  const see = (b: LineBoard) => { latest.current.seen = b; if (alive.current) setSeen(b); };
  useEffect(() => {
    let live = true;
    void (async () => {
      // Asked first, so nothing is sent to a Board that is not here.
      const listed = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
      const ids = new Set(Array.isArray(listed?.actions) ? listed.actions.map(a => a?.id) : []);
      if (!live || !ids.has(MAKE_ACTION)) { if (live) setSeen(null); return; }
      const [b, k] = await Promise.all([read(own && ids.has(REMOVE_ACTION)).catch(() => null), client.get<unknown>(key(ctx, "blockerTasks")).catch(() => null)]);
      if (!live) return;
      // What was made from this page wins over a list read while it was being kept.
      setKept(had => ({ ...readKept(k), ...had }));
      setSeen(b);
    })();
    return () => { live = false; };
  }, [ctx, client, fresh]);

  const remember = (line: string, value: Kept) => {
    latest.current.kept = withKept(latest.current.kept, line, value);
    if (alive.current) setKept(all => withKept(all, line, value));
    // Not kept: the task's title on the board and Mini's own receipt still stop a second one.
    void keep(client, ctx, "blockerTasks", v => withKept(readKept(v), line, value)).catch(() => {});
  };
  const counts = (b: LineBoard) => (t: Task) => !unfinished || !doneTask(t, b.doneColumn);
  const named = (b: LineBoard, entry: Entry) => taskNamed(b.tasks.filter(counts(b)), entry);
  /** The line's task as far as can be told now. One this device's own board no longer has is not a task any more. */
  const taskIn = (b: LineBoard, entry: Entry): string | undefined => {
    const mine = latest.current.kept[lineKey(entry.text)]?.task, there = mine && b.tasks.find(t => t.id === mine);
    return mine && (there ? counts(b)(there) : !b.whole) ? mine : named(b, entry)?.id;
  };
  const say = (line: string, what?: Doing) => { if (alive.current) setDoing(all => (what ? { ...all, [line]: what } : without(all, line))); };

  /** `found`: the board had it before anything was sent. */
  const makeOne = async (entry: Entry, line: string, extra: Record<string, unknown>, b0: LineBoard): Promise<{ end: Made; found?: true }> => {
    const had = latest.current.kept[line], until = Date.now() + ASK_MS, here = named(b0, entry);
    let attempt = had ? had.n + 1 : 0, end: Made = { is: "unsure" };
    if (here) end = { is: "made", task: here };
    else for (let tries = 0; tries < 20 && still(); tries++) {
      const got = await mini.cap("actions.invoke", "invoke", { action: MAKE_ACTION, input: { ...taskInput(entry), ...extra }, waitMs: 0, idempotencyKey: retryKey(ctx, line, attempt) }).then(readMade, readFailure);
      if (got.is === "again") { attempt++; continue; }
      if (got.is === "ask") {
        say(line, "asking");
        const answer = await answerTo(got.request, () => alive.current && Date.now() < until);
        if (answer === "allowed") { say(line, "making"); continue; }
        end = { is: "refused", message: answer === "denied" ? "You did not allow it." : "It was not answered in time." };
        break;
      }
      if ((got.is === "made" && !got.task) || got.is === "unsure") {
        // The answer does not say which task: the board does, by its title.
        const again = await read(b0.canRemove).catch(() => null), there = again && named(again, entry);
        if (again) see(again);
        if (there) { end = { is: "made", task: there }; break; }
      }
      end = got;
      break;
    }
    if (end.is === "made" && end.task) remember(line, { n: attempt, task: end.task.id, at: Date.now() });
    else if (end.is === "refused" || (end.is === "unsure" && end.over)) remember(line, { n: attempt, at: Date.now() });
    return { end, ...(here ? { found: true as const } : {}) };
  };

  const make: LineTasks["make"] = async (entries, more = () => ({})) => {
    const seenThen = latest.current.seen, list = entries.map(entry => ({ entry, line: lineKey(entry.text) })).filter(({ line }) => !running.current.has(line));
    if (!seenThen || !list.length) return;
    setSaid(""); setProblems([]); setUndo([]);
    for (const { line } of list) { running.current.add(line); say(line, "making"); }
    const made: Added[] = [], back: Added[] = [], wrong: Problem[] = [];
    try {
      // Someone may have added it since the board was read. Unreadable: the task is made as asked.
      const now = await read(seenThen.canRemove).catch(() => null);
      if (now) see(now);
      for (const { entry, line } of list) {
        const b = latest.current.seen ?? seenThen, { end, found } = await makeOne(entry, line, more(entry), b);
        running.current.delete(line); say(line);
        if (!alive.current) return;
        if (end.is === "made" && end.task) {
          const { task } = end, all = latest.current.seen ?? b;
          see({ ...all, tasks: [...all.tasks.filter(t => t.id !== task.id), all.tasks.find(t => t.id === task.id) ?? { column: "", ...task, title: task.title || taskInput(entry).title }] });
          made.push({ line, text: entry.text, task });
          if (b.canRemove && !found) back.push({ line, text: entry.text, task });
          continue;
        }
        const unsure = end.is !== "refused";
        wrong.push(unsure ? { line, unsure, text: `Mini could not confirm that ${short(entry.text)} was added. Look on the Board before you try again.` }
          : { line, text: `${short(entry.text)} was not added to the board. ${end.message}` });
        if (unsure) break; // the way there is down: the others wait for the next press
      }
      const [first] = made;
      setSaid(first ? made.length === 1 ? `${short(first.text)} is on the board.` : `${made.length} tasks are on the board.` : "");
      setUndo(back); setProblems(wrong);
    } finally { for (const { line } of list) { running.current.delete(line); say(line); } }
  };

  const takeBack = async () => {
    const list = undo.filter(u => !running.current.has(u.line));
    if (!list.length) return;
    for (const u of list) { running.current.add(u.line); say(u.line, "removing"); }
    setProblems([]); setSaid(""); setUndo([]);
    const gone: Added[] = [];
    let changed = 0;
    try {
      let b = await read(true);
      for (const u of list) {
        const there = b.tasks.find(t => t.id === u.task.id);
        if (there && u.task.updatedAt !== undefined && there.updatedAt !== u.task.updatedAt) { changed++; continue; }
        if (there) await client.invoke(REMOVE_ACTION, { id: u.task.id });
        remember(u.line, { n: latest.current.kept[u.line]?.n ?? 0, at: Date.now() });
        b = { ...b, tasks: b.tasks.filter(t => t.id !== u.task.id) };
        gone.push(u);
      }
      if (!alive.current) return;
      see(b);
      const [first] = gone, off = first ? gone.length === 1 ? `${short(first.text)} is off the board again.` : `${gone.length} tasks are off the board again.` : "";
      const stay = changed === 1 ? "The task has changed since, so it stays on the board." : changed ? `${changed} tasks have changed since, so they stay on the board.` : "";
      setSaid([off, changed === 1 && first ? "One task has changed since, so it stays." : stay].filter(Boolean).join(" "));
    } catch (e) {
      if (!alive.current) return;
      const left = list.filter(u => !gone.includes(u)), b = latest.current.seen;
      if (b) see({ ...b, tasks: b.tasks.filter(t => !gone.some(u => u.task.id === t.id)) });
      setUndo(left);
      setProblems([{ text: `${left.length === 1 ? "The task" : `${left.length} tasks`} could not be taken back. ${explain(e)}` }]);
    } finally { for (const u of list) { running.current.delete(u.line); say(u.line); } }
  };

  const open = (task: string) => {
    setProblems([]);
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { setProblems([{ text: `Could not open the Board. ${explain(e)}` }]); }
  };
  return { board: seen, doing, said: Object.values(doing).includes("asking") ? "Waiting for your OK in Requests. The task is added once you allow it there." : said,
    problems, undo: undo.length, taskOf: entry => (seen ? taskIn(seen, entry) : undefined), make, takeBack, open };
}

/** The person's own answer to a request, or "none" when it ran out or `waiting` says to stop. */
async function answerTo(request: string, waiting: () => boolean): Promise<"allowed" | "denied" | "none"> {
  while (waiting()) {
    const r = await mini.cap<{ status?: unknown }>("actions.invoke", "wait", { request, timeoutMs: 25_000 }).catch(() => undefined);
    if (r?.status === "allowed" || r?.status === "denied") return r.status;
    if (r?.status !== "pending") return "none";
  }
  return "none";
}
