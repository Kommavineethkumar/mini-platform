// Labs: What to do after a command fails. One line at the foot of the pane a command failed in: how long it ran, the errors it named
// (each press opens the next one), Ask the Agent, Run again; under it, when it passed before and what changed since. It goes when the next command starts. afterFail.ts holds the rules.
//
// It is drawn over the terminal, so the grid keeps its size and the shell redraws nothing. Where it would cover the prompt, the
// drawn terminal moves up behind it by just that much (a transform: rows and columns are the same). It never takes the keyboard.
import { Button, Icon, IconButton, useKeepClear } from "@mini/kit";
import { platformKind } from "@mini/kit/src/platform";
import { type FolderStat, WORKSPACE } from "@mini/kit/src/workspacePath";
import { mini } from "@mini/sdk";
import type { Terminal } from "@xterm/xterm";
import { render } from "preact";
import { useRef } from "preact/hooks";
import type { Runs, Said } from "./afterFail";
import type { CmdEntry } from "./cmdLog";
import { cmdPill } from "./cmdStatus";
import type { LastCommand } from "./lastCommand";
import type { Clash } from "./clash";
import type { Found } from "./problems";
import { TELL_WORDS, type Tell } from "./sameChat";
import { maskedText } from "./secretCover";
import { projectFiles } from "./projectFiles";
import type { Since } from "./since/passes";
import type { Refused } from "./setAside";
import type { FileLink } from "./shellint";
import type { TestTries, TestTry } from "./testTries";
import type { TestListProps } from "./testList";
import "./afterFail.css";

/** How long "Fixed: passed after 2 tries" stays. */
export const FIXED_MS = 6000;
/** ... with "Tell the Agent" in it, which takes a moment to reach. It stays in the right-click menu. */
export const FIXED_TELL_MS = 15_000;

export interface AfterFailDeps {
  /** Secrets are covered in this session (Labs, Cover secrets on screen). */
  covering(): boolean;
  /** The Agent app is not known to be missing. */
  canAsk(): boolean;
  /** A press in the line: its pane comes to the front. */
  went(): void;
  open(link: FileLink, cwd: string): void;
  ask(): void;
  /** The chat that waits for the command that just ended, when one does: what Ask the Agent goes to. */
  tell(): Tell | null;
  /** The shell was opened for this one command by another app (terminal.task.run.v1): its end is what the person comes to see. */
  openedFor(command: string | null): boolean;
  again(): void;
  /** Run only the failed tests again, in the folder the names belong to. */
  only(command: string, cwd: string): void;
  /** Put a command at the prompt, for the person to start. */
  put(command: string, cwd: string): void;
  /** Opens the list of every error (Labs, Errors you can open); null while that lab is off. */
  list(): (() => void) | null;
  /** Goes to where the command started, as the tab bar's pill does while this line is not here. */
  start(): void;
  /** The drawn terminal moved. */
  moved(): void;
  /** The session, for the Agent's offer to put the command back. */
  session(): string;
  /** The line came or went: what the tab bar shows of the same errors depends on it. */
  shown(): void;
}

type Rules = typeof import("./afterFail") & typeof import("./setAside") & typeof import("./clash");
type Tests = typeof import("./testTries") & typeof import("./testList") & typeof import("@mini/kit/src/goPackages");
type Shown = { say: Said; entry: CmdEntry; /** Null: it ended before this pane was there to see. */ ms: number | null; found: Found | null; /** The command ran tests: which failed, or which pass now. */ tests: TestTry | null; /** git did not change the branch, for the changes that are not committed. */ refused: Refused | null; /** git stopped on files that both sides changed. */ clash: Clash | null };

interface LineProps { shown: Shown; rules: Rules; at: number; canAsk: boolean; tell: Tell | null; cover: boolean; onStart(): void; onOpen(): void; onList: (() => void) | null; onAsk(): void; onAgain(): void; onPut(command: string): void; onSettle(): void; onClose(): void; tests: { words: string; open: boolean; /** `keys`: pressed with the keyboard. */ toggle(keys: boolean): void } | null }

function AfterFailLine({ shown: { say, entry, ms, found, refused, clash }, rules, at, canAsk, tell, cover, tests, onStart, onOpen, onList, onAsk, onAgain, onPut, onSettle, onClose }: LineProps) {
  const line = useRef<HTMLElement | null>(null);
  // A notice of Mini's rests above it.
  useKeepClear(mini.ui, () => line.current);
  if (say.kind === "fixed") return (
    <div ref={(e) => { line.current = e; }} class="after-line" role="status"><span class="after-said" data-kind="ok"><Icon name="check" size={12} />{tests?.words ?? rules.fixedWords(say.tries)}</span>
      {canAsk && tell?.kind === "passed" && <span class="after-acts"><Button size="sm" kind="ghost" icon="agent" label={TELL_WORDS.passed} title="In the chat that worked on it. Nothing is sent until you send it" onClick={onAsk}><span class="after-fold">Tell the Agent</span></Button></span>}
    </div>
  );
  const askWords = tell?.kind === "fails" ? TELL_WORDS.fails : "Ask the Agent";
  const errors = found && rules.errorWords(found, say.left), next = found && rules.nextProblem(found, at);
  const message = next ? (cover ? maskedText(next.problem.message) : next.problem.message) : "";
  // Several lines wait at the prompt for the person's own Enter, and the button says so.
  const several = /[\n\t]/.test(entry.command ?? "");
  const again = several ? "Put it at the prompt" : "Run again";
  const git = refused ?? clash; // it says why in one line, and what to do instead of running it again
  const ended = ms === null ? `The last command failed with exit code ${entry.exit}` : cmdPill({ since: 0, took: ms, exit: entry.exit }, 0).tip;
  return (
    <section ref={(e) => { line.current = e; }} class="after-line" aria-label="After the last command">
      <button type="button" class="after-said" data-kind="danger" title={`${git ? `${git.words}. ` : ""}${ended}. Show where it started.`} aria-label={`${git?.words ?? ended}. Show where it started`} onClick={onStart}><Icon name="danger" size={12} /><span class="after-words">{git?.words ?? rules.endedWords(ms)}</span></button>
      {refused && <Button size="sm" title={`Puts this at the prompt, for you to start: ${refused.command}. The Editor lists what is set aside, to bring back`} onClick={() => onPut(refused.command)}>Set them aside first</Button>}
      {clash && <Button size="sm" title={`Opens ${clash.files.length === 1 ? "it" : "the first one"} in the Editor, at its first conflict`} onClick={onSettle}>Settle {clash.files.length === 1 ? "it" : "them"}</Button>}
      {tests && <Button size="sm" class="after-count" expanded={tests.open} onClick={(e) => tests.toggle(e.detail === 0)} title={tests.open ? "Close the list" : "Show which ones"}>{tests.words}<Icon name={tests.open ? "down" : "up"} size={12} /></Button>}
      {!tests && errors && next && (
        <Button size="sm" onClick={onOpen} title={`${next.file.name}, line ${next.problem.line}: ${message}`}
          label={at < 0 ? `${errors}. Open the first one` : `Open error ${next.at + 1} of ${next.of}`}>{at < 0 || next.of === 1 ? errors : `Next: ${next.at + 1} of ${next.of}`}</Button>
      )}
      {!tests && onList && next && next.of > 1 && <IconButton icon="list" label="Show all of them in a list" size={14} onClick={onList} />}
      <span class="after-acts">
        {canAsk && <Button size="sm" kind="ghost" icon="agent" label={askWords} title={tell?.kind === "fails" ? "In the chat that worked on it. Nothing is sent until you send it" : "Ask the Agent about this command"} onClick={onAsk}><span class="after-fold">{askWords}</span></Button>}
        {entry.command !== null && !git && <Button size="sm" kind="ghost" icon={several ? "term" : "refresh"} label={again} title={again} onClick={onAgain}><span class="after-fold">{again}</span></Button>}
        <IconButton icon="x" label="Close" size={14} onClick={onClose} />
      </span>
    </section>
  );
}

/** "Passed 20 minutes ago. 3 files changed since.", under the line, for a command that passed here before (since/passes.ts). */
function SinceLine({ words, onSee }: { words: string; onSee: (() => void) | null }) {
  return (
    <div class="after-since" role="status">
      <Icon name="history" size={12} /><span class="after-words" title={words}>{words}</span>
      {onSee && <Button size="sm" title="In the Editor: just those files, each beside how it was when this passed" onClick={onSee}>See what changed</Button>}
    </div>
  );
}

export class AfterFail {
  private box: HTMLDivElement | null = null;
  private shown: Shown | null = null;
  private rules: Rules | null = null;
  /** The reader and the list of tests, loaded with the first run that has some. */
  private tests: Tests | null = null;
  private tries: TestTries | null = null;
  private listed = false;
  /** The test opened last. */
  private went = -1;
  private readonly runs: Runs = new Map();
  /** When the command that failed last passed, and what changed since. */
  private before: { entry: CmdEntry; is: Since; mod: typeof import("./since/passes") } | null = null;
  /** The newest command that was looked at. One from before the lab was on is not news. */
  private seen: number;
  /** The error opened last. */
  private at = -1;
  private shift = 0;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly last: LastCommand, private readonly d: AfterFailDeps) {
    this.seen = last.entry?.n ?? 0;
    const again = () => this.schedule();
    this.offs = [term.onWriteParsed(again), term.onCursorMove(again), term.onScroll(again), term.onResize(again)];
  }

  /** The line says how the last command failed, so the tab bar does not say it a second time. */
  get saysFailed(): boolean { return this.shown?.say.kind === "failed"; }
  /** The line offers the errors now, so nothing else needs to. */
  get offersErrors(): boolean { return this.shown?.say.kind === "failed" && !!this.shown.found?.total; }

  /** The shell sent a mark. */
  changed(): void {
    const e = this.last.entry;
    if (!e) return;
    if (e.running) { this.clear(); return; }
    if (e.n === this.seen) return;
    this.seen = e.n;
    // No end time: the screen was replayed. That is news only when the command began while this pane was here, or the shell is its own.
    if (e.endedAt === null && e.startedAt === null && !this.d.openedFor(e.command)) return;
    void this.remember(e);
    void this.look(e, e.startedAt === null || e.endedAt === null ? null : e.endedAt - e.startedAt);
  }

  /** After a pass: how the project's files are now. After a failure: which are different since the pass. The line does not wait for it. */
  private async remember(e: CmdEntry): Promise<void> {
    if (e.command === null || e.exit === null || e.startedAt === null || e.endedAt === null || this.last.usedScreen) return;
    const mod = await import("./since/passes").catch(() => null);
    const is = await mod?.endedNow({ command: e.command, cwd: e.cwd, exit: e.exit, endedAt: e.endedAt })?.catch(() => null);
    if (!mod || !is || this.disposed || this.last.entry !== e) return;
    this.before = { entry: e, is, mod };
    this.draw();
  }

  /** The files that changed, each as it was at the pass, for the Editor; with what failed, for a question to the Agent from there. */
  private async see(): Promise<void> {
    const b = this.before;
    if (!b) return;
    this.d.went();
    const e = b.entry, { askLastIntent } = await import("./askLast");
    const said = askLastIntent({ entry: e, output: this.last.lines(e), title: "Terminal", session: this.d.session() }).data.attachments[0];
    const since = b.mod.sinceData(e.command ?? "", b.is, said && { title: said.title, text: said.text, ...(said.ran ? { ran: said.ran } : {}) });
    if (since) await mini.intents.send({ intent: "show.changes", data: { paths: since.files.map((f) => `${WORKSPACE}/${f.path}`), title: "Changed since it passed", since } }).catch(() => mini.ui.toastError("Could not open the Editor. Try again."));
  }

  private async look(e: CmdEntry, ms: number | null): Promise<void> {
    // Nothing failed here before, and no chat waits for it: there is nothing to say.
    if (e.exit === 0 && !this.runs.size && !this.d.tell()) return;
    const rules = this.rules ?? await Promise.all([import("./afterFail"), import("./setAside"), import("./clash")]).then(([a, b, c]) => ({ ...a, ...b, ...c }), () => null);
    if (!rules || this.disposed || this.last.entry !== e) return;
    this.rules = rules;
    const ok = e.exit === 0;
    // A name in the runner's own filter is not a command of its own.
    if (!ok && !rules.worthABar(this.tries?.asked(e) ? null : e.command, e.exit, ms ?? Number.POSITIVE_INFINITY)) return;
    const said = ok && !this.tries?.about(e) ? null : this.last.lines(e)?.lines ?? null, lines = ok ? null : said;
    const tests = await this.readTests(e, said);
    if (this.disposed || this.last.entry !== e) return;
    const found = lines && rules.findProblems(lines, { command: e.command, cwd: e.cwd });
    const tell = this.d.tell();
    // The try before may have been in another tab: the chat's own count says so.
    const say = rules.afterCommand(this.runs, { key: e.command === null ? null : `${e.command}\n${e.cwd}`, exit: e.exit, errors: found && !found.more ? found.errors : null }) ?? (tell?.kind === "passed" ? { kind: "fixed" as const, tries: tell.tries } : tests?.passed ? { kind: "fixed" as const, tries: 1 } : null);
    if (!say) return;
    this.at = this.went = -1;
    this.listed = false;
    this.shown = { say, entry: e, ms, found, tests, refused: lines && rules.switchRefused(e.command, lines, platformKind() !== "windows"), clash: lines && !tests ? rules.clashOf(e.command, lines) : null };
    this.draw();
    this.d.shown();
    if (say.kind === "fixed") this.timer = setTimeout(() => this.clear(), tell ? FIXED_TELL_MS : FIXED_MS);
  }

  /** What this command says of tests. Null when it ran none that are known by name. */
  private async readTests(e: CmdEntry, lines: readonly string[] | null): Promise<TestTry | null> {
    if (!lines) return null;
    const m = this.tests ?? await Promise.all([import("./testTries"), import("./testList"), import("@mini/kit/src/goPackages")]).then(([a, b, c]) => ({ ...a, ...b, ...c }), () => null);
    if (!m) return null;
    this.tests = m;
    this.tries ??= new m.TestTries();
    const said = this.tries.ended(e, lines);
    await m.placeGoTests(said?.run ?? null, e, projectFiles);
    return said;
  }

  private listProps(s: Shown): TestListProps | null {
    const t = s.tests;
    if (!this.listed || !t?.run || !t.again) return null;
    const again = t.again;
    return {
      run: t.run, cwd: s.entry.cwd, at: this.went, again, cover: this.d.covering() ? maskedText : null, onClose: () => this.fold(),
      onOpen: (i, link) => { this.went = i; this.d.went(); this.d.open(link, s.entry.cwd); this.draw(); },
      onAgain: () => { if ("command" in again) { this.d.went(); this.d.only(again.command, s.entry.cwd); } },
    };
  }

  private draw(): void {
    const s = this.shown, rules = this.rules;
    if (!s || !rules) return;
    if (!this.box) {
      const box = document.createElement("div");
      box.className = "after-box";
      // A press keeps the selection and the keyboard where they are, and is not the start of a selection in the terminal.
      box.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      box.addEventListener("click", (e) => e.stopPropagation());
      // Esc closes the open list first, then goes back to the terminal; the line stays.
      box.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault(); e.stopPropagation();
        if (this.listed) this.fold(); else this.term.focus();
      });
      // Before the terminal, whose own field keeps Tab for the shell: this way the line is reached from the tabs.
      this.host.prepend(box);
      this.box = box;
    }
    this.host.classList.add("has-after");
    const list = this.d.list();
    const b = this.before?.entry === s.entry && s.say.kind === "failed" ? this.before : null;
    const words = s.tests && this.tests?.tryWords(s.tests), rows = this.listProps(s), List = this.tests?.TestList;
    render(<>{rows && List && <List {...rows} />}<AfterFailLine shown={s} rules={rules} at={this.at} canAsk={this.d.canAsk()} tell={this.d.tell()} cover={this.d.covering()} onStart={() => { this.d.went(); this.d.start(); }} onOpen={() => this.open()} onList={list && (() => { this.d.went(); list(); })}
      onAsk={() => { this.d.went(); this.d.ask(); }} onAgain={() => { this.d.went(); this.d.again(); }} onPut={(command) => { this.d.went(); this.d.put(command, s.entry.cwd); }} onSettle={() => void this.settle()} onClose={() => this.clear()}
      tests={words ? { words, open: this.listed, toggle: (keys) => { this.listed = !this.listed; this.draw(); if (keys && this.listed && this.box) this.tests?.openRows(this.box)[0]?.focus(); } } : null} />
      {b && <SinceLine words={b.mod.saidOf(b.is, Date.now())} onSee={b.is.changed?.length ? () => void this.see() : null} />}</>, this.box);
    this.fit();
  }

  /** The list goes, and the keyboard is on what opened it. */
  private fold(): void { this.listed = false; this.draw(); this.box?.querySelector<HTMLElement>(".after-count")?.focus(); }

  private open(): void {
    const s = this.shown, next = s?.found && this.rules?.nextProblem(s.found, this.at);
    if (!s || !next) return;
    this.at = next.at;
    this.d.went();
    this.d.open({ start: 0, end: 0, path: next.file.path, line: next.problem.line, ...(next.problem.col ? { col: next.problem.col } : {}) }, s.entry.cwd);
    this.draw();
  }

  /** To the first file that is still in conflict, whichever were settled since the command ended. */
  private async settle(): Promise<void> {
    const s = this.shown;
    if (!s?.clash || !this.rules) return;
    this.d.went();
    const to = await this.rules.clashPlace(s.clash.files, s.entry.cwd, { stat: ((p) => mini.fs.stat(p)) as FolderStat, read: (p) => mini.fs.read(p) });
    if (this.disposed) return;
    if (to.at === "settled") mini.ui.toast("No conflicts are left in these files");
    else this.d.open({ start: 0, end: 0, path: to.path, ...(to.line ? { line: to.line } : {}) }, s.entry.cwd);
  }

  /** Look again on the next frame: something was printed or typed, or the pane has another size. */
  schedule(): void {
    if (!this.box || this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  /** Move the drawn terminal up by as much as the line would cover of what is written there. */
  private fit(): void {
    const screen = this.host.querySelector<HTMLElement>(".xterm-screen"), b = this.term.buffer.active, { rows } = this.term;
    if (!this.box || !screen || !rows) return;
    // Scrolled back, the last rows are not the prompt's: nothing moves while the person reads.
    if (b.viewportY !== b.baseY) return;
    let row = rows - 1;
    while (row > b.cursorY && !b.getLine(b.baseY + row)?.translateToString(true)) row--;
    const at = screen.getBoundingClientRect(), pane = this.host.getBoundingClientRect();
    const written = at.top - pane.top + this.shift + ((row + 1) * at.height) / rows;
    const high = [...this.box.querySelectorAll<HTMLElement>(".after-line, .after-since")].reduce((n, el) => n + el.offsetHeight, 0); // the open list lies over the output, the prompt stays in sight
    this.move(Math.ceil(Math.min(high, Math.max(0, written - (pane.height - high)))));
  }

  private move(px: number): void {
    if (px === this.shift) return;
    this.shift = px;
    if (px) this.host.style.setProperty("--after-shift", `${-px}px`); else this.host.style.removeProperty("--after-shift");
    this.d.moved();
  }

  clear(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    const was = this.shown;
    this.shown = this.before = null;
    if (was) this.d.shown();
    if (!this.box) return;
    const held = this.box.contains(document.activeElement);
    render(null, this.box);
    this.box.remove();
    this.box = null;
    this.host.classList.remove("has-after");
    this.move(0);
    // It went away under the keyboard: that goes to the terminal, not to the page.
    if (held) this.term.focus();
  }

  dispose(): void {
    this.disposed = true;
    for (const o of this.offs) o.dispose();
    this.clear();
  }
}
