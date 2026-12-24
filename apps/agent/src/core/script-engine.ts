// Runs the script of `run_script` (core/script.ts) and nothing else. The script is MoldScript (ui/moldscript), which has its
// own interpreter: no `eval`, no files, no network, no timers, and no way to the app around it. All it is given is `read`,
// which goes back to the loop, and `change`, which only writes on a list and gives a stand-in for what the change will answer
// (script-later.ts). No loop, no DOM: it also runs inside a Web Worker.
import { errorText, Interpreter, stdlib } from "@mini/moldscript";
import { Later, type Use } from "./script-later";

export const MAX_READS = 200;
export const MAX_CHANGES = 100;
/** How long a script may think, not counting the time it waits for a read. */
export const THINK_MS = 10_000;
const MAX_STEPS = 2_000_000;
/** The most text one list of changes, or one answer, may hold. */
const MAX_JSON = 512_000;

/** A change as the script wrote it down: a copy, so nothing the script does afterwards can alter it. */
export interface WrittenChange {
  tool: string;
  input: unknown;
  /** The places in `input` that wait for what an earlier change gives back. */
  uses?: Use[];
}
export type ScriptEnd = { ok: true; value: unknown; uses?: Use[]; changes: WrittenChange[] } | { ok: false; error: string };
export interface ScriptLimits { thinkMs?: number; signal?: AbortSignal }
export type ReadTool = (tool: string, input: unknown) => Promise<unknown>;
/** What runs a script: here, or in a thread of its own that can be ended (script-thread.ts). */
export type ScriptEngine = (source: string, read: ReadTool, limits?: ScriptLimits) => Promise<ScriptEnd>;

export const TOO_LONG = "The script was stopped: it took too long. Read less, or do less work between reads.";
export const STOPPED = "The task was stopped.";

function plain(v: unknown, what: string): unknown {
  let text: string | undefined;
  try { text = JSON.stringify(v ?? null); } catch { throw new TypeError(`${what} must be plain data`); }
  if (text === undefined) throw new TypeError(`${what} must be plain data`);
  if (text.length > MAX_JSON) throw new RangeError(`${what} is too long`);
  return JSON.parse(text) as unknown;
}

const named = (tool: unknown, fn: string): string => {
  if (typeof tool !== "string" || !tool.trim()) throw new TypeError(`${fn}(tool, input) needs a tool's name first`);
  return tool.trim();
};

export const runHere: ScriptEngine = async (source, read, { thinkMs = THINK_MS, signal } = {}) => {
  const changes: WrittenChange[] = [];
  let reads = 0, waiting = 0, waitedFrom = 0, waited = 0, over = false, tooLong = false, written = 0;
  const began = Date.now();
  const thought = () => Date.now() - began - waited - (waiting ? Date.now() - waitedFrom : 0);
  const spent = () => over || !!signal?.aborted || (tooLong ||= thought() > thinkMs);
  const open = () => { if (over) throw new Error("The script has ended"); };

  const later = new Later();
  const interp = new Interpreter({
    ...stdlib(),
    Boolean: (v: unknown) => Boolean(later.none(v, true)),
    read: async (tool: unknown, input: unknown) => {
      open();
      const name = named(tool, "read");
      if (++reads > MAX_READS) throw new RangeError(`A script may read ${MAX_READS} times`);
      const given = plain(later.none(input ?? {}), "The input of read()");
      if (!waiting++) waitedFrom = Date.now();
      try { return plain(await read(name, given), "What the tool answered"); }
      finally { if (!--waiting) waited += Date.now() - waitedFrom; }
    },
    change: (tool: unknown, input: unknown) => {
      open();
      const asked = later.takeOut(input ?? {});
      const entry: WrittenChange = { tool: named(tool, "change"), input: plain(asked.value, "The input of change()"), ...(asked.uses.length ? { uses: asked.uses } : {}) };
      if (changes.length >= MAX_CHANGES) throw new RangeError(`A script may list ${MAX_CHANGES} changes. Do the rest in another one`);
      if ((written += JSON.stringify(entry).length) > MAX_JSON) throw new RangeError("The list of changes is too long");
      return later.of(changes.push(entry));
    },
  }, { maxSteps: MAX_STEPS, decides: (v) => later.none(v, true) });

  // The interpreter looks at `aborted` as it goes. A script that waits for something that never comes is ended from here.
  // Mini's own engine, where the agent's worker runs, has setTimeout and no setInterval (docs/CONTRACT.md).
  let watch: ReturnType<typeof setTimeout> | undefined;
  const ended = new Promise<undefined>((resolve) => {
    const look = () => { if (spent()) resolve(undefined); else watch = setTimeout(look, 50); };
    watch = setTimeout(look, 50);
  });
  try {
    const r = await Promise.race([interp.run(source, { get aborted() { return spent(); } }), ended]);
    if (signal?.aborted) return { ok: false, error: STOPPED };
    if (!r || tooLong) return { ok: false, error: TOO_LONG };
    if (!r.ok) return { ok: false, error: `${r.error.name === "Uncaught" || r.error.name === "Error" ? "" : `${r.error.name}: `}${r.error.message} (line ${r.error.line})` };
    if (waiting) return { ok: false, error: "The script ended while a read() was still going. Await every read: use for...of with await, or await Promise.all(items.map(async (item) => ...))." };
    const back = later.takeOut(r.value);
    return { ok: true, value: plain(back.value, "What the script returns"), ...(back.uses.length ? { uses: back.uses } : {}), changes };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  } finally {
    over = true;
    clearTimeout(watch);
    interp.end();
  }
};
