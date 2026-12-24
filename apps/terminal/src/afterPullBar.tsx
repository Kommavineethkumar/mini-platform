// Labs: What came in after a pull. The line at the foot of the pane once a pull, a merge or a change of branch went well: how much
// came in ("See them" opens it in the Editor, to read), and what is left to do before the project runs again, the most important as a
// button and the rest in a short list. Each puts its command at the prompt, for the person to start. afterPull.ts finds all of it out.
//
// It gives way to the line after a failure, and goes when the next command starts. When that was one of its own and went well, the rest
// of the list is back.
import { Button, Icon, IconButton, ListRow, useKeepClear } from "@mini/kit";
import { listStep } from "@mini/kit/src/keys";
import { mini } from "@mini/sdk";
import { askCameIn } from "@mini/sdk/came-in";
import type { Terminal } from "@xterm/xterm";
import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { cameWords, countIn, leftWords, lookAround, mayMove, type Move, moveOf, type PullIo, settingsWords, type Todo } from "./afterPull";
import type { CmdEntry } from "./cmdLog";
import { quoteFor, type ShellKind } from "./drop";
import { FootBox } from "./footBox";
import type { LastCommand } from "./lastCommand";

export interface AfterPullDeps {
  shell(): ShellKind;
  /** A press in the line: its pane comes to the front. */
  went(): void;
  /** Put a command at the prompt, for the person to start. */
  put(command: string, cwd: string): void;
  /** The line after a failure is there, which goes first. */
  failed(): boolean;
  /** It says that something passes now, which gives way. */
  first(): void;
  /** The drawn terminal moved. */
  moved(): void;
}

const io: PullIo = {
  stat: (p) => mini.fs.stat(p), list: (p) => mini.fs.list(p), read: (p) => mini.fs.read(p),
  end: async (p, bytes, size) => {
    // As bytes: the cut may be in the middle of a letter of somebody's name.
    const { data } = await mini.fs.read(p, { offset: Math.max(0, size - bytes), length: bytes, encoding: "base64" });
    return new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  },
  ask: (what) => askCameIn(mini.link, what),
};

interface Shown { move: Move & { top: string }; words: string | null; /** How many files are different is known. */ counted: boolean; cwd: string; todos: Todo[]; /** One of them was done. */ on: boolean }
const tipOf = (t: Todo): string => (t.settings ? `${settingsWords(t.settings)}. ${t.settings.unread ? "Opens the example in the Editor" : "Opens it in the Editor, where you can add them"}` : `Puts this at the prompt, for you to start: ${t.command}${t.needs ? `. ${t.needs}` : ""}`);

function TodoList({ todos, onPick, onClose }: { todos: readonly Todo[]; onPick(t: Todo): void; onClose(): void }) {
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("button")], i = rows.indexOf(e.target as HTMLElement), to = i < 0 ? null : listStep(e.key, i, rows.length);
    if (to !== null) { e.preventDefault(); rows[to]?.focus(); }
  };
  return (
    <section class="after-tests" aria-label="More to do" onKeyDown={keys}>
      <ul class="after-rows">
        {todos.map((t) => <li key={t.command ?? t.label}><ListRow title={t.label} sub={t.settings ? settingsWords(t.settings) : <><code>{t.command}</code>{t.needs ? `. ${t.needs}` : ""}</>} tip={tipOf(t)} onClick={() => onPick(t)} /></li>)}
      </ul>
    </section>
  );
}

function AfterPullLine({ shown: { move, words, counted, todos, on }, listed, onSee, onPick, onList, onClose }: { shown: Shown; listed: boolean; onSee(): void; onPick(t: Todo): void; onList(keys: boolean): void; onClose(): void }) {
  const line = useRef<HTMLElement | null>(null), [first, ...rest] = todos;
  // A notice of Mini's rests above it.
  useKeepClear(mini.ui, () => line.current);
  return (
    <section ref={(e) => { line.current = e; }} class="after-line after-came" aria-label="What came in">
      <span class="after-said" role="status"><Icon name={move.kind === "switch" ? "branch" : "download"} size={12} /><span class="after-words" title={on ? undefined : words ?? undefined}>{on ? leftWords(todos.length, move.kind) : words}</span></span>
      {!on && <Button size="sm" kind={first ? "ghost" : ""} title="Opens them in the Editor, to read. Nothing is changed" onClick={onSee}>{counted ? "See them" : "See what is different"}</Button>}
      {first && <Button size="sm" class="after-todo" title={tipOf(first)} onClick={() => onPick(first)}>{first.label}</Button>}
      {rest.length > 0 && <Button size="sm" kind="ghost" class="after-count" expanded={listed} label={`${rest.length} more to do`} title={listed ? "Close the list" : "Show the rest of what is left to do"} onClick={(e) => onList(e.detail === 0)}>{rest.length} more<Icon name={listed ? "down" : "up"} size={12} /></Button>}
      <span class="after-acts"><IconButton icon="x" label="Close" size={14} onClick={onClose} /></span>
    </section>
  );
}

/** Where git's record of each project ended when it was last read. */
const known = new Map<string, string>();

export class AfterPull {
  private readonly foot: FootBox;
  private shown: Shown | null = null;
  /** What was on the line when the command that runs now began. */
  private kept: Shown | null = null;
  private listed = false;
  /** The newest command that was looked at. One from before the lab was on is not news. */
  private seen: number;
  private disposed = false;

  constructor(host: HTMLElement, term: Terminal, private readonly last: LastCommand, private readonly d: AfterPullDeps) {
    this.seen = last.entry?.n ?? 0;
    this.foot = new FootBox(host, term, { draw: () => this.draw(), back: () => { const open = this.listed; if (open) this.fold(); return open; }, moved: () => d.moved() });
  }

  /** It has something on the line. */
  get says(): boolean { return this.shown !== null; }

  /** The shell sent a mark. */
  changed(): void {
    const e = this.last.entry;
    if (!e) return;
    if (e.running) { if (this.shown) { this.kept = this.shown; this.clear(); } return; }
    if (e.n === this.seen) return;
    this.seen = e.n;
    const kept = this.kept;
    this.kept = null;
    if (e.exit !== 0) { this.kept = kept; return; } // tried again, it may still pass
    const rest = kept?.todos.filter((t) => t.command !== e.command);
    if (kept && rest?.length && rest.length < kept.todos.length) { this.shown = { ...kept, todos: rest, on: true }; this.draw(); return; }
    // No times: the screen was replayed, and that is not news.
    if (mayMove(e.command) && e.cwd && e.startedAt !== null && e.endedAt !== null) void this.look(e, e.startedAt, e.endedAt).catch(() => { /* a file went away while it was read: there is nothing to say */ });
  }

  private async look(e: CmdEntry, startedAt: number, endedAt: number): Promise<void> {
    const printed = countIn(this.last.lines(e)?.lines ?? []), late = () => this.disposed || this.last.entry !== e;
    const move = await moveOf(e.cwd, startedAt, endedAt, io, known);
    if (!move || late()) return;
    const shell = this.d.shell(), { cameIn, todos } = await lookAround(move, { cwd: e.cwd, shell, quote: (p) => quoteFor(p, shell) }, io);
    if (late() || this.d.failed()) return;
    const words = cameWords(move, cameIn, printed);
    if (words === null) return;
    this.d.first();
    this.listed = false;
    this.shown = { move, words, counted: !!cameIn || (printed !== null && move.kind !== "switch"), cwd: e.cwd, todos, on: false };
    this.draw();
  }

  private draw(): void {
    const s = this.shown;
    if (!s) return;
    const pick = (t: Todo) => this.pick(t);
    this.foot.show(<>
      {this.listed && s.todos.length > 1 && <TodoList todos={s.todos.slice(1)} onPick={pick} onClose={() => this.fold()} />}
      <AfterPullLine shown={s} listed={this.listed} onSee={() => this.see()} onPick={pick} onClose={() => this.clear()}
        onList={(keys) => { this.listed = !this.listed; this.draw(); if (keys && this.listed) this.foot.el?.querySelector<HTMLElement>(".after-rows button")?.focus(); }} />
    </>);
  }

  /** The list goes, and the keyboard is on what opened it. */
  private fold(): void { this.listed = false; this.draw(); this.foot.el?.querySelector<HTMLElement>(".after-count")?.focus(); }

  /** To the Editor. What went wrong there, Mini has said itself. */
  private send(intent: string, data: Record<string, unknown>): void {
    this.d.went();
    mini.intents.send({ intent, data }).catch(() => mini.ui.toastError("Could not open it in the Editor. Try again."));
  }

  private see(): void {
    const s = this.shown;
    if (s) this.send("show.changes", { between: { folder: s.move.top, from: s.move.from, to: s.move.to, ...(s.move.tip ? { tip: s.move.tip } : {}) }, title: s.move.kind === "switch" ? `Different on ${s.move.branch}` : "What came in" });
  }

  private pick(t: Todo): void {
    const s = this.shown;
    if (!s) return;
    if (this.listed) { this.listed = false; this.draw(); }
    if (t.command) { this.d.went(); this.d.put(t.command, s.cwd); }
    else if (t.settings) this.send("open.file", { path: t.settings.file, mime: "text/plain", ...(t.settings.unread ? {} : { settings: { example: t.settings.example, ...(t.settings.fresh ? { names: t.settings.names } : {}) } }) });
  }

  schedule(): void { this.foot.schedule(); }

  clear(): void { this.shown = null; this.listed = false; this.foot.clear(); }

  dispose(): void { this.disposed = true; this.clear(); this.foot.dispose(); }
}
