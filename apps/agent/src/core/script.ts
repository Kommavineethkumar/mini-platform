// Many small steps in one go: the model writes a short script in place of one call per item, and gets back only the outcome.
//
// The rule that keeps it honest: a script looks, and writes down what it would change. It never changes anything itself. When
// it has ended, its list is final. The list is checked whole, shown, and then carried out one change after another, each
// through the very call a model's own step takes (`execTool` in loop.ts): the same rules, hooks, questions, guard against other
// people's words, way back and limits of the app. So no yes can be used for something that was not on the list.
// Design: docs/design/agent-scripts.md. The engine is core/script-engine.ts.
import { validateArguments } from "./gate";
import { coerceArguments } from "./tool-repair";
import { runHere, STOPPED, type ScriptEngine, type WrittenChange } from "./script-engine";
import { fill, inPlace, known, pathKey, pathName, type Scalar, type Use } from "./script-later";
import { knownToLack, pathsOf } from "./together";
import type { WebCheck } from "./guard";
import type { ActionInfo, ToolSpec } from "./types";
import { AGENT_APP_ID } from "./types";
import { RUN_SCRIPT } from "./virtual-names";

export const MAX_SCRIPT_CHARS = 20_000;
/** Reads at the same time, as many as in one reply of the model (loop.ts). */
const READS_AT_ONCE = 5;
/** Changes that fail one after another before the rest is left alone: the list rests on something that is not so. */
const MAX_FAILED_IN_A_ROW = 3;
const BROWSER_APP = "dev.mini.browser";
const COMMANDS = /(?:^|\.)(?:terminal|command|process|bash_background)(?:\.|$)/i;

export function scriptSpec(): ToolSpec {
  return {
    name: RUN_SCRIPT,
    description:
      "Do the same thing to many items (about 5 or more) in one step, instead of a call for each: write a short JavaScript script, and only what it returns comes back. Load the tools it needs first. await read(tool, input) gives a tool's result; change(tool, input) puts a change on a list, which is made exactly as listed after the script has ended. It returns a stand-in for the answer: a later change can take one field of it whole, like { to: folder.path }. No imports, files, network or timers.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 80, description: "What it does, in plain words; the person sees it." },
        script: { type: "string", minLength: 1, maxLength: MAX_SCRIPT_CHARS },
      },
      required: ["title", "script"],
    },
  };
}

/** One change of the list, checked. */
export interface ListedChange {
  n: number;
  action: ActionInfo;
  name: string;
  input: Record<string, unknown>;
  line: string;
  /** The places in `input` that wait for what an earlier change gives back; a label stands there until then. */
  uses: Use[];
  /** The fields of its own answer that something after it waits for. */
  gives: string[][];
}

export interface CallEnd {
  /** It ran and gave an answer. */
  ok: boolean;
  output?: unknown;
  /** What the model would have read. */
  content: string;
  /** The fields of its answer that the list waits for (`ListedChange.gives`), by their path. */
  gave?: Record<string, Scalar>;
  /** Not one bad item but a no: a person, a rule, a plan or a stop point. What is left of the list is not tried. */
  refused?: boolean;
  /** The answer holds words that are not the person's (guard.ts). */
  check?: WebCheck;
  /** What Mini says beside them when they give orders. */
  warning?: string;
}

export interface ScriptHost {
  /** The loaded tool of this name, or why there is none. */
  tool(name: string): { name: string; action: ActionInfo } | string;
  call(tool: { name: string; action: ActionInfo }, input: unknown, change?: ListedChange): Promise<CallEnd>;
  /** The list is final: show it, and ask where a question is due. Words when nothing on it may be done. */
  listed(changes: readonly ListedChange[]): Promise<string | undefined>;
  /** Why the rest should not be done any more, looked at before each change. */
  halted(): string | undefined;
  title(action: ActionInfo, input: unknown): string;
  /** Nothing is really made (a dry run), so nothing is given back either. */
  pretend?: boolean;
  engine?: ScriptEngine;
  signal?: AbortSignal;
}

export interface ScriptResult {
  ok: boolean;
  /** For the model. */
  output: Record<string, unknown>;
  /** One line for the person. */
  summary: string;
  checks: WebCheck[];
  warnings: string[];
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneLine = (v: unknown, n: number) => { const s = String(v).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Names of things by their id, out of what the script read: a list says "Rent", never only "b_rent". */
export class ItemNames {
  private readonly names = new Map<string, string>();
  note(v: unknown, depth = 0): void {
    if (depth > 6 || this.names.size > 5000) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 2000)) this.note(x, depth + 1); return; }
    if (!isPlain(v)) return;
    const name = v.title ?? v.name ?? v.what ?? v.text ?? v.label;
    if (typeof v.id === "string" && typeof name === "string" && name.trim()) this.names.set(v.id, oneLine(name, 60));
    for (const x of Object.values(v)) if (typeof x === "object") this.note(x, depth + 1);
  }
  of(id: unknown): string | undefined { return typeof id === "string" ? this.names.get(id) : undefined; }
}

const NAMING = new Set(["url", "title", "path", "query", "q", "name", "command"]);
const words = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();

/** One change in a line: what it does, to which thing, and what it would write. */
export function changeLine(title: string, input: Record<string, unknown>, names: ItemNames): string {
  const thing = names.of(input.id);
  const has = title.includes(" · ");
  const rest = Object.entries(input).filter(([k, v]) => k !== "id" && !(has && NAMING.has(k) && title.includes(oneLine(v, 20).replace(/…$/, ""))) && v !== null && v !== undefined && v !== "")
    .map(([k, v]) => { const said = names.of(v) ?? (typeof v === "object" ? oneLine(JSON.stringify(v), 60) : typeof v === "boolean" ? (v ? "yes" : "no") : oneLine(v, 60)); return `${words(k)}: ${said}`; });
  // Said short here; the list the person opens has each input whole (loop.ts).
  const more = rest.length > 5 ? [...rest.slice(0, 5), `${rest.length - 5} more`] : rest;
  return [title, thing ?? (typeof input.id === "string" ? oneLine(input.id, 70) : ""), more.join(", ")].filter(Boolean).join(" · ");
}

/** The shape of a value in a few words, so a script that guessed a field wrong is mended in one go. */
export function shapeOf(v: unknown, depth = 0): string {
  if (Array.isArray(v)) return v.length ? `[${shapeOf(v[0], depth + 1)}]` : "[]";
  if (!isPlain(v)) return v === null ? "null" : typeof v;
  const keys = Object.keys(v);
  if (depth > 2) return "{…}";
  return `{${keys.slice(0, 14).map((k) => (typeof v[k] === "object" && v[k] !== null ? `${k}: ${shapeOf(v[k], depth + 1)}` : k)).join(", ")}${keys.length > 14 ? ", …" : ""}}`;
}

/** Why an action has no place in a script, or undefined. */
function notInScripts(a: ActionInfo, changes: boolean): string | undefined {
  if (a.appId === BROWSER_APP || a.id.startsWith("browser.")) return "Web pages are not read or changed from a script. Use the browser's own tools.";
  if (COMMANDS.test(a.id)) return "Commands are not run from a script. Use their own tool.";
  if (changes && a.sideEffect === "none") return `${a.id} only reads. Use await read(...) for it.`;
  if (!changes && a.sideEffect !== "none") return `${a.id} changes something. Use change(...) for it: it is done after the script has ended.`;
  if (changes && a.appId === AGENT_APP_ID) return "The agent's own memory is not changed from a script.";
  return undefined;
}

/** The part of a schema that `at` leads to, or undefined when it does not say. */
function schemaAt(schema: unknown, at: readonly (string | number)[]): unknown {
  return at.reduce<unknown>((s, key) => {
    if (!isPlain(s)) return undefined;
    if (s.type === "array" || typeof key === "number") return key === "length" ? { type: "integer" } : /^\d+$/.test(String(key)) ? s.items : undefined;
    return isPlain(s.properties) && Object.hasOwn(s.properties, key) ? s.properties[key] : undefined;
  }, schema);
}
/** Something that fits in a place whose value is not known yet, so that the rest of the input can be checked. */
function sample(schema: unknown): unknown {
  const s = isPlain(schema) ? schema : {};
  if (Array.isArray(s.enum)) return s.enum[0];
  if (s.type === "number" || s.type === "integer") {
    const n = typeof s.minimum === "number" ? s.minimum : typeof s.maximum === "number" ? s.maximum : 1;
    return s.type === "number" ? n : typeof s.minimum === "number" ? Math.ceil(n) : Math.floor(n);
  }
  return s.type === "boolean" ? true : "x".repeat(Math.max(1, typeof s.minLength === "number" ? s.minLength : 1));
}
const SINGLE = new Set(["string", "number", "integer", "boolean"]);
const typeOf = (schema: unknown) => (isPlain(schema) && typeof schema.type === "string" ? schema.type : undefined);
/** Why a place can't take this field of an earlier change's answer, as far as both apps say what they take and give. */
function badUse(u: Use, source: ListedChange | undefined, target: unknown): string | undefined {
  // Its own mistake is said for the source.
  if (!source) return undefined;
  const gives = (source.action as { output?: unknown }).output, given = typeOf(schemaAt(gives, u.path)), takes = typeOf(target);
  const has = `It has: ${(pathsOf(gives) ?? []).slice(0, 12).join(", ") || "nothing that is known before"}`;
  if (!u.path.length || (given && !SINGLE.has(given))) return `it hands on ${u.path.length ? `"${pathName(u.path)}" of` : ""} what change ${u.from} gives back as a whole, and only one single field of it can be. ${has}`.replace("on  ", "on ");
  if (knownToLack(gives, u.path)) return `what change ${u.from} (${source.action.id}) gives back has no "${pathName(u.path)}". ${has}`;
  const number = (t: string) => t === "number" || t === "integer";
  return given && takes && given !== takes && !(number(given) && number(takes)) ? `"${pathName(u.path)}" of change ${u.from} is ${given === "integer" ? "an" : "a"} ${given}, and this takes a ${takes}` : undefined;
}
/** What stands in a line where a value is still to come: the new thing by its name, or the change that gives it. */
function toCome(source: ListedChange | undefined): string {
  if (!source) return "";
  const [what = "", which = ""] = source.line.split(" · "), name = oneLine(which.replace(/^[a-z ]{1,20}: /, ""), 40);
  return name && /\.(create|add|new|make|copy|import)\b/.test(source.action.id) ? `the new “${name}”` : `from “${oneLine([what, which].filter(Boolean).join(" · "), 50)}”`;
}

/** The whole list checked before any of it is done: one bad entry, and nothing is. */
export function checkList(written: readonly WrittenChange[], host: Pick<ScriptHost, "tool" | "title">, names: ItemNames): { changes: ListedChange[] } | { error: string } {
  const changes: ListedChange[] = [], seen = new Set<string>(), wrong: string[] = [];
  const numbered = new Map<number, ListedChange>();
  for (const [i, w] of written.entries()) {
    const bad = (why: string) => { wrong.push(`change ${i + 1} (${oneLine(w.tool, 60)}): ${why}`); };
    const t = host.tool(w.tool);
    if (typeof t === "string") { bad(t); continue; }
    const why = notInScripts(t.action, true);
    if (why) { bad(why); continue; }
    const uses = w.uses ?? [];
    const badly = uses.flatMap((u) => badUse(u, numbered.get(u.from), schemaAt(t.action.input, u.at)) ?? [])[0];
    if (badly) { bad(badly); continue; }
    // A value that is still to come is left out of this check: the call itself is checked again once it is there.
    const whole = (v: unknown) => fill(v, uses, (u) => sample(schemaAt(t.action.input, u.at)));
    const input = validateArguments(whole(w.input), t.action.input) ? w.input : coerceArguments(w.input, t.action.input);
    if (!isPlain(input) || !inPlace(input, uses) || !validateArguments(whole(input), t.action.input)) { bad(`its input ${JSON.stringify(w.input).slice(0, 200)} does not fit the tool's schema`); continue; }
    const key = JSON.stringify([t.action.id, input, uses]);
    if (seen.has(key)) { bad("the very same change is already on the list"); continue; }
    seen.add(key);
    const said = fill(input, uses, (u) => toCome(numbered.get(u.from))) as Record<string, unknown>;
    const change: ListedChange = { n: i + 1, action: t.action, name: t.name, input, line: changeLine(host.title(t.action, said), said, names), uses, gives: [] };
    for (const u of uses) wants(numbered.get(u.from), u);
    numbered.set(change.n, change);
    changes.push(change);
  }
  if (!wrong.length) return { changes };
  return { error: `Nothing was changed, because the list is not right: ${wrong.slice(0, 5).join("; ")}${wrong.length > 5 ? `; and ${wrong.length - 5} more` : ""}.` };
}

function wants(source: ListedChange | undefined, u: Use): void {
  if (source && u.path.length && !source.gives.some((p) => pathKey(p) === pathKey(u.path))) source.gives.push(u.path);
}

/** The question before a long list: its first lines, and how many more there are. At most `max` characters. */
export function listQuestion(title: string, changes: readonly ListedChange[], max = 900): string {
  let shown = 0;
  const head = `${oneLine(title, 80)}. Make ${changes.length === 1 ? "this change" : `these ${changes.length} changes`}?`;
  // One kind of change is named once, not on every line.
  const kind = changes[0]?.line.split(" · ", 1)[0] ?? "";
  const same = changes.length > 1 && changes.every((c) => c.line.startsWith(`${kind} · `));
  const lines: string[] = same ? [`${kind}:`] : [];
  let size = head.length + 60 + (lines[0]?.length ?? 0);
  for (const c of changes) {
    const line = `• ${oneLine(same ? c.line.slice(kind.length + 3) : c.line, 110)}`;
    if (shown >= 8 || size + line.length > max) break;
    lines.push(line);
    shown++;
    size += line.length + 1;
  }
  const more = changes.length - shown;
  // The card draws what follows an empty line smaller, under the question.
  return `${head}\n\n${[...lines, ...(more ? [`And ${more} more. The whole list is above.`] : [])].join("\n")}`;
}

export async function runScript(input: { script: string }, host: ScriptHost): Promise<ScriptResult> {
  const names = new ItemNames(), checks: WebCheck[] = [], warnings: string[] = [];
  let lastRead = "", reads = 0;
  const heed = (end: CallEnd) => { if (end.check) checks.push(end.check); if (end.warning && !warnings.includes(end.warning)) warnings.push(end.warning); };
  const result = (ok: boolean, summary: string, output: Record<string, unknown>): ScriptResult => ({ ok, summary, output, checks, warnings });

  const queue: (() => void)[] = [];
  let going = 0;
  const read = async (name: string, given: unknown): Promise<unknown> => {
    const t = host.tool(name);
    if (typeof t === "string") throw new Error(t);
    const why = notInScripts(t.action, false);
    if (why) throw new Error(why);
    if (going >= READS_AT_ONCE) await new Promise<void>((go) => queue.push(go));
    going++;
    try {
      const halted = host.halted();
      if (halted) throw new Error(halted);
      const end = await host.call(t, given);
      heed(end);
      if (!end.ok) throw new Error(`${t.action.id}: ${end.content}`);
      reads++;
      names.note(end.output);
      lastRead = `${t.action.id} answers ${shapeOf(end.output)}`.slice(0, 700);
      return end.output;
    } finally {
      going--;
      queue.shift()?.();
    }
  };

  const end = await (host.engine ?? runHere)(input.script, read, { signal: host.signal });
  if (!end.ok) return result(false, end.error === STOPPED ? "Stopped" : "The script did not work. Nothing was changed", { error: `${end.error} Nothing was changed.`, ...(lastRead ? { lastRead } : {}) });
  const gave = new Map<number, Record<string, Scalar>>();
  /** What the script returned; a field of an answer it returned is there once that change was made. */
  const value = () => (end.value === null ? {} : { result: fill(end.value, end.uses ?? [], (u) => known(gave.get(u.from), u.path) ?? null) });
  if (!end.changes.length) return result(true, reads ? `Looked ${reads === 1 ? "once" : `${reads} times`}, changed nothing` : "Changed nothing", { ...value(), changes: "none listed" });

  const list = checkList(end.changes, host, names);
  if ("error" in list) return result(false, "The list was not right. Nothing was changed", { ...list, ...(lastRead ? { lastRead } : {}) });
  const { changes } = list;
  for (const u of end.uses ?? []) wants(changes.find((c) => c.n === u.from), u);
  const no = await host.listed(changes);
  if (no) return result(false, "Nothing was changed", { error: no });

  const failed: { n: number; change: string; why: string }[] = [];
  let made = 0, inARow = 0, stopped = "", at = 0;
  for (; at < changes.length; at++) {
    const c = changes[at]!;
    stopped = host.halted() ?? "";
    if (stopped) break;
    const missing = host.pretend ? undefined : c.uses.find((u) => known(gave.get(u.from), u.path) === undefined);
    if (missing) {
      // Not a failure of its own: the ones that do not build on it still go.
      failed.push({ n: c.n, change: oneLine(c.line, 160), why: gave.has(missing.from) ? `Not tried: it needs "${pathName(missing.path)}" of change ${missing.from}, which is not known.` : `Not tried: it builds on change ${missing.from}, which was not made.` });
      continue;
    }
    const input = c.uses.length && !host.pretend ? fill(c.input, c.uses, (u) => known(gave.get(u.from), u.path)) as Record<string, unknown> : c.input;
    const done = await host.call(c, input, c.uses.length && !host.pretend ? { ...c, input, line: changeLine(host.title(c.action, input), input, names) } : c);
    heed(done);
    if (done.ok) {
      made++;
      inARow = 0;
      gave.set(c.n, done.gave ?? {});
      names.note(done.output);
      continue;
    }
    failed.push({ n: c.n, change: oneLine(c.line, 160), why: oneLine(done.content, 300) });
    if (done.refused) { stopped = "that one was not allowed"; at++; break; }
    if (++inARow >= MAX_FAILED_IN_A_ROW) { stopped = `${inARow} in a row failed`; at++; break; }
  }
  const left = changes.length - at;
  return result(made > 0, made === changes.length ? `Made ${plural(made, "change")}` : `Made ${made} of ${plural(changes.length, "change")}`, {
    ...value(),
    changes: `${made} of ${changes.length} made`,
    ...(failed.length ? { notMade: failed.slice(0, 20), ...(failed.length > 20 ? { alsoNotMade: failed.length - 20 } : {}) } : {}),
    ...(left ? { notTried: `${left}, from number ${changes[at]!.n} on: ${stopped}` } : {}),
  });
}
