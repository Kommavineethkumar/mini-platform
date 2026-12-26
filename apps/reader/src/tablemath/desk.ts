// "Open in Tables" (Labs, Work with a table on the page): a table's cells saved as a CSV file in the workspace through Files' own
// actions, then opened in Tables. Nothing is asked until a table is there to be opened, nothing is written before the person's
// press, and they have read the name and the folder by then. A file that is there is never written over (Files refuses, and the
// next free number is taken). What was saved is remembered (store.ts), so the same table opens the same file again. One desk
// for each open Reader, shared by the page, the list and the dialog.
import { useCallback, useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { activeContext, sameWorkspace } from "../api";
import type { PlaceKv } from "../filePlace";
import type { LabsApi } from "../labs/useReaderLabs";
import { toCsv } from "../labs/tables";
import { actionsHere, line, READ_MS, rec } from "../neighbours/client";
import type { ReaderSession } from "../session";
import { FOLDER, fileName, nextName } from "./names";
import { keepMade, madeOf, signature, type Made } from "./store";

export const TABLES_APP = "dev.mini.tables";
const MAKE_FILE = "files.create.v1", MAKE_FOLDER = "files.folder.create.v1";
/** The two that write; neither goes over a file that is there. */
export const SAVES = [MAKE_FILE, MAKE_FOLDER] as const;
/** Tables is opened by its view, so of its actions only this one is looked for, and none is called. */
const NEEDED = [...SAVES, "tables.open.v1"];
/** A write that says nothing for this long is said to be unsure. One that waits for the person's own yes has no limit here. */
export const WRITE_MS = 20_000;
/** An action's input stops at 2 MB. */
const MAX_CSV = 1_500_000;
const TRIES = 4;

export interface TableRef { page: number; nth: number; rows: readonly (readonly string[])[] }
export type Step = "saving" | "waiting";
/** How a press ended: `text` is for the person, "" where there is nothing to say (they went to another workspace). */
export interface Outcome { ok: boolean; text: string; gone?: boolean }

const host = (path: string): string => `\${workspace}/${path}`;
const kvApi = (): PlaceKv | null => { try { return (mini as { kv?: PlaceKv }).kv ?? null; } catch { return null; } };
const refKey = (t: TableRef): string => `${t.page}:${t.nth}`;

/** One of the Reader's own looks at the workspace folder, which it may only read; `late` when it fails or takes too long. */
async function look<T>(op: string, path: string, late: T, answer: (v: Record<string, unknown>) => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      mini.cap<unknown>("host.fs", op, { path: host(path) }).then((v) => answer(rec(v))),
      new Promise<T>((resolve) => { timer = setTimeout(() => resolve(late), READ_MS); }),
    ]);
  } catch { return late; } finally { clearTimeout(timer); }
}
const isThere = (path: string): Promise<boolean | null> => look<boolean | null>("stat", path, null, ({ exists }) => (typeof exists === "boolean" ? exists : null));
const namesIn = (folder: string): Promise<string[]> => look<string[]>("list", folder, [], ({ entries }) => (Array.isArray(entries) ? entries : []).flatMap((e) => { const { name } = rec(e); return typeof name === "string" ? [name] : []; }));

export class TableDesk {
  /** Files and Tables are both here. */
  here = false;
  private made: Made[] = [];
  private gone = new Set<string>();
  private steps = new Map<string, Step>();
  private hears = new Set<() => void>();
  private offs: (() => void)[] = [];
  private turn = 0;
  private of = "";

  constructor(private readonly session: ReaderSession) {}

  /** Hear of changes. The first to listen has the desk look round, and again each time the Reader comes back into sight. */
  watch(fn: () => void): () => void {
    this.hears.add(fn);
    if (this.hears.size === 1) {
      const on = (name: "visibility" | "context", run: (v: unknown) => void) => { try { const off: unknown = mini.on(name as never, run as never); if (typeof off === "function") this.offs.push(off as () => void); } catch { /* an older SDK */ } };
      on("visibility", (seen) => { if (seen) this.lookRound(); });
      on("context", () => this.lookRound());
      this.lookRound();
    } else if (this.of !== this.now()) this.lookRound();
    return () => {
      this.hears.delete(fn);
      if (this.hears.size) return;
      this.turn++; this.of = ""; this.here = false; this.made = [];
      for (const off of this.offs.splice(0)) off();
    };
  }
  private now(): string { return JSON.stringify([activeContext()?.workspace, this.session.state.generation]); }
  private say(): void { for (const fn of [...this.hears]) fn(); }

  private lookRound(): void {
    const turn = ++this.turn, of = this.now(), workspace = activeContext()?.workspace;
    if (of !== this.of) { this.of = of; this.here = false; this.made = []; this.gone.clear(); this.say(); }
    if (!workspace) return;
    void Promise.all([actionsHere(NEEDED), this.keptHere(workspace)]).then(([here, made]) => {
      if (turn !== this.turn) return;
      this.here = NEEDED.every((id) => here.has(id));
      if (made) this.made = made;
      this.say();
    });
  }
  private async keptHere(workspace: string): Promise<Made[] | null> {
    const kv = kvApi();
    try { const doc = kv && await this.session.fileId(); return kv && doc ? await madeOf(kv, workspace, doc) : null; } catch { return null; }
  }

  step(t: TableRef): Step | null { return this.steps.get(refKey(t)) ?? null; }
  /** The file this very table went to. */
  madeFrom(t: TableRef): Made | null { const m = this.made.find((x) => x.page === t.page && x.nth === t.nth); return m && m.sig === signature(t.rows) ? m : null; }
  isGone(m: Made): boolean { return this.gone.has(m.path); }

  /** The name the table would get now. */
  async nameFor(page: string): Promise<string> {
    const { title, name } = this.session.state;
    return fileName(line(title) || line(name), line(page), await namesIn(FOLDER));
  }

  /** Open the file made before; when it is gone, say so, and offer to make it again. */
  async open(m: Made): Promise<Outcome> {
    const context = activeContext(), there = await isThere(m.path);
    if (!sameWorkspace(context, activeContext())) return { ok: false, text: "" };
    if (there === false) { this.gone.add(m.path); this.say(); return { ok: false, gone: true, text: `${m.path.slice(FOLDER.length + 1)} is not in ${FOLDER} any more. You can make it again.` }; }
    this.gone.delete(m.path);
    return this.show(m.path) ? { ok: true, text: "" } : { ok: false, text: "Could not open Tables. Try again." };
  }
  private show(path: string): boolean {
    try { mini.ui.openView({ app: TABLES_APP, view: "main", params: { path } }); return true; } catch { return false; }
  }

  /** On the person's press: save the cells as `name` (or the next free one) in the folder, then open them in Tables. */
  async make(t: TableRef, name: string): Promise<Outcome> {
    const key = refKey(t), context = activeContext(), of = this.now();
    if (!context || this.steps.has(key)) return { ok: false, text: "" };
    const content = toCsv(t.rows);
    if (new TextEncoder().encode(content).length > MAX_CSV) return { ok: false, text: "This table is too long to save this way. Use Save as CSV instead." };
    const doc = this.session.fileId().catch(() => "");
    const step = (s: Step | null) => { if (s) this.steps.set(key, s); else this.steps.delete(key); this.say(); };
    step("saving");
    try {
      if (await isThere(FOLDER) !== true) {
        // Someone else may have made it since the look: then the file goes into it all the same.
        await this.write(MAKE_FOLDER, { path: FOLDER }, context, step).catch(async (e) => { if (refusal(e) || await isThere(FOLDER) === false) throw e; });
      }
      let path = `${FOLDER}/${name}`;
      for (let i = 1; ; i++) {
        try { await this.write(MAKE_FILE, { path, content }, context, step); break; }
        catch (e) {
          // Never over a file: one that took the name since it was shown leaves the next number.
          if (refusal(e) || i === TRIES || (await isThere(path) !== true && !/already exists/i.test(line(rec(e).message)))) throw e;
          path = `${FOLDER}/${nextName(path.slice(FOLDER.length + 1), await namesIn(FOLDER))}`;
        }
      }
      const made: Made = { page: t.page, nth: t.nth, sig: signature(t.rows), path, at: Date.now() }, kv = kvApi(), id = await doc;
      if (kv && id) await keepMade(kv, context.workspace, id, made).catch(() => { /* the mark lasts while the PDF is open */ });
      const said = `Saved as ${path.slice(FOLDER.length + 1)} in ${FOLDER}.`;
      if (this.of === of) { this.made = [made, ...this.made.filter((m) => m.page !== t.page || m.nth !== t.nth)]; this.gone.delete(path); }
      // Tables would open in the workspace the person is in now, where this file is not.
      if (!sameWorkspace(context, activeContext())) return { ok: true, text: "" };
      return this.show(path) ? { ok: true, text: said } : { ok: true, text: `${said} Tables could not be opened.` };
    } catch (e) { return { ok: false, text: sorry(e) }; } finally { step(null); }
  }

  private async write(action: string, input: Record<string, unknown>, context: Context, step: (s: Step) => void): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("late"), { code: "late" })), WRITE_MS); });
    try {
      await Promise.race([mini.call(action, input, { context, onPending: () => { clearTimeout(timer); step("waiting"); }, onAllowed: () => step("saving") }), late]);
    } finally { clearTimeout(timer); }
  }
}

const codeOf = (e: unknown): string => { const { code } = rec(e); return typeof code === "string" ? code : ""; };
/** The person or a rule said no, or nobody answered: trying another name would ask again. */
const refusal = (e: unknown): boolean => /denied|expired|forbidden|not_granted|not_declared|timeout|late/.test(codeOf(e));
function sorry(e: unknown): string {
  const code = codeOf(e);
  if (code === "request_denied") return "Not saved: the request was declined.";
  if (code === "request_expired" || code === "timeout") return "Not saved: nobody answered the request.";
  if (code === "late") return `Files did not answer. Look in ${FOLDER} before you try again.`;
  if (/denied|forbidden|not_granted|not_declared/.test(code)) return "Not saved: Reader may not make files here. Review its access in app settings.";
  return "Could not save the file. Try again, or use Save as CSV.";
}

const desks = new WeakMap<ReaderSession, TableDesk>();
/** The desk, followed while `on`: it asks nothing before. */
export function useDesk(api: LabsApi, on: boolean): TableDesk {
  const { session } = api.deps;
  const desk = desks.get(session) ?? new TableDesk(session);
  desks.set(session, desk);
  const [, draw] = useState(0), again = useCallback(() => draw((n) => n + 1), []), { generation } = session.state;
  useEffect(() => (on ? desk.watch(again) : undefined), [desk, on, generation]);
  return desk;
}
