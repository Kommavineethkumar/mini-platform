// Freeing up space: a review where the person ticks what to clear, then what Mini is doing, then what it really gave back. Nothing is
// cleared before the button that says so is pressed here.
import { Button, Checkbox, ErrorNote, Icon, ProgressLine, RollingTally, Spinner, markActed } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { bytes } from "../core/format";
import type { MetricsDisk } from "../core/types";
import { type FreeUpDeps, type Outcome, type Step, STEPS, freeUp } from "./freeUp";
import { type Choice, choicesOf, inUse, stillOpenWords } from "./model";
import { CLEARING, CLEARING_ALL, KEPT } from "./words";

const keyOf = (c: Choice) => c.kind ?? "all";

export interface ReviewProps {
  disk: MetricsDisk;
  measure: FreeUpDeps["measure"];
  clear: FreeUpDeps["clear"];
  /** Back to the map, with nothing cleared or after it is done. */
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  onDone: (o: Outcome) => void;
  /** True when the failure was that Mini's resource use is not allowed: the page says so itself. */
  refused: (e: unknown) => boolean;
}

export function Review({ disk, measure, clear, onClose, onBusy, onDone, refused }: ReviewProps) {
  // What can be cleared stays as it was when the step opened, so nothing moves or changes under a tick.
  const [asked] = useState(disk);
  const choices = choicesOf(asked), stays = inUse(asked);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [step, setStep] = useState<Step | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState<Outcome | null>(null);
  const head = useRef<HTMLHeadingElement>(null), here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const stage = done ? "done" : step ? "work" : "ask";
  useLayoutEffect(() => { head.current?.focus(); }, [stage]);

  const ticked = choices.filter((c) => !off.has(keyOf(c)));
  const sum = ticked.reduce((s, c) => s + c.bytes, 0);
  const go = async () => {
    setFailed(null); onBusy(true);
    try {
      const o = await freeUp(asked, choices.some((c) => c.kind === null) ? null : ticked.map((c) => c.kind ?? ""), { measure, clear, onStep: (s) => { if (here.current) setStep(s); } });
      markActed(); // however long it took, this is the answer to that press
      onDone(o);
      if (here.current) setDone(o);
    } catch (e) {
      if (here.current && !refused(e)) setFailed((e as Error)?.message || "That did not work. Try again.");
    } finally {
      onBusy(false);
      if (here.current) setStep(null);
    }
  };

  if (done) return <Done o={done} head={head} onClose={onClose} />;
  if (step) {
    const now = STEPS.findIndex((s) => s.id === step);
    return (
      <section class="card sp-review" aria-label="Freeing up space" aria-busy="true">
        <h2 ref={head} tabIndex={-1}>Freeing up space</h2>
        <ProgressLine label="Freeing up space" color="var(--ok)" />
        <ol class="sp-steps">
          {STEPS.map((s, i) => (
            <li key={s.id} class="sp-step" data-state={i < now ? "done" : i === now ? "now" : "next"}>
              <span class="sp-step-i" aria-hidden="true">{i < now ? <Icon name="check" size={13} /> : i === now ? <Spinner size={12} color="var(--ok)" /> : null}</span>
              <span>{s.label}{i < now && <span class="sr-only">, done</span>}</span>
            </li>
          ))}
        </ol>
        <p class="sr-only" role="status">{STEPS[now]?.label}</p>
        <p class="muted note">This takes a few seconds. You can keep using Mini.</p>
      </section>
    );
  }
  return (
    <section class="card sp-review" aria-label="Free up space">
      <header>
        <h2 ref={head} tabIndex={-1}>Choose what to clear</h2>
        <p class="muted note">These are copies Mini can build again. Nothing you made is in them.</p>
      </header>
      {failed && <ErrorNote error={failed} />}
      <ul class="sp-choices">
        {choices.map((c) => {
          const w = c.kind === null ? CLEARING_ALL : CLEARING[c.kind];
          return (
            <li key={keyOf(c)} class="sp-choice">
              <Checkbox checked={!off.has(keyOf(c))} label={<span class="sp-choice-t"><b>{c.label}</b><span class="sp-choice-n num">{bytes(c.bytes)}</span></span>} sub={w && `${w.what} ${w.after}`}
                onChange={(on) => { const next = new Set(off); if (on) next.delete(keyOf(c)); else next.add(keyOf(c)); setOff(next); }} />
            </li>
          );
        })}
      </ul>
      <div class="sp-kept">
        <h3>What stays</h3>
        <ul>{KEPT.map((k) => <li key={k} class="sp-keep"><Icon name="lock" size={13} />{k}</li>)}</ul>
        {stays >= 1024 * 1024 && <p class="muted note">Another {bytes(stays)} of copies is in use right now, so it stays too.</p>}
      </div>
      <footer class="sp-foot">
        <p class="note" role="status">{ticked.length ? <>About <b class="num">{bytes(sum)}</b> will be cleared.</> : "Tick at least one to clear it."}</p>
        <div class="row-gap">
          <Button onClick={onClose}>Keep everything</Button>
          <Button kind="danger" disabled={!ticked.length} onClick={() => void go()}>{ticked.length ? `Clear ${bytes(sum)}` : "Clear"}</Button>
        </div>
      </footer>
    </section>
  );
}

function Done({ o, head, onClose }: { o: Outcome; head: { current: HTMLHeadingElement | null }; onClose: () => void }) {
  const open = stillOpenWords(o.skipped);
  const got = o.freed !== null && o.freed > 0;
  // The figure rolls up from nothing once: the one moment on this page that is worth a flourish.
  const [n, setN] = useState(0);
  useEffect(() => { markActed(); setN(o.freed ?? 0); }, []);
  const top = Math.max(o.before.totalBytes, o.after?.totalBytes ?? 0, 1);
  return (
    <section class="card sp-review sp-done" aria-label="What was freed">
      <span class="sp-done-i" data-none={got ? undefined : ""} aria-hidden="true"><Icon name={got || o.freed === null ? "check" : "info"} size={22} /></span>
      <h2 ref={head} tabIndex={-1} aria-label={got ? `${bytes(o.freed ?? 0)} freed` : undefined}>{got ? <><RollingTally value={bytes(n)} /> freed</> : o.freed === null ? "Cleared" : "Nothing was freed"}</h2>
      <p class="muted note">{got ? "Measured by counting before and after. Pages build their copies again as you visit them."
        : o.freed === null ? "Mini could not count everything again just now, so the new size is not known yet."
        : open ? "" : "The copies were already gone, or were built again at once."}{open ? ` ${open}` : ""}</p>
      {got && o.after && (
        <dl class="sp-ba">
          {([["Before", o.before.totalBytes], ["Now", o.after.totalBytes]] as const).map(([l, v]) => (
            <div key={l}><dt>{l}</dt><dd><span class="sp-ba-t" aria-hidden="true"><span style={{ width: `${(v / top) * 100}%` }} /></span><span class="num">{bytes(v)}</span></dd></div>
          ))}
        </dl>
      )}
      <Button kind="primary" onClick={onClose}>Back to the map</Button>
    </section>
  );
}
