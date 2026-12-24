// "Review your week" (Labs): a quiet, full-page walk of at most five steps, one thought on each, that closes a week and opens the
// next. What it reads comes from reviewSources.ts, what is kept from useReview.ts, and what each step says from review.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, formatShortcut, IconButton, Kbd, motionLevel, settle, SETTLE_SM, Spinner } from "@mini/kit";
import { sameWords, parseCheckin, type Entry } from "./checkinBody";
import type { Context, Draft, Health, Task, Update } from "./core";
import { dayStart, dayString, plusDays } from "./days";
import { useFocusNext } from "./keepFocus";
import { aheadWords, becameOf, dayName, daysAhead, finishedTasks, heldEvents, lookBackFrom, obstacles, ownBlockers, reviewDraft, slippedTasks, STEPS, withSolved, type DayAhead, type Obstacle, type Review, type Slip, type StepId } from "./review";
import { lineKey } from "./blockerTasks";
import { ReviewAhead } from "./ReviewAhead";
import { ReviewDone } from "./ReviewDone";
import { ReviewSay } from "./ReviewSay";
import { ReviewSlipped } from "./ReviewSlipped";
import { ReviewWay } from "./ReviewWay";
import { readWeek, type WeekRead } from "./reviewSources";
import type { Client } from "./service";
import { useBoardMoves, type Patch } from "./useBoardMoves";
import type { Way } from "./useOpenBlockers";
import type { WeekReview } from "./useReview";
import { weekStart } from "./weeks";

const TITLE: Record<StepId, string> = { done: "What got done", slipped: "What slipped", way: "What is in the way", ahead: "The week ahead", say: "Say it" };

export interface ReviewPageProps {
  review: WeekReview; ctx: Context; client: Client; feed: Update[] | null; feedFailed: boolean;
  /** Their own last check-in. */
  last: Update | null;
  /** The project's open blockers, in a shared one. */
  shared: boolean; way: Way;
  busy: boolean; error: string | null; held: boolean;
  post(draft: Pick<Draft, "done" | "next" | "blockers"> & { health: Health }, done: () => void): void;
  /** `said`: what the page they come back to says. */
  onLeave(said?: string): void;
}
/** What a review went by when it was opened: a line that is dealt with stays where it is, with its Undo. */
interface Opened { read: WeekRead; slips: Slip[]; way: Obstacle[]; steps: StepId[] }

export function ReviewPage(p: ReviewPageProps) {
  const { review, ctx, client, feed, shared, way, last } = p, { kept, week, change } = review, mine = kept.now;
  const [now] = useState(() => Date.now()), from = lookBackFrom(week.week, kept.last), until = Math.min(now, dayStart(week.ahead));
  const [opened, setOpened] = useState<Opened | null>(null), [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), { focusOn } = useFocusNext(root);
  const edit = (patch: Partial<Review>) => change(k => ({ ...k, now: { ...k.now, ...patch } }));

  // ---------------------------------------------------------------- reading, once
  const settledFeed = feed !== null || p.feedFailed;
  useEffect(() => {
    if (!settledFeed || opened) return;
    let live = true;
    void (async () => {
      const list = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
      const listed = new Set((Array.isArray(list?.actions) ? list.actions : []).map(a => String(a?.id)));
      const read = await readWeek(client, ctx, { me: review.me, from, ahead: week.ahead, now, listed });
      if (!live) return;
      const { board } = read, written = last ? parseCheckin(last.body)?.blockers ?? [] : [];
      const entryFor = (text: string): Entry => written.find(e => sameWords(e.text) === sameWords(text)) ?? { text, more: [], lines: [text] };
      const own = new Set(ownBlockers(last, kept.solved).map(e => sameWords(e.text)));
      const said = !last ? [] : shared ? way.open.filter(b => b.mine && own.has(sameWords(b.text))).map(b => ({ entry: entryFor(b.text), way: b.key, since: b.since, at: last.createdAt }))
        : ownBlockers(last, kept.solved).map(entry => ({ entry, since: last.createdAt, at: last.createdAt }));
      const slips = board ? slippedTasks(board, read.blocks, now) : [], inWay = obstacles(said, board, now);
      const before = kept.last && (kept.last.picks.length > 0 || kept.last.note.trim());
      const has: Record<StepId, boolean> = {
        done: !!before || !!mine.line || !!read.time.length || !!(board && finishedTasks(board, from, until).length) || !!heldEvents(read.events ?? [], read.blocks, from, until).length,
        slipped: slips.length > 0, way: inWay.length > 0, ahead: true, say: true,
      };
      setOpened({ read, slips, way: inWay, steps: STEPS.filter(s => has[s]) });
    })();
    return () => { live = false; };
  }, [settledFeed]);

  const changed = (task: string, patch: Patch) => setOpened(o => (o?.read.board ? { ...o, read: { ...o.read, board: { ...o.read.board, tasks: o.read.board.tasks.map((t): Task => (t.id === task ? { ...t, ...patch } : t)) } } } : o));
  const moves = useBoardMoves({ ctx, client, onChanged: changed });

  // ---------------------------------------------------------------- where in it
  const steps = opened?.steps ?? [], at = Math.max(0, steps.findIndex(s => STEPS.indexOf(s) >= STEPS.indexOf(mine.step))), step = steps[at];
  const go = (to: number) => { const next = steps[to]; if (!next) return; setProblem(null); edit({ step: next }); focusOn(".rev-title", true); };
  // A review that begins further on, since the steps before hold nothing, is where it begins.
  useEffect(() => { if (step && step !== mine.step) edit({ step }); }, [step]);
  const lastStep = at === steps.length - 1;
  const shown = useRef<StepId>();
  useLayoutEffect(() => {
    if (!step) return;
    const before = shown.current;
    shown.current = step;
    window.scrollTo?.(0, 0);
    // Between steps the page settles a little; with Reduce Motion it is simply there.
    if (before && before !== step && body.current && motionLevel() === "full") settle(body.current, SETTLE_SM);
  }, [step]);
  useEffect(() => { root.current?.querySelector<HTMLElement>(".rev-title")?.focus({ preventScroll: true }); }, [!opened]);

  // ---------------------------------------------------------------- what is solved
  const solved = (o: Obstacle): boolean => o.entry ? (kept.solved[lineKey(o.entry.text)] ?? -Infinity) >= o.at || (!!o.way && way.ready && way.cleared.has(`${review.me}:${sameWords(o.entry.text)}`))
    : !!o.task && moves.moves.get(o.task.id)?.is === "done";
  const solve = async (o: Obstacle, on: boolean): Promise<string | null> => {
    if (!o.entry) {
      if (!o.task) return null;
      if (on) moves.move([{ task: o.task, to: { labels: (o.task.labels ?? []).filter(l => l.toLowerCase() !== "blocked") }, said: "Solved" }]); else moves.undo([o.task.id]);
      return null;
    }
    // The project's own list knows who cleared what; without it, or on the person's own, it is kept here.
    const b = o.way ? blocker.current.get(o.way) : undefined, failed = b && way.ready && way.canWrite ? await (on ? way.clear(b) : way.reopen(b)) : null;
    if (failed) return failed;
    const { text } = o.entry;
    change(k => ({ ...k, solved: withSolved(k.solved, lineKey(text), on ? Date.now() : null) }));
    return null;
  };
  // A cleared blocker has left the project's list, and is still needed to put it back.
  const blocker = useRef(new Map<string, Way["open"][number]>());
  for (const b of way.open) blocker.current.set(b.key, b);

  // ---------------------------------------------------------------- what each step holds
  const { board = null, events = null, blocks = [], time = [], canMove = false } = opened?.read ?? {};
  const finished = useMemo(() => (board ? finishedTasks(board, from, until) : []), [board]);
  const held = useMemo(() => heldEvents(events ?? [], blocks, from, until), [events, blocks]);
  const days = useMemo(() => daysAhead(week.ahead, events ?? [], blocks, board, now), [board, events, blocks]);
  // Every day still to come can be picked, a free Saturday too.
  const everyDay = useMemo(() => Array.from({ length: 7 }, (_, i) => plusDays(week.ahead, i)).filter(d => d >= dayString(now)).map((d): DayAhead => days.find(x => x.day === d) ?? { day: d, events: [], unnamed: 0, minutes: 0, due: [] }), [days]);
  const stuck = (opened?.way ?? []).filter(o => !solved(o)), late = (opened?.slips ?? []).filter(s => moves.moves.get(s.task.id)?.is !== "done").length;
  const place = shared ? way.place : "", boardName = shared ? board?.name ? `the “${board.name}” board` : "this project’s board" : "";
  const draft = step === "say" ? reviewDraft({ finished, line: mine.line, starred: mine.starred, picks: mine.picks.filter(x => becameOf(x, week.week, board) !== "done"), days, way: stuck, late }) : null;

  const lead: Record<StepId, string> = {
    done: `${dayName(dayString(from))} to ${dayString(until - 1) === dayString(now) ? "today" : dayName(dayString(until - 1))}.`,
    slipped: "Past their date, or planned and not finished. Give each a day, or let it go.",
    way: "Blockers from your last check-in, and your blocked tasks.",
    ahead: aheadWords(days, !!events) || "What would make it a good week?",
    say: shared ? `Only what is in the three boxes is shared, and only when you press Post check-in. The rest of this review stays with you.` : "A check-in made from your review. Change anything, then post it.",
  };

  // ---------------------------------------------------------------- leaving and going on
  const finish = (posted: boolean) => { const time = Date.now(); change(k => ({ ...k, now: { ...k.now, step: "done", doneAt: time, ...(posted ? { postedAt: time, words: undefined, drafted: undefined, health: undefined } : {}) } })); };
  const canPost = !!draft && !p.busy && !p.held;
  const post = () => {
    if (!draft || !canPost) return;
    p.post({ ...(mine.words ?? draft), health: mine.health ?? draft.health }, () => { finish(true); p.onLeave(); });
  };
  const forward = () => { if (step === "say") post(); else go(at + 1); };
  const keys = useRef({ forward, leave: p.onLeave });
  keys.current = { forward, leave: p.onLeave };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A menu that is open has the key first.
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="menu"], [role="dialog"]')) return;
      if (e.key === "Escape") { e.preventDefault(); keys.current.leave(); }
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); keys.current.forward(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <section ref={root} class="review" aria-label="Review your week">
    <header class="rev-top">
      <span class="rev-line" aria-hidden="true"><i style={{ inlineSize: `${steps.length ? ((at + 1) / steps.length) * 100 : 0}%` }} /></span>
      {steps.length > 0 && <span class="rev-note rev-count"><span class="sr-only">Step </span>{`${at + 1} of ${steps.length}`}</span>}
      <IconButton icon="x" label="Leave the review" title="Leave the review. It stays as it is." shortcut="Escape" onClick={() => p.onLeave()} />
    </header>
    {!step ? <div class="rev-wait"><h2 class="rev-title" tabIndex={-1}>Your week</h2><p class="rev-lead" role="status"><Spinner label="" /> Looking at your week…</p></div>
      : <div ref={body} class="rev-body">
        <div class="rev-head"><h2 class="rev-title" tabIndex={-1}>{TITLE[step]}</h2><p class="rev-lead">{lead[step]}</p></div>
        <ErrorNote error={problem} />
        {step === "done" && <ReviewDone review={mine} last={kept.last} board={board} finished={finished} time={time} held={held} onChange={edit} />}
        {step === "slipped" && opened && <ReviewSlipped slips={opened.slips} moves={moves} canMove={canMove} days={everyDay} schedule={!!events} ahead={week.ahead} monday={dayString(weekStart(now, 1))} where={boardName} onProblem={setProblem} />}
        {step === "way" && opened && <ReviewWay list={opened.way} solved={solved} solve={solve} moves={moves} ctx={ctx} client={client} fresh={feed} shared={place} onProblem={setProblem} />}
        {step === "ahead" && <ReviewAhead days={days} schedule={!!events} board={board} ahead={week.ahead} picks={mine.picks} now={now} ctx={ctx} client={client} fresh={feed} onPicks={picks => edit({ picks })} />}
        {step === "say" && draft && <ReviewSay review={mine} draft={draft} error={p.error} onChange={edit}
          who={shared ? `Everyone in ${place} can read it once you post it.` : "It goes in your own check-ins on this device. Nobody else sees it."}
          held={p.held ? "An earlier check-in is waiting to be verified. Leave the review and press Check saved check-in first." : ""} />}
      </div>}
    <footer class="rev-foot">
      {at > 0 && <Button onClick={() => go(at - 1)}>Back</Button>}
      <span class="rev-foot-end">
        {step === "say" && <Button kind="ghost" disabled={p.busy} onClick={() => { finish(false); p.onLeave("Your review is finished. Nothing was posted."); }}>Finish without posting</Button>}
        {step && <span class="muted post-hint"><Kbd>{formatShortcut("Mod+Enter")}</Kbd></span>}
        {step && <Button kind="primary" class="rev-next" disabled={step === "say" && !canPost} onClick={forward}>{!lastStep ? "Next" : p.busy ? "Posting…" : "Post check-in"}</Button>}
      </span>
    </footer>
  </section>;
}
