// Notes' side of a note that runs (@mini/sdk/runs): ask the engine app (Recipes for a recipe note, Moldable for a notebook
// note) to run the note's text, stop it, and list the note's last runs. Pure apart from the functions it is given, so the
// run block and the tests run the same code.
//
// What this never does: keep an engine's answer anywhere but the run block's memory, hand it to Notes' worker, or run
// or schedule anything without the person's press. Only the view calls `run`, `stop` and `schedule` (RunBlock.tsx, from
// the Run, Stop and Schedule buttons); Notes' worker has no code that names these actions (test/runs.worker.test.ts reads
// its source to be sure).
import {
  RUN_ACTIONS, parseNoteSchedule, parseNotebookRun, parseRecipeRun, parseRuns,
  type NoteScheduleForm, type NoteScheduleView, type NotebookRunView, type RecipeRunView, type RunKind,
} from "@mini/sdk/runs";

/** What a run's answer is, by kind. */
export type RunView<K extends RunKind> = K extends "recipe" ? RecipeRunView : NotebookRunView;

/** Why a run did not happen, in the run block's words (`failureText`). */
export type RunFailure =
  /** The engine app is not installed, switched off, or does not apply here. */
  | "absent"
  /** Notes may not call it (an older grant, or the person took it away). */
  | "not_allowed"
  /** A rule the person or the organization made blocks it. */
  | "refused"
  /** The person said no to the request, or nobody answered in time. */
  | "denied"
  /** The engine read the note and said what is wrong with it. */
  | "invalid"
  | "timeout"
  /** The person pressed Stop while it waited for a decision. */
  | "cancelled"
  | "error";
export type RunOutcome<T> = { ok: true; run: T } | { ok: false; reason: RunFailure; message: string };

/** An `InvokeResponse` (sdk/types), structurally. */
type Invoked = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: { code?: string; message?: string } };

export interface RunsDeps {
  /** The action catalogue: `actions.invoke` op `list`. */
  catalog(): Promise<unknown>;
  /** One call as Notes that never waits for a person (reads). */
  invoke(action: string, input: unknown): Promise<Invoked>;
  /**
   * One call as Notes that waits for a person's decision when a rule asks (a run, a stop, a schedule): the person pressed
   * the button. `waiting` is told when it waits for the person's OK (true) and when the OK came and it goes ahead (false);
   * `signal` ends the wait at once.
   */
  invokeOrWait(action: string, input: unknown, signal?: AbortSignal, waiting?: (now: boolean) => void): Promise<Invoked>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Is the engine's run action in the catalogue, from the engine app itself? */
export function engineIn(catalog: unknown, kind: RunKind): boolean {
  const list = Array.isArray(catalog) ? catalog : isObj(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [];
  const want = RUN_ACTIONS[kind];
  return list.some((a) => isObj(a) && a.id === want.run && a.appId === want.app);
}

const strip = (m: string) => m.replace(/^(Error|TypeError|worker_error):\s*/i, "").slice(0, 400);

/** A thrown call or a denied answer, as a failure in plain words. */
export function failureOf(kind: RunKind, e: unknown): { reason: RunFailure; message: string } {
  const engine = RUN_ACTIONS[kind].appName;
  const code = isObj(e) && typeof e.code === "string" ? e.code : "";
  const message = isObj(e) && typeof e.message === "string" ? e.message : String(e ?? "");
  const detail = isObj(e) && isObj(e.detail) ? e.detail : {};
  switch (code) {
    case "not_found": return { reason: "absent", message: `${engine} is not installed or is switched off here.` };
    case "forbidden":
      if (detail.reason === "action_not_declared") return { reason: "not_allowed", message: `Notes may not run ${engine} yet. Update Notes and allow what it asks for.` };
      return { reason: "refused", message: strip(message) || `${engine} said no.` };
    case "capability_not_granted":
    case "capability_not_declared": return { reason: "not_allowed", message: `Notes may not run ${engine} yet. Update Notes and allow what it asks for.` };
    // The host names the action id ("A rule blocks recipes.note.run.v1."): say it in the person's words instead
    case "denied_by_rule": return { reason: "refused", message: "One of your rules blocks this, so nothing ran. You can change it in Settings, under Trust." };
    case "request_denied": return { reason: "denied", message: "You said no, so nothing ran." };
    case "request_expired": return { reason: "denied", message: "Nobody answered the request in time, so nothing ran." };
    case "timeout": return { reason: "timeout", message: "That took too long. It may still be running; its result shows under Recent runs when it ends." };
    case "invalid_input":
    case "worker_error": return { reason: "invalid", message: strip(message) };
    default: return { reason: "error", message: strip(message) || "Something went wrong. Try again." };
  }
}

/** A schedule call that failed, in plain words: as a run's failure, but about scheduling. */
export function scheduleFailureOf(e: unknown): { reason: RunFailure; message: string } {
  const f = failureOf("recipe", e);
  if (f.reason === "not_allowed") return { ...f, message: "Notes may not schedule a note in Recipes yet. Update Notes and allow what it asks for." };
  const message = isObj(e) && typeof e.message === "string" ? e.message : "";
  // Recipes is here, but this Mini cannot run routines
  if (f.reason === "absent" && /routines/i.test(message)) return { reason: "error", message: strip(message) };
  if (f.reason === "denied" || f.reason === "refused") return { ...f, message: f.message.replace("nothing ran", "nothing was scheduled") };
  return f;
}

/** The engine's answer as a run, or a failure. */
function outcome<K extends RunKind>(kind: K, r: Invoked): RunOutcome<RunView<K>> {
  if (r.status === "ok") {
    const run = (kind === "recipe" ? parseRecipeRun(r.output) : parseNotebookRun(r.output)) as RunView<K> | null;
    return run ? { ok: true, run } : { ok: false, reason: "error", message: `${RUN_ACTIONS[kind].appName} answered something Notes cannot show.` };
  }
  if (r.status === "denied") return { ok: false, ...failureOf(kind, r.error ?? {}) };
  return { ok: false, reason: "denied", message: "It is still waiting for your OK in Requests." };
}

/** A note's last runs, and its schedule (recipe notes only; null when it has none or it cannot be read). */
export interface RunHistory<K extends RunKind> { runs: RunView<K>[]; schedule: NoteScheduleView | null }

/** What the Schedule form sends: the note's text now (the copy that runs), when, and the input values. */
export interface ScheduleRequest { noteId: string; text: string; schedule: NoteScheduleForm; inputs: Record<string, string>; tzOffsetMinutes: number; timeZone?: string }
export type ScheduleOutcome = { ok: true; schedule: NoteScheduleView | null } | { ok: false; reason: RunFailure; message: string };

export interface RunsClient {
  /** Is the engine there now? Never rejects: a catalogue that cannot be read is "unknown" (Run stays on and says why it failed). */
  available(kind: RunKind): Promise<"ready" | "absent" | "unknown">;
  /** Run the note's text now. Only the Run button calls this. Never rejects. `waiting`: a rule asks the person first (true), then it goes ahead (false). */
  run<K extends RunKind>(kind: K, input: Record<string, unknown>, signal?: AbortSignal, waiting?: (now: boolean) => void): Promise<RunOutcome<RunView<K>>>;
  /** Ask the engine to stop the run with this key. Only the Stop button calls this. Never rejects; true when it is stopping. */
  stop(kind: RunKind, runKey: string, waiting?: (now: boolean) => void): Promise<boolean>;
  /** The note's last runs as the engine kept them, newest first, and its schedule. Never rejects (nothing, when they cannot be read). */
  history<K extends RunKind>(kind: K, noteId: string): Promise<RunHistory<K>>;
  /** Schedule a recipe note (a copy of its text now), change it, or stop it (`stop`). Only the schedule buttons call this. Never rejects. */
  schedule(request: ScheduleRequest | { noteId: string; stop: true }, waiting?: (now: boolean) => void): Promise<ScheduleOutcome>;
}

export function createRunsClient(deps: RunsDeps): RunsClient {
  return {
    async available(kind) {
      try { return engineIn(await deps.catalog(), kind) ? "ready" : "absent"; } catch { return "unknown"; }
    },
    async run(kind, input, signal, waiting) {
      try { return outcome(kind, await deps.invokeOrWait(RUN_ACTIONS[kind].run, input, signal, waiting)); }
      catch (e) {
        if (signal?.aborted) return { ok: false, reason: "cancelled", message: "Stopped before it started." };
        return { ok: false, ...failureOf(kind, e) };
      }
    },
    async stop(kind, runKey, waiting) {
      try {
        const r = await deps.invokeOrWait(RUN_ACTIONS[kind].stop, { runKey }, undefined, waiting);
        return r.status === "ok" && isObj(r.output) && r.output.stopping === true;
      } catch { return false; }
    },
    async history<K extends RunKind>(kind: K, noteId: string): Promise<RunHistory<K>> {
      try {
        const r = await deps.invoke(RUN_ACTIONS[kind].runs, { noteId });
        if (r.status !== "ok") return { runs: [], schedule: null };
        const runs: (RecipeRunView | NotebookRunView)[] = kind === "recipe" ? parseRuns(r.output, parseRecipeRun) : parseRuns(r.output, parseNotebookRun);
        const schedule = kind === "recipe" && isObj(r.output) ? parseNoteSchedule(r.output.schedule) : null;
        return { runs: runs as RunView<K>[], schedule };
      } catch { return { runs: [], schedule: null }; }
    },
    async schedule(request, waiting) {
      try {
        const r = await deps.invokeOrWait(RUN_ACTIONS.recipe.schedule, request, undefined, waiting);
        if (r.status === "ok") {
          const out = isObj(r.output) ? r.output : {};
          if (out.schedule === null) return { ok: true, schedule: null };
          const schedule = parseNoteSchedule(out.schedule);
          return schedule ? { ok: true, schedule } : { ok: false, reason: "error", message: "Recipes answered something Notes cannot show." };
        }
        if (r.status === "denied") return { ok: false, ...scheduleFailureOf(r.error ?? {}) };
        return { ok: false, reason: "denied", message: "It is still waiting for your OK in Requests." };
      } catch (e) { return { ok: false, ...scheduleFailureOf(e) }; }
    },
  };
}

/** A key for one run, so Stop can name it before the run answers: 16 letters and digits. */
export function newRunKey(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return [...random(16)].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}
