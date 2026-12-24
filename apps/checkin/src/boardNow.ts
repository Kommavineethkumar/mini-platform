// How the project's Board stands right now, for the two places in Check-ins that say so: "Waiting for you" (waitingForYou.ts) and
// the line beside a blocker's task (TaskStanding.tsx). One reading of the Board answers both. It is read when the page opens,
// when the person comes back to it (at most once in a while), and once more for a task the last reading did not have yet.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { addressParts } from "@mini/types";
import { bare, type Context } from "./core";
import type { Client } from "./service";
import { readPeople, type Member } from "./whosin";

/** Who has a task: a person by their id, or somebody who can only be named (a bot, or a person who has left). */
export interface Holder { id: string | null; name: string }
export interface TaskNow { title: string; column: string; done: boolean; holder: Holder | null }
export interface BoardNow {
  tasks: ReadonlyMap<string, TaskNow>;
  /** The people who can work in the project; null when the Board did not say. */
  people: Member[] | null;
  /** Tasks this page shows that were asked for and are not on the Board any more. */
  gone: ReadonlySet<string>;
}

/** The person an address names on this Portal, or null for a bot, somebody elsewhere and nobody. */
export function personOf(address: unknown): string | null {
  const a = addressParts(address);
  return a?.kind === "user" && a.host === null ? bare(a.id) : null;
}
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Words with people named, instead of the marks a mention is kept in. */
export const withNames = (words: string, nameOf: (id: string) => string | undefined): string => words.replace(/@\{(?:user:)?([^{}:\s]+)\}/g, (_, id: string) => nameOf(id) ?? "someone");

/** Who has it, by the project's own list of people first. */
export function holderOf(task: { assignee?: unknown; assigneeLabel?: unknown }, people: readonly Member[] | null): Holder | null {
  const id = personOf(task.assignee), known = id ? people?.find(p => p.id === id) : undefined;
  if (known) return known;
  const name = text(task.assigneeLabel);
  return id || name || task.assignee ? { id, name: name || "Someone" } : null;
}

/** The Portal's answer for a project's board, or null when it is not one. */
export function readBoardNow(answer: unknown, wanted: readonly string[] = []): BoardNow | null {
  const a = answer as { board?: { columns?: { id?: unknown; name?: unknown }[] }; tasks?: Record<string, unknown>[] } | null | undefined;
  if (!Array.isArray(a?.board?.columns) || !Array.isArray(a.tasks)) return null;
  const names = new Map(a.board.columns.map(c => [text(c?.id), text(c?.name)])), last = text(a.board.columns.at(-1)?.id), people = readPeople(answer);
  const tasks = new Map(a.tasks.flatMap((t): [string, TaskNow][] => {
    const id = text(t?.id), column = text(t?.columnId) || text(t?.column);
    return id ? [[id, { title: text(t.title), column: names.get(column) || "", done: !!column && column === last, holder: holderOf(t, people) }]] : [];
  }));
  return { people, tasks, gone: new Set(wanted.filter(id => !tasks.has(id))) };
}

/** "Done", "Ben, Doing", "You, Doing", "Doing", or that the Board does not have it any more; empty when that is not known. */
export function standsWords(board: BoardNow, id: string, me: string | null): string {
  const task = board.tasks.get(id);
  if (!task) return board.gone.has(id) ? "No longer on the Board" : "";
  if (task.done) return "Done";
  return [task.holder && (me && task.holder.id === me ? "You" : task.holder.name), task.column].filter(Boolean).join(", ");
}

/** Coming back to the page reads the Board again only this long after the last time. */
export const AGAIN_MS = 20_000;

/** Undefined until the first answer, null when the Board cannot be read. An answer for another project is never used. `wanted`: the tasks shown. */
export function useBoardNow(on: boolean, ctx: Context, client: Client, wanted: readonly string[]): BoardNow | null | undefined {
  const [state, setState] = useState<{ ctx: Context; value: BoardNow | null } | null>(null);
  const turn = useRef(0), at = useRef(-Infinity), asked = useRef(new Set<string>());
  const mine = on && state?.ctx === ctx ? state.value : undefined;
  const read = useRef(() => {});
  read.current = () => {
    const seq = ++turn.current, ids = [...wanted];
    at.current = Date.now();
    const settle = (value: BoardNow | null) => {
      if (seq !== turn.current) return;
      // A reading that fails later leaves the last one: it is what this page already says.
      setState(had => (value || had?.ctx !== ctx ? { ctx, value } : had));
    };
    client.request("GET", `projects/${encodeURIComponent(bare(ctx.project))}/board`).then(r => settle(readBoardNow(r, ids)), () => settle(null));
  };
  useEffect(() => {
    if (!on) return;
    asked.current = new Set();
    read.current();
    const again = () => { if (Math.abs(Date.now() - at.current) >= AGAIN_MS) read.current(); };
    const off = mini.on("visibility", v => { if (v) again(); });
    window.addEventListener("focus", again);
    return () => { turn.current++; off(); window.removeEventListener("focus", again); };
  }, [on, ctx, client]);
  // A task made a moment ago is not in the last reading. It is asked for once.
  const missing = mine ? wanted.filter(id => !mine.tasks.has(id) && !asked.current.has(id)).join(" ") : "";
  useEffect(() => {
    if (!missing) return;
    for (const id of missing.split(" ")) asked.current.add(id);
    read.current();
  }, [missing]);
  return mine;
}
