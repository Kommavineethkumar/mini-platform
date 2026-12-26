// Your week in review (Labs, `labsWeekreview`): one sentence about the week that ends, a few short groups, and one press that
// writes them up in Notes. App.tsx mounts it while the lab is on and the dashboard is the person's own. What it says is in
// core/weekreview.ts, what it reads and the note it makes in weekReviewState.ts.
//
// One big card at a time: while this one is open, The week ahead and Wrap up the day wait behind one button each. Asking for one
// of them folds this to a button in its place. Once the week is written up or hidden, or there is nothing to say, it holds nothing back.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Icon, IconButton, Spinner } from "@mini/kit";
import { buildReview, inSight, reviewText, reviewWeek, weekWords, type GroupId, type ReviewGroup, type ReviewInput, type ReviewLine } from "../core/weekreview";
import type { OpenTarget } from "../core/types";
import type { WrapSource } from "../core/wrapup";
import type { Store } from "../store";
import { WeekReview } from "../weekReviewState";
import { audience, redact } from "./Redacted";
import { toBar, weekReview } from "./ctx";

const full = (privacy: string | undefined) => redact({ kind: "list", items: [] }, privacy).level === "full";
/** Each app's part passes the same check as that app's own widget, as in The week ahead. */
const veiled = (i: ReviewInput): ReviewInput => {
  const veil = (s: WrapSource): WrapSource => (s.installed && !full(s.privacy) ? { ...s, hidden: true } : s);
  return { ...i, board: veil(i.board), notes: veil(i.notes), focus: veil(i.focus), capital: veil(i.capital), meetings: veil(i.meetings) };
};
type Go = (t: OpenTarget) => void;

export function WeekReviewCard({ store, waits }: { store: Store; waits: boolean }) {
  const state = useMemo(() => new WeekReview(store), [store]);
  useEffect(() => () => state.dispose(), [state]);
  const [anyway, setAnyway] = useState(false); // opened by hand while the setup checklist shows
  const [aside, setAside] = useState(false); // another card was asked for instead
  const [again, setAgain] = useState(false); // shown again after it was written up
  const [whole, setWhole] = useState<ReadonlySet<GroupId>>(() => new Set());
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value, scope = store.boardScope(), away = store.hiddenSince.value !== null, working = state.working.value;
  const apps = store.decls.value.length;
  useEffect(() => { state.turn(); }, [state, now]);
  useEffect(() => { if (!away) void state.hours(); }, [state, away, apps]);
  const week = reviewWeek(now, working), first = week?.first ?? "", kept = state.kept.value;
  const here = !!week && kept?.week === first && !kept.hidden && !store.editing.value && full("private");
  const folded = here && !!kept.note && !again, open = here && !folded && !aside && (!waits || anyway);
  useEffect(() => { state.stale(); }, [apps, state]);
  useEffect(() => { if (open && !away && week) void state.read(week); }, [open, away, scope, first, apps, state]);
  useEffect(() => {
    if (!open || !week) return;
    const back = () => void state.read(week);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [open, first, state]);
  const input = state.input.value;
  const r = useMemo(() => (input && open && week ? buildReview(veiled(input), week) : null), [input, open, first, week?.until, audience.value]);
  const empty = !!r && !r.groups.length, big = open && !empty;
  useLayoutEffect(() => {
    weekReview.value = week ? { hidden: !!kept?.hidden, open: big, show: () => { setAside(false); state.hide(false); }, aside: () => setAside(true) } : null;
  }, [first, kept?.hidden, big, state]);
  useEffect(() => () => { weekReview.value = null; }, []);
  // The button that made the note goes when the card folds: the keyboard stays at the one that opens it.
  const box = useRef<HTMLDivElement>(null), pressed = useRef(false);
  useEffect(() => { if (pressed.current && !state.writing.value) { pressed.current = false; box.current?.querySelector<HTMLElement>("button")?.focus(); } }, [folded, state.writing.value]);
  if (!here || !week || !kept) return null;
  const write = () => { if (r) { pressed.current = true; setAgain(false); void state.write(reviewText(r, { off, whole, markdown: true })); } };
  if (folded) return (
    <div ref={box} class="setup-wrap wu-folded" data-testid="weekreview-done"><Icon name="check" size={13} /><span>Your week is written up in Notes.</span>
      <span class="wu-again"><Button size="sm" kind="ghost" busy={state.writing.value} onClick={() => void state.reopen()}>Open the note</Button><Button size="sm" kind="ghost" label="Show Your week in review again" onClick={() => { setAside(false); setAgain(true); }}>Show again</Button></span></div>
  );
  if (!open) return <div class="setup-wrap"><Button size="sm" kind="ghost" onClick={() => { setAside(false); setAnyway(true); }}>Show Your week in review</Button></div>;
  const off = new Set(kept.off);
  if (empty) return <p class="setup-wrap wu-none" data-testid="weekreview-none">{r.bare ? "Your week in review shows here once you have Board, Notes, Schedule, Focus or Capital." : ["Your week in review: nothing is recorded for this week yet.", ...r.missing].join(" ")}</p>;
  // What is opened from here may change what stands here, so it is read again on the way back.
  const go: Go = (t) => { state.stale(); store.open(t); };
  const hide = () => { state.hide(true); store.say("Hidden until next week.", "check", undefined, () => state.hide(false)); toBar(); };
  const words = r ? weekWords(r, off) : "", some = !!r?.groups.some((g) => inSight(g, whole.has(g.id)).lines.some((l) => !off.has(l.id)));
  const copy = async () => {
    if (!r) return;
    try { await navigator.clipboard.writeText(reviewText(r, { off, whole, markdown: false })); store.say("Copied your week."); }
    catch { store.say("Copy was blocked, so nothing was copied.", "warn"); }
  };
  return (
    <div ref={box}>
      <section class="wk-card" aria-labelledby="rv-title" data-testid="weekreview" data-mini-region="weekreview" data-mini-region-label="Your week in review">
        <div class="wu-head">
          <div class="wu-names"><h2 class="wu-title" id="rv-title">Your week in review</h2>{r && <span class="wu-date">{r.when}</span>}</div>
          {state.busy.value && input && <span class="wu-busy" role="status"><Spinner size={10} /><span class="sr">Checking again</span></span>}
          <IconButton icon="x" label="Hide until next week" onClick={hide} />
        </div>
        {!r ? <p class="wu-none" role="status">Reading your week…</p> : (
          <>
            {words && <p class="wk-says">{`You ${words}.`}</p>}
            <div class="rv-parts">
              {r.groups.map((g) => <Group key={g.id} g={g} off={off} whole={whole.has(g.id)} go={go} onLeave={(id, out) => state.leave(id, out)} onWhole={() => setWhole((w) => new Set([...w, g.id]))} />)}
            </div>
            {r.missing.map((n) => <p key={n} class="wu-none">{n}</p>)}
            <div class="wk-foot">
              {kept.note ? <Button kind="primary" busy={state.writing.value} onClick={() => void state.reopen()}>Open the note</Button>
                : state.canWrite.value && <Button kind="primary" disabled={!some} busy={state.writing.value} onClick={write}>Write it up in Notes</Button>}
              <Button kind="ghost" icon="copy" label="Copy your week" disabled={!some} onClick={() => void copy()}>Copy</Button>
              <span class="wu-hint">{[kept.note ? "The note stays as you left it." : !some ? "Tick at least one line." : state.canWrite.value ? "Makes a note of the ticked lines you see. Only you can read it." : "", r.basis].filter(Boolean).join(" ")}</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Group({ g, off, whole, go, onLeave, onWhole }: { g: ReviewGroup; off: ReadonlySet<string>; whole: boolean; go: Go; onLeave: (id: string, out: boolean) => void; onWhole: () => void }) {
  const { lines, more } = inSight(g, whole), id = `rv-h-${g.id}`;
  return (
    <div class="wu-part">
      <h3 class="wu-h" id={id}>{g.title}</h3>
      <ul class="rv-lines" aria-labelledby={id}>
        {lines.map((l) => <Line key={l.id} l={l} out={off.has(l.id)} go={go} onLeave={onLeave} />)}
      </ul>
      {more > 0 && <Button size="sm" kind="ghost" label={`Show ${more} more under ${g.title}`} onClick={onWhole}>{`${more} more`}</Button>}
    </div>
  );
}

function Line({ l, out, go, onLeave }: { l: ReviewLine; out: boolean; go: Go; onLeave: (id: string, out: boolean) => void }) {
  return (
    <li class="rv-line" data-out={out ? "" : undefined}>
      <Checkbox checked={!out} onChange={(v) => onLeave(l.id, !v)} label={<span class="sr">{`Keep in the write-up: ${l.text}`}</span>} />
      <button type="button" class="wu-line wu-fin" title={`Open: ${l.text}`} onClick={() => go(l.open)}>
        <span class="wu-two"><span class="wu-line-t" dir="auto">{l.text}</span>{l.note && <span class="wu-when" dir="auto">{l.note}</span>}</span>
      </button>
    </li>
  );
}
