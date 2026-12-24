// Labs: What to do after a command fails. One line at the foot of the pane a command failed in: how long it ran, the errors it named
// (each press opens the next one), Ask the Agent, Run again. It goes when the next command starts. afterFail.ts holds the rules.
//
// It is the one home for what other experiments offer after a command: What went wrong? (sayit/), the list of errors (commandLabs.tsx),
// the results of a test run and "run it again when a file changes" (project/). At most three of them are buttons; the rest are behind
// its own small menu. The tests that failed have one list: with Your project's commands its own (project/TestsPanel.tsx), else the one
// over this line (testList.tsx); "Run only these again" is in both. With only Your project's commands on, it is there for test runs and for a command that is watched.
//
// It is drawn over the terminal, so the grid keeps its size and the shell redraws nothing. Where it would cover the prompt, the
// drawn terminal moves up behind it by just that much (a transform: rows and columns are the same). It never takes the keyboard.
import { Button, Icon, IconButton, type IconName, MenuItem, Popover, useKeepClear } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Terminal } from "@xterm/xterm";
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Runs, Said } from "./afterFail";
import type { CmdEntry } from "./cmdLog";
import { cmdPill } from "./cmdStatus";
import type { LastCommand } from "./lastCommand";
import type { Found } from "./problems";
import type { TestRun } from "./project/tests";
import type { WatchNow } from "./project/watch";
import { took } from "./project/words";
import { TELL_WORDS, type Tell } from "./sameChat";
import { maskedText } from "./secretCover";
import type { FileLink } from "./shellint";
import type { TestTries, TestTry } from "./testTries";
import type { TestListProps } from "./testList";
import "./afterFail.css";

/** How long "Fixed: passed after 2 tries" and a test run that passed stay. */
export const FIXED_MS = 6000;
/** ... with "Tell the Agent" in it, which takes a moment to reach. It stays in the right-click menu. */
export const FIXED_TELL_MS = 15_000;

/** What other experiments offer in the line; each is null while it is off or has nothing to offer. */
export interface FootParts {
  /** Say what you want done: "What went wrong?" about the last command. */
  wrong: (() => void) | null;
  /** Your project's commands. */
  project: FootProject | null;
}
export interface FootProject {
  watching: WatchNow | null;
  /** "Watching, last passed 11:42". */
  words: string;
  /** Whether there is something to watch for this command, and why it is not run again by itself (null: it may be). */
  canWatch(e: CmdEntry): boolean;
  whyNot(e: CmdEntry): string | null;
  watch(on: boolean, e: CmdEntry | null, ok: boolean | null): void;
  openTests(run: TestRun, e: CmdEntry, again: OnlyThese | null): void;
  /** A command ended: the results of its tests, null when it ran none. */
  results(run: TestRun | null, e: CmdEntry, again: OnlyThese | null): void;
}
/** Every test that failed once more, and no other. */
export interface OnlyThese { command: string; run(): void }

export interface AfterFailDeps {
  /** What to do after a command fails is on. */
  full(): boolean;
  parts(): FootParts;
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
  again(): void;
  /** Run only the failed tests again, in the folder the names belong to. */
  only(command: string, cwd: string): void;
  /** Opens the list of every error (Labs, Errors you can open); null while that lab is off. */
  list(): (() => void) | null;
  /** Goes to where the command started, as the tab bar's pill does while this line is not here. */
  start(): void;
  /** The drawn terminal moved. */
  moved(): void;
  /** The line came or went: what the tab bar shows of the same errors depends on it. */
  shown(): void;
}

type Rules = typeof import("./afterFail");
type Tests = typeof import("./project/tests");
type Lists = typeof import("./testTries") & typeof import("./testList");
type Shown = { say: Said | null; entry: CmdEntry; ms: number; found: Found | null; /** The results of its tests, for Your project's commands. */ tests: TestRun | null; /** The ones that failed through their tries, or that pass now. */ tries: TestTry | null };

interface Act { key: string; label: string; icon: IconName; run(): void; title?: string }
interface LineProps { shown: Shown | null; rules: Rules | null; words: Tests | null; parts: FootParts; at: number; canAsk: boolean; tell: Tell | null; cover: boolean; /** The list over the line: none while the project's own has them. */ named: { words: string; open: boolean; toggle(): void } | null; onlyThese: OnlyThese | null; onStart(): void; onOpen(): void; onList: (() => void) | null; onAsk(): void; onAgain(): void; onClose(): void }

function AfterFailLine({ shown, rules, words, parts, at, canAsk, tell, cover, named, onlyThese, onStart, onOpen, onList, onAsk, onAgain, onClose }: LineProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), line = useRef<HTMLElement | null>(null);
  // A notice of Mini's rests above it.
  useKeepClear(mini.ui, () => line.current);
  const { project } = parts, live = project?.watching ?? null;
  const say = shown?.say ?? null, tests = shown?.tests ?? null, entry = shown?.entry ?? null, found = shown?.found ?? null;
  const bad = say?.kind === "failed" || !!tests?.failed;
  // It passed again and nothing is left to do: a word, and it goes.
  if (say?.kind === "fixed" && !tests && !live && rules) return (
    <div ref={(e) => { line.current = e; }} class="after-line" role="status"><span class="after-said" data-kind="ok"><Icon name="check" size={12} />{named?.words ?? rules.fixedWords(say.tries)}</span>
      {canAsk && tell?.kind === "passed" && <span class="after-acts"><Button size="sm" kind="ghost" icon="agent" label={TELL_WORDS.passed} title="In the chat that worked on it. Nothing is sent until you send it" onClick={onAsk}><span class="after-fold">Tell the Agent</span></Button></span>}
    </div>
  );

  const told = tests && words && shown ? `${words.testWords(tests)}, ${took(shown.ms)}` : null;
  const fixed = say?.kind === "fixed" && rules ? rules.fixedWords(say.tries) : null;
  const lead = told ? { kind: bad ? "danger" as const : "ok" as const, text: fixed ? `${told}. ${fixed}` : told }
    : say?.kind === "failed" && rules && shown ? { kind: "danger" as const, text: rules.endedWords(shown.ms) } : null;

  const listed = !!tests?.tests.length, ended = shown && cmdPill({ since: 0, took: shown.ms, exit: shown.entry.exit }, 0).tip;
  const errors = !listed && !named && found && rules ? rules.errorWords(found, say?.kind === "failed" ? say.left : null) : null, next = errors && found && rules ? rules.nextProblem(found, at) : null;
  const message = next ? (cover ? maskedText(next.problem.message) : next.problem.message) : "";
  // Several lines wait at the prompt for the person's own Enter, and the button says so.
  const several = /[\n\t]/.test(entry?.command ?? "");
  const again: Act | null = !entry || entry.command === null ? null : { key: "again", label: several ? "Put it at the prompt" : "Run again", icon: several ? "term" : "refresh", run: onAgain };
  const wrong: Act | null = bad && parts.wrong ? { key: "wrong", label: "What went wrong?", icon: "info", run: parts.wrong, title: "See why it failed, in plain words" } : null;
  const waits = canAsk && tell && tell.kind === (bad ? "fails" : "passed") ? tell : null;
  const ask: Act | null = waits ? { key: "ask", label: TELL_WORDS[waits.kind], icon: "agent", run: onAsk, title: "In the chat that worked on it. Nothing is sent until you send it" }
    : bad && canAsk ? { key: "ask", label: "Ask the Agent", icon: "agent", run: onAsk, title: "Ask the Agent about this command" } : null;
  const stop: Act | null = live && project ? { key: "stop", label: "Stop watching", icon: "stop", run: () => project.watch(false, null, null) } : null;

  const first = listed || named || (errors && next) ? 1 : 0, acts = [wrong, ask, stop ?? again].filter((a): a is Act => !!a), rest: Act[] = [];
  if (acts.length + first > 3 && ask) { acts.splice(acts.indexOf(ask), 1); rest.push(ask); }
  if (stop && again) rest.push(again);
  // Failed tests have the button; what else the output complained about is still one press away.
  if ((listed || named) && onList && found?.total) rest.push({ key: "errors", label: "List the errors", icon: "list", run: onList });
  const watchable = !live && project && entry && entry.command !== null && !several && project.canWatch(entry);
  // Only asked with the menu open: the line is drawn again with every key.
  const why = menu && watchable && project && entry ? project.whyNot(entry) : null;
  const close = () => setMenu(null);

  return (
    <section ref={(e) => { line.current = e; }} class="after-line" aria-label={bad || !live ? "After the last command" : "Runs again when a file changes"}>
      {/* While it is watched and all is well, that comes first; beside a failure it is one word. */}
      {live && project && !bad && <span class="after-said after-watch" role="status"><Icon name="eye" size={12} /><span class="after-words">{project.words}</span></span>}
      {lead?.kind === "danger" && ended && <button type="button" class="after-said" data-kind="danger" title={`${told ?? ended}. Show where it started.`} aria-label={`${told ?? ended}. Show where it started`} onClick={onStart}><Icon name="danger" size={12} /><span class="after-words">{lead.text}</span></button>}
      {lead?.kind === "ok" && <span class={`after-said${live && !bad ? " after-second" : ""}`} data-kind="ok"><Icon name="check" size={12} /><span class="after-words" title={lead.text}>{lead.text}</span></span>}
      {live && project && bad && <span class="after-said after-watch after-second" title={project.words}><Icon name="eye" size={12} /><span class="after-words">Watching</span></span>}
      {listed && tests && project && entry && <Button size="sm" label={`Show the ${tests.failed === 1 ? "failed test" : `${tests.failed} failed tests`}`} onClick={() => project.openTests(tests, entry, onlyThese)}>{tests.failed === 1 ? "Failed test" : "Failed tests"}</Button>}
      {named && <Button size="sm" class="after-count" expanded={named.open} onClick={named.toggle} title={named.open ? "Close the list" : "Show which ones"}>{named.words}<Icon name={named.open ? "down" : "up"} size={12} /></Button>}
      {errors && next && (
        <Button size="sm" onClick={onOpen} title={`${next.file.name}, line ${next.problem.line}: ${message}`}
          label={at < 0 ? `${errors}. Open the first one` : `Open error ${next.at + 1} of ${next.of}`}>{at < 0 || next.of === 1 ? errors : `Next: ${next.at + 1} of ${next.of}`}</Button>
      )}
      {onList && next && next.of > 1 && <IconButton icon="list" label="Show all of them in a list" size={14} onClick={onList} />}
      <span class="after-acts">
        {acts.map((a) => <Button key={a.key} size="sm" class={a.key === "stop" ? "after-stop" : undefined} kind="ghost" icon={a.icon} label={a.label} title={a.title ?? a.label} onClick={a.run}>{a.key === "stop" ? "Stop" : <span class="after-fold">{a.label}</span>}</Button>)}
        {(rest.length > 0 || watchable) && <IconButton icon="more" label="More for this command" haspopup="menu" expanded={!!menu}
          onClick={(e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.right - 264), y: r.top - 4 }); }} />}
        {!live && <IconButton icon="x" label="Close" size={12} onClick={onClose} />}
      </span>
      {menu && (
        <Popover x={menu.x} y={menu.y} up width={264} onClose={close} label="More for this command">
          {rest.map((a) => <MenuItem key={a.key} icon={a.icon} onClick={() => { close(); a.run(); }}>{a.label}</MenuItem>)}
          {watchable && project && <MenuItem icon="eye" disabled={!!why} sub={why ?? undefined} onClick={() => { close(); project.watch(true, entry, !bad); }}>Run it again when a file changes</MenuItem>}
        </Popover>
      )}
    </section>
  );
}

export class AfterFail {
  private box: HTMLDivElement | null = null;
  private shown: Shown | null = null;
  private rules: Rules | null = null;
  private tests: Tests | null = null;
  /** The reader of the tests that failed and their list, loaded with the first command that failed. */
  private lists: Lists | null = null;
  private tries: TestTries | null = null;
  private listed = false;
  /** The test opened last. */
  private went = -1;
  private readonly runs: Runs = new Map();
  /** The newest command that was looked at. One from before the lab was on is not news. */
  private seen: number;
  /** The error opened last. */
  private at = -1;
  private shift = 0;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** A failure is being read: the line is on its way. */
  private looking = false;
  private readonly offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly last: LastCommand, private readonly d: AfterFailDeps) {
    this.seen = last.entry?.n ?? 0;
    const again = () => this.schedule();
    this.offs = [term.onWriteParsed(again), term.onCursorMove(again), term.onScroll(again), term.onResize(again)];
  }

  /** The line has a failure in it, or is about to: the buttons it takes in are not shown a second time elsewhere. */
  get holds(): boolean { const s = this.shown; return this.looking || (!!this.box && !!s && (s.say?.kind === "failed" || !!s.tests?.failed)); }
  /** The line says how the last command failed, so the tab bar does not say it a second time. */
  get saysFailed(): boolean { const s = this.shown; return !!this.box && !!s && (s.say?.kind === "failed" || !!s.tests?.failed); }
  /** The line offers the errors now, or is about to, so nothing else needs to. */
  get offersErrors(): boolean { const s = this.shown; return this.looking || (s?.say?.kind === "failed" && !!s.found?.total); }

  /** The shell sent a mark. */
  changed(): void {
    const e = this.last.entry;
    if (!e) return;
    if (e.running) { this.looking = false; this.shown = null; this.stopTimer(); if (this.d.parts().project?.watching) this.draw(); else this.clear(); return; }
    if (e.n === this.seen) return;
    this.seen = e.n;
    // No times: the screen was replayed, and this is not news.
    if (e.startedAt === null || e.endedAt === null) return;
    void this.look(e, e.endedAt - e.startedAt);
  }

  private async look(e: CmdEntry, ms: number): Promise<void> {
    const full = this.d.full(), project = this.d.parts().project !== null, ok = e.exit === 0, stopped = e.exit === null || e.exit === 130 || e.exit === 143;
    // Nothing failed here before, and no chat waits for it: there is nothing to say.
    if (!project && (!full || (ok && !this.runs.size && !this.d.tell()))) return;
    this.looking = full && !ok && !stopped;
    const [rules, tests] = await Promise.all([this.rules ?? import("./afterFail").catch(() => null), !project || stopped ? null : this.tests ?? import("./project/tests").catch(() => null)]);
    if (this.disposed || this.last.entry !== e) return;
    const done = () => { if (this.looking) { this.looking = false; this.d.shown(); } };
    if (!rules) { done(); return; }
    this.rules = rules;
    this.tests = tests ?? this.tests;
    // Output is only read where it can say something: a test run, or a command that failed.
    // A name in the runner's own filter is not a command of its own.
    const worth = full && !ok && rules.worthABar(this.tries?.asked(e) ? null : e.command, e.exit, ms), mayTest = !!tests && rules.mayTest(e.command);
    const lines = worth || mayTest || this.tries?.about(e) ? this.last.lines(e)?.lines ?? null : null;
    const tries = await this.readTries(e, lines);
    if (this.disposed || this.last.entry !== e) return;
    const ran = mayTest && lines && tests ? tests.readTests(lines, { command: e.command, cwd: e.cwd }) : null;
    this.d.parts().project?.results(ran, e, this.onlyThese(e, tries));
    const found = worth && lines ? rules.findProblems(lines, { command: e.command, cwd: e.cwd }) : null;
    const tell = full ? this.d.tell() : null;
    const after = full && (ok || worth || ran) ? rules.afterCommand(this.runs, { key: e.command === null ? null : `${e.command}\n${e.cwd}`, exit: e.exit, errors: ran?.failed || (found && !found.more ? found.errors : null) }) : null;
    // The try before may have been in another tab: the chat's own count says so.
    const say = after ?? (tell?.kind === "passed" ? { kind: "fixed" as const, tries: tell.tries } : full && tries?.passed ? { kind: "fixed" as const, tries: 1 } : null);
    this.looking = false;
    this.at = this.went = -1;
    this.listed = false;
    // Tests that all passed and a command that failed anyway: the line is about the failure.
    if (!say && !ran) { this.shown = null; if (this.d.parts().project?.watching) this.draw(); else this.clear(); this.d.shown(); return; }
    this.shown = { say, entry: e, ms, found, tests: ran && (ran.failed || ok) ? ran : null, tries };
    if (!this.shown.say && !this.shown.tests) { this.shown = null; done(); return; }
    this.draw();
    this.d.shown();
    if (ok && !ran?.failed) this.timer = setTimeout(() => { this.timer = null; this.shown = null; this.refresh(); }, tell ? FIXED_TELL_MS : FIXED_MS);
  }

  /** What this command says of tests that failed, now or before. Null when it ran none that are known by name. */
  private async readTries(e: CmdEntry, lines: string[] | null): Promise<TestTry | null> {
    if (!lines) return null;
    const m = this.lists ?? await Promise.all([import("./testTries"), import("./testList")]).then(([a, b]) => ({ ...a, ...b }), () => null);
    if (!m) return null;
    this.lists = m;
    this.tries ??= new m.TestTries();
    return this.tries.ended(e, lines);
  }
  private onlyThese(e: CmdEntry, t: TestTry | null): OnlyThese | null {
    const again = t?.again;
    return again && "command" in again ? { command: again.command, run: () => { this.d.went(); this.d.only(again.command, e.cwd); } } : null;
  }
  /** Whether the project's own list has them. */
  private get panelHas(): boolean { return !!this.shown?.tests?.tests.length && this.d.parts().project !== null; }

  private listProps(s: Shown): TestListProps | null {
    const t = s.tries;
    if (!this.listed || this.panelHas || !t?.run || !t.again) return null;
    const only = this.onlyThese(s.entry, t), off = () => { this.listed = false; this.draw(); this.box?.querySelector<HTMLElement>(".after-count")?.focus(); };
    return {
      run: t.run, cwd: s.entry.cwd, at: this.went, again: t.again, cover: this.d.covering() ? maskedText : null, onClose: off,
      onOpen: (i, link) => { this.went = i; this.d.went(); this.d.open(link, s.entry.cwd); this.draw(); },
      onAgain: () => only?.run(),
    };
  }

  /** What the line takes from elsewhere has changed: a watch began, ended or ran. */
  refresh(): void {
    if (this.disposed) return;
    if (this.shown || this.d.parts().project?.watching) this.draw(); else this.clear();
  }

  private draw(): void {
    const s = this.shown, parts = this.d.parts();
    if (!(s && this.rules) && !parts.project?.watching) return;
    if (!this.box) {
      const box = document.createElement("div");
      box.className = "after-box";
      // A press keeps the selection and the keyboard where they are, and is not the start of a selection in the terminal.
      box.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      box.addEventListener("click", (e) => e.stopPropagation());
      // Before the terminal, whose own field keeps Tab for the shell: this way the line is reached from the tabs.
      this.host.prepend(box);
      this.box = box;
    }
    this.host.classList.add("has-after");
    const went = (act: () => void) => () => { this.d.went(); act(); };
    const { wrong, project } = parts, list = this.d.list();
    const own: FootParts = { wrong: wrong && went(wrong), project: project && { ...project, openTests: (run, e, again) => { this.d.went(); project.openTests(run, e, again); } } };
    const words = s?.tries && !this.panelHas && this.lists?.tryWords(s.tries), rows = s && this.listProps(s), List = this.lists?.TestList;
    render(<>{rows && List && <List {...rows} />}<AfterFailLine shown={s} rules={this.rules} words={this.tests} parts={own} at={this.at} canAsk={this.d.canAsk()} tell={this.d.tell()} cover={this.d.covering()} onlyThese={s && this.onlyThese(s.entry, s.tries)}
      named={words ? { words, open: this.listed, toggle: () => { this.listed = !this.listed; this.draw(); } } : null} onStart={went(() => this.d.start())} onOpen={() => this.open()} onList={list && went(list)}
      onAsk={went(() => this.d.ask())} onAgain={went(() => this.d.again())} onClose={() => { this.shown = null; this.clear(); this.d.shown(); }} /></>, this.box);
    this.fit();
  }

  private open(): void {
    const s = this.shown, next = s?.found && this.rules?.nextProblem(s.found, this.at);
    if (!s || !next) return;
    this.at = next.at;
    this.d.went();
    this.d.open({ start: 0, end: 0, path: next.file.path, line: next.problem.line, ...(next.problem.col ? { col: next.problem.col } : {}) }, s.entry.cwd);
    this.draw();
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
    const high = this.box.querySelector<HTMLElement>(".after-line")?.offsetHeight ?? 0; // the open list lies over the output, the prompt stays in sight
    this.move(Math.ceil(Math.min(high, Math.max(0, written - (pane.height - high)))));
  }

  private move(px: number): void {
    if (px === this.shift) return;
    this.shift = px;
    if (px) this.host.style.setProperty("--after-shift", `${-px}px`); else this.host.style.removeProperty("--after-shift");
    this.d.moved();
  }

  private stopTimer(): void { if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; } }

  clear(): void {
    this.stopTimer();
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    const was = this.shown;
    this.shown = null;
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
    this.looking = false;
    for (const o of this.offs) o.dispose();
    this.clear();
  }
}
