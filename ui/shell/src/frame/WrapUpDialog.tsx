// Wrap up a project that is finished (docs/design/project-starters.md): how much was done, what is still open and where it goes on, a
// few words on how it went, and its shape for the next one. For those who look after the project. Nothing changes until the button;
// the notice takes it back, and a finished project can be opened again here.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Select, Skeleton, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { dayFromKey } from "../state/starterSets";
import { canKeepSet, openShape, placeName } from "../state/starters";
import { toast } from "../state/store";
import { WORDS_MAX, cleanWords, countWords, doneWords, firstWords, missedWords } from "../state/wrapUp";
import { openAgain, readWrap, undoWrap, wrapUp, type Wrap } from "../state/wrapUpDo";
import { closeWrap, wrapSheet } from "../state/wrapUpStore";
import "./wrapUp.css";

export function WrapUpDialog() {
  const scope = wrapSheet.value;
  return scope ? <Finish key={scope.key} scope={scope} /> : null;
}

const day = (key: string): string => dayFromKey(key)?.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) ?? key;
const tasks = (n: number): string => (n === 1 ? "1 task" : `${n} tasks`);
/** So many are named while they stay; the rest is a number. */
const NAMED = 4;

function Finish({ scope }: { scope: CollabScope }) {
  const place = placeName(scope), keep = canKeepSet.value;
  const [read, setRead] = useState<Wrap | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [toPath, setTo] = useState(""), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [words, setWords] = useState<string | null>(null), [shape, setShape] = useState(false);
  const [busy, setBusy] = useState(false), [done, setDone] = useState(0), [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readWrap(scope, day).then((r) => { if (live.current) setRead(r); }, () => { if (live.current) setFailed(true); });
  }, [turn]);

  const closed = read?.facts.closed === true, loose = read?.loose ?? [], to = read?.places.find((p) => p.path === toPath), going = to ? loose.filter((t) => !off.has(t.id)) : [];
  const typed = words ?? (read && !closed ? firstWords(read.facts, Date.now()) : ""), said = cleanWords(typed), does = !closed || !!said || !!going.length;
  const tick = (ids: readonly string[], on: boolean) => { const next = new Set(off); for (const id of ids) if (on) next.delete(id); else next.add(id); setOff(next); setError(undefined); };

  /** Some of it did not go: say so, and offer the rest as it is now. The button waits for that, so nothing is posted twice. */
  const short = async (why: string, left: string) => {
    const now = await readWrap(scope, day).catch(() => null);
    if (!live.current) return;
    if (now) setRead(now);
    setError(why); setWords(left); setBusy(false);
  };
  const go = async () => {
    if (busy || !read || !does) return;
    setBusy(true); setDone(0); setError(undefined);
    try {
      const r = await wrapUp(scope, read.facts, said, to && going.length ? { to, tasks: going } : null, (n) => { if (live.current) setDone(n); });
      const missed = missedWords(r), next = shape && keep && !missed;
      toast(doneWords(place, r, r.was !== null), { action: "Undo", undo: true, onAction: () => { void undoWrap(scope, r); }, ...(missed ? { ttl: 10_000 } : {}) });
      if (!live.current) { if (missed) toast(missed, { icon: "warn", ttl: 10_000 }); return; }
      if (!missed) { closeWrap(); if (next) openShape(scope); return; }
      await short(missed, r.unsaid ? typed : "");
    } catch (e) {
      const why = (e as Error).message;
      if (live.current) await short(why, typed); else toast(why, { icon: "warn" });
    }
  };
  const again = async () => { setBusy(true); const ok = await openAgain(scope); if (!live.current) return; if (ok) closeWrap(); else setBusy(false); };

  return (
    <Dialog class="wrap-up" title={closed ? `${place} is finished` : `Wrap up ${place}`} sub={closed ? "It is marked completed in Portal. Everything in it can still be read." : "Say how it went, and see that nothing open is forgotten. Everything in it stays where it is."} width={520} onClose={closeWrap} footer={<>
      <Button onClick={closeWrap} disabled={busy}>{closed && !does ? "Close" : "Cancel"}</Button>
      {closed && <Button onClick={() => void again()} disabled={busy}>Open it again</Button>}
      {read && does && <Button kind="primary" onClick={() => void go()} disabled={busy}>
        {busy && going.length ? `Moving ${Math.min(done + 1, going.length)} of ${going.length}…` : busy ? "Wrapping up…" : !closed ? "Mark it completed" : going.length ? `Move ${tasks(going.length)}` : "Post how it went"}
      </Button>}
    </>}>
      {failed && !read ? (
        <Empty icon="warn" title="Mini could not read this project" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <div class="wrap-part" role="status" aria-label={`Reading how ${place} stands`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : <>
        <p class="wrap-count">{countWords(read.facts)}</p>
        {!!loose.length && <div class="wrap-part">
          {!!read.places.length && <Select label="Where does what is still open go on?" value={to?.path ?? ""} disabled={busy} onChange={(v) => { setTo(v); setError(undefined); }}
            hint={to ? "Each task keeps its words, its day and its person. The one here says where it went." : undefined}
            options={[{ value: "", label: "Nowhere: it stays here" }, ...read.places.map((p) => ({ value: p.path, label: p.word === "workspace" ? `${p.name} (the workspace)` : p.name }))]} />}
          {to ? (
            <fieldset class="wrap-part" disabled={busy}>
              <legend class="lbl">What goes to {to.name}</legend>
              {loose.length > 2 && <div class="wrap-all"><span>{going.length} of {loose.length} chosen</span>
                <Button size="sm" kind="ghost" disabled={busy} onClick={() => tick(loose.map((t) => t.id), going.length < loose.length)}>{going.length < loose.length ? "Choose all" : "Choose none"}</Button></div>}
              {loose.map((t) => <Checkbox key={t.id} checked={!off.has(t.id)} onChange={(v) => tick([t.id], v)} label={t.title} sub={t.sub} disabled={busy} />)}
            </fieldset>
          ) : (
            <ul class="wrap-open" aria-label="Still open">
              {loose.slice(0, loose.length > NAMED + 1 ? NAMED : NAMED + 1).map((t) => <li key={t.id}>{t.title}<small>{t.sub}</small></li>)}
              {loose.length > NAMED + 1 && <li class="wrap-more">{loose.length - NAMED} more on the board</li>}
            </ul>
          )}
        </div>}
        <TextArea label="How did it go?" rows={4} value={typed} maxLength={WORDS_MAX} disabled={busy} onInput={setWords} placeholder="What came out of it, what you would do again, and a word of thanks" hint="Everyone in this project reads it on Home. Leave it empty to say nothing." />
        {keep && !closed && <Checkbox checked={shape} onChange={setShape} label="Save its shape as a set for the next project" sub="You choose what is kept in the next step." disabled={busy} />}
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
