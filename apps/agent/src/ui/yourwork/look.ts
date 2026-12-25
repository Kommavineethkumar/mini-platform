// What of the person's work the Add menu can offer right now, asked while it is open and only then: the last command that failed
// with errors in files (Terminal's `coding.lastrun`), what changed since the last commit (git, names only) and the file in front in
// the Editor (`editor.front`). Whatever does not answer is not offered. The words themselves are read at the press.
import { EDITOR_FRONT_LINK, EDITOR_FRONT_RANGE, type EditorFront, parseEditorFront } from "@mini/sdk/editor-front";
import { LAST_RUN_LINK, LAST_RUN_READ, LAST_RUN_READ_RANGE, type LastRun, parseLastRun, parseLastRunWords } from "@mini/sdk/last-run";
import type { LinkConsumer } from "@mini/sdk/link";
import { parseLaunch } from "../../core/launch";
import type { ContextAttachment } from "../../core/types";
import type { Controller } from "../controller";
import { type ChangedFile, changedNow, filesLabel } from "./changed";
import { FRONT_CHIP, linesWords, readPlace } from "./place";
import { maySecret } from "./secrets";

export const RUN_CHIP = "work:run";
export interface Work { run: LastRun | null; changed: readonly ChangedFile[]; front: EditorFront | null }
export interface WorkRow { id: string; icon: string; label: string; sub: string; kind: ContextAttachment["kind"]; read: () => Promise<ContextAttachment> }

const counted = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
/** "2 errors", "3 warnings", or nothing when none was counted. */
const named = (r: LastRun) => (r.errors ? `${counted(r.errors, "error")}${r.more ? " or more" : ""}` : r.warnings ? counted(r.warnings, "warning") : "");
export const runSub = (r: LastRun): string => [r.command ?? "The command was not kept", r.server ? "still running" : "failed", named(r), ...(r.running ? ["running again now"] : [])].filter(Boolean).join(", ");
export const frontSub = (f: EditorFront): string => `${f.path}, ${f.selection ? `${linesWords(f.selection.from, f.selection.to)} selected` : `line ${f.line}`}${f.unsaved ? ", with edits not saved" : ""}`;

const short = (path: string, folder: string) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);
/** The run from what the link itself says, for one that Terminal cannot read back now (it runs again, or watches). */
export function runText(r: LastRun): string {
  const rows = r.files.flatMap((f) => f.problems.map((p) => `${short(f.path, r.folder)}:${p.line}${p.column ? `:${p.column}` : ""} ${p.words}${p.warning ? " (warning)" : ""}`));
  const all = r.errors + r.warnings;
  return [`Command: ${r.command ?? "not kept, so it is not shown here"}`, ...(r.folder ? [`Folder: ${r.folder}`] : []), r.watching ? "It is still running." : `Exit code: ${r.exit}`,
    `\nErrors it named:\n${rows.join("\n")}${all > rows.length ? `\nand ${all - rows.length} more` : ""}`, "\nIts full output is not here."].join("\n");
}

export class WorkLook {
  work: Work = { run: null, changed: [], front: null };
  private links: LinkConsumer[] = [];
  private over = false;
  private reading = 0;

  constructor(private readonly c: Controller, private readonly changedTo: (w: Work) => void) {
    const follow = <K extends "run" | "front">(id: string, range: string, key: K, parse: (v: unknown) => Work[K]): LinkConsumer | undefined => {
      const link = c.mini.link?.consume?.(id, { range });
      if (!link) return undefined;
      this.links.push(link);
      link.on("state", (v) => this.set({ [key]: parse(v) } as Pick<Work, K>));
      link.on("status", (s) => { if (s.state !== "up") this.set({ [key]: null } as Pick<Work, K>); });
      return link;
    };
    this.runs = follow(LAST_RUN_LINK, LAST_RUN_READ_RANGE, "run", (v) => { const r = parseLastRun(v); return r && r.exit !== 0 ? r : null; });
    follow(EDITOR_FRONT_LINK, EDITOR_FRONT_RANGE, "front", (v) => { const f = parseEditorFront(v); return f && !maySecret(f.path) ? f : null; });
    void changedNow(c).then((changed) => this.set({ changed: changed ?? [] }));
  }
  private readonly runs: LinkConsumer | undefined;

  private set(next: Partial<Work>): void {
    this.work = { ...this.work, ...next };
    if (!this.over) this.changedTo(this.work);
  }

  /** `beside`: the files the menu offers already as open beside the chat. The one in front is not offered twice, unless this row says more of it. */
  rows(beside: ReadonlySet<string> = new Set()): WorkRow[] {
    const { run, changed } = this.work, at = this.work.front;
    const front = at && beside.has(at.path) && !at.selection && !at.unsaved ? null : at;
    return [
      ...(run ? [{ id: RUN_CHIP, icon: "term", kind: "terminal" as const, label: "Last errors in Terminal", sub: runSub(run), read: () => this.held(() => this.readRun()) }] : []),
      ...(changed.length ? [{ id: "work:changes", icon: "layers", kind: "file" as const, label: "Changes since last commit", sub: filesLabel(changed.length), read: async () => (await import("./changesChip")).readChanges(this.c) }] : []),
      ...(front ? [{ id: FRONT_CHIP, icon: "code", kind: "file" as const, label: "File in the Editor", sub: frontSub(front), read: () => this.held(() => this.readFront()) }] : []),
    ];
  }

  private async readRun(): Promise<ContextAttachment> {
    const run = this.work.run;
    if (!run) throw new Error("There are no errors in Terminal any more.");
    const plain = (): ContextAttachment => ({ kind: "terminal", refId: RUN_CHIP, label: run.command ?? "Terminal", text: runText(run) });
    if (run.running || (run.watching && !run.server)) return plain();
    const said = parseLastRunWords(await this.runs?.call(LAST_RUN_READ, { id: run.id }).catch(() => null));
    // The hand-off's own reader checks it: the kind, the size, and the command that may be offered again.
    const chip = said.ok ? parseLaunch({ attachments: [{ kind: "terminal", title: said.title, text: said.text, ran: said.ran }] })?.attachments?.[0] : undefined;
    return chip ? { ...chip, refId: RUN_CHIP } : plain();
  }

  private async readFront(): Promise<ContextAttachment> {
    const f = this.work.front;
    if (!f) throw new Error("No file is open in the Editor any more.");
    return readPlace(this.c, { path: f.path, line: f.selection?.from ?? f.line, ...(f.selection ? { to: f.selection.to, selected: true } : {}), ...(f.unsaved ? { unsaved: true } : {}), from: "editor" });
  }

  /** The menu closes with the press, and the links with it: they stay until what was pressed is read. */
  private async held<T>(read: () => Promise<T>): Promise<T> {
    this.reading++;
    try { return await read(); } finally { this.reading--; this.end(); }
  }
  close(): void { this.over = true; this.end(); }
  private end(): void {
    if (!this.over || this.reading) return;
    for (const l of this.links.splice(0)) l.close();
  }
}
