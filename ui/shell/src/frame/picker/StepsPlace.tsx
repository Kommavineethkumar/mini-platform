// A command of several steps while they are done (stepsRun.ts): which one is going, which waits for the person's yes, and at the
// end what was done, with the way back and the way on. Closed meanwhile, the run goes on and one notice says how it ended.
import { AppIcon, Button, Icon, Pill, Spinner } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../../api/client";
import { protection, showsLock } from "../../state/lock";
import { reviewRequestId } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { composing, keyIs } from "./keys";
import { Crumb, Foot, type Place, type PlaceHost } from "./Place";
import { marksOf, underName, type StepMark } from "./steps";
import "./steps.css";

const MARK: Record<Exclude<StepMark, null>, { icon: string; word: string; pill?: "neutral" | "warn" }> = {
  ok: { icon: "check", word: "Done" }, going: { icon: "clock", word: "Now", pill: "neutral" }, waits: { icon: "hand", word: "Waits for your OK", pill: "warn" },
  bad: { icon: "warn", word: "Not done" }, asks: { icon: "hand", word: "Needs your OK" }, out: { icon: "minus", word: "Not started" },
};

export function StepsPlace({ place, top, host, pop }: { place: Extract<Place, { kind: "steps" }>; top: boolean; host: PlaceHost; pop: () => void }) {
  const { run, labels } = place, v = run.view.value, count = labels.length;
  const box = useRef<HTMLElement>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => { run.watch(true); return () => run.watch(false); }, [run]);
  const ended = v.state === "done" || v.state === "stopped", gone = v.undo?.state === "gone";
  const shows = run.job.steps.some((s) => s.do !== "run");
  // What it opened is what the person asked to see: the launcher makes way for it.
  useEffect(() => { if (v.state === "done" && shows) { host.close(); focusFrontView(); } }, [v.state]);
  useEffect(() => { if (v.state !== "stopped") setSure(false); }, [v.state]);
  // The keyboard goes to what can be done next.
  useLayoutEffect(() => { if (top) (box.current?.querySelector<HTMLElement>(".stp-main") ?? box.current)?.focus({ preventScroll: true }); }, [top, v.state, sure, v.stopping, v.undo?.state]);
  // What it did is not drawn while Mini is locked.
  if (showsLock(protection.value)) return null;

  const marks = marksOf(count, v), stops = v.state === "stopped";
  const tone = !ended ? (v.state === "waits" ? "wait" : undefined) : gone ? "undone" : v.state === "done" ? "ok" : v.request ? "wait" : "bad";
  const line = v.state === "waits" ? `Step ${v.at + 1} of ${count} waits for your OK.${v.stopping ? " It stops after that." : ""}`
    : !ended ? (v.stopping ? "Stopping after this step…" : `Step ${v.at + 1} of ${count}`)
    : gone ? "Taken back." : sure ? v.unsure === "part" ? `Part of step ${v.at + 1} was done already. Do all of it again?` : `Step ${v.at + 1} may have happened already. Do it again?` : underName(run.job, v.said ?? "");
  const review = () => { const id = v.request; host.close(); if (id) reviewRequestId.value = id; };
  const undo = v.undo && !gone ? <Button size="sm" icon="undo" disabled={v.undo.state === "going"} onClick={v.undo.run}>{v.undo.word}</Button> : null;
  return (
    <section ref={box} class="stp" aria-label={place.title} tabIndex={-1} onKeyDown={(e) => {
      if (!ended && !composing(e) && keyIs("Mod+.", e)) { e.preventDefault(); run.stop(); }
    }}>
      <div class="pal-head"><Crumb place={place} title="Your command" pop={pop} /><span class="stp-gap" />{v.state === "going" && <Button size="sm" icon="stop" disabled={v.stopping} onClick={run.stop}>Stop</Button>}</div>
      <div class="lp-body lp-pad stp-body">
        <div class="stp-top" data-end={tone}>
          <span class="stp-mark" aria-hidden="true">
            <Icon name={gone ? "undo" : v.state === "done" ? "check" : tone === "bad" ? "warn" : tone === "wait" ? "hand" : place.icon ?? "list"} size={22} />
            {!ended && <svg class="stp-ring" aria-hidden="true" viewBox="0 0 56 56"><circle cx="28" cy="28" r="26" pathLength={100} /><circle class="on" cx="28" cy="28" r="26" pathLength={100} stroke-dasharray={`${Math.max(4, Math.round((v.at / count) * 100))} 100`} /></svg>}
          </span>
          <span class="stp-said"><b>{place.title}</b><span class="stp-line" role={tone === "bad" ? "alert" : "status"} aria-live="polite">{line}</span></span>
        </div>
        <ol class="stp-steps" aria-label="Steps" data-undone={gone ? "" : undefined}>
          {labels.map((s, i) => {
            const m = marks[i] ?? null, said = m && MARK[m];
            return (
              <li key={i} data-state={m ?? undefined} aria-current={m === "going" || m === "waits" ? "step" : undefined}>
                <span class="stp-dot" aria-hidden="true">{m === "going" ? <Spinner size={12} /> : said ? <Icon name={said.icon} size={12} /> : i + 1}</span>
                {s.app ? <AppIcon src={api.iconUrl(s.app)} size={18} fallback={s.icon} /> : <Icon name={s.icon} size={16} />}
                <span class="stp-step">{s.text}</span>
                {said && (said.pill ? <Pill kind={said.pill}>{said.word}</Pill> : <span class={m === "ok" ? "sr-only" : "stp-word"}>{m === "bad" && v.unsure ? (v.unsure === "part" ? "Part done" : "Not sure") : said.word}</span>)}
              </li>
            );
          })}
        </ol>
        <div class="stp-do">
          {v.state === "waits" && <><Button class="stp-main" kind="primary" size="sm" icon="shield" onClick={review}>Look and answer</Button><Button size="sm" disabled={v.stopping} onClick={run.stop}>Stop</Button></>}
          {ended && sure && !gone && <><Button size="sm" kind="danger" onClick={run.goOn}>Yes, do it again</Button><Button class="stp-main" size="sm" onClick={() => setSure(false)}>Back</Button></>}
          {ended && (!sure || gone) && <>
            {stops && v.request && !gone ? <Button class="stp-main" kind="primary" size="sm" icon="shield" onClick={review}>Review</Button>
              : stops && !gone ? <Button class="stp-main" kind="primary" size="sm" icon="refresh" disabled={!!v.undo?.state} onClick={() => (v.unsure ? setSure(true) : run.goOn())}>Try again from step {v.at + 1}</Button>
              : <Button class="stp-main" kind="primary" size="sm" onClick={host.close}>Done</Button>}
            {undo}
            <Button size="sm" kind="ghost" icon={stops && !gone ? undefined : "refresh"} onClick={place.again}>{stops && !gone ? "Start over" : "Run again"}</Button>
          </>}
        </div>
      </div>
      {!ended && <Foot name="Close this and it goes on" />}
    </section>
  );
}
