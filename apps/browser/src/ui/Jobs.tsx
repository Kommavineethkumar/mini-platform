// Jobs from the address field and answers from one page (pageAnswer/), on screen: the card under the page (JobStrip) and the Answers page (mini://answers). The rules and
// the list are in ../core/jobs.ts, the runs in ../jobs.ts.
//
// The card says one thing at a time: a job that waits for the person, an answer that came, else what Mini is doing now. It stands in
// the pane's flow under the page, so it never covers a native page. An answer's words came from a model that read web pages: they are
// drawn as plain text, and only pages the job opened itself can be pressed.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, MenuItem, MenuSep, PageHead, Spinner, formatShortcut, useDelayed, useKeepFocus, useListMotion, type IconName } from "@mini/kit";
import { answerText, frontJob, isWorking, type Job } from "../core/jobs";
import { savedWords } from "../core/readLater";
import { answerPanel, askAgain, letModelRead, lookedAt, openAtAnswer, stopAsking, stopRepeating } from "../pageAnswer/ask";
import { AS_VISITOR, proof } from "../pageAnswer/core/answer";
import { hostOf } from "../core/url";
import { forgetJob, jobLine, jobNow, jobTab, jobs, jobsStatus, loadJobs, openJobChat, putAway, stopJob, tryAgain } from "../jobs";
import { activeTab } from "../state";
import { copyAndToast } from "../tabActions";
import { Popup, SiteTile, anchorBelow } from "./common";
import { focusFell } from "./focusFell";
import { sentence, whenSaid } from "../watch/core/list";
import "./Jobs.css";

export const JOB_KEY = "Mod+Shift+Enter";
type OpenPage = (url: string) => void;
/** An answer from one page opens it where the answer stands; any other opens the page. */
const go = (job: Job, url: string, onOpen: OpenPage) => { if (!job.on) { onOpen(url); return; } lookedAt(job); void openAtAnswer(url, job.said).catch(() => onOpen(url)); };
const line = (job: Job): string => (job.stopping ? "Stopping…" : job.on ? "Reading the page…" : jobLine(job));

/** The pages an answer came from, each a way to look for oneself. */
function JobPages({ job, onOpen }: { job: Job; onOpen: OpenPage }) {
  if (!job.pages?.length) return null;
  return (
    <div class="job-pages">
      <span class="muted">{job.cited ? "From" : "Pages it opened"}</span>
      {job.pages.map((p) => (
        <button type="button" class="job-page" key={p.url} title={`${p.title}\n${p.url}`} onClick={() => go(job, p.url, onOpen)}>
          <SiteTile url={p.url} title={p.title} /><span>{hostOf(p.url).replace(/^www\./, "")}</span>
        </button>
      ))}
      {job.said?.by === "model" && <span class="muted">Read by your AI service</span>}
    </div>
  );
}

/** The answer. In the card a long one scrolls in a box of its own, which has to be a stop for the keyboard: not every engine makes it one. */
function Answer({ text, short, was }: { text: string; /** The one thing they asked for is what the eye finds first; a longer answer is text to read. */ short?: boolean; was?: string }) {
  const el = useRef<HTMLParagraphElement>(null), [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const p = el.current;
    if (!p) return;
    const look = () => setScrolls(p.scrollHeight > p.clientHeight + 1);
    look();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(look);
    seen.observe(p);
    return () => seen.disconnect();
  }, [text, was]);
  return <p ref={el} class="job-answer" dir="auto" data-short={short ? "" : undefined} {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": "Answer" } : {})}>{text}{was && <span class="job-was">{`Before ${was.replace(/\n/g, ", ")}`}</span>}</p>;
}

function Outcome({ job, onOpen }: { job: Job; onOpen: OpenPage }) {
  return <>
    {job.answer && <Answer text={job.answer} short={job.said?.says === "found" && job.answer.length <= 48} was={job.was} />}
    {job.said && <Proof job={job} said={job.said} />}
    {job.problem && <p class="job-problem">{job.problem}</p>}
    <JobPages job={job} onOpen={onOpen} />
  </>;
}

/** The page's own lines the answer rests on, and what else a person needs to judge it by. */
function Proof({ job, said }: { job: Job; said: NonNullable<Job["said"]> }) {
  const lines = proof(said);
  return <>
    {lines.length > 0 && <div class="job-proof"><span class="sr-only">The page says</span>{lines.map((l) => <q key={l.line} dir="auto">{l.label ? `${l.label} … ${l.line}` : l.line}</q>)}</div>}
    {said.says !== "found" && job.visitor && <p class="job-note">{AS_VISITOR}</p>}
  </>;
}

const copyAnswer = (job: Job) => void copyAndToast(answerText(job), "Answer copied", "Couldn’t copy the answer");

/** What can be done with an ended job: the one most people would do, then the rest, which the list keeps in the row's menu. */
interface Act { label: string; icon?: IconName; run(): unknown }
function actsOf(job: Job): { first: Act; rest: Act[] } {
  const on = job.on, found = on ? job.said?.says === "found" : job.state === "done";
  const copy: Act = { label: "Copy", icon: "copy", run: () => copyAnswer(job) };
  if (!on) {
    const chat: Act[] = job.chatId ? [{ label: found ? "Ask more" : "Open its chat", icon: "agent", run: () => openJobChat(job) }] : [];
    return { first: found ? copy : { label: "Try again", icon: "refresh", run: () => tryAgain(job) }, rest: chat };
  }
  const look: Act = { label: job.said ? "Look now" : "Try again", icon: "refresh", run: () => askAgain(job) };
  const all: Act[] = [
    ...(job.needs === "model" ? [{ label: "Use my AI service", run: () => letModelRead(job) }] : []), ...(found ? [copy] : []), ...(job.needs ? [] : [look]),
    ...(job.repeat ? [{ label: "Stop bringing this", icon: "x" as const, run: () => stopRepeating(job) }]
      : job.said ? [{ label: "Get it again…", icon: "clock" as const, run: () => { answerPanel.value = { url: on.url, title: on.title, ask: job.ask, every: "day" }; } }] : []),
  ];
  return { first: all[0] ?? look, rest: all.slice(1) };
}

const ActButton = ({ act, primary }: { act: Act; primary?: boolean }) => <Button size="sm" kind={primary ? "primary" : "ghost"} icon={act.icon} onClick={() => void act.run()}>{act.label}</Button>;

/** On the card, where the answer has just come: to look once more can wait for the list. */
function CardActions({ job }: { job: Job }) {
  const { first, rest } = actsOf(job), asks = job.needs === "model";
  return <><ActButton act={first} primary={asks} />{rest.filter((a) => a.label !== "Look now" || first.label !== "Copy").map((a) => <ActButton key={a.label} act={a} />)}</>;
}

/** What a job that is under way offers: look at its tab, answer it, stop it. */
function WorkingActions({ job, onShowTab }: { job: Job; onShowTab(id: string): void }) {
  if (job.on) return <Button size="sm" kind="ghost" icon="stop" onClick={() => void stopAsking(job)}>Stop</Button>;
  const waiting = !!jobNow.value[job.id]?.waiting, tab = jobTab(job);
  return <>
    {waiting && job.chatId ? <Button size="sm" kind="primary" onClick={() => openJobChat(job)}>Answer it</Button>
      : tab && !job.stopping ? <Button size="sm" kind="ghost" icon="eye" onClick={() => onShowTab(tab)}>Show its tab</Button> : null}
    <Button size="sm" kind="ghost" icon="stop" disabled={job.stopping} onClick={() => void stopJob(job.id)}>Stop</Button>
  </>;
}

/** The card under the page. Nothing while there is no job to speak of, and on the tab a job works in, whose own bar says it. */
export function JobStrip({ onOpen, onShowTab, onAll, onAway }: { onOpen: OpenPage; onShowTab(id: string): void; onAll(): void; /** The last card was put away with the keyboard on it: somewhere for that to go on from. */ onAway?(): void }) {
  const list = jobs.value, now = jobNow.value;
  const waiting = useMemo(() => new Set(Object.keys(now).filter((id) => now[id]?.waiting)), [now]);
  const job = frontJob(list, waiting);
  const strip = useRef<HTMLElement>(null), away = useRef(false);
  // While another card takes its place the keyboard stays with that one (KeepPlace).
  useLayoutEffect(() => {
    if (!away.current) return;
    if (!strip.current && focusFell()) onAway?.();
    if (!strip.current || !focusFell()) away.current = false;
  });
  if (!job || activeTab.value?.url === "mini://answers" || (isWorking(job) && !!activeTab.value?.agent && jobTab(job) === activeTab.value.id)) return null;
  const others = list.filter((j) => j.id !== job.id && (isWorking(j) || !j.seen)).length;
  const working = isWorking(job), asks = working && waiting.has(job.id);
  return (
    <section ref={strip} class="job-strip" data-state={asks ? "waiting" : job.state} aria-label="Job for Mini" data-mini-region="job" data-mini-region-label="Job for Mini">
      <KeepPlace within={strip} />
      <span class="job-mark" aria-hidden="true">{working && !asks ? <Spinner size={14} label="" /> : <Icon name={asks ? "hand" : job.state === "done" ? "check" : "warn"} size={14} />}</span>
      <div class="job-main">
        <div class="job-ask" title={job.ask} dir="auto">{job.ask}</div>
        <div role="status">{working ? <p class="job-line">{line(job)}</p> : <span class="sr-only">{job.state === "done" && !job.problem ? "The answer is ready." : "Mini could not finish this."}</span>}</div>
        {!working && <Outcome key={job.id} job={job} onOpen={onOpen} />}
      </div>
      <div class="job-acts">
        {others > 0 && <Button size="sm" kind="ghost" onClick={onAll}>{`${others} more`}</Button>}
        {working ? <WorkingActions job={job} onShowTab={onShowTab} /> : <>
          <CardActions job={job} />
          <IconButton icon="x" label="Put this away. It stays in Answers" size={13} onClick={() => { away.current = true; lookedAt(job); void putAway(job.id); }} />
        </>}
      </div>
    </section>
  );
}

/** A button that goes with its card hands the keyboard to the one beside it. */
function KeepPlace({ within }: { within: { current: HTMLElement | null } }) {
  useKeepFocus(within);
  return null;
}

/** "Every day at 08:00, when it is different". */
const repeats = (r: NonNullable<Job["repeat"]>): string => `${sentence(whenSaid(r.when))}${r.speak === "each" ? "" : ", when it is different"}`;

const MENU_WIDTH = 220;

/** mini://answers: every job, newest first, until the person removes it. */
export function AnswersPage({ onOpen, onShowTab }: { onOpen: OpenPage; onShowTab(id: string): void }) {
  const list = jobs.value, status = jobsStatus.value, slow = useDelayed(status === "loading");
  const rows = useRef<HTMLUListElement>(null), heading = useRef<HTMLSpanElement>(null);
  useListMotion(rows, list.map((j) => j.id), { ready: status === "ready", view: "answers" });
  // A removed answer takes its button with it: focus goes to the next one, and to the heading after the last.
  const gone = useRef<number>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null), shown = menu && list.findIndex((j) => j.id === menu.id), picked = shown === null ? undefined : list[shown];
  const pick = (run: () => unknown) => () => { setMenu(null); void run(); };
  useLayoutEffect(() => {
    const at = gone.current;
    gone.current = undefined;
    if (at === undefined || (document.activeElement && document.activeElement !== document.body)) return;
    const left = rows.current?.querySelectorAll<HTMLElement>("[data-more] button") ?? [];
    (left[Math.min(at, left.length - 1)] ?? heading.current)?.focus({ preventScroll: true });
  }, [list]);
  return (
    <div class="int"><div class="int-in job-list" data-testid="answers">
      <PageHead icon="agent" title={<span ref={heading} tabIndex={-1}>Answers</span>} sub="What you asked Mini to find out. Kept on this device."
        right={<Button size="sm" kind="primary" onClick={() => { answerPanel.value = {}; }}>Get one thing from a page</Button>} />
      {slow && <p role="status">Loading your answers…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your answers.</p><Button size="sm" onClick={() => { heading.current?.focus({ preventScroll: true }); void loadJobs(); }}>Try again</Button></div>}
      {status === "ready" && !list.length && <Empty icon="agent" title="No answers yet" sub={`Type what you want to know in the address bar and press ${formatShortcut(JOB_KEY)}. Mini looks it up while you keep browsing.`} />}
      {list.length > 0 && <ul ref={rows} aria-label="Answers">
        {list.map((job, i) => (
          <li key={job.id} data-flip-key={job.id} class="job-item">
            <div class="job-main"><h2 class="job-ask" dir="auto">{job.ask}</h2><Outcome job={job} onOpen={onOpen} /></div>
            <div class="job-side">
              <span class="muted">{isWorking(job) ? line(job) : job.repeat ? repeats(job.repeat) : `${job.state === "stopped" ? "Stopped · " : ""}${savedWords(job.endedAt ?? job.startedAt, Date.now())}`}</span>
              <div class="job-acts">
                {isWorking(job) ? <WorkingActions job={job} onShowTab={onShowTab} /> : <>
                  <ActButton act={actsOf(job).first} />
                  <span data-more=""><IconButton icon="more" label={`More for ${job.ask.slice(0, 60)}`} title="More" size={14} haspopup="menu" expanded={menu?.id === job.id} onClick={(e) => setMenu({ id: job.id, ...anchorBelow(e.currentTarget as HTMLElement, MENU_WIDTH) })} /></span>
                </>}
              </div>
            </div>
          </li>
        ))}
      </ul>}
      {menu && picked && !isWorking(picked) && (
        <Popup x={menu.x} y={menu.y} width={MENU_WIDTH} label="Actions for this answer" onClose={() => setMenu(null)}>
          {actsOf(picked).rest.map((a) => <MenuItem key={a.label} icon={a.icon} onClick={pick(a.run)}>{a.label}</MenuItem>)}
          {actsOf(picked).rest.length > 0 && <MenuSep />}
          <MenuItem icon="trash" onClick={pick(async () => { gone.current = shown ?? undefined; if (await stopRepeating(picked)) await forgetJob(picked.id); })}>Remove</MenuItem>
        </Popup>
      )}
    </div></div>
  );
}
