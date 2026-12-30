// Moldable as the engine of a notebook note (Notes kind `notebook`): the note's text is a notebook page in Moldable's own
// Markdown (core/notebook.ts `fromMarkdown`), run as "Run page" runs a page here, with the same Session, the same reach
// (read the workspace with fs, git history; no `actions()`), the same step budget. Nothing about the note is kept as a
// page and no view a script defines is saved as a tool: only the note's runs are kept, by note. And the kept.items rows.
import { KEPT_LIMITS, type KeptItem, type KeptList, type KeptListInput, type KeptSource } from "@mini/sdk/kept";
import { MAX_CELLS, MAX_DEFINITION, NOTE_ID, RUN_KEY, mayRunNote, type NotebookRunCell, type NotebookRunView } from "@mini/sdk/runs";
import { cut, cutBoth } from "./core/cut";
import { fromMarkdown, type Page } from "./core/notebook";
import { askedOn, type Used } from "./core/questions";
import type { Session } from "./core/session";
import { preview, typeName } from "./core/views";
import type { Store } from "./services";
import { APP_ID, describePage } from "./widgets";

export const NOT_YOURS = "Only you can run a notebook note, from Notes or Moldable. An agent can run a script with moldable.eval.v1.";
export const KEY = { runs: "note-runs:", running: "note-running:", stop: "note-stop:" } as const;
export const MAX_RUNS = 10;

const bad = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });

export function checkNoteCaller(actor: unknown, task: unknown): void {
  if (!mayRunNote(actor as { kind?: unknown; appId?: unknown }, task, APP_ID)) throw bad(NOT_YOURS, "forbidden");
}
export function noteIdOf(v: unknown): string {
  if (typeof v !== "string" || !NOTE_ID.test(v)) throw bad('"noteId" must be the id of the note.');
  return v;
}
export function runKeyOf(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !RUN_KEY.test(v)) throw bad('"runKey" must be 8 to 64 letters, digits, "_" or "-".');
  return v;
}

/** The runnable cells of a note's text, in order (text cells are the note's own words). */
export function cellsOf(text: unknown): Page["snippets"] {
  if (typeof text !== "string") throw bad('"text" must be the note\'s text.');
  if (text.length > MAX_DEFINITION) throw bad(`The note is longer than ${MAX_DEFINITION / 1024} KB, too long to run.`);
  const cells = fromMarkdown(text).snippets.filter((s) => s.kind !== "text").slice(0, MAX_CELLS);
  if (!cells.length) throw bad("There is nothing to run: add a ```moldscript block.");
  return cells;
}

/** The answers in the note, which its scripts read by name (core/questions.ts). */
export const answersOf = (text: string, session: Session): Used => askedOn(fromMarkdown(text).snippets, (n) => session.knows(n)).values;

const rid = () => `run_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Run the cells in order in one Session, then the examples they define (each after the ones it needs), as "Run page"
 * does. `stopped()` is read before each cell: a Stop lets the cell running now finish (its step budget bounds it) and
 * runs nothing after it.
 */
export async function runCells(session: Session, cells: Page["snippets"], stopped: () => Promise<boolean>, now = Date.now, given?: Used): Promise<NotebookRunView> {
  const started = now();
  const out: NotebookRunCell[] = [];
  let halted = false;
  for (const [index, s] of cells.entries()) {
    const kind = s.kind === "example" ? "example" : "script";
    if (halted || await stopped()) { halted = true; out.push({ index, kind, status: "stopped" }); continue; }
    const t0 = now();
    const { result, printed, inspected } = await session.run(s.source, { origin: s.id, given });
    const ms = now() - t0;
    const shown = printed.slice(0, 50).map((p) => cutBoth(p, 0, 500));
    if (!result.ok) {
      const e = result.error;
      out.push({ index, kind, status: "error", error: cutBoth(`${e.name}: ${e.message}`, 0, 500), line: e.line, ms, ...(shown.length ? { printed: shown } : {}) });
      continue;
    }
    const value = inspected.length ? inspected[inspected.length - 1] : result.value;
    out.push({ index, kind, status: "ok", type: typeName(value), value: preview(value, 500), ms, ...(shown.length ? { printed: shown } : {}) });
  }
  let pass = 0;
  let fail = 0;
  if (!halted) {
    ({ pass, fail } = await session.examples.runAll());
    const byOrigin = new Map<string, { name: string; status: "pass" | "fail" | "idle" | "running"; error?: string }[]>();
    for (const e of session.examples.list()) {
      if (!e.origin) continue;
      const list = byOrigin.get(e.origin) ?? [];
      list.push({ name: cutBoth(e.name, 0, 120), status: e.status, ...(e.error ? { error: cutBoth(e.error, 0, 300) } : {}) });
      byOrigin.set(e.origin, list);
    }
    for (const [index, s] of cells.entries()) {
      const examples = byOrigin.get(s.id);
      const cell = out[index];
      if (!examples?.length || !cell) continue;
      cell.examples = examples.slice(0, 50);
      const failed = examples.find((e) => e.status === "fail");
      if (failed && cell.status === "ok") { cell.status = "error"; cell.error = cutBoth(`${failed.name}: ${failed.error ?? "failed"}`, 0, 500); }
    }
  }
  const status = halted ? "stopped" : out.some((c) => c.status === "error") || fail > 0 ? "failed" : "ok";
  return { id: rid(), at: started, durationMs: now() - started, status, cells: out, pass, fail };
}

/** Keep a run under its note: the last `MAX_RUNS`, newest first. A run that cannot be kept is still answered. */
export async function keepRun(store: Store, noteId: string, run: NotebookRunView): Promise<void> {
  try {
    const prev = await store.get<NotebookRunView[]>(KEY.runs + noteId);
    await store.set(KEY.runs + noteId, [run, ...(Array.isArray(prev) ? prev : [])].slice(0, MAX_RUNS));
  } catch { /* the answer still says how it went */ }
}

// ---------------------------------------------------------------- kept.items (provider side)

export const KEPT_SOURCE = "pages";
const LIST_DEFAULT = 50;
const LIST_MAX = 100;

function line(raw: unknown, max: number): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  return cut(t, max);
}

/**
 * `moldable.kept.list.v1`: the notebook pages, edited last first, as rows Notes shows and opens here (`main` with
 * `{ page }`). Title and what the page holds ("2 scripts · 1 example") only, never a script. `moldable.pages.list.v1`
 * already answers the titles to any caller, so no caller gets more here.
 */
export function keptList(pages: readonly Page[], input: KeptListInput | undefined): KeptList {
  const source: KeptSource = { id: KEPT_SOURCE, label: "Notebook pages", icon: "book", count: pages.length };
  if (input?.source !== undefined && input.source !== KEPT_SOURCE) return { sources: [source], items: [], total: 0 };
  const limit = typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.min(LIST_MAX, Math.max(1, Math.floor(input.limit))) : LIST_DEFAULT;
  const from = typeof input?.cursor === "string" && /^\d{1,6}$/.test(input.cursor) ? Number(input.cursor) : 0;
  const words = line(input?.query, KEPT_LIMITS.query).toLowerCase().split(" ").filter(Boolean).slice(0, 8);
  const ordered = [...pages]
    .filter((p) => words.every((w) => p.title.toLowerCase().includes(w)))
    .sort((a, b) => (b.updated || 0) - (a.updated || 0) || a.title.localeCompare(b.title));
  const items: KeptItem[] = ordered.slice(from, from + limit).flatMap((p) => {
    if (!p.id || p.id.length > KEPT_LIMITS.itemId || !/^[A-Za-z0-9_-]+$/.test(p.id)) return [];
    const title = line(p.title, KEPT_LIMITS.title) || "Untitled page";
    return [{
      id: p.id, source: KEPT_SOURCE, title, snippet: describePage(p),
      ...(p.updated > 0 ? { updatedAt: p.updated } : {}),
      open: { view: "main", params: { page: p.id } },
    }];
  });
  return { sources: [source], items, total: ordered.length, ...(from + limit < ordered.length ? { nextCursor: String(from + limit) } : {}) };
}
