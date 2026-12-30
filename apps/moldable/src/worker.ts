// Headless actions for the Agent and the CLI. The same Session as the UI runs here, in the host's QuickJS runtime.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { Session } from "./core/session";
import { preview, typeName } from "./core/views";
import { specToText } from "./core/render";
import { findPage, fromMarkdown, searchPages, toMarkdown } from "./core/notebook";
import { askedOn } from "./core/questions";
import { listPages, savePage } from "./pages";
import { kvOver } from "./store";
import { READ_CAP, asPage, recentPagesWidget, type MoldableWidget } from "./widgets";
import { listTools, syncTools } from "./tools";
import { hostGlobals, workspaceOver } from "./workspace";
import { workerWorkspace } from "./folderGate";
import type { KeptList, KeptListInput } from "@mini/sdk/kept";
import type { NotebookRunView } from "@mini/sdk/runs";
import { KEY as NOTE_KEY, answersOf, cellsOf, checkNoteCaller, keepRun, keptList, noteIdOf, runCells, runKeyOf } from "./noteRuns";

export type Actions = {
  "moldable.eval.v1": { input: { source: string; view?: string }; output: EvalOutput };
  "moldable.pages.list.v1": { input: Record<string, never>; output: { pages: { id: string; title: string; updated: number }[] } };
  "moldable.page.read.v1": { input: { title: string }; output: { title: string; markdown: string } };
  "moldable.page.write.v1": { input: { title: string; markdown: string }; output: { id: string; created: boolean } };
  "moldable.examples.run.v1": { input: { page?: string }; output: { pass: number; fail: number; results: { name: string; status: string; ms?: number; error?: string }[] } };
  "moldable.search.v1": { input: { query: string }; output: { results: { page: string; excerpt: string }[] } };
  "moldable.widget.recent.v1": { input: Record<string, never> | undefined; output: MoldableWidget };
  "moldable.notebook.run.v1": { input: { text: string; noteId: string; runKey?: string }; output: NotebookRunView };
  "moldable.notebook.stop.v1": { input: { runKey: string }; output: { stopping: boolean } };
  "moldable.notebook.runs.v1": { input: { noteId: string }; output: { runs: NotebookRunView[] } };
  "moldable.kept.list.v1": { input: KeptListInput; output: KeptList };
};

interface EvalOutput {
  ok: boolean; type?: string; value?: string; printed?: string[]; views?: string[]; view?: { title: string; text: string };
  error?: { name: string; message: string; line: number; col: number; frames: { name: string; line: number; locals: Record<string, string> }[] };
  steps?: number;
}

/**
 * The workspace folder as an agent's action reads it. The shell tells the page, not the worker, that the person took it back;
 * the page passes the word on (folderGate.ts `passWord`), and this reads it as the action starts and again before a read it
 * would refuse, asking the host once per action whether a word left standing is stale (`workerWorkspace`).
 */
const folderOf = (ctx: WorkerCtx) => workerWorkspace(workspaceOver(ctx.cap), kvOver(ctx.cap), ctx.context?.workspace);

async function evalScript(input: { source: string; view?: string }, ctx: WorkerCtx): Promise<EvalOutput> {
  const store = kvOver(ctx.cap);
  const session = new Session(hostGlobals(await folderOf(ctx)));
  await session.loadTools(await listTools(store));
  const before = session.listTools();
  const out = await session.run(String(input?.source ?? ""));
  await syncTools(store, before, session.listTools());

  if (!out.result.ok) {
    const e = out.result.error;
    const frames = e.frames.map((f) => ({ name: f.name, line: f.line, locals: Object.fromEntries(Object.entries(f.locals).map(([k, v]) => [k, preview(v, 120)])) }));
    return { ok: false, printed: out.printed, error: { name: e.name, message: e.message, line: e.line, col: e.col, frames }, steps: out.result.steps };
  }
  const value = out.inspected.length ? out.inspected[out.inspected.length - 1] : out.result.value;
  const views = session.views.viewsFor(value);
  const chosen = views.find((v) => v.title === input.view) ?? views.find((v) => v.origin === "tool") ?? views.find((v) => v.title === "Raw");
  const view = chosen && { title: chosen.title, text: specToText(await chosen.build(value)) };
  return { ok: true, type: typeName(value), value: preview(value, 500), printed: out.printed, views: views.map((v) => v.title), view, steps: out.result.steps };
}

async function runExamples(input: { page?: string }, ctx: WorkerCtx): Promise<Actions["moldable.examples.run.v1"]["output"]> {
  const pages = await listPages(kvOver(ctx.cap));
  const chosen = input?.page ? [findPage(pages, input.page)].filter((p) => !!p) : pages;
  if (input?.page && !chosen.length) throw Object.assign(new Error(`No page called "${input.page}"`), { code: "not_found" });
  const session = new Session(hostGlobals(await folderOf(ctx)));
  const failed: { name: string; status: string; error: string }[] = [];
  for (const page of chosen) {
    if (!page) continue;
    const given = askedOn(page.snippets, (n) => session.knows(n)).values;
    for (const s of page.snippets) {
      if (s.kind === "text") continue;
      const { result } = await session.run(s.source, { origin: s.id, given });
      if (!result.ok) failed.push({ name: `${page.title}: script`, status: "fail", error: `${result.error.name}: ${result.error.message} (line ${result.error.line})` });
    }
  }
  const { pass, fail } = await session.examples.runAll();
  const results = session.examples.list().map((e) => ({ name: e.name, status: e.status, ms: e.ms, error: e.error }));
  return { pass, fail: fail + failed.length, results: [...failed, ...results] };
}

/**
 * The Recent pages widget: reads `page:*` (bounded), never writes. `list` counts the pages; the first READ_CAP of them
 * (key order, as `list`) come in one `getPrefix`, or one `get` each on a host without it.
 */
async function recentWidget(ctx: WorkerCtx): Promise<MoldableWidget> {
  const store = kvOver(ctx.cap);
  const keys = await store.list("page:");
  let read: unknown[] | undefined;
  if (keys.length) {
    try {
      read = (await ctx.cap<{ entries?: { value?: unknown }[] }>("storage.kv", "getPrefix", { prefix: "page:", limit: READ_CAP }))?.entries?.map((e) => e?.value);
    } catch { /* one get per page */ }
  }
  read ??= await Promise.all(keys.slice(0, READ_CAP).map((k) => store.get<unknown>(k).catch(() => null)));
  return recentPagesWidget(read.map(asPage).filter((p): p is NonNullable<typeof p> => !!p), keys.length);
}

/**
 * A notebook note's text, run as a page here (noteRuns.ts), only for the person (from Notes' view or this app's own),
 * never for an agent run. The run is kept under the note; nothing else is kept.
 */
async function runNotebookNote(input: Actions["moldable.notebook.run.v1"]["input"], ctx: WorkerCtx): Promise<NotebookRunView> {
  checkNoteCaller(ctx.actor, ctx.task);
  const noteId = noteIdOf(input?.noteId);
  const runKey = runKeyOf(input?.runKey);
  const cells = cellsOf(input?.text);
  const store = kvOver(ctx.cap);
  const session = new Session(hostGlobals(await folderOf(ctx)));
  if (runKey) await store.set(NOTE_KEY.running + runKey, Date.now()).catch(() => undefined);
  try {
    const stopped = async () => !!runKey && (await store.get<number>(NOTE_KEY.stop + runKey).catch(() => undefined)) != null;
    const run = await runCells(session, cells, stopped, Date.now, answersOf(input.text, session));
    await keepRun(store, noteId, run);
    return run;
  } finally {
    if (runKey) {
      await store.delete(NOTE_KEY.running + runKey).catch(() => undefined);
      await store.delete(NOTE_KEY.stop + runKey).catch(() => undefined);
    }
  }
}

export default defineWorker<Actions>({
  "moldable.notebook.run.v1": runNotebookNote,
  /** The person's Stop for a notebook note's run that is going: no cell after the one running now runs. */
  async "moldable.notebook.stop.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const runKey = runKeyOf(input?.runKey);
    if (!runKey) throw Object.assign(new Error('"runKey" is required.'), { code: "invalid_input" });
    const store = kvOver(ctx.cap);
    if ((await store.get<number>(NOTE_KEY.running + runKey)) == null) return { stopping: false };
    await store.set(NOTE_KEY.stop + runKey, Date.now());
    return { stopping: true };
  },
  /** A notebook note's last runs, newest first. */
  async "moldable.notebook.runs.v1"(input, ctx) {
    checkNoteCaller(ctx.actor, ctx.task);
    const runs = await kvOver(ctx.cap).get<NotebookRunView[]>(NOTE_KEY.runs + noteIdOf(input?.noteId));
    return { runs: Array.isArray(runs) ? runs : [] };
  },
  /** kept.items v1: the notebook pages as rows for Notes' shelf (noteRuns.ts `keptList`). Read-only. */
  async "moldable.kept.list.v1"(input, ctx) {
    return keptList(await listPages(kvOver(ctx.cap)), input);
  },
  "moldable.eval.v1": evalScript,
  "moldable.widget.recent.v1": (_input, ctx) => recentWidget(ctx),
  async "moldable.pages.list.v1"(_input, ctx) {
    return { pages: (await listPages(kvOver(ctx.cap))).map(({ id, title, updated }) => ({ id, title, updated })) };
  },
  async "moldable.page.read.v1"({ title }, ctx) {
    const page = findPage(await listPages(kvOver(ctx.cap)), String(title ?? ""));
    if (!page) throw Object.assign(new Error(`No page called "${title}"`), { code: "not_found" });
    return { title: page.title, markdown: toMarkdown(page) };
  },
  async "moldable.page.write.v1"({ title, markdown }, ctx) {
    const store = kvOver(ctx.cap);
    const name = String(title ?? "").trim();
    if (!name) throw Object.assign(new Error('"title" is required'), { code: "invalid_input" });
    const existing = findPage(await listPages(store), name);
    const parsed = fromMarkdown(String(markdown ?? ""));
    // The title argument names the page; a leading "# heading" in the markdown does not rename it.
    // What else is known of a page that was there, such as its place at the top of the list, stays.
    const page = { ...existing, ...parsed, id: existing?.id ?? parsed.id, title: existing?.title ?? name, updated: Date.now() };
    await savePage(store, page);
    return { id: page.id, created: !existing };
  },
  "moldable.examples.run.v1": runExamples,
  async "moldable.search.v1"({ query }, ctx) {
    const hits = searchPages(await listPages(kvOver(ctx.cap)), String(query ?? "")).slice(0, 20);
    return { results: hits.map((h) => ({ page: h.page.title, excerpt: h.excerpt })) };
  },
});
