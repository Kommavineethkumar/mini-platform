// A Session is one live workbench: the playground interpreter and its variables, the views registry, the examples, and the
// person's tools (saved views). Pure TypeScript with no host imports, so the UI and the worker actions share it.
//
// The playground interpreter gets the host's data sources (files, git, ...). A tool never does: each tool runs in an interpreter
// of its own with only the standard globals and the view builders, so a saved view can reshape the object it is given and
// cannot reach out to anything else, nor see another tool's variables.
import { stdlib } from "./lang/builtins";
import { safeString, type RunResult } from "./lang/errors";
import { Interpreter } from "./lang/interp";
import { assert, assertEq, Examples } from "./examples";
import { now } from "./clock";
import { variableFor } from "./dataFile";
import type { Together } from "./together";
import { applyChanges, cleanChanges, type Change } from "./molds";
import { asSpec, bars, code, graph, line, list, preview, table, text, tree, treemap, typeName, Views, type ViewDef, type ViewSpec } from "./views";

/**
 * `changes`: changes the person accepted by talking (Moldable by talking, core/molds.ts). They are data, applied in order to
 * what the view builds, and each can be undone on its own.
 * `shareId`: names this view among those its owner shares with a team, from the first time it is shared (core/teamViews.ts).
 * `from`: a copy of a view a teammate shared: its key there, and a mark of the script as it was taken (`sourceMark`).
 */
export interface Tool { id: string; title: string; source: string; enabled: boolean; error?: string; changes?: Change[]; shareId?: string; from?: { key: string; took: string } }

/** A tool with its changes checked: a change of an unknown shape is dropped, and none at all leaves the field out. */
const withChanges = (t: Tool): Tool => {
  const { changes, ...rest } = t;
  const clean = cleanChanges(changes);
  return clean ? { ...rest, changes: clean } : rest;
};
export interface Outcome { result: RunResult; printed: string[]; inspected: unknown[]; ms: number }

export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "view";

const builders = { text, code, list, table, tree, graph, bars, line, treemap, preview, typeName };

interface ViewArgs { title: string; priority: number; when?: (v: unknown) => unknown; build: (v: unknown) => unknown; together?: Together }

function viewArgs(spec: unknown): ViewArgs {
  const s = spec as { title?: unknown; when?: unknown; build?: unknown; priority?: unknown; together?: unknown };
  const priority = typeof s?.priority === "number" ? s.priority : 0;
  if (typeof s?.title === "string" && typeof s.together === "function") {
    if (s.build !== undefined || s.when !== undefined) throw new TypeError("defineView: a view with `together` has no `when` and no `build`");
    return { title: s.title, priority, when: () => false, build: () => "This view is used together.", together: s.together as Together };
  }
  if (typeof s?.title !== "string" || typeof s.build !== "function") throw new TypeError("defineView needs { title, build }, and optionally { when, priority }");
  if (s.when !== undefined && typeof s.when !== "function") throw new TypeError("defineView: `when` must be a function");
  return { title: s.title, priority, when: s.when as ViewArgs["when"], build: s.build as ViewArgs["build"] };
}

export class Session {
  readonly views = new Views();
  readonly examples = new Examples();
  private readonly play: Interpreter;
  private readonly tools = new Map<string, Tool>();
  private readonly plain = new WeakMap<ViewSpec, ViewSpec>();
  private readonly listeners = new Set<() => void>();
  private out = { printed: [] as string[], inspected: [] as unknown[] };
  private origin: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  /** Tools a playground run asked to save; the run waits for them so its views exist when it reports. */
  private saving: Promise<unknown>[] = [];

  /** `host`: extra globals for the playground (for example `fs` and `git`). Tools never see them. */
  constructor(host: Record<string, unknown> = {}) {
    const print = (...a: unknown[]) => { this.out.printed.push(a.map((x) => (typeof x === "string" ? x : preview(x, 500))).join(" ")); };
    this.play = new Interpreter({
      ...stdlib(), ...builders, ...host, print, console: Object.freeze({ log: print, info: print, warn: print, error: print }),
      defineView: (spec: unknown) => this.saveFromPlay(spec),
      inspect: (x: unknown) => { this.out.inspected.push(x); return x; },
      example: (name: unknown, fn: (...d: unknown[]) => unknown, opts?: { after?: unknown }) =>
        this.examples.register({ name: safeString(name), fn, after: [opts?.after ?? []].flat().map(safeString), origin: this.origin }),
      assert, assertEq,
    });
  }

  /**
   * Runs a script in the playground. Runs are queued, so one call never sees another's output.
   * Examples the script defines are tagged with `origin`, so running a snippet again replaces its own examples.
   */
  run(src: string, opts: { signal?: { aborted: boolean }; origin?: string } = {}): Promise<Outcome> {
    const job = this.queue.then(async () => {
      this.out = { printed: [], inspected: [] };
      this.origin = opts.origin;
      if (opts.origin) this.examples.removeWhere(opts.origin);
      const t0 = now();
      const result = await this.play.run(src, opts.signal);
      await Promise.all(this.saving.splice(0));
      return { result, printed: this.out.printed, inspected: this.out.inspected, ms: now() - t0 };
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** The playground's variables, by name. */
  variables(): Record<string, unknown> { return this.play.bindings(); }

  /** A file's data as a variable of the playground, named after the file. Returns the name. */
  addData(file: string, value: unknown): string {
    const name = variableFor(file, (n) => this.play.isBuiltin(n));
    this.play.define(name, value);
    return name;
  }

  // --- tools ----------------------------------------------------------------------------------------------------------
  listTools(): Tool[] { return [...this.tools.values()]; }
  onToolsChange(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const cb of this.listeners) cb(); }

  /** Replaces all tools (at start-up) and registers the views of the enabled ones. */
  async loadTools(tools: Tool[]): Promise<void> {
    this.views.removeWhere((d) => d.origin === "tool");
    this.tools.clear();
    for (const t of tools) this.tools.set(t.id, withChanges({ ...t, error: t.enabled ? undefined : t.error }));
    await Promise.all(tools.filter((t) => t.enabled).map((t) => this.activate(t.id)));
    this.emit();
  }

  /** Adds or updates a tool from its source and runs it. A tool that fails is kept, switched off, with the reason. */
  async saveTool(tool: Tool): Promise<Tool> {
    this.views.remove(`tool:${tool.id}`);
    this.tools.set(tool.id, withChanges({ ...tool, error: undefined }));
    if (tool.enabled) await this.activate(tool.id);
    this.emit();
    return this.tools.get(tool.id)!;
  }

  /** Gives a view the name it is shared under. It changes nothing the view does, so it does not run again. */
  setShareId(id: string, shareId: string): void {
    const t = this.tools.get(id);
    if (t) { this.tools.set(id, { ...t, shareId }); this.emit(); }
  }

  removeTool(id: string): void { this.tools.delete(id); this.views.remove(`tool:${id}`); this.emit(); }

  async setToolEnabled(id: string, enabled: boolean): Promise<void> {
    const t = this.tools.get(id);
    if (t) await this.saveTool({ ...t, enabled });
  }

  /** The inspector calls this when a view's `build` throws: the tool is switched off and says why. */
  reportViewError(viewId: string, message: string): void {
    const t = this.tools.get(viewId.replace(/^tool:/, ""));
    if (!t) return;
    this.views.remove(viewId);
    this.tools.set(t.id, { ...t, enabled: false, error: message });
    this.emit();
  }

  /** The part of a view that people use together, while the view is on. Another one after each time its script is run. */
  togetherOf(id: string | undefined): Together | undefined { return this.views.list().find((d) => d.id === `tool:${id}`)?.together; }

  private async activate(id: string): Promise<void> {
    const t = this.tools.get(id)!;
    // Every view that is on is asked about each value the person looks at, and one used together can say something to the team. So one
    // script is the one or the other for as long as it lives: it must never be able to pass on what it was shown.
    let shared: boolean | undefined;
    const defineView = (spec: unknown) => {
      const args = viewArgs(spec), now = args.together !== undefined;
      if (shared !== undefined && shared !== now) throw new TypeError("defineView: a script is used together or draws values, not both");
      shared = now;
      this.registerView(id, args);
    };
    const sandbox = new Interpreter({ ...stdlib(), ...builders, defineView });
    const r = await sandbox.run(t.source);
    if (!r.ok) {
      this.views.remove(`tool:${id}`);
      this.tools.set(id, { ...t, enabled: false, error: `${r.error.message} (line ${r.error.line})` });
    }
  }

  /** The view `spec` was built as, before the changes accepted by talking; itself when it had none. */
  plainOf(spec: ViewSpec): ViewSpec { return this.plain.get(spec) ?? spec; }

  private registerView(toolId: string, { title, priority, when, build, together }: ViewArgs): void {
    const def: ViewDef = {
      id: `tool:${toolId}`, title, priority, origin: "tool", ...(together && { together }),
      when: (v) => (when ? !!when(v) : true),
      // The changes are read when the view builds, so accepting or undoing one shows at the next build.
      build: (v) => {
        const shape = (x: unknown) => {
          const plain = asSpec(x), spec = applyChanges(plain, this.tools.get(toolId)?.changes);
          this.plain.set(spec, plain);
          return spec;
        };
        const r = build(v);
        // `await`, not `then`: a script can put a `then` of its own on the promise and answer for `shape`.
        return r instanceof Promise ? (async () => shape(await r))() : shape(r);
      },
    };
    this.views.add(def);
  }

  /**
   * `defineView` in the playground: the view is saved as a tool whose source is rebuilt from the two functions' text and then
   * loaded in a sandbox like any other tool, so it behaves the same now and after a restart.
   */
  private saveFromPlay(spec: unknown): void {
    const { title, priority, when, build, together } = viewArgs(spec);
    const whenSrc = when && !together ? this.play.sourceOf(when) : "() => true";
    const buildSrc = this.play.sourceOf(together ?? build);
    if (!whenSrc || !buildSrc) throw new TypeError("defineView needs functions written in the script, not built-in ones");
    const source = `defineView({\n  title: ${JSON.stringify(title)},\n  priority: ${priority},\n${together ? "" : `  when: ${whenSrc},\n`}  ${together ? "together" : "build"}: ${buildSrc},\n});`;
    // Defining the view again from Play keeps the changes the person accepted by talking, and what it is to the team.
    const id = slug(title);
    const { changes, shareId, from } = this.tools.get(id) ?? {};
    this.saving.push(this.saveTool({ id, title, source, enabled: true, ...(changes && { changes }), ...(shareId && { shareId }), ...(from && { from }) }));
  }
}
