// Sends a kept line on: a task through Mini's own "New task" hand-off, so the person's choice of app is asked for the way Mini
// always asks, and an event to their Schedule, where only they see it. Which lines were kept stays on this device.
// Board's own Inbox adds the task itself: Mini never offers a hand-off back to the app that sends it, so from there none takes it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { keepProblem, keptRecord, readKept, type Keep, type KeptAs } from "./keep";

export interface Keeper {
  kept: ReadonlyMap<string, KeptAs>;
  /** Adds it. Null when it was added or sent on, "" when the person closed the choice of app, else why not. */
  add: (key: string, keep: Keep) => Promise<string | null>;
}

const NONE: ReadonlyMap<string, KeptAs> = new Map();
const FAILED: Record<KeptAs, string> = { task: "The task was not added. Try again.", event: "The event was not added. Try again." };
const WAITS = "It waits for your approval in Mini.";
/** Puts a task on the board of the app this runs in. It rejects, with words to show, when the board did not take it. */
export type AddTask = (t: { title: string; due?: string }) => Promise<unknown>;
/** Added, waiting or handed on: only what was really added is marked on its line. */
type Sent = { error: string } | { note: string; made: boolean };

async function makeTask(k: Keep, own?: AddTask): Promise<Sent | null> {
  const task = { title: k.title.trim(), ...(k.day ? { due: k.day } : {}) };
  if (own) { await own(task); return { note: "Task added.", made: true }; }
  const r = await mini.intents.send({ intent: "create.task", data: task });
  if (r.status === "pending") return { note: WAITS, made: false };
  if (r.status === "opened") return { note: "", made: false }; // an app opened with it, and says the rest itself
  if (r.ok) return { note: "Task added.", made: true };
  if (r.status === "cancelled") return null;
  return { error: r.status === "none" ? "No app here can take a task. Board can, once it is installed." : r.error?.message ?? FAILED.task };
}

async function makeEvent(k: Keep): Promise<Sent> {
  const r = await mini.invoke("schedule.event.create.v1", { title: k.title.trim(), date: k.day, time: k.time });
  if (r.status === "pending") return { note: WAITS, made: false };
  if (r.status !== "ok") return { error: (r as { error?: { message?: string } }).error?.message ?? FAILED.event };
  const out = (r.output ?? {}) as { created?: boolean; id?: string; message?: string };
  if (out.created) return { note: out.message ? `Added to your Schedule. ${out.message}` : "Added to your Schedule.", made: true };
  // The same event is there already: that is what was wanted.
  return out.id && out.message ? { note: out.message, made: true } : { error: out.message ?? FAILED.event };
}

export function useKeep(on: boolean, scope: string, workspace: string, conversation: string, say: (words: string) => void, own?: AddTask): Keeper {
  const [kept, setKept] = useState<ReadonlyMap<string, KeptAs>>(NONE);
  const key = `inbox-kept:${scope}/${conversation}`;
  const told = useRef(say);
  told.current = say;
  const board = useRef(own);
  board.current = own;
  const now = useRef({ key, kept });
  now.current = { key, kept };
  useEffect(() => {
    setKept(NONE);
    if (!on) return;
    let live = true;
    mini.kv.get(key, workspace).then((x) => { if (live) setKept((was) => new Map([...readKept(x), ...was])); }).catch(() => { /* only the small marks are missing */ });
    return () => { live = false; };
  }, [on, key, workspace]);

  const add = useCallback(async (line: string, keep: Keep): Promise<string | null> => {
    const problem = keepProblem(keep);
    if (problem) return problem;
    let got: Sent | null;
    try { got = keep.as === "task" ? await makeTask(keep, board.current) : await makeEvent(keep); }
    catch (e) { return (e as Error)?.message || FAILED[keep.as]; }
    if (!got) return "";
    if ("error" in got) return got.error;
    if (got.note) told.current(got.note);
    if (got.made && now.current.key === key) {
      const next = new Map(now.current.kept);
      next.delete(line);
      next.set(line, keep.as);
      setKept(next);
      mini.kv.set(key, keptRecord(next), workspace).catch(() => { /* the mark lasts until the conversation closes */ });
    }
    return null;
  }, [key, workspace]);
  return { kept, add };
}
