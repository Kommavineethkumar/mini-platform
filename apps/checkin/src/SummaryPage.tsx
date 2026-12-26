// "Sum up this week": the button beside Recent check-ins in a shared project, and the page it opens: the week's check-ins as text
// that the person changes as they like, then copies or posts as a project update. See weekSummary.ts and postSummary.ts.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, LinkButton, Segmented, Select, TextArea } from "@mini/kit";
import { isAutomatic } from "./checkinBody";
import { healthLabel, type Context, type Health, type Update } from "./core";
import { dateWords } from "./days";
import { goalLines, type Goal } from "./goals";
import { postSummary } from "./postSummary";
import type { Client } from "./service";
import type { Highlights } from "./useHighlights";
import type { Way } from "./useOpenBlockers";
import { usePeople } from "./usePeople";
import { summaryHealth, summaryNotes, summaryOf, summaryText, summaryTitle, weeksBack } from "./weekSummary";
import { namedAs } from "./shownWorkModel";
import type { ShownWork } from "./useShownWork";
import { weekStart } from "./weeks";

const HEALTHS: Health[] = ["on_track", "at_risk", "off_track"];
/** What was written for a week, and the text it began from. */
interface Written { text: string; from: string }
interface Props {
  feed: Update[]; ctx: Context; client: Client; way: Way; good: Highlights; work: ShownWork; goals: readonly Goal[]; me: string | null;
  /** The week the list is filtered to, if it is. */
  picked: { start: number } | null;
  onPosted(update: Update, place: string): void;
  /** Opens the page to share (SharePage.tsx), which is made from the same check-ins. */
  onPage(): void;
}
/** What the person has written stays while the page is closed, until it is posted. */
interface Kept { written: Record<number, Written>; health: Record<number, Health>; /** Highlights and thanks were left out, or the goals. */ plain?: boolean; noGoals?: boolean }

export function SumUp(p: Props) {
  const [open, setOpen] = useState(false), [kept, setKept] = useState<Kept>({ written: {}, health: {} });
  const now = Date.now(), said = p.feed.filter(u => !isAutomatic(u));
  const has = (back: number) => said.some(u => u.createdAt >= weekStart(now, -back) && u.createdAt < weekStart(now, 1 - back));
  const own = p.picked ? weeksBack(p.picked.start, now) : 0;
  const backs = [...new Set([...(p.picked ? [own] : []), 0, 1])].filter(has).sort((a, b) => a - b), first = p.picked && has(own) ? own : backs[0];
  if (first === undefined && !open) return null;
  return <>
    <Button size="sm" haspopup="dialog" title="The week’s check-ins as text, to change, copy or post" onClick={() => setOpen(true)}>{`Sum up ${weekWords(first ?? 0, now, true)}`}</Button>
    {open && <Page {...p} backs={backs.length ? backs : [0]} first={first ?? 0} kept={kept} setKept={setKept} onClose={() => setOpen(false)} />}
  </>;
}
const weekWords = (back: number, now: number, inside = false): string => {
  const words = back === 0 ? "This week" : back === 1 ? "Last week" : `Week of ${dateWords(weekStart(now, -back), now)}`;
  return inside ? (back > 1 ? `the week${words.slice(4)}` : words.toLowerCase()) : words;
};

function Page({ feed, ctx, client, way, good, work, goals, me, onPosted, onPage, backs, first, kept, setKept, onClose }: Props & { backs: number[]; first: number; kept: Kept; setKept(change: (k: Kept) => Kept): void; onClose(): void }) {
  // The page stays on the weeks it was opened with, past midnight on Sunday too.
  const [now] = useState(() => Date.now()), [back, setBack] = useState(first);
  const people = usePeople(ctx, client, feed);
  const shown = useMemo(() => feed.flatMap(u => work.of(u).flatMap(s => s.line ? [{ said: u.createdAt, line: s.line, name: namedAs(s.thing, ctx, true) }] : [])), [feed, work.entries, ctx]);
  const sum = useMemo(() => summaryOf({ shown, feed, back, now, me: me ?? "", people, entries: way.ready ? way.entries : [], nameOf: way.nameOf, ...(kept.plain ? {} : { good: good.moments }), ...(kept.noGoals ? {} : { goals }) }), [shown, feed, back, now, me, people, way.ready, way.entries, kept.plain, good.moments, kept.noGoals, goals]);
  const made = useMemo(() => summaryText(sum), [sum]), written = kept.written[sum.start], text = written?.text ?? made;
  const health = kept.health[sum.start] ?? summaryHealth(feed, sum);
  const [said, setSaid] = useState(""), [problem, setProblem] = useState<string | null>(null), [posting, setPosting] = useState(false), [undo, setUndo] = useState<Written | null>(null);
  const busy = useRef(false), tried = useRef<{ key: string; since: number } | null>(null);
  const put = (w: Written | undefined) => setKept(k => { const all = { ...k.written }; if (w) all[sum.start] = w; else delete all[sum.start]; return { ...k, written: all }; });
  const calm = () => { setSaid(""); setProblem(null); };
  const canPost = way.canWrite || (!way.ready && !!me && !!people?.some(p => p.id === me)), empty = !text.trim();
  const copy = async () => {
    calm();
    try { await navigator.clipboard.writeText(text); setSaid("Copied."); }
    catch { setProblem("Could not copy the summary. Select the text and copy it yourself."); }
  };
  const post = async () => {
    if (busy.current || empty) return;
    busy.current = true;
    calm(); setPosting(true);
    const what = { title: summaryTitle(sum), body: text, health }, key = JSON.stringify(what);
    const again = tried.current?.key === key ? tried.current.since : null;
    const out = await postSummary(client, ctx, me, what, again ?? Date.now(), again !== null).finally(() => { busy.current = false; setPosting(false); });
    if ("why" in out) { tried.current = out.unsure ? { key, since: again ?? Date.now() } : null; setProblem(out.why); return; }
    put(undefined);
    onClose();
    onPosted(out.update, way.place);
  };
  const someGoals = goalLines(goals, sum.start, sum.end, true).length > 0, some = good.moments.some(m => m.said >= sum.start && m.said < sum.end);
  const notes = summaryNotes(sum, way.ready, people !== undefined);
  return <Dialog title="Sum up the check-ins" sub={sum.week} width={640} onClose={() => { if (!busy.current) onClose(); }} footer={<>
    <span class="muted lab-small roundup-said" role="status">{said}</span>
    <Button kind={canPost ? undefined : "primary"} disabled={empty} onClick={() => void copy()}>Copy</Button>
    {canPost && <Button kind="primary" disabled={empty} busy={posting} onClick={() => void post()}>Post as a project update</Button>}
  </>}>
    <div class="sum">
      {backs.length > 1 && <Segmented label="Week" value={String(back)} onChange={v => { calm(); setUndo(null); setBack(Number(v)); }} items={backs.map(b => ({ value: String(b), label: weekWords(b, now) }))} />}
      <TextArea label="Summary" value={text} rows={14} resizable disabled={posting} onInput={v => { calm(); setUndo(null); put({ text: v, from: written?.from ?? made }); }}
        hint={`Put together from ${sum.used} ${sum.used === 1 ? "check-in" : "check-ins"}, in their own words. Change it as you like.`} />
      {someGoals && <Checkbox checked={!kept.noGoals} label="With how the goals moved" onChange={on => { calm(); setUndo(null); setKept(k => ({ ...k, noGoals: !on })); }} />}
      {some && <Checkbox checked={!kept.plain} label="With highlights and thanks" onChange={on => { calm(); setUndo(null); setKept(k => ({ ...k, plain: !on })); }} />}
      {written && written.from !== made && <p>The check-ins changed since you began to write. <LinkButton onClick={() => { calm(); setUndo(written); put(undefined); }}>Put it together again</LinkButton></p>}
      {undo && !written && <p><span role="status">Put together again.</span> <LinkButton onClick={() => { put({ ...undo, from: made }); setUndo(null); }}>Undo</LinkButton></p>}
      {notes.map(n => <p key={n} class="muted lab-small">{n}</p>)}
      <p class="muted lab-small">For somebody outside the project, <LinkButton onClick={() => { onClose(); onPage(); }}>make a page to share</LinkButton></p>
      {canPost ? <div class="sum-post">
        <Select<Health> label="How is it going?" value={health} disabled={posting} onChange={v => setKept(k => ({ ...k, health: { ...k.health, [sum.start]: v } }))} options={HEALTHS.map(value => ({ value, label: healthLabel(value) }))} />
        <p class="muted lab-small">When you post it, everyone in <bdi>{way.place}</bdi> can read it among the check-ins, with your name.</p>
      </div> : <p class="muted lab-small">Your access to this project is view only, so you can copy this but not post it.</p>}
      <ErrorNote error={problem} />
    </div>
  </Dialog>;
}
