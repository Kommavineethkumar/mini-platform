// What a model reads when an app's action fails: `Error (code): what happened. What to do next.` One short shape for
// every app, so a slip in the request is put right, a passing fault is tried once more, and a refusal stays final.
import { stableKey } from "./resilience";
import { sanitizeToolName } from "./tools";
import type { ActionInfo } from "./types";

/**
 * What a failure means for the next step:
 * `input` the request was wrong; `missing` nothing goes by that id or name; `state` the item is not in a state that allows it;
 * `refused` a person, a rule or a limit said no; `locked` the person's data is locked, in every app; `passing` it may work in a
 * moment; `busy` asked too often; `here` this device or window cannot do it; `broken` the app itself failed.
 */
export type FailureKind = "input" | "missing" | "state" | "refused" | "locked" | "passing" | "busy" | "here" | "broken";

const KINDS: Readonly<Record<string, FailureKind>> = {
  invalid_input: "input", invalid_argument: "input",
  not_found: "missing",
  conflict: "state",
  forbidden: "refused", denied: "refused", denied_by_rule: "refused", request_denied: "refused", request_expired: "refused",
  capability_not_declared: "refused", capability_not_granted: "refused", unauthenticated: "refused",
  timeout: "passing", timed_out: "passing", unavailable: "passing", temporarily_unavailable: "passing", busy: "passing", upstream_error: "passing", network_error: "passing",
  rate_limited: "busy",
  unsupported_role: "here", not_in_mini: "here",
};
/** Passing failures on the way to an app or back: what was asked for may still have happened. */
const CUT_OFF: ReadonlySet<string> = new Set(["timeout", "timed_out", "upstream_error", "network_error"]);
/** Reasons a host gives when what a person keeps in Mini cannot be read until they unlock it. */
const LOCKED: ReadonlySet<string> = new Set(["sealed_locked", "vault_locked"]);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export interface StepFailure { kind: FailureKind; code?: string; reason?: string; retryAfterMs?: number }

/** Reads a thrown error or an `error` answer. The host puts what an app threw one `detail` deeper, beside its stack. */
export function readFailure(error: unknown): StepFailure {
  const top = isRecord(error) || error instanceof Error ? (error as unknown as Record<string, unknown>) : {};
  const e = isRecord(top.error) ? top.error : top;
  const code = text(top.code) ?? text(e.code);
  let reason: string | undefined;
  let retryAfterMs = typeof top.retryAfterMs === "number" ? top.retryAfterMs : undefined;
  for (let d: unknown = e.detail, deep = 0; isRecord(d) && deep < 4; d = d.detail, deep++) {
    reason ??= text(d.reason);
    if (typeof d.retryAfterMs === "number") retryAfterMs ??= d.retryAfterMs;
  }
  const kind = reason && LOCKED.has(reason) ? "locked" : (code && KINDS[code]) || "broken";
  return { kind, ...(code ? { code } : {}), ...(reason ? { reason } : {}), ...(retryAfterMs !== undefined && retryAfterMs >= 0 ? { retryAfterMs } : {}) };
}

/** A change that failed this way may have landed all the same, so it is not sent again before somebody has looked. */
export const mayHaveLanded = (action: Pick<ActionInfo, "sideEffect">, failure: StepFailure): boolean =>
  action.sideEffect !== "none" && failure.kind === "passing" && CUT_OFF.has(failure.code ?? "");

// ---------------------------------------------------------------- what is wrong with a request

const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const shown = (v: unknown): string => { const s = JSON.stringify(v) ?? String(v); return s.length > 60 ? `${s.slice(0, 60)}…` : s; };
const MOST_PROBLEMS = 6;
const MOST_CHOICES = 12;

/**
 * Every way `value` misses `schema`, each naming its field: the whole list at once, so one more try is enough. `sizes: false`
 * leaves out how long a text or list may be, which some apps cut to size themselves.
 */
export function inputProblems(value: unknown, schema: unknown, at = "", sizes = true): string[] {
  if (!isRecord(schema)) return [];
  const name = at || "the input";
  if (Array.isArray(schema.enum) && !schema.enum.some((v) => JSON.stringify(v) === JSON.stringify(value))) {
    return [`${name} must be one of ${schema.enum.slice(0, MOST_CHOICES).map((v) => JSON.stringify(v)).join(", ")}${schema.enum.length > MOST_CHOICES ? ", …" : ""}, not ${shown(value)}`];
  }
  const want = typeof schema.type === "string" ? schema.type : undefined;
  if (!want) return [];
  const got = typeOf(value);
  if (want === "integer" ? !Number.isInteger(value) : want !== got) return [`${name} must be ${/^[aeiou]/.test(want) ? "an" : "a"} ${want}, not ${got === "null" ? "null" : shown(value)}`];
  const out: string[] = [];
  const limit = (key: string, over: (n: number) => boolean, words: (n: number) => string) => { const n = schema[key]; if (typeof n === "number" && over(n)) out.push(`${name} ${words(n)}`); };
  if (isRecord(value)) {
    const props = isRecord(schema.properties) ? schema.properties : {};
    for (const k of Array.isArray(schema.required) ? schema.required : []) {
      if (typeof k !== "string" || k in value) continue;
      const hint = isRecord(props[k]) ? text(props[k].description) : undefined;
      out.push(`${at ? `${at}.` : ""}${k} is missing${hint ? ` (${hint.length > 100 ? `${hint.slice(0, 100)}…` : hint.replace(/\.$/, "")})` : ""}`);
    }
    for (const [k, v] of Object.entries(value)) {
      // The host takes `null` for "not given".
      if (v === null && k in props) continue;
      if (k in props) out.push(...inputProblems(v, props[k], `${at ? `${at}.` : ""}${k}`, sizes));
      else if (schema.additionalProperties === false) out.push(`${at ? `${at}.` : ""}${k} is not a field of this action`);
    }
  } else if (Array.isArray(value)) {
    if (sizes) {
      limit("minItems", (n) => value.length < n, (n) => `needs at least ${n} items`);
      limit("maxItems", (n) => value.length > n, (n) => `takes at most ${n} items`);
    }
    value.forEach((v, i) => { if (out.length < MOST_PROBLEMS) out.push(...inputProblems(v, schema.items, `${at}[${i}]`, sizes)); });
  } else if (typeof value === "string") {
    if (!sizes) return out;
    limit("minLength", (n) => value.length < n, (n) => `needs at least ${n} characters`);
    limit("maxLength", (n) => value.length > n, (n) => `takes at most ${n} characters, not ${value.length}`);
  } else if (typeof value === "number") {
    limit("minimum", (n) => value < n, (n) => `must be ${n} or more`);
    limit("maximum", (n) => value > n, (n) => `must be ${n} or less`);
  }
  return out;
}

/** The problems and the fields an action takes, as the end of an error about its input. */
export function inputHint(input: unknown, schema: unknown): string {
  const problems = inputProblems(input, schema);
  const s = isRecord(schema) ? schema : {};
  const required = Array.isArray(s.required) ? s.required.filter((x): x is string => typeof x === "string") : [];
  const properties = isRecord(s.properties) ? Object.keys(s.properties) : [];
  const wrong = problems.length ? ` To put right: ${problems.slice(0, MOST_PROBLEMS).join("; ")}${problems.length > MOST_PROBLEMS ? "; …" : ""}.` : "";
  const fields = required.length || properties.length ? ` Expected input: required keys [${required.slice(0, 12).join(", ")}]; properties [${properties.slice(0, 20).join(", ")}].` : "";
  return wrong + fields;
}

// ---------------------------------------------------------------- where to look something up

const FINDS = /^(?:search|list|find|lookup|all|recent|recall)$/;
/** Lists made for a screen or for one other app: not where a model looks something up. */
const NOT_FOR_LOOKUP = /\.(?:widget|launcher|import|undo|dates|team)\./;
/** Lists of copies that Mini kept, and rows for another app: only for an action on one of those. */
const ONLY_ITS_OWN = new Set(["copy", "kept"]);
const partsOf = (id: string) => id.replace(/\.v\d+$/, "").split(".");
/** `note` for `notes` and `dish` for `dishes`, so an action on one thing meets the list of them. */
const one = (w: string) => w.toLowerCase().replace(/(ch|sh|x)es$/, "$1").replace(/s$/, "");

/** The reads of the same app that list or find what `action` works on, nearest first: where an id that was not found comes from. */
export function lookupsFor(action: ActionInfo, offered: readonly ActionInfo[], most = 2): ActionInfo[] {
  const mine = new Set(partsOf(action.id).map(one));
  return offered
    .filter((a) => a.appId === action.appId && a.id !== action.id && a.sideEffect === "none" && a.handler !== "ui" && !NOT_FOR_LOOKUP.test(a.id) && partsOf(a.id).some((w) => FINDS.test(w)) && partsOf(a.id).every((w) => !ONLY_ITS_OWN.has(w) || mine.has(w)))
    .map((a) => { const parts = partsOf(a.id); return { a, shared: parts.filter((w) => mine.has(one(w))).length, size: parts.length }; })
    .filter((x, _i, all) => x.shared === Math.max(...all.map((y) => y.shared)))
    // The app's own list (`workouts.recent`) before a list of something else in it (`workouts.exercise.list`).
    .filter((x, _i, all) => x.shared > 1 || x.size === Math.min(...all.map((y) => y.size)))
    .sort((x, y) => x.size - y.size || x.a.id.localeCompare(y.a.id))
    .slice(0, most).map((x) => x.a);
}

/**
 * A name given where an action takes an id. Apps answer `That bill is not there any more.`, which is true of an id that was read
 * before; of a name it only says that the wrong thing was handed over, and the person would hear that their bill is gone.
 */
export function nameForId(input: unknown, schema: unknown): string {
  const props = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
  for (const [k, v] of Object.entries(isRecord(input) ? input : {})) {
    // An id that an app gives has a number or a prefix (`n_shop`) in it. Some take the name in the same field, and say so.
    if (!/^(?:id|\w+Id)$/.test(k) || typeof v !== "string" || !v || /[\d_]/.test(v) || /\bname\b/i.test(text(isRecord(props[k]) ? props[k].description : undefined) ?? "")) continue;
    return ` ${k} takes an id and ${shown(v)} reads like a name, so this does not mean that it is gone:`;
  }
  return "";
}

// ---------------------------------------------------------------- the words

export interface FailedCall { action: ActionInfo; input: unknown; message: string; failure: StepFailure; offered: readonly ActionInfo[]; retried?: boolean }

function next({ action, input, failure, offered, retried }: FailedCall): string {
  const reads = action.sideEffect === "none";
  switch (failure.kind) {
    case "input": {
      const named = nameForId(input, action.input), names = named ? lookupsFor(action, offered).map((a) => sanitizeToolName(a.id)) : [];
      return names.length ? `${named} look it up with ${names.join(" or ")}.${inputHint(input, action.input)}` : inputHint(input, action.input);
    }
    case "missing": {
      const names = lookupsFor(action, offered).map((a) => sanitizeToolName(a.id));
      const named = nameForId(input, action.input);
      if (named && names.length) return `${named} look it up with ${names.join(" or ")}. If nothing there fits, say so.`;
      return names.length ? ` Do not guess another id or name: look it up with ${names.join(" or ")}. If it is not there, say so.` : " Do not guess another id or name. Use one that an earlier result gave you, or say that it was not found.";
    }
    case "state": return " The same call will fail the same way: read how things stand now, then decide whether something else is needed.";
    case "refused": return ` This is a refusal, not a fault. Do not retry ${action.id} or reach the same thing another way; continue without it or tell the person what you could not do.`;
    case "locked": return " This holds for every app, so do not try others. Stop and ask the person to unlock Mini.";
    case "passing": return mayHaveLanded(action, failure)
      ? " It may have gone through all the same. Check whether it did before you call it again."
      : ` ${retried ? "Mini already tried this twice. " : ""}This kind of failure is often temporary${reads ? " and the call changes nothing" : ""}: go on with what does not need it, then make the same call once more. If it fails again and it only looks something up, find another tool that can get the same thing before you report it; never send or change something another way instead.`;
    case "busy": return `${failure.retryAfterMs ? ` It can be asked again in ${Math.ceil(failure.retryAfterMs / 1000)} s.` : ""} Go on with what does not need it, and make fewer calls.`;
    case "here": return " It cannot work on this device or without Mini's window, so do not retry it. Use another way you have, or tell the person.";
    case "broken": return " The same call will most likely fail again: change what the message names, use another action, or tell the person what did not work.";
  }
}

/** `Error (code): message. What to do next.` */
export function failureForModel(call: FailedCall): string {
  const said = call.message.trim();
  return `${call.failure.kind === "refused" ? "Denied" : "Error"} (${call.failure.code ?? "invoke_failed"}): ${said}${/[.!?]$/.test(said) ? "" : "."}${next(call)}`;
}

// ---------------------------------------------------------------- the same failing call again

/** How long a call that failed is not sent again while nothing changed. After that the world outside may have. */
export const HOLD_MS = 30_000;

/**
 * Calls of this run that failed in a way a repeat cannot mend. The very same call is answered here instead of being sent
 * again, until the run has changed something, some time has passed or the person has written. A refusal is final: only the
 * person's own words lift it, so nobody is asked the same thing twice.
 */
export class FailedCalls {
  private kept = new Map<string, { failure: StepFailure; at: number }>();

  note(action: string, input: unknown, failure: StepFailure, at: number): void {
    if (failure.kind === "passing" || failure.kind === "busy") return;
    this.kept.set(stableKey(action, input), { failure, at });
  }

  /** What the model is told instead of the call being sent, or nothing when it may go. */
  held(action: string, input: unknown, at: number): string | undefined {
    const was = this.kept.get(stableKey(action, input));
    if (!was) return undefined;
    if (was.failure.kind === "refused") return `Denied (${was.failure.code ?? "denied"}): not sent again. This exact ${action} call was already refused in this run. Continue without it, or tell the person what you could not do.`;
    if (at - was.at >= HOLD_MS) return undefined;
    return `Error (${was.failure.code ?? "invoke_failed"}): not sent again. This exact ${action} call just failed and nothing has changed since. Change the input, find another way, or give your answer and say what did not work.`;
  }

  /** The run changed something, so a call that failed over how things stood may work now. */
  changed(): void { for (const [key, was] of this.kept) if (was.failure.kind !== "refused") this.kept.delete(key); }
  /** The person wrote: what they refused or could not do may be allowed now. */
  personWrote(): void { this.kept.clear(); }
}

/**
 * A result that arrived whole and says the work failed: a connected server's `isError`, or `ok: false` with its error. The
 * words are for the step and the person's notice, so an outside server's own text is not among them; the model reads the result.
 */
export function saidItFailed(output: unknown): string | undefined {
  if (!isRecord(output)) return undefined;
  if (output.isError === true) return "The tool answered with an error.";
  return output.ok === false ? (isRecord(output.error) ? text(output.error.message) : text(output.error)) : undefined;
}

const DONE_WORDS = ["ok", "saved", "deleted", "removed", "created", "added", "updated", "moved", "restored", "done"] as const;
/** A change that answered that it changed nothing (`{ "saved": false }`): sending it again is not a repeat of work done. */
export const changedNothing = (output: unknown): boolean => isRecord(output) && DONE_WORDS.some((w) => output[w] === false);
