// Many small steps in one go: the model writes a short script in place of one call per item, and gets back only the outcome.
//
// The rule that keeps it honest: a script looks, and writes down what it would change. It never changes anything itself. When
// it has ended, its list is final. The list is checked whole, shown, and then carried out one change after another, each
// through the very call a model's own step takes (`execTool` in loop.ts): the same rules, hooks, questions, guard against other
// people's words, way back and limits of the app. So no yes can be used for something that was not on the list.
// Design: docs/design/agent-scripts.md. The engine is core/script-engine.ts.
import { validateArguments } from "./gate";
import { coerceArguments } from "./tool-repair";
import { runHere, STOPPED, type ScriptEngine } from "./script-engine";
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
      "Do the same thing to many items (about 5 or more) in one step, instead of one call for each. You write a short JavaScript script; you get back what it returns, not every result. Load the tools it needs first, and look at one result if you do not know its shape. In the script, await read(tool, input) gives a tool's result, and change(tool, input) puts a change on a list. The changes are made after the script has ended, exactly as listed, so it cannot use what a change gives back. No imports, files, network or timers. Finish with return.",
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
export interface ListedChange { n: number; action: ActionInfo; name: string; input: Record<string, unknown>; line: string }

export interface CallEnd {
  /** It ran and gave an answer. */
  ok: boolean;
  output?: unknown;
  /** What the model would have read. */
  content: string;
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
  return [title, thing ?? (typeof input.id === "string" ? oneLine(input.id, 40) : ""), more.join(", ")].filter(Boolean).join(" · ");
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

/** The whole list checked before any of it is done: one bad entry, and nothing is. */
export function checkList(written: readonly { tool: string; input: unknown }[], host: Pick<ScriptHost, "tool" | "title">, names: ItemNames): { changes: ListedChange[] } | { error: string } {
  const changes: ListedChange[] = [], seen = new Set<string>(), wrong: string[] = [];
  for (const [i, w] of written.entries()) {
    const bad = (why: string) => { wrong.push(`change ${i + 1} (${oneLine(w.tool, 60)}): ${why}`); };
    const t = host.tool(w.tool);
    if (typeof t === "string") { bad(t); continue; }
    const why = notInScripts(t.action, true);
    if (why) { bad(why); continue; }
    const input = validateArguments(w.input, t.action.input) ? w.input : coerceArguments(w.input, t.action.input);
    if (!isPlain(input) || !validateArguments(input, t.action.input)) { bad(`its input ${JSON.stringify(w.input).slice(0, 200)} does not fit the tool's schema`); continue; }
    const key = `${t.action.id} ${JSON.stringify(input)}`;
    if (seen.has(key)) { bad("the very same change is already on the list"); continue; }
    seen.add(key);
    changes.push({ n: i + 1, action: t.action, name: t.name, input, line: changeLine(host.title(t.action, input), input, names) });
  }
  if (!wrong.length) return { changes };
  return { error: `Nothing was changed, because the list is not right: ${wrong.slice(0, 5).join("; ")}${wrong.length > 5 ? `; and ${wrong.length - 5} more` : ""}.` };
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
  const value = end.value === null ? {} : { result: end.value };
  if (!end.changes.length) return result(true, reads ? `Looked ${reads === 1 ? "once" : `${reads} times`}, changed nothing` : "Changed nothing", { ...value, changes: "none listed" });

  const list = checkList(end.changes, host, names);
  if ("error" in list) return result(false, "The list was not right. Nothing was changed", { ...list, ...(lastRead ? { lastRead } : {}) });
  const { changes } = list;
  const no = await host.listed(changes);
  if (no) return result(false, "Nothing was changed", { error: no });

  const failed: { n: number; change: string; why: string }[] = [];
  let made = 0, inARow = 0, stopped = "", at = 0;
  for (; at < changes.length; at++) {
    const c = changes[at]!;
    stopped = host.halted() ?? "";
    if (stopped) break;
    const done = await host.call(c, c.input, c);
    heed(done);
    if (done.ok) { made++; inARow = 0; continue; }
    failed.push({ n: c.n, change: oneLine(c.line, 160), why: oneLine(done.content, 300) });
    if (done.refused) { stopped = "that one was not allowed"; at++; break; }
    if (++inARow >= MAX_FAILED_IN_A_ROW) { stopped = `${inARow} in a row failed`; at++; break; }
  }
  const left = changes.length - at;
  return result(made > 0, made === changes.length ? `Made ${plural(made, "change")}` : `Made ${made} of ${plural(changes.length, "change")}`, {
    ...value,
    changes: `${made} of ${changes.length} made`,
    ...(failed.length ? { notMade: failed.slice(0, 20), ...(failed.length > 20 ? { alsoNotMade: failed.length - 20 } : {}) } : {}),
    ...(left ? { notTried: `${left}, from number ${changes[at]!.n} on: ${stopped}` } : {}),
  });
}
