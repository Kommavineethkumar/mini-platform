// Tools: what a generated app can do for others (docs/design/builder-app-tools.md). Tables (records.ts) let Mini's Agent and
// other apps use what an app keeps; a tool lets them use what it can work out or look up: convert an amount, total a month,
// draft an invoice from a deal. The app writes each one as a block of plain JavaScript with named inputs:
//
//   <script type="text/mini-tool" id="convert" data-title="Convert money" data-about="Converts an amount at today's rate."
//     data-input='{"amount":"number!","from":"text!","to":"text!"}'>
//     const res = await mini.fetch("https://api.example.com/latest?base=" + encodeURIComponent(input.from));
//     ...
//     return { amount: 92.1, currency: input.to };
//   </script>
//
// Like a scheduled job (jobs.ts) the same text goes to two places: worker.js, as an action the Agent and other apps can call
// with no page open, and the page, behind `mini.tool(id, input)`, so the app's own buttons use the very same code.
//
// The model writes the code, so what a tool may do is not taken on trust:
//   * `data-does` says whether it only reads (the default), changes the app's own data, or removes from it, and a tool that
//     does more than it said is refused before anything is saved;
//   * its side effect in the manifest is worked out here, from `data-does` and the calls in its code, so an agent is asked
//     whenever something is changed or anything leaves this computer;
//   * the websites, the AI model and other apps it uses are read from its code with the rest of the app's, and the person is
//     asked about them before the app is kept and again when it is added to Mini.
//
// `toolWorkerTable`, `toolKit` and `bootTools` are serialised with `toString()`: none may reference anything outside its body.
// Pure: no DOM at module level, no Preact.
import { ownDays } from "./days";
import {
  codeOnly, jobFunction, jobFunctionAround, jobKit, KIT_LIMITS, NOT_THERE, pagelessMini, type TableKit, tableKitSource, TOOL_TYPE, type WorkerCtx,
} from "./jobs";
import { attrsOf } from "./look";
import { type AppRecord, PLAIN_TYPES, fieldSchema, type kvRecordStore, readField, RECORD_LIMITS, RECORD_PREFIX, recordTools, type TableField, type TableSpec, tablesOf } from "./records";

export { TOOL_TYPE };

export const TOOL_LIMITS = {
  /** Tools one app may have. */
  max: 8,
  title: 60,
  about: 240,
  inputs: 12,
  /** Characters of an answer as JSON. */
  answer: 200_000,
  slowMs: 60_000,
  quickMs: 15_000,
} as const;

/** What a tool may do to the app's own data. */
export type ToolDoes = "reads" | "changes" | "removes";

export interface AppTool {
  id: string;
  title: string;
  about: string;
  input: TableField[];
  does: ToolDoes;
  /** The fields of the answer, when the app names them: another app's builder reads this to use it. */
  output?: TableField[];
  body: string;
  at: number;
  bodyAt: number;
}

export interface ToolProblem {
  at: number;
  message: string;
}

// ---- reading the page ---------------------------------------------------------------------------------------------

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
/** Ids of actions other parts of an app make (surfaces.ts, jobs.ts). */
const TAKEN = /^(?:widget|add|reminders|agent-setup|job-.*)$/;

/** The tools an app's page declares, and what is wrong with the ones that cannot run (each written for the model). */
export function readTools(html: string): { tools: AppTool[]; problems: ToolProblem[] } {
  const tools: AppTool[] = [];
  const problems: ToolProblem[] = [];
  const tables = tablesOf(html);
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = attrsOf(m[1] ?? "");
    if ((attrs.get("type") ?? "").trim().toLowerCase() !== TOOL_TYPE) continue;
    const at = m.index ?? 0;
    const bodyAt = at + m[0].indexOf(">") + 1;
    const body = m[2] ?? "";
    const id = (attrs.get("id") ?? "").trim();
    const before = problems.length;
    const bad = (message: string, where = at) => {
      problems.push({ at: where, message: `The tool ${id ? `"${id}"` : "block"} ${message}` });
    };
    if (!ID_RE.test(id)) bad('needs an id of lowercase letters, digits and dashes (at most 24), like id="convert".');
    else if (TAKEN.test(id)) bad("has an id Mini uses itself. Choose another.");
    else if (tools.some((t) => t.id === id)) bad("has the same id as another tool. Give each its own.");
    const words = (name: string, max: number) => Array.from((attrs.get(name) ?? "").replace(/\s+/g, " ").trim()).slice(0, max).join("");
    const title = words("data-title", TOOL_LIMITS.title);
    if (!title) bad('needs data-title, what it does in a few plain words, like data-title="Convert money".');
    const fields = (name: string): TableField[] => {
      const text = attrs.get(name)?.trim();
      if (!text) return [];
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        raw = null;
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        bad(`has a ${name} that is not JSON in single quotes, like ${name}='{"amount":"number!","to":"text!"}'.`);
        return [];
      }
      const out: TableField[] = [];
      for (const [field, type] of Object.entries(raw).slice(0, TOOL_LIMITS.inputs)) {
        const read = readField(id || "tool", field, type, true);
        if (typeof read === "string") bad(`has an input that cannot be read: ${read}`);
        else if (read.type === "link" && !tables.some((t) => t.name === read.table)) bad(`links "${field}" to "${read.table}", which is not a table of this app.`);
        else out.push(read);
      }
      if (Object.keys(raw).length > TOOL_LIMITS.inputs) bad(`has more than ${TOOL_LIMITS.inputs} fields in ${name}.`);
      return out;
    };
    const input = fields("data-input");
    const output = fields("data-output");
    const does = (attrs.get("data-does") ?? "reads").trim().toLowerCase();
    if (!["reads", "changes", "removes"].includes(does)) bad('has a data-does that is not "reads", "changes" or "removes".');
    const code = codeOnly(body);
    if (!code.trim()) bad("has no code.");
    else if (!/(?<![\w$.])return(?![\w$])/.test(code)) bad("returns nothing. End it with return { ... } so the one who asked gets an answer.");
    for (const [re, what] of NOT_THERE) {
      const hit = re.exec(code);
      if (hit) bad(`uses ${what}. A tool runs with no page: it takes input, may use localStorage, mini.table, mini.fetch, mini.ask, mini.use and mini.notify, and returns an object.`, bodyAt + hit.index);
    }
    if (does === "reads") {
      const hit = /(?<![\w$.])localStorage\s*\.\s*(?:setItem|removeItem|clear)\s*\(|(?<![\w$.])save\s*\(/.exec(code);
      if (hit) bad('saves something, so it needs data-does="changes".', bodyAt + hit.index);
    }
    if (problems.length === before) {
      tools.push({ id, title, about: words("data-about", TOOL_LIMITS.about), input, does: does as ToolDoes, ...(output.length ? { output } : {}), body, at, bodyAt });
    }
  }
  if (tools.length > TOOL_LIMITS.max) {
    for (const extra of tools.splice(TOOL_LIMITS.max)) problems.push({ at: extra.at, message: `The app has more than ${TOOL_LIMITS.max} tools. Keep the ones that are most use.` });
  }
  return { tools, problems };
}

/** Uses of `mini.tool("…")` in the app's page that name a tool it does not have. `script` is the page's own. */
export function toolUseProblems(html: string, script: string): string[] {
  const known = new Set(toolsOf(html).map((t) => t.id));
  const out = new Set<string>();
  for (const m of script.matchAll(/(?<![\w$.])mini\s*\.\s*tool\s*\(\s*(?:"([^"\n]*)"|'([^'\n]*)')/g)) {
    const id = m[1] ?? m[2] ?? "";
    if (!known.has(id)) out.add(`The script calls mini.tool("${id.slice(0, 40)}"), but the page has no <script type="${TOOL_TYPE}" id="${id.slice(0, 40)}"> block that works.`);
  }
  return [...out];
}

/** The tools that can run. */
export const toolsOf = (html: string): AppTool[] => readTools(html).tools;

// ---- the manifest --------------------------------------------------------------------------------------------------

const uses = (body: string, call: string) => new RegExp(`(?<![\\w$.])mini\\s*\\.\\s*${call}(?![\\w$])`).test(body);

/**
 * The contract's side effect for a tool: removing is `destructive`; sending anything out of Mini (a website, the AI model) is
 * `external`, since the inputs may be the person's; changing the app's data or showing a notification is `local`.
 */
export function toolEffect(t: Pick<AppTool, "does" | "body">): "none" | "local" | "external" | "destructive" {
  if (t.does === "removes") return "destructive";
  // Website data with an input: what is put in goes into the address Mini asks.
  if (uses(t.body, "fetch") || uses(t.body, "ask") || uses(t.body, "webCall") || /(?<![\w$.])mini\s*\.\s*webRead\s*\([^,)]*,/.test(t.body)) return "external";
  return t.does === "changes" || uses(t.body, "notify") ? "local" : "none";
}

export const toolActionId = (ns: string, id: string): string => `${ns}.${id}.v1`;

/** The tools as worker actions (`ActionDef`). */
export function toolManifestActions(ns: string, name: string, html: string): Record<string, unknown>[] {
  const tables = tablesOf(html);
  return toolsOf(html).map((t) => {
    const required = t.input.filter((f) => f.required).map((f) => f.name);
    const slow = uses(t.body, "fetch") || uses(t.body, "ask") || uses(t.body, "use") || uses(t.body, "webRead") || uses(t.body, "webCall");
    return {
      id: toolActionId(ns, t.id),
      title: t.title,
      description: `${t.about ? `${t.about.replace(/[.\s]*$/, "")}. ` : ""}From the app ${name}.`,
      input: { type: "object", properties: Object.fromEntries(t.input.map((f) => [f.name, fieldSchema(tables, f)])), ...(required.length ? { required } : {}), additionalProperties: false },
      output: { type: "object", ...(t.output ? { properties: Object.fromEntries(t.output.map((f) => [f.name, { type: f.type === "number" ? "number" : f.type === "yesno" ? "boolean" : f.type === "list" ? "array" : "string" }])) } : {}) },
      sideEffect: toolEffect(t),
      handler: "worker",
      timeoutMs: slow ? TOOL_LIMITS.slowMs : TOOL_LIMITS.quickMs,
    };
  });
}

/** What Builder says about the tools before the app is added. */
export function toolNotes(html: string): string[] {
  const tools = toolsOf(html);
  if (tools.length === 0) return [];
  const list = tools.map((t) => t.title).join("; ");
  const asks = tools.some((t) => toolEffect(t) !== "none");
  return [`Mini's Agent can do this with it: ${list}.${asks ? " It asks you first when that changes something or uses the internet or your AI model." : ""}`];
}

// ---- shared by the page and the worker -------------------------------------------------------------------------------

/** A tool's code: its input comes first, then what a job gets (jobs.ts `JobFn`). */
export type ToolFn = (input: Record<string, unknown>, localStorage: unknown, mini: unknown) => Promise<unknown>;

interface ToolSpec {
  id: string;
  title: string;
  input: TableField[];
  does: ToolDoes;
}

/** Checks what goes in, what comes out, and that a tool did no more than it says. Serialised into both sides. */
export function toolKit(limits: { answer: number }, records: ReturnType<typeof recordTools>) {
  const take = (t: ToolSpec, tables: TableSpec[], given: unknown, rowsOf: (table: string) => Iterable<AppRecord>): Record<string, unknown> => {
    const from = (given && typeof given === "object" && !Array.isArray(given) ? given : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const f of t.input) {
      const v = from[f.name];
      if (records.blank(v)) {
        if (f.required && f.type !== "yesno") throw new Error(`Give the ${records.say(f)}.`);
        out[f.name] = records.empty(f);
      } else out[f.name] = records.value(tables, f, v, rowsOf);
    }
    return out;
  };
  const give = (answer: unknown): Record<string, unknown> => {
    const shaped = answer === undefined || answer === null ? { ok: true } : Array.isArray(answer) ? { items: answer } : typeof answer === "object" ? answer : { answer };
    const text = JSON.stringify(shaped);
    if (text.length > limits.answer) throw new Error("The answer is too long. Ask for less at a time.");
    return JSON.parse(text) as Record<string, unknown>;
  };
  const allowed = (t: ToolSpec, saved: Array<[string, string | null]>, rows: Array<{ record: unknown }>) => {
    if (t.does === "reads" && (saved.length > 0 || rows.length > 0)) throw new Error(`"${t.title}" only looks things up, so what it tried to change was not saved.`);
    if (t.does !== "removes" && rows.some((r) => r.record === null)) throw new Error(`"${t.title}" may not remove anything, so nothing was changed.`);
  };
  return { take, give, allowed };
}

/** The kit's source, made over the record checks both sides have. */
const toolKitSource = () => `(${toolKit.toString()})(${JSON.stringify({ answer: TOOL_LIMITS.answer })},(${recordTools.toString()})(${JSON.stringify(RECORD_LIMITS)},null,null,null))`;
const specs = (tools: readonly AppTool[]): ToolSpec[] => tools.map((t) => ({ id: t.id, title: t.title, input: t.input, does: t.does }));
/** The tables a tool can see: the app's, when any tool uses or links to one. */
const tablesFor = (tools: readonly AppTool[], html: string): TableSpec[] => (tools.some((t) => uses(t.body, "table") || t.input.some((f) => f.type === "link")) ? tablesOf(html) : []);

// ---- the worker -----------------------------------------------------------------------------------------------------

interface ToolWorkerConfig {
  name: string;
  ls: string;
  sites: readonly string[];
  tools: Array<ToolSpec & { action: string }>;
  tables: TableSpec[];
  records: string;
  rows: number;
}

/** An expression that gives the tools' part of the worker's action table, or null when the app has none. */
export function toolWorkerSource(ns: string, name: string, html: string, ls: string, sites: readonly string[], mini = pagelessMini.toString()): string | null {
  const tools = toolsOf(html);
  if (tools.length === 0) return null;
  const tables = tablesFor(tools, html);
  const config: ToolWorkerConfig = { name, ls, sites, tables, records: RECORD_PREFIX, rows: RECORD_LIMITS.rows, tools: specs(tools).map((t) => ({ ...t, action: toolActionId(ns, t.id) })) };
  const bodies = tools.map((t) => `${JSON.stringify(t.id)}:${jobFunction(t.body, "input,")}`).join(",\n");
  return `(${toolWorkerTable.toString()})(${JSON.stringify(config).replace(/</g, "\\u003c")},(${jobKit.toString()})(${JSON.stringify(KIT_LIMITS)}),${toolKitSource()},{${bodies}},${tableKitSource(tables, html)},(${mini}))`;
}

/** Serialised into worker.js: runs in QuickJS with no window, where `ctx` is the only way out. */
export function toolWorkerTable(cfg: ToolWorkerConfig, kit: ReturnType<typeof jobKit>, checks: ReturnType<typeof toolKit>, bodies: Record<string, ToolFn>, records: TableKit | null, miniFor: typeof pagelessMini) {
  const table: Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> = {};
  for (const tool of cfg.tools) {
    table[tool.action] = async (given, ctx) => {
      const res = (await ctx.cap("storage.kv", "getPrefix", { prefix: cfg.ls, limit: 2000 }).catch(() => null)) as { entries?: Array<{ key?: unknown; value?: unknown }> } | null;
      const saved = new Map<string, string>();
      for (const row of res?.entries ?? []) if (typeof row?.key === "string") saved.set(row.key.slice(cfg.ls.length), typeof row.value === "string" ? row.value : JSON.stringify(row.value));
      const over = kit.storageOver({ getItem: (k) => saved.get(k) ?? null }, () => Array.from(saved.keys()));
      const rows = new Map<string, AppRecord[]>();
      let shared: Awaited<ReturnType<ReturnType<typeof kvRecordStore>["shared"]>> = null;
      if (records) {
        const store = records.store(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.records);
        shared = await store.shared();
        for (const t of cfg.tables) rows.set(t.name, ((await (shared ? shared(t.name).then((list) => list.map((r) => records.tools.read(t, r))) : store.load(t.name, (r) => records.tools.read(t, r)))) as Array<AppRecord | null>).filter((r): r is AppRecord => r !== null));
      }
      const box = kit.noteBox();
      const input = checks.take(tool, cfg.tables, given, (name) => rows.get(name) ?? []);
      const tables = records?.over(cfg.tables, records.tools, rows, cfg.rows);
      const answer = checks.give(await (bodies[tool.id] as ToolFn)(input, over.storage, miniFor(cfg, ctx, { ...(tables ? { table: tables.table } : {}), notify: box.notify })));
      const changes = over.changes();
      const records2 = tables?.changes() ?? [];
      checks.allowed(tool, changes, records2);
      // A worker reads the copy of shared records on this device, but cannot change them for everyone (team.ts).
      if (shared && records2.length > 0) throw new Error(`Its records are shared with the workspace. Open ${cfg.name} to change them.`);
      const put: Array<[string, unknown]> = [];
      const gone: string[] = [];
      for (const [k, v] of changes) {
        if (v === null) gone.push(cfg.ls + k);
        else put.push([cfg.ls + k, v]);
      }
      for (const c of records2) {
        if (c.record) put.push([`${cfg.records}${c.table}:${c.id}`, c.record]);
        else gone.push(`${cfg.records}${c.table}:${c.id}`);
      }
      while (put.length > 0) await ctx.cap("storage.kv", "setMany", { entries: Object.fromEntries(put.splice(0, 400)) });
      while (gone.length > 0) await ctx.cap("storage.kv", "deleteMany", { keys: gone.splice(0, 400) });
      for (const said of box.notes) await ctx.cap("notify", "toast", { text: `${cfg.name}: ${said}`, deliver: true }).catch(() => undefined);
      return answer;
    };
  }
  return table;
}

// ---- the page --------------------------------------------------------------------------------------------------------

interface ToolBootConfig {
  tools: ToolSpec[];
  tables: TableSpec[];
  rows: number;
}

/** The source the page runs after its runtime and before the app's script, or "" for an app with no tool. */
export function toolBootSource(html: string): string {
  const tools = toolsOf(html);
  if (tools.length === 0) return "";
  const tables = tablesFor(tools, html);
  const config: ToolBootConfig = { tools: specs(tools), tables, rows: RECORD_LIMITS.rows };
  return `\n(${bootTools.toString()})(window,${JSON.stringify(config).replace(/</g, "\\u003c")},(${jobKit.toString()})(${JSON.stringify(KIT_LIMITS)}),${toolKitSource()},${tableKitSource(tables, html)});`;
}

/** The tools' own functions, one `<script>` each, as jobs.ts `jobPageScripts` writes the jobs'. */
export function toolPageScripts(html: string, before: string): string {
  let out = "";
  const lines = (text: string) => text.split("\n").length;
  for (const t of toolsOf(html)) {
    const [start, end] = jobFunctionAround(t.body, "input,"), open = `<script>__mbTool(${JSON.stringify(t.id)},${start}`;
    out += `${open}${ownDays(t.body)}${end},{at:${lines(before + out + open)},from:${lines(html.slice(0, t.bodyAt))}})</script>`;
  }
  return out;
}

/** Adds `mini.tool(id, input)`: the same code the Agent calls, over the page's own storage, tables and calls. */
function bootTools(win: Window & { __mb?: unknown; __mbTool?: unknown; __mbRunTools?: unknown }, cfg: ToolBootConfig, kit: ReturnType<typeof jobKit>, checks: ReturnType<typeof toolKit>, records: TableKit | null) {
  type Host = { dump?: unknown } | null;
  type Local = { length: number; key(i: number): string | null; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  type Plug = (host: Host, local: Local, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;
  const mb = win.__mb as { plug?: (plug: Plug) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const bodies = new Map<string, ToolFn>();
  Object.defineProperty(win, "__mbTool", { value: (id: string, fn: ToolFn) => bodies.set(id, fn) });

  mb.plug((host, local, fail, given) => {
    const run = async (id: unknown, input: unknown, ask?: (q: unknown) => Promise<string>) => {
      const tool = cfg.tools.find((t) => t.id === String(id));
      const body = tool && bodies.get(tool.id);
      if (!tool || !body) throw new Error(`This app has no tool called "${String(id)}".`);
      const mini = given();
      // The records as the page shows them. What the Agent gets has no examples in it; a button on the page may well be tried on them.
      type PageTable = Parameters<typeof kit.pageRows>[0] & { restore(record: unknown): unknown; remove(id: string): unknown };
      const pageTable = (name: string) => (mini.table as (name: string) => PageTable)(name);
      const rows = new Map<string, AppRecord[]>();
      if (records && mini.table) for (const t of cfg.tables) rows.set(t.name, kit.pageRows(pageTable(t.name)));
      const values = checks.take(tool, cfg.tables, input, (name) => rows.get(name) ?? []);
      const tables = records?.over(cfg.tables, records.tools, rows, cfg.rows);
      const over = kit.storageOver(local, () => Array.from({ length: local.length }, (_, i) => local.key(i) ?? ""));
      const box = kit.noteBox();
      const calls = Object.freeze({ ...(tables ? { table: tables.table } : {}), notify: box.notify, fetch: mini.fetch, ask: ask ?? mini.ask, use: mini.use, webRead: mini.webRead, webCall: (mini as { webCall?: unknown }).webCall });
      const answer = checks.give(await body(values, over.storage, calls));
      const changes = over.changes();
      const changed = tables?.changes() ?? [];
      checks.allowed(tool, changes, changed);
      for (const [k, v] of changes) {
        if (v === null) local.removeItem(k);
        else local.setItem(k, v);
      }
      for (const c of changed) {
        const to = pageTable(c.table);
        if (!c.record) to.remove(c.id);
        else to.restore(c.record);
      }
      for (const said of box.notes) await Promise.resolve((mini.notify as ((text: string) => unknown) | undefined)?.(said)).catch(() => undefined);
      return answer;
    };

    // The smoke run (smoke.ts) runs each tool once with plausible inputs, so a mistake in one shows before the app is kept. What
    // it cannot do there (the internet, a name that is not there) is not a mistake.
    if (typeof host?.dump === "function") {
      Object.defineProperty(win, "__mbRunTools", {
        value: async () => {
          for (const t of cfg.tools) {
            const input: Record<string, unknown> = {};
            for (const f of t.input) {
              const first = f.type === "link" && given().table ? (given().table as (n: string) => { all(): AppRecord[] })(f.table ?? "").all()[0]?.id : undefined;
              input[f.name] = f.type === "number" ? 12 : f.type === "yesno" ? true : f.type === "date" ? "2026-01-15" : f.type === "datetime" ? "2026-01-15T10:00" : f.type === "choice" ? f.options?.[0] : f.type === "email" ? "sam@example.com" : f.type === "list" ? ["one"] : f.type === "link" ? first : f.type === "url" ? "https://example.com" : "Sample";
            }
            try {
              await run(t.id, input, async () => "A short answer.");
            } catch (err) {
              if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) fail(new Error(`The tool "${t.id}" stopped: ${err.message}`));
            }
          }
        },
      });
    }
    return { tool: (id: unknown, input?: unknown) => run(id, input) };
  });
}

// ---- what the models read ---------------------------------------------------------------------------------------------

/** The planner's line (platform.ts `BUILT_IN`). */
export const TOOLS_PLAN_TEXT = `when the person wants Mini or its Agent to be able to do something (convert, look up, total, check, draft), or another app could use what this one works out, name a tool: its id, what it does in a few words, its inputs with types, what it returns, and whether it only reads, changes or removes (looking something up on the internet only reads, so it keeps no copy). The Agent and other apps can call it, also while the app is closed, and the app's own page calls the same tool from its button. Finding, adding, changing and removing the records of a table needs no tool: Mini gives those by itself. At most ${TOOL_LIMITS.max}, each worth asking for by name.`;

/** How the builder writes one (prompt.ts). */
export const TOOLS_BUILD_TEXT = `- Tools, for what Mini's Agent and other apps can ask this app to do: <script type="${TOOL_TYPE}" id="convert" data-title="Convert money" data-about="Converts an amount to another currency at today's rate." data-input='{"amount":"number!","from":"text!","to":"text!"}' data-output='{"amount":"number","date":"date"}'>code</script>, one block per tool, before the main script. The code gets input (checked, every field there), has no page, as in a job, and ends with return { ... } of plain values; several records go back as { items: [...] }, left out of data-output. When something is wrong, throw new Error("a plain sentence"). It only reads unless you add data-does="changes" or data-does="removes"; what it saves is kept only when it finishes. One that looks something up only returns it; the page saves the last result. Types: ${PLAIN_TYPES.filter((t) => t !== "file").join(", ")}. The page uses the same code: const out = await mini.tool("convert", { amount: 5, from: "USD", to: "EUR" }), in try/catch; in Builder's preview it runs over the examples. Do not write one that only lists, adds, changes or removes records of a table.`;
