/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
/** biome-ignore-all lint/a11y/noNoninteractiveTabindex: a box of text that scrolls has to be reached with the keyboard */
// Review and commit (Labs, `labsCommit`), the view: what changed since the last commit with a tick for each file, one file's
// change beside it, and the message with one button. It covers the file and its tabs, not the status bar. In a narrow pane
// the list and the change take turns. With the review (`labsGitChanges`) on too this is its list as well: each row says what was
// looked at, and Review starts from here. Looking never ticks a file by itself (../gitchanges/gitFeed.ts).
import type { ComponentChild, RefObject } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, formatShortcut, Icon, IconButton, Kbd, Spinner, arrive, personActed, useExit, useListMotion, useMakesRoom, Waiting } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { DiffView } from "../DiffView";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { folderTakenLine } from "../accessTaken";
import { useOpened, useSwapped } from "../motion";
import { basename, dirname } from "../paths";
import { RepoChoice } from "../repos/RepoChoice";
import { useRepoDir } from "../repos/useRepoHere";
import { askedFirst, lookedLine, sameWords } from "../gitchanges/gitFeed";
import type { Looked } from "../gitchanges/looked";
import { reviewable } from "../gitchanges/model";
import type { GitChanges } from "../gitchanges/useGitChanges";
import { type PlacesLook, usePlacesIn } from "../pasted/usePlacesIn";
import { UNDO_TTL_MS } from "../undo";
import type { CommitHost, CommitState, PutBack, Said } from "./job";
import { LeftoverAsk, LeftoverLine } from "./LeftoverLine";
import { branchWord, buttonWord, type Change, commitsWord, type FileDiff, filesWord, firstChange, forgetTicks, heldBy, KIND_WORD, lineAt, locked, MOST_FILES, noteOf, setTicks, tickable, ticked } from "./model";
import { AgentMessage } from "./AgentMessage";
import { onOffer } from "./messageBack";
import { DescribeBranch } from "./DescribeBranch";
import { StoppedBox } from "./StoppedBox";
import { SetAsideList } from "../setaside/SetAsideList";
import type { SetAside } from "../setaside/useSetAside";
import { suggestMessage } from "./suggest";
import { withTask } from "./trailer";
import { CommitTaskLine, TaskAfterCommit, useHand } from "../tasks/CommitTask";
import type { TaskDesk } from "../tasks/desk";
import type { TaskRef } from "../tasks/model";
import { plainTrouble, type Trouble } from "./trouble";
import { useLeftovers } from "./useLeftovers";
import { ChangedTestsLine, type ChangedTestsProps } from "../neartests/ChangedTestsLine";
import { useCommitState, type ViewMemory } from "./useCommit";
import "./commit.css";

/** The pane is wide enough for the list and a change side by side. */
const TWO_SIDES = 620;
/** With the review on: a longer list than this can be narrowed down by typing. */
const FIND_FROM = 20;
const NONE_LOOKED: ReadonlyMap<string, Looked> = new Map();

interface Props {
  /** Changes since your last commit, when that is on too: what was looked at, and the way into the review. */
  git?: GitChanges;
  /** The task in hand (Labs, ../tasks), which a commit says it is for. */
  desk?: TaskDesk | null;
  host: CommitHost;
  /** What was set aside, and setting more aside. */
  aside?: SetAside;
  /** The person's ticks and the file they were on, kept while the view is closed. */
  memory: ViewMemory;
  /** The open files with edits that are not saved. */
  unsaved: readonly string[];
  /** The Editor's folder was taken back on Mini's map. */
  taken: boolean;
  /** The tests for what changed, with Run and fix on. */
  tests?: ChangedTestsProps;
  /** Which files the output of a check names, and walking through them. */
  places: PlacesLook;
  onOpen(path: string, line: number): void;
  onSave(path: string): void;
  onLibrary(): void;
  onClose(): void;
}

/** What git refused: the sentence, then what to run, what it printed, and what git said for who asks. */
function Told({ trouble }: { trouble: Trouble }) {
  const [copied, setCopied] = useState(false);
  const commands = trouble.commands?.join("\n");
  return (
    <>
      {commands && <div class="gc-run"><pre>{commands}</pre><Button size="sm" onClick={() => { void copyText(commands).then(setCopied); }}>{copied ? "Copied" : "Copy"}</Button></div>}
      {trouble.details && <details class="gc-more"><summary>What git said</summary><section class="gc-out" tabIndex={0} aria-label="What git said"><pre>{trouble.details}</pre></section></details>}
    </>
  );
}

function Counts({ c }: { c: Change }) {
  if (c.binary) return <span class="gc-n">not text</span>;
  if (c.added === undefined || c.kind === "conflict") return null;
  return <span class="gc-n">{!!c.added && <span class="add">+{c.added.toLocaleString("en-US")}</span>}{!!c.removed && <span class="del">−{c.removed.toLocaleString("en-US")}</span>}</span>;
}

const said = (c: Change, on: boolean, note: string, unsaved: boolean, looked?: Looked): string => [
  c.path, c.from ? `renamed from ${c.from}` : KIND_WORD[c.kind],
  c.added ? `${c.added} ${c.added === 1 ? "line" : "lines"} added` : "", c.removed ? `${c.removed} ${c.removed === 1 ? "line" : "lines"} removed` : "",
  on ? "ticked" : "not ticked", looked === "looked" ? "looked at" : looked ? "changed since you looked" : "", unsaved ? "has edits that are not saved" : "", note,
].filter(Boolean).join(", ");

const Row = memo(function Row({ c, id, here, on, fixed, note, unsaved, looked, onAt, onTick }: { looked?: Looked; c: Change; id: string; here: boolean; on: boolean; fixed: boolean; note: string; unsaved: boolean; onAt(path: string): void; onTick(path: string): void }) {
  const name = basename(c.path.replace(/\/$/, "")), dir = dirname(c.path.replace(/\/$/, ""));
  return (
    <div id={id} data-flip-key={c.path} class={`gc-row${c.kind === "deleted" ? " gone" : ""}`} role="option" aria-selected={here} aria-checked={on} aria-label={said(c, on, note, unsaved, looked)} title={c.from ? `${c.from} → ${c.path}` : c.path} onClick={() => onAt(c.path)}>
      <span class={`gc-tick${fixed ? " off" : ""}`} aria-hidden="true" onClick={(e) => { e.stopPropagation(); onTick(c.path); }}><span class="mini-check rep-tick"><span class="box" data-checked={on ? "" : undefined}>{on && <Icon name="check" size={11} />}</span></span></span>
      <Icon name={c.kind === "repo" ? "folder" : fileIcon(name)} size={14} />
      <span class="gc-name"><span class="n"><FileName name={name} /></span>{dir && <span class="d">{dir}</span>}{looked === "looked" && <span class="gc-seen" title="Looked at"><Icon name="eye" size={12} /></span>}</span>
      <Counts c={c} />
      <span class={`gc-kind ${c.kind}`}>{KIND_WORD[c.kind]}</span>
      {(note || unsaved || looked === "moved") && <span class="gc-note">{looked === "moved" && <b>Changed since you looked. </b>}{unsaved && <b>Has edits that are not saved. </b>}{note}</span>}
    </div>
  );
});

/** The message and the button. It holds what is typed itself, so the list is not drawn again with every key. */
function Maker({ desk, host, s, chosen, unsaved, box, go: press, broke, memory, onOpen, onOut, onDone }: { desk?: TaskDesk | null; memory: ViewMemory; onOpen(path: string, line: number): void; /** Leave these out of the commit. */ onOut(changes: readonly Change[]): void; /** Where the box says what is wrong with the message, when a check said so. */ broke?: string; host: CommitHost; s: CommitState; chosen: readonly Change[]; unsaved: readonly string[]; box: RefObject<HTMLTextAreaElement>; go: { current: () => void }; /** `task`: the one the commit names. */ onDone(task: TaskRef | null): void }) {
  const task = useHand(desk), [out, setOut] = useState(memory.without), named = task && out !== task.id ? task : null;
  const [text, setText] = useState(host.message());
  const [ask, setAsk] = useState(false);
  const id = useId(), left = useLeftovers(host, s, chosen, memory);
  // A message git suggests, or one kept from before, arrives after the first look.
  useEffect(() => host.subscribe(() => setText(host.message())), [host]);
  const late = chosen.filter((c) => unsaved.includes(c.path)).map((c) => c.path);
  const held = heldBy(s.changes, chosen.length, s.doing), nothing = !chosen.length && s.doing !== "merge";
  const idea = suggestMessage(chosen);
  const go = () => {
    if ((s.busy && s.busy !== "putting") || held || nothing) return;
    if (!text.trim()) { setAsk(true); box.current?.focus(); return; }
    if (left.asking) left.again(); else make();
  };
  const make = () => {
    void host.commit(chosen.map((c) => c.path), named ? withTask(text, named.title) : text, left.check).then((made) => { if (made) { left.done(); memory.without = undefined; setOut(undefined); onDone(named); } });
  };
  press.current = go; // the shortcut works from the whole view
  const hint = ask && !text.trim() ? "Write what changed and why, in a line or two." : held && s.changes.length ? held
    : late.length ? `${late.length === 1 ? `${basename(late[0] ?? "")} has` : `${late.length} of these files have`} edits that are not saved. A commit takes files as they are on disk, so they are saved first. To leave the edits out, untick the file.` : "";
  return (
    <div class="gc-make">
      <textarea ref={box} class="inp gc-msg" rows={3} aria-label="Commit message" aria-describedby={hint ? id : broke} aria-invalid={(ask && !text.trim()) || broke ? true : undefined} placeholder={idea ? `What changed, and why. For example: ${idea}` : "What changed, and why"} value={text} readOnly={s.busy === "saving" || s.busy === "committing"}
        onInput={(e) => { const v = e.currentTarget.value; setText(v); setAsk(false); host.setMessage(v); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat) { e.preventDefault(); e.stopPropagation(); go(); } }} />
      <AgentMessage host={host} s={s} chosen={chosen} unsaved={late} text={text} onText={setText} box={box} />
      {hint && <p id={id} class={`gc-hint${ask && !text.trim() ? " need" : ""}`} role="status">{hint}</p>}
      {left.asking ? <LeftoverAsk left={left} onOpen={onOpen} onStay={() => { left.cancel(); box.current?.focus(); }} onAnyway={() => { left.anyway(); make(); }} /> : <><LeftoverLine left={left} onOpen={onOpen} onOut={(paths) => onOut(chosen.filter((c) => paths.includes(c.path)))} />
      {task && <CommitTaskLine task={task} out={!named} onOut={(yes) => { memory.without = yes ? task.id : undefined; setOut(memory.without); }} />}
      <div class="gc-go">
        <Button kind="primary" disabled={!!s.busy || !!held || nothing} onClick={go}>
          {s.busy === "saving" || s.busy === "committing" ? <><Spinner label="" color="currentColor" /> {s.busy === "saving" ? "Saving…" : "Committing…"}</> : <>{buttonWord(chosen.length, late.length, s.doing)}<Kbd silent>{formatShortcut("Mod+Enter")}</Kbd></>}
        </Button>
      </div></>}
    </div>
  );
}

/** Commits made here that the other side does not have yet. Sending is outside this computer, so it is only ever this press. */
function Send({ host, s }: { host: CommitHost; s: CommitState }) {
  if (!s.branch || !s.head || s.doing) return null;
  const n = s.upstream ? s.ahead : 0;
  if (s.upstream && !n) return null;
  if (s.remote === "none") return null;
  if (s.upstream && s.behind) return <p class="gc-send">{commitsWord(n)} to send. The branch on the server has {commitsWord(s.behind)} you don't have yet: get {s.behind === 1 ? "it" : "them"} first with git pull in Terminal.</p>;
  if (s.remote === "other") return n ? <p class="gc-send">{commitsWord(n)} to send. Mini sends only to GitHub for now: run git push in Terminal.</p> : null;
  return (
    <div class="gc-send"><span>{n ? `${commitsWord(n)} only on this computer.` : "This branch is only on this computer."}</span>
      <Button size="sm" disabled={!!s.busy} onClick={() => void host.send()}>{s.busy === "sending" ? "Sending…" : n ? `Send ${commitsWord(n)}` : "Send this branch"}</Button></div>
  );
}

const undoLine = (k: PutBack): string => { const name = basename(k.path); return k.kind === "new" ? `You deleted ${name}.` : k.kind === "deleted" ? `You brought back ${name}.` : `You put ${name} back as it was.`; };

export function ChangesView({ git, aside, desk, host, memory, unsaved, taken, tests, places, onOpen, onSave, onLibrary, onClose }: Props) {
  const s = useCommitState(host), dir = useRepoDir();
  const [ticks, paintTicks] = useState(memory.ticks);
  const [at, paintAt] = useState<string | null>(memory.at);
  const [wide, setWide] = useState(true);
  /** In a narrow pane: the change shows, in the list's place. */
  const [reading, setReading] = useState(() => { const file = !!memory.read; memory.read = false; return file; });
  /** The task the last commit from here named. */
  const [made, setMade] = useState<TaskRef | null>(null);
  const [confirm, setConfirm] = useState<{ c: Change; undoable: boolean } | null>(null);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null), body = useRef<HTMLElement>(null), box = useRef<HTMLTextAreaElement>(null), go = useRef<() => void>(() => {});
  const id = useId();
  const setAt = useCallback((path: string) => { memory.at = path; paintAt(path); }, [memory]);

  useEffect(() => { host.watchCounts(true); return () => { host.watchCounts(false); host.hush(); }; }, [host]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = (w: number) => { if (w) setWide(w >= TWO_SIDES); };
    look(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => { if (e) look(e.contentRect.width); });
    ro.observe(el);
    // What the view covers is not to be reached with the keyboard behind it.
    const under = [...(el.parentElement?.children ?? [])].filter((x) => x !== el && !x.matches(".status, .sr-only, .qo, .qo-scrim"));
    for (const x of under) x.setAttribute("inert", "");
    return () => { ro.disconnect(); for (const x of under) x.removeAttribute("inert"); };
  }, []);

  const { doing } = s, came = git?.asked ?? undefined, looked = git?.look.looked ?? NONE_LOOKED;
  const [find, setFind] = useState("");
  const { list: changes, first } = useMemo(() => askedFirst(s.changes, came?.paths), [s.changes, came]);
  /** The rows on screen: all of them, or while something is typed the ones it is in. The ticks are always of all. */
  const words = find.trim().toLowerCase(), rows = words ? changes.filter((c) => c.path.toLowerCase().includes(words) || c.from?.toLowerCase().includes(words)) : changes;
  const i = Math.max(0, rows.findIndex((c) => c.path === at)), here = rows[i];
  // Files another app asked for: the first of them is the one to read.
  useEffect(() => { if (first && came && !came.paths.has(memory.at ?? "")) { const c = changes[0]; if (c) setAt(c.path); } }, [came, !!first]);
  const chosen = useMemo(() => changes.filter((c) => ticked(c, ticks, doing)), [changes, ticks, doing]);
  const free = changes.filter((c) => tickable(c, doing)), allOn = free.length > 0 && free.every((c) => ticked(c, ticks, doing));
  const tick = useCallback((paths: readonly Change[], yes: boolean) => paintTicks((t) => { const next = setTicks(t, paths, yes); memory.ticks = next; return next; }), [memory]);
  const now = useRef({ changes, ticks, doing });
  now.current = { changes, ticks, doing };
  const flip = useCallback((path: string) => {
    const { changes: all, ticks: t, doing: d } = now.current, c = all.find((x) => x.path === path);
    if (c && tickable(c, d)) tick([c], !ticked(c, t, d));
  }, [tick]);
  const read = useCallback((path: string) => { setAt(path); setReading(true); }, [setAt]);
  const step = (by: number) => { const c = rows[Math.max(0, Math.min(rows.length - 1, i + by))]; if (c) setAt(c.path); };

  // The keyboard starts in the list, and comes back to it when what had it is gone.
  const ready = s.seen !== "unknown", showsList = wide || !reading;
  useEffect(() => { if (!ready) return; ((memory.write && box.current) || list.current || root.current)?.focus({ preventScroll: true }); memory.write = false; }, [ready]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, showsList]);
  useEffect(() => { if (!wide && reading) body.current?.focus({ preventScroll: true }); }, [reading, wide]);
  useEffect(() => { if (!changes.length) setReading(false); }, [changes.length]);
  useEffect(() => { if (!confirm && root.current && (document.activeElement === document.body || !document.activeElement)) (list.current ?? root.current).focus({ preventScroll: true }); });
  // Something is listed again (brought back, undone) while the keyboard waits on the view itself, where nothing shows it.
  useEffect(() => { if (changes.length && document.activeElement === root.current) list.current?.focus({ preventScroll: true }); }, [!changes.length]);
  useEffect(() => onOffer(host, () => setReading(false)), [host]); // the box is in the list's half
  const back = () => { setReading(false); requestAnimationFrame(() => list.current?.focus({ preventScroll: true })); };

  // The change of the file at hand, read when it is looked at and again when git was asked again. The old one stays meanwhile.
  const [diff, setDiff] = useState<{ path: string; d: FileDiff } | { path: string; trouble: Trouble } | null>(null);
  const wants = here && (wide || reading) ? here : undefined;
  const mark = wants ? `${wants.path}|${wants.kind}|${wants.added}|${wants.removed}|${s.head}` : "";
  const [reads, setReads] = useState(0);
  useEffect(() => {
    // Git was asked again: the text may have moved with the same number of lines.
    let was = host.state().changes;
    return host.subscribe(() => { const next = host.state(); if (next.counted && next.changes !== was) { was = next.changes; setReads((n) => n + 1); } });
  }, [host]);
  /** The file at hand, and the newest answer shown for it: an answer that a newer look overtook still shows until that one is in. */
  const asked = useRef({ path: "", asked: 0, shown: 0 });
  useEffect(() => {
    const r = asked.current;
    if (!wants || taken) { r.path = ""; if (!wants) setDiff(null); return; }
    r.path = wants.path;
    const t = setTimeout(() => {
      const n = ++r.asked, newest = () => r.path === wants.path && n > r.shown && !!root.current;
      host.diff(wants).then((d) => { if (newest()) { r.shown = n; setDiff((old) => (old?.path === wants.path && "d" in old && JSON.stringify(old.d) === JSON.stringify(d) ? old : { path: wants.path, d })); } },
        (e) => { if (newest()) { r.shown = n; setDiff({ path: wants.path, trouble: plainTrouble(e, "Could not read this change.") }); } });
    }, diff && diff.path !== wants.path ? 60 : 0); // the arrow keys can run past many files
    return () => clearTimeout(t);
  }, [mark, reads, taken]);
  const showed = useRef(diff?.path);
  useLayoutEffect(() => {
    body.current?.scrollTo?.({ top: 0, left: 0 });
    // Another file's change fades in where it stands: it is about to be read.
    if (showed.current && diff && body.current && personActed()) arrive(body.current);
    showed.current = diff?.path;
  }, [diff?.path]);

  /** The line at the top of what is read, or the first one that changed. */
  const openIt = () => {
    if (!here || here.kind === "deleted" || here.kind === "repo") return;
    const el = body.current, rows = diff?.path === here.path && "d" in diff ? diff.d.rows : [];
    let row = firstChange(rows);
    if (el && el.scrollTop > 4) { const top = el.getBoundingClientRect().top, k = [...el.querySelectorAll(".diff > .dr")].findIndex((x) => x.getBoundingClientRect().bottom > top + 4); if (k >= 0) row = k; }
    onOpen(here.path, lineAt(rows, row));
  };
  const canPutBack = (c: Change | undefined): c is Change => !!c && c.kind !== "conflict" && c.kind !== "repo" && !doing && !s.busy;
  const askBack = async (c: Change | undefined) => {
    if (!canPutBack(c)) return;
    const undoable = await host.canUndo(c);
    if (c.kind === "deleted") void host.putBack(c, true); else setConfirm({ c, undoable });
  };

  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
    if (e.key === "Escape") { e.preventDefault(); if (find && e.target instanceof HTMLInputElement) { setFind(""); return; } if ((!wide && reading) || (e.target instanceof Element && e.target.closest(".gc-read"))) back(); else onClose(); return; }
    if (e.key === "F8" && !e.altKey && !e.ctrlKey && !e.metaKey && named?.list.length) { e.preventDefault(); places.take(named, "the check", e.shiftKey ? named.list.length - 1 : 0); return; }
    if (typing) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); return; }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!e.repeat) go.current(); }
  };
  const listKeys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !rows.length) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
    if (to !== null) { e.preventDefault(); const c = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (c) setAt(c.path); }
    else if (e.key === " " && here) { e.preventDefault(); flip(here.path); }
    else if (e.key === "Enter" && here && !e.repeat) { e.preventDefault(); if (wide) body.current?.focus(); else setReading(true); }
    else if (e.key === "Delete" && here) { e.preventDefault(); void askBack(here); }
  };

  // Open files with edits that are not on disk: git can't see those, so the list says what it leaves out.
  const unseen = unsaved.filter((p) => !changes.some((c) => c.path === p));
  const answer: Said | null = s.said;
  const output = answer?.trouble?.kind === "hook" ? answer.trouble.output : undefined, named = usePlacesIn(output, places);
  /** The check is about the message, not about a place in a file: the message is what to change next. */
  const broke = !!answer?.stopped && !s.busy && answer.stopped.by === "message" && named !== null && !named?.list.length, wrong = broke ? `${id}-stop` : undefined;
  useEffect(() => { if (broke) box.current?.focus(); }, [broke]);
  const kept = s.kept.find((k) => Date.now() - k.at < UNDO_TTL_MS);
  // The view covers the file as it comes, and leaves a fading picture. A file that was put back or committed leaves the list, and what
  // that press did is said under it; with nothing left to commit the one calm column takes the place of both sides.
  const sides = useRef<HTMLDivElement>(null), foot = useRef<HTMLDivElement>(null);
  useOpened(root);
  useExit(root);
  useListMotion(list, changes.map((c) => c.path), { ready });
  useSwapped(sides, `${changes.length ? "some" : "none"} ${!wide && reading ? "reading" : ""}`);
  useMakesRoom(foot, [kept?.id, answer?.text].filter(Boolean).join(" "), ".gc-answer, .gc-said > .gc-send");
  const shut: Trouble | null = taken ? { kind: "access", text: folderTakenLine(["host.fs"]) ?? "" } : s.shut;
  const titles: Partial<Record<Trouble["kind"], string>> = { "no-repo": "Not a git repository", outside: "Part of a bigger repository", "no-git": "git is not installed", access: "Not allowed yet", undeclared: "Update the Editor first", elsewhere: "Not on this device" };

  const queue = git?.look.queue ?? [], review = !!git && git.look.counted && queue.length > 0 && !shut;
  const seen = lookedLine(free, looked, (c) => ticked(c, ticks, doing)), same = came && s.counted ? came.paths.size - first : 0;
  const canAside = !!aside?.list && !!s.head && !doing && chosen.length > 0 && !changes.some((c) => c.kind === "conflict");
  const acts = review && (
    <span class="gc-review">
      {reviewable(git.files).length > 0 && <Button size="sm" kind="ghost" icon="agent" disabled={git.handing} title="Puts the changes in the Agent's box, for you to read and send" onClick={() => void git.review()}>Review with the Agent</Button>}
      <Button size="sm" icon="eye" title="Look at one file after another, and tick what looks fine" onClick={() => git.startReview()}>{!git.look.left ? "Look again" : seen ? "Go on reviewing" : "Review"}</Button>
    </span>
  );

  const about = here && (
    <div class="gc-side gc-read">
      <div class="gc-bar">
        {!wide && <IconButton icon="left" label="Back to the list" onClick={back} />}
        <span class="gc-path" title={here.path}><b><FileName name={basename(here.path.replace(/\/$/, ""))} /></b><span class="d">{here.from ? `was ${here.from}` : dirname(here.path)}</span></span>
        <Counts c={here} />
        <span class="gc-acts">
          <IconButton icon="up" label="Previous file" shortcut="Alt+ArrowUp" size={14} disabled={i <= 0} onClick={() => step(-1)} />
          <IconButton icon="down" label="Next file" shortcut="Alt+ArrowDown" size={14} disabled={i >= rows.length - 1} onClick={() => step(1)} />
          {here.kind === "conflict" ? <Button size="sm" disabled={!!s.busy} onClick={() => void host.markFixed(here).then(() => { if (!wide) back(); })}>Mark as fixed</Button>
            : canPutBack(here) && <Button size="sm" kind="ghost" onClick={() => void askBack(here)}>{here.kind === "new" ? "Delete…" : here.kind === "deleted" ? "Bring back" : "Put back…"}</Button>}
          {here.kind !== "deleted" && here.kind !== "repo" && <Button size="sm" onClick={openIt}>Open the file</Button>}
        </span>
      </div>
      <section ref={body} class="gc-diff" tabIndex={-1} aria-label={`What changed in ${basename(here.path)}`} aria-busy={diff?.path !== here.path}>
        {!diff || (diff.path !== here.path && !("d" in diff)) ? <Waiting class="gc-middle"><Spinner color="var(--muted)" /></Waiting>
          : "trouble" in diff ? <Middle><Empty icon="warn" title="Can't show this change" sub={diff.trouble.text} /></Middle>
          : diff.d.binary ? <Middle><Empty icon="file" title="Not shown as text" sub="This file is a picture or another kind that has no lines, or it is very long. It can go into a commit all the same." /></Middle>
          : diff.d.rows.length ? <DiffView rows={diff.d.rows} note={diff.d.note} label={`Changes to ${basename(diff.path)} since your last commit`} />
          : <Middle><p class="gc-quiet">{diff.d.note}</p></Middle>}
      </section>
    </div>
  );

  return (
    <section ref={root} class={`ed-commit${wide ? " wide" : ""}`} aria-label="Changes since your last commit" tabIndex={-1} onKeyDown={keys} data-mini-region="changes" data-mini-region-label="Changes">
      {showsList && (
        <header class="gc-head">
          <h2>Changes</h2>
          {s.seen === "repo" && !shut && dir && <RepoChoice class="gc-branch" branch={branchWord(s)} />}
          {s.seen === "repo" && !shut && !dir && <span class="gc-branch" title={s.branch ? `Branch ${s.branch}` : undefined}><Icon name="branch" size={12} /><span>{branchWord(s)}</span></span>}
          <span class="grow" />
          {wide && acts}
          <IconButton icon="x" label="Close changes" onClick={onClose} />
        </header>
      )}
      {shut ? (
        <Middle><div class="gc-shut"><Empty icon={shut.kind === "access" ? "lock" : "branch"} title={titles[shut.kind] ?? "Can't look at the changes"} sub={shut.text}
          action={shut.kind === "access" || shut.kind === "undeclared" ? <Button onClick={onLibrary}>Open in Library</Button> : <Button icon="refresh" onClick={() => void host.look(true)}>Look again</Button>} /></div></Middle>
      ) : s.seen === "unknown" ? <Middle>{s.stale ? <Empty icon="warn" title="Can't look at the changes" sub={s.stale.text} action={<Button icon="refresh" onClick={() => void host.look(true)}>Look again</Button>} /> : <Spinner color="var(--muted)" />}</Middle>
      : (
        <div ref={sides} class="gc-sides">
          {showsList && (
            <div class="gc-side gc-list-side">
              {!wide && acts}
              {s.stale && <p class="gc-line warn" role="status">{s.stale.text} What you see may be old. <Button size="sm" onClick={() => void host.look(true)}>Look again</Button></p>}
              {!s.branch && s.head && <p class="gc-line">You are at commit {s.head.slice(0, 7)}, on no branch. A commit made here is easy to lose: make a branch for it first with git switch -c in Terminal.</p>}
              {!s.head && changes.length > 0 && <p class="gc-line">Nothing is committed here yet. This will be the first commit.</p>}
              {doing === "merge" && <p class="gc-line">A merge is being finished. What it brought in goes into this commit.</p>}
              {changes.length > 0 && <div class="gc-sum"><span role="status">{s.total > changes.length ? `The first ${changes.length.toLocaleString("en-US")} of ${filesWord(s.total)}` : filesWord(changes.length)}{chosen.length < changes.length ? `, ${chosen.length.toLocaleString("en-US")} ticked` : ""}</span>
                {canAside && <Button size="sm" kind="ghost" class="sa-put" disabled={!!s.busy} title="Out of the folder, and kept for later" onClick={() => aside?.open({ what: "save", files: chosen, all: changes.filter((c) => c.kind !== "repo"), total: s.total - changes.filter((c) => c.kind === "repo").length, idea: suggestMessage(chosen) })}>Set these aside…</Button>}
                {free.length > 1 && !words && <Button size="sm" kind="ghost" onClick={() => tick(free, !allOn)}>{allOn ? "Untick all" : "Tick all"}</Button>}</div>}
              {s.total > changes.length && <p class="gc-line">There are more than {MOST_FILES} changed files, and only the ones listed go into a commit from here. If many are not meant for git, name them in .gitignore.</p>}
              {seen && <p class="gc-line gc-looked"><Icon name="eye" size={12} /><span role="status">{seen.words}</span>{seen.offer && <Button size="sm" kind="ghost" title="Only what you looked at goes into this commit" onClick={() => { tick(free, false); tick(seen.done, true); }}>{seen.done.length === 1 ? "Tick only that one" : "Tick only those"}</Button>}</p>}
              {same > 0 && <p class="gc-line">{sameWords(same, first > 0)}</p>}
              {git && (changes.length > FIND_FROM || find) && <div class="gc-find"><Icon name="search" size={12} /><input aria-label="Find a changed file" placeholder="Type part of a file's name" value={find} spellcheck={false} autocomplete="off" onInput={(e) => setFind(e.currentTarget.value)} onKeyDown={(e) => { if ((e.key === "ArrowDown" || e.key === "Enter") && !e.isComposing && rows.length) { e.preventDefault(); list.current?.focus({ preventScroll: true }); } }} /></div>}
              <span class="sr-only" role="status">{!words ? "" : rows.length ? `${filesWord(rows.length)} found` : `No changed file matches “${find.trim()}”.`}</span>
              {words && !rows.length ? <Middle><p class="gc-quiet">No changed file matches “{find.trim()}”.</p></Middle> : changes.length > 0 ? (
                <div ref={list} class="gc-list" id={id} role="listbox" aria-multiselectable="true" aria-label="Changed files" tabIndex={0} aria-activedescendant={here ? `${id}-${i}` : undefined} onKeyDown={listKeys}>
                  {first > 0 && !words && <div class="gc-group" role="presentation">{came?.title ?? "What you came to see"}</div>}
                  {rows.map((c, k) => { const on = ticked(c, ticks, doing), row = <Row key={c.path} looked={looked.get(c.path)} id={`${id}-${k}`} c={c} here={k === i} on={on} fixed={!tickable(c, doing) && !locked(c, doing)} note={noteOf(c, doing, on)} unsaved={unsaved.includes(c.path)} onAt={read} onTick={flip} />; return first > 0 && !words && k === first ? [<div key="others" class="gc-group" role="presentation">Other changes</div>, row] : row; })}
                </div>
              ) : <Middle><Empty icon="check" title="Nothing to commit" sub={s.head ? "Every file reads as it did at your last commit." : "This folder has no files to commit yet."} /></Middle>}
              {s.stagedOnly.length > 0 && <p class="gc-line">{s.stagedOnly.length === 1 ? basename(s.stagedOnly[0] ?? "") : filesWord(s.stagedOnly.length)} {s.stagedOnly.length === 1 ? "has" : "have"} a staged version that is not on disk. It stays staged, and out of a commit from here.</p>}
              {unseen.length > 0 && <p class="gc-line"><span>{unseen.length === 1 ? `${basename(unseen[0] ?? "")} has edits that are not saved, so they are` : `${filesWord(unseen.length)} have edits that are not saved, so they are`} not in this list.</span> <Button size="sm" onClick={() => { for (const p of unseen) onSave(p); }}>{unseen.length === 1 ? "Save it" : "Save them"}</Button></p>}
              {tests && s.counted && <ChangedTestsLine {...tests} changes={changes} busy={!!s.busy} />}
              {aside && <SetAsideList aside={aside} busy={!!s.busy} />}
              <div ref={foot} class="gc-foot">
                <div role="status" aria-atomic="false" class="gc-said">{kept && <div class="gc-send"><span>{undoLine(kept)}</span><Button size="sm" disabled={!!s.busy} onClick={() => void host.undo(kept.id)}>Undo</Button></div>}
                  {answer && <div class={`gc-answer${answer.tone === "note" ? " warn" : ""}`}><p>{answer.tone === "done" && <Icon name="check" size={12} />}<span>{answer.text}</span></p>{output || answer.stopped ? <StoppedBox id={`${id}-stop`} output={output ?? ""} stopped={answer.stopped} here={named} changes={s.changes} ticks={ticks} doing={doing} onGo={(k) => { if (named) places.take(named, "the check", k); }} onAdd={(c) => tick(c, true)} /> : answer.trouble && <Told trouble={answer.trouble} />}</div>}
                  {desk && made && <TaskAfterCommit key={made.id} desk={desk} task={made} />}</div>
                <Send host={host} s={s} />
                <DescribeBranch s={s} quiet={chosen.length > 0} />
                {(changes.length > 0 || doing === "merge") && <Maker desk={desk} host={host} s={s} chosen={chosen} unsaved={unsaved} box={box} go={go} broke={wrong} memory={memory} onOpen={onOpen} onOut={(c) => tick(c, false)} onDone={(task) => { setMade(task && { ...task }); paintTicks((t) => { const next = forgetTicks(t, chosen); memory.ticks = next; return next; }); list.current?.focus({ preventScroll: true }); }} />}
              </div>
            </div>
          )}
          {(wide || reading) && about}
        </div>
      )}
      {confirm && (
        <Dialog title={confirm.c.kind === "new" ? `Delete ${basename(confirm.c.path)}?` : `Put ${basename(confirm.c.path)} back?`} sub={confirm.c.path} width={440} alert onClose={() => setConfirm(null)}
          footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button kind="danger" onClick={() => { const { c, undoable } = confirm; setConfirm(null); void host.putBack(c, undoable); }}>{confirm.c.kind === "new" ? "Delete file" : "Put it back"}</Button></>}>
          <p>{confirm.c.kind === "new" ? "git has never kept this file, so it goes from the folder." : confirm.c.kind === "renamed" ? `It gets its old name back, ${confirm.c.from}, and reads as it did at your last commit.` : `Every change since your last commit goes${confirm.c.added !== undefined ? ` (${confirm.c.added.toLocaleString("en-US")} lines added, ${(confirm.c.removed ?? 0).toLocaleString("en-US")} removed)` : ""}.`}
            {confirm.c.staged === "part" ? " What is staged of it goes too, and Undo does not bring that back." : ""}
            {unsaved.includes(confirm.c.path) ? " Your unsaved edits stay in its tab." : ""}
            {confirm.undoable ? " You can undo it for 10 minutes." : " The Editor can't keep a copy of it, so this can't be undone."}</p>
        </Dialog>
      )}
    </section>
  );
}

function Middle({ children }: { children: ComponentChild }) { return <div class="gc-middle">{children}</div>; }
