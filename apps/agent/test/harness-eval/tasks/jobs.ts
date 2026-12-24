/**
 * Jobs that go across apps. Each file in `jobs/` holds some, with the score they keep beside it (`<file>.score.json`), so two
 * people who add jobs never touch the same file. How to write one: README.md, "Jobs across apps".
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Check, Ended } from "./checks";
import type { EvalTask } from "./tasks";
import type { Did, Settings, WholeMini } from "./whole";

export interface Job extends Omit<EvalTask, "group" | "home" | "prepare" | "check"> {
  /** Files and pages, and what `World` still plays by hand (`board`). Everything else is in `did`. */
  home?: Pick<EvalTask["home"], "files" | "pages" | "board">;
  /** Settings the person changed, by app folder. Everything else is as it is after an install. */
  settings?: Settings;
  /** What the person did in their apps before, as those apps' own actions, in order. */
  did: Did[];
  prepare?: (w: WholeMini) => void;
  /** Look at Mini with `w.see(action, input)`, which reads as the person, or at `w.files`, `w.changes` and `w.questions`. */
  check: (w: WholeMini, e: Ended) => Check[] | Promise<Check[]>;
}

/** When a reminder comes, as local time (`2026-03-14T15:00`). */
export const at = (reminder: { nextAt: number }): string => new Date(reminder.nextAt).toISOString().slice(0, 16);

const DIR = join(__dirname, "jobs");
export interface JobFile { name: string; jobs: Job[] }
export async function jobFiles(): Promise<JobFile[]> {
  const names = readdirSync(DIR).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3)).sort();
  return Promise.all(names.map(async (name) => ({ name, jobs: ((await import(/* @vite-ignore */ join(DIR, `${name}.ts`))) as { JOBS: Job[] }).JOBS })));
}
