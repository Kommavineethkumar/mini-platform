// The blockers of the person's own latest check-in, each with "Make a task" and, once it is one, "Open task" (blockerTasks.ts),
// and "Bring up in a meeting…", which puts it on the list of one of the person's next meetings (the kit's bringUp.tsx).
// Until the Board is known to be here and has been read, or Schedule and Notes are, the blockers show as they always did (`plain`).
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { LinkButton, useBringUp } from "@mini/kit";
import { bareLine, type Entry } from "./checkinBody";
import { explain, personal, type Context } from "./core";
import { board, keep, key, type Client } from "./service";
import { blockerRows, boardWords, lineKey, MAKE_ACTION, readFailure, readKept, readMade, REMOVE_ACTION, retryKey, taskInput, taskNamed, withKept, type BoardTask, type Kept, type Made } from "./blockerTasks";

/** How long a press waits for the person's own answer when a rule of theirs asks first. */
const ASK_MS = 10 * 60_000;
/** The Board's own action answers this many tasks at most, so a shorter list is the whole board. */
const LIST_MAX = 200;
interface Board { tasks: BoardTask[]; whole: boolean; name?: string; canRemove: boolean }

const short = (text: string) => `“${text.length > 44 ? `${text.slice(0, 43).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : text}”`;

/** `fresh` changes whenever the check-ins are read again, and the board is then read again too. `glance`: only this many lines show, without bullets. */
export function BlockerLines({ body, ctx, client, fresh, glance, plain }: { body: string; ctx: Context; client: Client; fresh: unknown; glance?: number; plain: ComponentChildren }) {
  const own = personal(ctx), id = useId(), bringUp = useBringUp(mini);
  const [seen, setSeen] = useState<Board | null>(null), [kept, setKept] = useState<Record<string, Kept>>({});
  const [now, setNow] = useState<Record<string, "making" | "asking" | "removing">>({});
  const [said, setSaid] = useState(""), [problem, setProblem] = useState("");
  const [undo, setUndo] = useState<{ line: string; text: string; task: BoardTask } | null>(null);
  const running = useRef(new Set<string>()), alive = useRef(true), latest = useRef({ kept, seen });
  latest.current = { kept, seen };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const readBoard = async (canRemove: boolean): Promise<Board> => {
    const b = await board(client, ctx);
    const tasks = b.tasks.flatMap((t): BoardTask[] => (t && typeof t.id === "string" && typeof t.title === "string" ? [{ id: t.id, title: t.title, updatedAt: t.updatedAt }] : []));
    return { tasks, whole: own && tasks.length < LIST_MAX, canRemove, ...(b.name ? { name: b.name } : {}) };
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      // Asked first, so nothing is sent to a Board that is not here.
      const listed = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
      const ids = new Set(Array.isArray(listed?.actions) ? listed.actions.map(a => a?.id) : []);
      if (!live || !ids.has(MAKE_ACTION)) { if (live) setSeen(null); return; }
      const [b, k] = await Promise.all([readBoard(own && ids.has(REMOVE_ACTION)).catch(() => null), client.get<unknown>(key(ctx, "blockerTasks")).catch(() => null)]);
      if (!live) return;
      // What was made from this page wins over a list read while it was being kept.
      setKept(had => ({ ...readKept(k), ...had }));
      setSeen(b);
    })();
    return () => { live = false; };
  }, [ctx, client, fresh]);

  const remember = (line: string, value: Kept) => {
    if (alive.current) setKept(all => withKept(all, line, value));
    // Not kept: the task's title on the board and Mini's own receipt still stop a second one.
    void keep(client, ctx, "blockerTasks", v => withKept(readKept(v), line, value)).catch(() => {});
  };
  /** The line's task as far as can be told now. One this device's own board no longer has is not a task any more. */
  const taskOf = (entry: Entry, line: string, b: Board): string | undefined => {
    const mine = latest.current.kept[line]?.task;
    if (mine && (!b.whole || b.tasks.some(t => t.id === mine))) return mine;
    return taskNamed(b.tasks, entry)?.id;
  };
  const doing = (line: string, what?: "making" | "asking" | "removing") => {
    if (alive.current) setNow(all => { const next = { ...all }; if (what) next[line] = what; else delete next[line]; return next; });
  };

  const make = async (entry: Entry) => {
    const line = lineKey(entry.text), b0 = latest.current.seen;
    if (!b0 || running.current.has(line)) return;
    running.current.add(line);
    setSaid(""); setProblem(""); setUndo(null);
    doing(line, "making");
    const until = Date.now() + ASK_MS, had = latest.current.kept[line];
    let attempt = had ? had.n + 1 : 0, end: Made = { is: "unsure" };
    try {
      for (let tries = 0; tries < 20 && alive.current; tries++) {
        const got = await mini.cap("actions.invoke", "invoke", { action: MAKE_ACTION, input: taskInput(entry), waitMs: 0, idempotencyKey: retryKey(ctx, line, attempt) }).then(readMade, readFailure);
        if (got.is === "again") { attempt++; continue; }
        if (got.is === "ask") {
          doing(line, "asking");
          const answer = await answerTo(got.request, () => alive.current && Date.now() < until);
          if (answer === "allowed") { doing(line, "making"); continue; }
          end = { is: "refused", message: answer === "denied" ? "You did not allow it." : "It was not answered in time." };
          break;
        }
        if ((got.is === "made" && !got.task) || got.is === "unsure") {
          // The answer does not say which task: the board does, by its title.
          const again = await readBoard(b0.canRemove).catch(() => null), found = again && taskNamed(again.tasks, entry);
          if (again && alive.current) setSeen(again);
          if (found) { end = { is: "made", task: found }; break; }
          // Made once and gone from this board since: the person asked for it again.
          if (got.is === "made" && again?.whole) { attempt++; continue; }
        }
        end = got;
        break;
      }
      if (end.is === "made" && end.task) {
        const { task } = end;
        remember(line, { n: attempt, task: task.id, at: Date.now() });
        if (!alive.current) return;
        setSeen(b => b && { ...b, tasks: [...b.tasks.filter(t => t.id !== task.id), { ...task, title: task.title || taskInput(entry).title }] });
        setSaid(`${short(entry.text)} is on the board.`);
        if (b0.canRemove) setUndo({ line, text: entry.text, task });
        return;
      }
      if (end.is === "refused" || (end.is === "unsure" && end.over)) remember(line, { n: attempt, at: Date.now() });
      if (!alive.current) return;
      setProblem(end.is === "refused" ? `${short(entry.text)} was not added to the board. ${end.message}`
        : `Mini could not confirm that ${short(entry.text)} was added. Look on the Board before you try again.`);
    } finally { running.current.delete(line); doing(line); }
  };

  const takeBack = async () => {
    const u = undo;
    if (!u || running.current.has(u.line)) return;
    running.current.add(u.line);
    setProblem(""); setSaid(""); setUndo(null);
    doing(u.line, "removing");
    try {
      const b = await readBoard(true), there = b.tasks.find(t => t.id === u.task.id);
      if (there && u.task.updatedAt !== undefined && there.updatedAt !== u.task.updatedAt) {
        if (alive.current) { setSeen(b); setSaid("The task has changed since, so it stays on the board."); }
        return;
      }
      if (there) await client.invoke(REMOVE_ACTION, { id: u.task.id });
      remember(u.line, { n: latest.current.kept[u.line]?.n ?? 0, at: Date.now() });
      if (alive.current) { setSeen({ ...b, tasks: b.tasks.filter(t => t.id !== u.task.id) }); setSaid(`${short(u.text)} is off the board again.`); }
    } catch (e) { if (alive.current) { setUndo(u); setProblem(`The task could not be taken back. ${explain(e)}`); } }
    finally { running.current.delete(u.line); doing(u.line); }
  };

  const open = (task: string) => {
    setProblem("");
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { setProblem(`Could not open the Board. ${explain(e)}`); }
  };

  if (!seen && !bringUp.can) return <>{plain}</>;
  const rows = blockerRows(body, glance).map(r => ({ ...r, task: seen && r.entry && taskOf(r.entry, lineKey(r.entry.text), seen) }));
  const offers = seen && rows.some(r => r.entry && !r.task);
  return <div class="blocker-lines">
    {rows.map((r, i) => {
      const { entry, task } = r, line = entry && lineKey(entry.text), busy = line ? now[line] : undefined;
      return <div key={i} class="blocker-line">
        <p id={`${id}-${i}`}>{(glance === undefined ? r.lines : [bareLine(r.lines[0] ?? ""), ...r.lines.slice(1)]).join("\n")}</p>
        {entry && <span class="blocker-does">
          {bringUp.can && <LinkButton tone="muted" haspopup="menu" describedBy={`${id}-${i}`} onClick={e => {
            const at = e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : null;
            bringUp.ask({ text: taskInput(entry).title, from: { app: "dev.mini.checkin", label: "Check-ins" } }, { x: at?.left ?? 0, y: (at?.bottom ?? 0) + 4 });
          }}>Bring up in a meeting…</LinkButton>}
          {seen && <LinkButton describedBy={`${id}-${i}`} busy={!!busy} onClick={() => { if (task) open(task); else void make(entry); }}>
            {busy === "asking" ? "Waiting for your OK…" : busy === "making" ? "Making the task…" : busy === "removing" ? "Taking it back…" : task ? "Open task" : "Make a task"}</LinkButton>}
        </span>}
      </div>;
    })}
    {bringUp.menu}
    {offers && <p class="muted lab-small">{boardWords({ personal: own, project: !!ctx.project, name: seen.name })}</p>}
    <p class="muted lab-small blocker-said"><span role="status">{Object.values(now).includes("asking") ? "Waiting for your OK in Requests. The task is added once you allow it there." : said}</span>
      {undo && <LinkButton onClick={() => void takeBack()}>Undo</LinkButton>}</p>
    {problem && <p role="alert" class="blocker-problem lab-small">{problem}</p>}
  </div>;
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
