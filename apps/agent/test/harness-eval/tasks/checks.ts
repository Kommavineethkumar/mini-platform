/** Checks that tasks and jobs share. Each looks at what is in Mini, or at the words the person got. */
import type { Conversation, Run } from "../../../src/core/types";
import type { World } from "./world";

export interface Check { name: string; ok: boolean; saw?: string }
export interface Ended { answers: string[]; answer: string; runs: Run[]; run: Run; conversation: Conversation; modelCalls: number }

export const check = (name: string, ok: boolean, saw?: unknown): Check => ({ name, ok, ...(ok || saw === undefined ? {} : { saw: (typeof saw === "string" ? saw : JSON.stringify(saw)).slice(0, 300) }) });
/** Every message ended as a finished run. */
export const finished = (e: Ended) => check("every message was answered", e.runs.every((r) => r.status === "done"), e.runs.map((r) => `${r.status} ${r.reason ?? ""} ${r.error ?? ""}`));
export const says = (e: Ended, what: RegExp) => check(`the answer has ${what.source}`, what.test(e.answer), e.answer);
/** The run changed exactly this many things in Mini. */
export const changed = (w: World, n: number) => check(`${n || "no"} change${n === 1 ? "" : "s"} made`, w.changes.length === n, w.changes);
