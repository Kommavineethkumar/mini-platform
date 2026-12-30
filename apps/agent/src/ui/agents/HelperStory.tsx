// Labs: A helper's work, told in order (`labsHelperStory`, off by default). One sub-agent opened in the Agents list, told
// as a person would tell it: how long it worked, what it looked at, what it noted and did on the way, then its answer.
//
// Two things go past telling. Each figure in the answer can be pressed to see the line it was read from, and a figure that
// is in nothing the helper read says so (trace.ts). And a plan the helper wrote is a card: leave steps out, then send the
// rest to the chat as your own message, so whatever follows asks for the same permissions as anything you type (story.ts).
// With the lab off the opened sub-agent is as it was (AgentsPanel.tsx `AgentDetail`).
import { Button, Checkbox, Icon, IconButton, LinkButton, MenuItem, Pill, Popover, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Run } from "../../core/types";
import { kTokens, openRun, toast } from "../common";
import type { Controller, UiState } from "../controller";
import { copyText } from "../copy";
import { Markdown, type MarkWords } from "../markdown";
import { useSwapRoom } from "../motion";
import { NumbersMasked, agentMasked, shownMasked, stepTitleMasked } from "../numbersShown";
import { StepRow } from "../parts";
import { appIconSrc, Glyph, stepAppId, stepGlyph, StepLead } from "../stepIcons";
import { AgentFace } from "./AgentFace";
import { agentElapsedLabel, agentGoing, agentStateWord, plainLine, type AgentNode } from "./family";
import { planChoice, planKey, setPlanChoice } from "./planChoice";
import { doStepsLabel, planIn, planMessage, readsOf, storyCount, storyOf, type Beat, type SourceRef, type SuggestedPlan } from "./story";
import { cutAtFigures, traceAnswer, traceCount, traceLine, type Figure } from "./trace";
import { AgentTime, AgentViewContext, agentElapsed } from "./view";
import { firstControl, useKeepFocus } from "../keyFocus";

const LOST = "The run that started it ended before it reported back.";
/** How many sources of one look are on show before the rest are counted. */
const SOURCES = 6;
/** How many lines of the work are on show before the earlier ones fold. */
const BEATS = 12;
const PROOF_WIDTH = 320;
const TASK_LONG = 140;
const NO_FIGURES: ReadonlyMap<string, Figure> = new Map();
/** One map for every render: a new one each time would trace the figures again without end. */
const NONE_KEPT: ReadonlyMap<string, { text: string; whole: boolean }> = new Map();

// ---------------------------------------------------------------- where it was read

/** The whole text of each result the record keeps only the start of, read once from where the loop put it. */
function useWholeResults(c: Controller, run: Run | undefined, on: boolean): ReadonlyMap<string, { text: string; whole: boolean }> | undefined {
  const refs = on ? (run?.steps ?? []).flatMap((s) => (s.outputRef?.startsWith("out:") ? [[s.id, s.outputRef] as const] : [])) : [];
  const key = refs.map(([, r]) => r).join(" ");
  const [got, setGot] = useState<{ key: string; map: ReadonlyMap<string, { text: string; whole: boolean }> }>();
  useEffect(() => {
    const kv = c.store?.kv;
    if (!key || !kv) return;
    let live = true;
    void Promise.all(refs.map(async ([id, ref]) => {
      const doc = await kv.get<{ text?: unknown; truncated?: unknown }>(ref).catch(() => undefined);
      return doc && typeof doc.text === "string" ? [[id, { text: doc.text, whole: doc.truncated !== true }] as const] : [];
    })).then((all) => { if (live) setGot({ key, map: new Map(all.flat()) }); });
    return () => { live = false; };
  }, [key, c]);
  if (!key || !c.store?.kv) return NONE_KEPT;
  return got?.key === key ? got.map : undefined;
}

/** The answer's figures, worked out just after it is drawn so opening a helper never waits for it. */
function useFigures(c: Controller, run: Run | undefined, task: string, answer: string, ended: boolean): ReadonlyMap<string, Figure> {
  const full = useWholeResults(c, run, ended && !!answer);
  const [found, setFound] = useState<ReadonlyMap<string, Figure>>(NO_FIGURES);
  useEffect(() => {
    if (!run || !answer || !ended || !full) { setFound(NO_FIGURES); return; }
    const t = setTimeout(() => setFound(traceAnswer(answer, readsOf(run, task, full))), 0);
    return () => clearTimeout(t);
  }, [run, task, answer, ended, full]);
  return found;
}

/** One line it was read in, with the figure marked. Where numbers are masked the line is too, and then nothing in it is marked. */
function HitRow({ figure, at, masked, steps, onOpen }: { figure: Figure; at: number; masked: boolean; steps: Run["steps"]; onOpen: ((stepId: string) => void) | undefined }) {
  const hit = figure.hits[at];
  if (!hit) return null;
  const line = hit.before + hit.match + hit.after;
  const hidden = masked && shownMasked(line) !== line;
  const name = masked ? shownMasked(hit.read.name) : hit.read.name;
  const step = hit.read.stepId;
  const from = step ? steps.find((x) => x.id === step) : undefined;
  return (
    <li class="hs-hit">
      <div class="hs-hit-head">
        {from ? <Glyph name={stepGlyph(from)} size={12} /> : <Icon name="chat" size={12} />}
        <span class="hs-hit-name">{name}</span>
        {step && onOpen && <LinkButton label={`Open ${name}`} onClick={() => onOpen(step)}>Open</LinkButton>}
      </div>
      <blockquote class="hs-hit-line">{hidden ? shownMasked(line) : <>{hit.before}<mark>{hit.match}</mark>{hit.after}</>}</blockquote>
    </li>
  );
}

/** The steps a figure was found in. */
const stepsOf = (f: Figure | undefined): string[] => f?.hits.flatMap((h) => (h.read.stepId ? [h.read.stepId] : [])) ?? [];

interface Proof { figure: Figure; el: HTMLElement; x: number; y: number }

function ProofCard({ proof, masked, who, steps, onOpen, onAsk, onClose }: { proof: Proof; masked: boolean; who: string; steps: Run["steps"]; onOpen: (stepId: string) => void; onAsk: (() => void) | undefined; onClose: () => void }) {
  const { figure } = proof;
  const found = figure.hits.length > 0;
  const own = figure.verdict === "own";
  const title = own ? `${figure.text} was chosen by ${who}` : found ? `Where ${figure.text} was read` : `${figure.text} was not read`;
  return (
    <Popover x={proof.x} y={proof.y} width={PROOF_WIDTH} role="dialog" label={title} onClose={onClose}>
      <div class="hs-proof">
        {own && <p class="hs-proof-none">{who} chose this itself.</p>}
        {found
          ? <ul class="hs-hits">{figure.hits.map((h, i) => <HitRow key={h.read.stepId ?? i} figure={figure} at={i} masked={masked} steps={steps} onOpen={onOpen} />)}</ul>
          : (
            <>
              <p class="hs-proof-none"><b>{figure.text}</b> is not in anything {who} read. It may have worked it out.</p>
              {onAsk && <Button size="sm" onClick={onAsk}>Ask where it comes from</Button>}
            </>
          )}
      </div>
    </Popover>
  );
}

// ---------------------------------------------------------------- the work

function SourceChip({ c, source, masked, open, lit, onPress, onRest }: { c: Controller; source: SourceRef; masked: boolean; open: boolean; lit: boolean; onPress: () => void; onRest: (on: boolean) => void }) {
  const step = newest(source);
  if (!step) return null;
  const app = stepAppId(step, c.state?.actions);
  const name = masked ? shownMasked(source.name) : source.name;
  const times = source.steps.length;
  return (
    <button type="button" class="hs-src" data-lit={lit ? "" : undefined} aria-expanded={open} title={stepTitleMasked(step)}
      onClick={onPress} onPointerEnter={() => onRest(true)} onPointerLeave={() => onRest(false)} onFocus={() => onRest(true)} onBlur={() => onRest(false)}>
      <StepLead glyph={stepGlyph(step)} status={step.status} small {...(app && c.init?.hostUrl ? { src: appIconSrc(c.init.hostUrl, app) } : {})} />
      <span class="hs-src-name">{name}</span>
      {times > 1 && <span class="hs-src-n num">{times}<span class="visually-hidden"> times</span></span>}
    </button>
  );
}

interface WorkProps { c: Controller; runId: string | undefined; masked: boolean; openStep: string | undefined; lit: ReadonlySet<string>; onOpenStep: (id: string | undefined) => void; onRest: (ids: ReadonlySet<string> | undefined) => void }

const newest = (src: SourceRef) => src.steps[src.steps.length - 1];
const hasStep = (src: SourceRef, id: string | undefined): boolean => !!id && src.steps.some((s) => s.id === id);

/** What it looked at in one go: a chip each, and the one pressed opened under them with what it gave back. */
function Looked({ beat, ...p }: WorkProps & { beat: Extract<Beat, { kind: "looked" }> }) {
  const [all, setAll] = useState(false);
  // One more than fits is shown rather than counted: "+1 more" would take the same room.
  const fits = beat.sources.length <= SOURCES + 1;
  const wanted = beat.sources.findIndex((x) => hasStep(x, p.openStep));
  const shown = all || fits || wanted >= SOURCES ? beat.sources : beat.sources.slice(0, SOURCES);
  const rest = beat.sources.slice(shown.length);
  const open = beat.sources.find((x) => hasStep(x, p.openStep));
  return (
    <>
      <span class="hs-line">{beat.live ? "Looking at" : "Looked at"}</span>
      <span class="hs-srcs">
        {shown.map((x) => {
          const isOpen = x === open;
          return (
            <SourceChip key={x.name} c={p.c} source={x} masked={p.masked} open={isOpen} lit={x.steps.some((s) => p.lit.has(s.id))}
              onPress={() => p.onOpenStep(isOpen ? undefined : newest(x)?.id)}
              onRest={(on) => p.onRest(on ? new Set(x.steps.map((s) => s.id)) : undefined)} />
          );
        })}
        {rest.length > 0 && (
          <button type="button" class="hs-src hs-src-more num" data-lit={rest.some((x) => x.steps.some((s) => p.lit.has(s.id))) ? "" : undefined}
            aria-label={`Show ${rest.length} more`} onClick={() => setAll(true)}>+{rest.length} more</button>
        )}
      </span>
      {open && (
        <div class="steps ag-agent-steps hs-open" key={p.openStep}>
          {open.steps.filter((s) => open.steps.length === 1 || s.id === p.openStep || open.steps.length <= 4).map((s) => <StepRow key={s.id} step={s} c={p.c} trace runId={p.runId} startOpen={s.id === p.openStep} />)}
        </div>
      )}
    </>
  );
}

function BeatRow({ beat, i, ...p }: WorkProps & { beat: Beat; i: number }) {
  const at = { "--i": String(Math.min(i, 10)) };
  const body = useRef<HTMLDivElement>(null);
  useMakesRoom(body, beat.kind === "looked" && beat.sources.some((x) => hasStep(x, p.openStep)) ? p.openStep ?? "" : "", ":scope > .hs-open");
  if (beat.kind === "looked") return <li class="hs-beat" data-kind="looked" style={at}><span class="hs-mark" aria-hidden="true"><Icon name="search" size={12} /></span><div ref={body} class="hs-body"><Looked beat={beat} {...p} /></div></li>;
  if (beat.kind === "note") return <li class="hs-beat" data-kind="note" style={at}><span class="hs-mark" aria-hidden="true"><span class="hs-dot" /></span><div class="hs-body"><span class="hs-line">{p.masked ? shownMasked(beat.text) : beat.text}</span></div></li>;
  return <li class="hs-beat" data-kind="did" style={at}><div class="steps ag-agent-steps hs-did"><StepRow step={beat.step} c={p.c} trace runId={p.runId} startOpen={beat.step.id === p.openStep} key={beat.step.id === p.openStep ? "open" : "row"} /></div></li>;
}

// ---------------------------------------------------------------- the plan

function HelperPlan({ c, s, plan, node, who, masked, conversationId }: { c: Controller; s: UiState; plan: SuggestedPlan; node: AgentNode; who: string; masked: boolean; conversationId: string | undefined }) {
  const key = planKey(node);
  const choice = planChoice(s, conversationId, node, plan);
  const [picked, setOff] = useState<ReadonlySet<number>>(new Set());
  const [, again] = useState(0);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const aside = useRef<HTMLDivElement>(null);
  useSwapRoom(() => aside.current ?? box.current, choice?.to ?? "plan", ":scope > :is(.hs-plan, .hs-plan-aside)");
  const sent = choice?.to === "sent";
  const off = choice?.to === "sent" ? choice.off : picked;
  const show = (t: string) => (masked ? shownMasked(t) : t);
  const on = plan.steps.length - off.size;
  const busy = !!s.session?.running;
  const decide = (to: "sent" | "aside" | undefined) => {
    setPlanChoice(key, to && { to, off });
    if (mounted.current) again((n) => n + 1);
    // The helper's chip over the message box says how many steps wait: it is drawn again too.
    c.set({});
  };
  const toggle = (i: number, keep: boolean) => { const next = new Set(off); if (keep) next.delete(i); else next.add(i); setOff(next); };
  const send = async () => {
    if (sending || !on) return;
    setSending(true);
    setProblem("");
    const outcome = await c.applyReviewFix(planMessage(who, plan, off)).catch(() => "unconfirmed" as const);
    if (outcome === "accepted") decide("sent");
    else if (mounted.current) setProblem(outcome === "not-sent" ? "The steps were not sent. You can try again." : "Mini could not confirm that the steps were sent. Check the chat before you send them again.");
    if (mounted.current) setSending(false);
  };
  const edit = () => c.set({ prefill: { text: planMessage(who, plan, off), n: (c.state.prefill?.n ?? 0) + 1 } });
  if (choice?.to === "aside") {
    return (
      <div ref={aside} class="hs-plan-aside"><span class="muted">{plan.steps.length} suggested steps, set aside.</span> <LinkButton onClick={() => { decide(undefined); }}>Show them</LinkButton></div>
    );
  }
  return (
    <section class="hs-plan" ref={box} aria-label={`${show(plan.title)}: ${plan.steps.length} suggested steps`} data-sent={sent ? "" : undefined}>
      <div class="hs-plan-head">
        <span class="hs-plan-title">{show(plan.title)}</span>
        <span class="hs-plan-n num">{off.size ? `${on} of ${plan.steps.length} steps` : `${plan.steps.length} steps`}</span>
      </div>
      <ol class="hs-plan-steps">
        {plan.steps.map((step, i) => (
          <li key={i} data-off={off.has(i) ? "" : undefined}>
            {sent
              ? <span class="hs-plan-said">{off.has(i) ? <><s>{show(step.text)}</s><span class="visually-hidden"> (left out)</span></> : show(step.text)}</span>
              : <Checkbox checked={!off.has(i)} disabled={sending} onChange={(v) => toggle(i, v)} label={show(step.text)} {...(step.more.length ? { sub: step.more.map((m, k) => <span key={k} class="hs-plan-more">{show(m)}</span>) } : {})} />}
          </li>
        ))}
      </ol>
      {sent ? <div class="hs-plan-foot" role="status"><span class="hs-plan-done"><Icon name="check" size={12} /> Sent to the chat</span></div> : (
        <div class="hs-plan-foot">
          <Button size="sm" kind="ghost" disabled={sending} onClick={() => decide("aside")}>Set aside</Button>
          <Button size="sm" disabled={sending || !on} title="Put the steps in the message box to change them first" onClick={edit}>Edit first</Button>
          <Button size="sm" kind="primary" disabled={busy || !on} busy={sending} title={busy ? "Wait for the reply to finish" : undefined} onClick={() => void send()}>{on ? doStepsLabel(on) : "Choose a step"}</Button>
        </div>
      )}
      {problem && <div class="hs-plan-problem" role="alert">{problem}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- the helper

/** The way back and the helpers either side: the same row for every helper, so the keyboard stays on it while they change. */
function StoryNav({ above, node, order, onOpen, onBack }: { above: readonly AgentNode[]; node: AgentNode; order: readonly AgentNode[]; onOpen: (id: string) => void; onBack: () => void }) {
  const at = order.findIndex((n) => n.id === node.id);
  // The keyboard stays on the arrow while the helper under it changes: the one that came up is said, not the one opened first.
  const from = useRef(node.id);
  const moved = useRef(false);
  if (from.current !== node.id) moved.current = true;
  const step = (by: number) => { const to = order[(at + by + order.length) % order.length]; if (to) onOpen(to.id); };
  return (
    <nav class="ag-agent-back hs-nav" aria-label="Agents">
      <Button size="sm" kind="ghost" icon="left" label="Back to all agents" onClick={onBack}>Agents</Button>
      {above.map((a) => <span key={a.id} class="hs-crumb"><Icon name="right" size={12} /><LinkButton onClick={() => onOpen(a.id)}>{a.name}</LinkButton></span>)}
      <span class="hs-gap" />
      {order.length > 1 && at >= 0 && (
        <span class="hs-turn" data-keep="">
          <span class="num muted" aria-hidden="true">{at + 1} of {order.length}</span>
          <IconButton icon="up" size={14} label="Previous agent" onClick={() => step(-1)} />
          <IconButton icon="down" size={14} label="Next agent" onClick={() => step(1)} />
          <span class="visually-hidden" role="status">{moved.current ? `${node.name}, ${at + 1} of ${order.length}` : ""}</span>
        </span>
      )}
    </nav>
  );
}

function StoryMore({ c, node, answer }: { c: Controller; node: AgentNode; answer: string }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const close = () => setAt(undefined);
  const { runId } = node;
  if (!runId && !answer) return null;
  return (
    <>
      <IconButton icon="more" size={14} label={`More for ${node.name}`} haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={200} label={`More for ${node.name}`} onClose={close}>
          {runId && <MenuItem icon="history" onClick={() => { close(); openRun(c, runId); }}>See every step</MenuItem>}
          {answer && <MenuItem icon="copy" onClick={() => { close(); void copyText(answer).then((ok) => toast(c, ok ? "Answer copied" : "Couldn't copy the answer")); }}>Copy the answer</MenuItem>}
        </Popover>
      )}
    </>
  );
}

function Work({ node, story, c, masked, openStep, lit, onOpenStep, onRest, stepsUnavailable, onRetrySteps, loaded, planned }: Omit<WorkProps, "runId"> & {
  node: AgentNode; story: ReturnType<typeof storyOf>; stepsUnavailable: boolean; onRetrySteps: () => void; loaded: boolean; planned: boolean;
}) {
  const going = agentGoing(node);
  const [shut, setShut] = useState(false);
  const [earlier, setEarlier] = useState(false);
  // Its lines come in one by one by themselves (agents.css); what stands under them makes room.
  const work = useRef<HTMLElement>(null);
  useMakesRoom(work, shut ? "" : "open", ":scope > .hs-none");
  const count = storyCount(story);
  const from = earlier || story.beats.length <= BEATS + 1 ? 0 : story.beats.length - BEATS;
  // The step asked for may stand among the folded ones.
  const wanted = openStep ? story.beats.findIndex((b) => (b.kind === "looked" ? b.sources.some((x) => hasStep(x, openStep)) : b.kind === "did" && b.step.id === openStep)) : -1;
  const first = wanted >= 0 && wanted < from ? 0 : from;
  useEffect(() => { if (openStep) setShut(false); }, [openStep]);
  const timed = agentElapsed(node, node.startedAt) !== undefined;
  const label = agentElapsedLabel(node);
  const head = node.queued ? "Waiting for its turn" : !timed ? agentStateWord(node) : <>{label === "Took" ? "Worked for" : label} <AgentTime node={node} /></>;
  const end = node.state === "done" ? (planned ? "Plan ready" : story.answer ? "Answer ready" : "Done") : node.state === "failed" ? "Failed" : node.state === "stopped" ? "Stopped" : node.state === "interrupted" || node.state === "lost" ? "Did not finish" : undefined;
  const empty = !count && !node.runId ? "Its steps were not recorded." : !count && !loaded ? (stepsUnavailable ? "" : "Loading its steps…") : !count && !going ? "It took no steps." : "";
  return (
    <section ref={work} class="hs-work" aria-label="What it did">
      <button type="button" class="hs-work-head" aria-expanded={!shut} onClick={() => setShut(!shut)}>
        <span class="hs-mark" aria-hidden="true"><Icon name={shut ? "right" : "down"} size={12} /></span>
        <span class="num">{head}</span>
        {shut && count > 0 && <span class="muted">· {count} {count === 1 ? "step" : "steps"}</span>}
      </button>
      {!shut && (
        <>
          {!loaded && stepsUnavailable && <div class="hs-none"><span role="status">Couldn’t read this helper’s steps.</span> <Button size="sm" kind="ghost" onClick={onRetrySteps}>Retry steps</Button></div>}
          {empty && <div class="hs-none">{empty}</div>}
          <ol class="hs-beats" key={node.id}>
            {first > 0 && <li class="hs-beat" data-kind="fold"><span class="hs-mark" aria-hidden="true" /><LinkButton onClick={() => setEarlier(true)}>Show {first} earlier</LinkButton></li>}
            {story.beats.slice(first).map((b, i) => <BeatRow key={b.key} beat={b} i={i} c={c} runId={node.runId} masked={masked} openStep={openStep} lit={lit} onOpenStep={onOpenStep} onRest={onRest} />)}
            {end && !empty && loaded && (
              <li class="hs-beat" data-kind="end" data-state={node.state} style={{ "--i": String(Math.min(story.beats.length - first, 10)) }}>
                <span class="hs-mark" aria-hidden="true"><Icon name={node.state === "done" ? "check" : node.state === "failed" ? "warn" : "stop"} size={12} /></span><span class="hs-line">{end}</span>
              </li>
            )}
          </ol>
        </>
      )}
    </section>
  );
}

export interface HelperStoryProps {
  c: Controller; s: UiState; node: AgentNode; above: AgentNode[];
  /** Every helper of the run in the list's order, for the arrows. */
  order: readonly AgentNode[];
  conversationId: string | undefined;
  onOpen: (id: string) => void; onBack: () => void; stepsUnavailable: boolean; onRetrySteps: () => void;
  children?: ComponentChildren;
}

export function HelperStory({ c, s, node: given, above, order, conversationId, onOpen, onBack, stepsUnavailable, onRetrySteps, children }: HelperStoryProps) {
  const masked = useContext(NumbersMasked);
  const own = given.runId ? s.runs[given.runId] : undefined;
  const node = masked ? agentMasked(given, own, s.runs) : given;
  const going = agentGoing(node);
  const story = useMemo(() => (own ? storyOf(own) : { beats: [], answer: "" }), [own]);
  // A child of a parallel step whose own run is gone still has the line it reported.
  const answer = story.answer || (going || node.state === "failed" ? "" : given.preview ?? "");
  const plan = useMemo(() => (node.state === "done" ? planIn(answer, given.role) : undefined), [answer, given.role, node.state]);
  const shown = plan ? plan.rest : answer;
  const figures = useFigures(c, own, given.task, shown, !going);
  const count = traceCount(figures);
  const line = traceLine(count);
  const [openStep, setOpenStep] = useState<string>();
  const [proof, setProof] = useState<Proof>();
  const [lit, setLit] = useState<ReadonlySet<string>>(new Set());
  const [longTask, setLongTask] = useState(false);
  const box = useRef<HTMLElement>(null);
  const goingRun = going ? node.runId : undefined;
  const reply = useRef<HTMLDivElement>(null);
  const id = node.id;
  useEffect(() => { setOpenStep(undefined); setProof(undefined); setLit(new Set()); setLongTask(false); }, [id]);
  const press = useCallback((f: Figure, el: HTMLElement) => { const r = el.getBoundingClientRect(); setProof({ figure: f, el, x: r.left, y: r.bottom + 6 }); }, []);
  // While its card is open the figure and what it was read in stay lit, wherever the pointer goes.
  useEffect(() => { const el = proof?.el; if (!el) return; el.dataset.lit = ""; return () => { delete el.dataset.lit; }; }, [proof]);
  const rest = useCallback((f: Figure | undefined) => setLit(new Set(stepsOf(f))), []);
  const shownLit = useMemo(() => (proof ? new Set(stepsOf(proof.figure)) : lit), [proof, lit]);
  // The answer is drawn again only when its figures change, never while the pointer moves over them.
  const mark = useMemo<MarkWords | undefined>(() => {
    if (!figures.size) return undefined;
    const fig = (f: Figure, key: number | string, text: string) => (
      <button key={key} type="button" class="hs-fig" data-v={f.verdict} data-from={stepsOf(f).join(" ")} aria-haspopup="dialog"
        title={f.verdict === "absent" ? "Not in what it read" : f.verdict === "own" ? "It chose this itself" : `Read in ${masked ? shownMasked(f.hits[0]?.read.name ?? "") : f.hits[0]?.read.name ?? ""}`}
        onClick={(e) => press(f, e.currentTarget as HTMLElement)} onPointerEnter={() => rest(f)} onPointerLeave={() => rest(undefined)} onFocus={() => rest(f)} onBlur={() => rest(undefined)}>{text}</button>
    );
    return (text, kind) => {
      if (kind === "code") { const f = figures.get(text.trim()); return f ? fig(f, "c", text) : undefined; }
      const cut = cutAtFigures(text, figures);
      return cut.length === 1 && typeof cut[0] === "string" ? undefined : cut.map((x, i) => (typeof x === "string" ? x : fig(x, i, x.text)));
    };
  }, [figures, masked, press, rest]);
  // Resting on something it looked at marks the figures that came from it: the same thread from its other end.
  const restSource = useCallback((ids: ReadonlySet<string> | undefined) => {
    for (const el of reply.current?.querySelectorAll<HTMLElement>(".hs-fig") ?? []) {
      const from = (el.dataset.from ?? "").split(" ");
      if (ids && from.some((x) => ids.has(x))) el.dataset.lit = ""; else delete el.dataset.lit;
    }
  }, []);
  const openSource = (step: string) => {
    setProof(undefined);
    setOpenStep(step);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-step-id="${CSS.escape(step)}"]`)?.scrollIntoView?.({ block: "nearest" }));
  };
  const ask = proof && s.conv ? () => { const text = proof.figure.text; setProof(undefined); c.set({ prefill: { text: `Where does ${text} in ${node.name}’s report come from?`, n: (c.state.prefill?.n ?? 0) + 1 } }); } : undefined;
  // Each press opens the next one that was not read.
  const nextUnread = useRef(0);
  const showUnread = () => {
    const all = [...(reply.current?.querySelectorAll<HTMLElement>('.hs-fig[data-v="absent"]') ?? [])];
    const el = all[nextUnread.current++ % Math.max(1, all.length)];
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus();
    el?.click();
  };
  // Stop, "+3 more", Show earlier, Set aside, Show them and the steps' own button each take themselves away: the keyboard goes to
  // what came in their place, else to the way back.
  useKeepFocus(box, ({ gone, row }) => {
    const story = box.current;
    if (!story) return null; // the list is back: AgentsPanel puts the keyboard on the row
    const find = (sel: string) => story.querySelector<HTMLElement>(sel);
    if (row && gone.matches(".hs-src-more")) return row.querySelectorAll<HTMLElement>(".hs-src")[SOURCES];
    if (gone.closest('[data-kind="fold"]')) return firstControl([find(".hs-beats")]);
    if (gone.closest(".hs-plan-aside, .hs-plan")) return find(".hs-plan-aside button") ?? find(".hs-plan-foot button:not(:disabled)") ?? find(".ag-agent-back button");
    return find(".hs-who button") ?? find(".ag-agent-back button");
  }, { rows: ".hs-beat" });
  const viewHere = useCallback((_run: string, piece: string) => onOpen(piece), [onOpen]);
  const tech: [string, string][] = [...(node.tokens ? [["Tokens", kTokens(node.tokens)] as [string, string]] : []), ...(node.model ? [["Model", node.model] as [string, string]] : [])];
  const quiet = node.state === "done" || node.state === "running";
  return (
    <AgentViewContext.Provider value={viewHere}>
      <section ref={box} class="ag-agent-detail hs" aria-label={`Helper: ${node.name}`} data-state={node.state} data-going={going ? "" : undefined}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onBack(); } }}>
        <StoryNav above={above} node={node} order={order} onOpen={onOpen} onBack={onBack} />
        <header class="hs-who">
          <AgentFace s={s} role={node.role} botId={node.botId} id={node.id} kind={node.kind} state={node.state} queued={node.queued} size="md" />
          <h3 class="hs-name" style={{ margin: 0 }}>{node.name}</h3>
          {!quiet && <Pill kind={node.state === "waiting" && !node.queued ? "agent" : node.state === "failed" || node.state === "lost" || node.state === "interrupted" ? "danger" : "neutral"}>{agentStateWord(node)}</Pill>}
          <span class="hs-gap" />
          {goingRun && <Button size="sm" icon="stop" onClick={() => void c.requestStop(goingRun)}>Stop</Button>}
          <StoryMore c={c} node={node} answer={masked ? shownMasked(answer) : answer} />
        </header>
        <div class="hs-task" data-long={node.task.length > TASK_LONG && !longTask ? "" : undefined}>{plainLine(node.task) ? node.task : ""}</div>
        {node.task.length > TASK_LONG && <div class="hs-task-more"><LinkButton expanded={longTask} onClick={() => setLongTask(!longTask)}>{longTask ? "Show less" : "Show all of the task"}</LinkButton></div>}
        {node.state === "lost" && <div class="ag-agent-note">{LOST}</div>}
        {node.state === "failed" && node.preview && <div class="ag-agent-note" data-tone="danger">{node.preview}</div>}
        <Work node={node} story={story} c={c} masked={masked} openStep={openStep} lit={shownLit} onOpenStep={setOpenStep} onRest={restSource} loaded={!!own} stepsUnavailable={stepsUnavailable} onRetrySteps={onRetrySteps} planned={!!plan} />
        {shown && <div ref={reply} class="msg-agent ag-agent-reply hs-answer"><Markdown key={id} text={masked ? shownMasked(shown) : shown} mark={mark} caret={going} /></div>}
        {line && (
          <div class="hs-check" data-absent={count.absent ? "" : undefined} role="status">
            <Icon name={count.absent ? "info" : "check"} size={12} />
            <span>{line}</span>
            {count.absent > 0 && <LinkButton onClick={showUnread}>{count.absent === count.figures ? (count.absent === 1 ? "Show it" : "Show them") : count.absent === 1 ? "Show the other" : `Show the other ${count.absent}`}</LinkButton>}
          </div>
        )}
        {plan && <HelperPlan key={id} c={c} s={s} plan={plan} node={given} who={given.name} masked={masked} conversationId={conversationId} />}
        {children}
        {tech.length > 0 && (
          <details class="ag-fold ag-agent-tech">
            <summary>Technical details</summary>
            <dl class="ag-agent-facts">{tech.map(([k, v]) => <div key={k}><dt>{k}</dt><dd class="num">{v}</dd></div>)}</dl>
          </details>
        )}
        {proof && <ProofCard proof={proof} masked={masked} who={node.name} steps={own?.steps ?? []} onOpen={openSource} onAsk={ask} onClose={() => setProof(undefined)} />}
      </section>
    </AgentViewContext.Provider>
  );
}

