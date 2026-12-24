// Problems in the status bar while "Check as I write" is on (Labs, `labsCheck`): how many there are, whoever found them, or that
// there are none, or that Mini has not been told yet that it may look. A press goes to the next one; the arrow beside it opens
// the list. A leaf: a check that starts or ends draws this and nothing else.
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, Spinner } from "@mini/kit";
import { lazyModule } from "../lazy";
import type { AllProblems } from "../problems/useAll";
import type { Problems } from "../problems/useProblems";
import type { Format } from "../projectformat/useFormat";
import type { RunErrors } from "../runerrors/useRunErrors";
import type { Checks } from "./useChecks";
import "./checks.css";

const LazyMenu = lazyModule(() => import("./ProblemsMenu").then((m) => m.ProblemsMenu));
const LazyAsk = lazyModule(() => import("./CheckAsk").then((m) => m.CheckAsk));
/** A check shows that it works only when it takes a moment and nothing is known yet. */
const BUSY_MS = 700;

export type BarSays = { kind: "none" } | { kind: "count"; n: number } | { kind: "ask" } | { kind: "busy" } | { kind: "clear" } | { kind: "held"; name: string; line: string } | { kind: "missing" } | { kind: "off" };

/** What the bar says for the file in front. */
export function barSays(checks: Checks, all: AllProblems): BarSays {
  const n = all.count(), p = checks.parts(), stands = checks.stands();
  if (n) return { kind: "count", n };
  if (!p || !stands.length) return { kind: "none" };
  const ready = stands.filter((s) => s.is === "ready");
  if (stands.some((s) => s.is === "unasked")) return { kind: "ask" };
  const lasts = ready.map((s) => ({ s, last: checks.last(s.checker) })), held = lasts.find((x) => x.last?.held);
  if (held?.last?.held) return { kind: "held", name: p.tools.CHECK_NAME[held.s.checker.tool], line: held.last.held };
  if (lasts.some((x) => !x.last?.at)) return { kind: "busy" };
  if (ready.length) return { kind: "clear" };
  return stands.some((s) => s.is === "off") ? { kind: "off" } : { kind: "missing" };
}

export function ProblemsItem({ all, checks, problems, runs, format, shows }: { all: AllProblems; checks: Checks; problems: Problems; runs: RunErrors; format: Format; /** The text of the file shows. */ shows: boolean }) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), [slow, setSlow] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    // Several sources speak up at once when a file comes to the front.
    const off = all.subscribe(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(undefined); }); });
    return () => { off(); cancelAnimationFrame(frame); };
  }, [all]);
  const says: BarSays = all.on ? barSays(checks, all) : { kind: "none" }, busy = says.kind === "busy";
  useEffect(() => { if (!busy) { setSlow(false); return; } const t = setTimeout(() => setSlow(true), BUSY_MS); return () => clearTimeout(t); }, [busy]);
  if (!all.on) return null;
  const open = () => { const r = box.current?.getBoundingClientRect(); if (r) setAt(at ? null : { x: r.left, y: r.top - 6 }); };
  const close = () => { setAt(null); box.current?.querySelector<HTMLButtonElement>("button")?.focus(); };
  const words = says.kind === "count" ? checks.parts()?.model.countWords(says.n) ?? String(says.n)
    : says.kind === "ask" ? "Check for problems…" : says.kind === "busy" ? "Checking…" : says.kind === "clear" ? "No problems" : says.kind === "held" ? `${says.name}: not checked` : says.kind === "missing" ? "Not checked" : says.kind === "off" ? "Checks are off" : "";
  const more = (label: string) => <button type="button" class="ed-problems-more" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!at} onClick={open}><Icon name="up" size={11} /></button>;
  return <>
    {says.kind !== "none" && !(busy && !slow) && <span ref={box} class="sb ed-problems" data-says={says.kind}>
      {says.kind === "count" ? <><button type="button" class="ed-problems-next" title={`Go to the next one (${formatShortcut("F8")})`} onClick={() => all.step(1)}><Icon name="warn" size={11} />{words}</button>{more("List the problems")}</>
        : says.kind === "ask" ? <button type="button" class="ed-problems-next" title="Let this project's own checkers look at what you write" onClick={() => checks.setAsked(true)}>{words}</button>
        : busy ? <span class="ed-problems-next"><Spinner size={10} />{words}</span>
        : <button type="button" class="ed-problems-next" title={says.kind === "held" ? says.line : "What checks this file"} aria-haspopup="menu" aria-expanded={!!at} onClick={open}>{says.kind === "clear" ? <Icon name="check" size={11} /> : says.kind === "held" ? <Icon name="warn" size={11} /> : null}{words}</button>}
    </span>}
    <span class="ed-problem-said">{(shows && problems.told.now().words) || (runs.errors.length > 0 && !runs.run?.running && runs.said) || ""}</span>
    {at && says.kind !== "none" && <LazyMenu all={all} checks={checks} runs={runs} at={at} onClose={close} />}
    {checks.asked && <LazyAsk checks={checks} format={format} />}
  </>;
}
