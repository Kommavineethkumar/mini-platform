// Leave yourself a next step (Labs): the line a finished block asks for, and the one card that offers it later.
import { mini } from "@mini/sdk";
import { LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { asksAfter, cleanStep, finishedBy, NEXT_KEY, notSteps, offered, parseSteps, STEP_MAX, takeStep, withoutStep, withStep, type NextStep, type TimerBlock } from "./nextSteps";
import { rowsToChange } from "./store";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<NextStep[]> = { key: NEXT_KEY, parse: (v) => parseSteps(v, Date.now()), pack: (list, stored) => { const odd = notSteps(rowsToChange(stored)); return list.length || odd.length ? [...odd, ...list] : undefined; } };
const NOT_SAVED = "It could not be saved on this device.";
const NONE: ReadonlySet<string> = new Set();

type Turn = {
  /** The person changed the intention since they opened Focus. */
  edited: boolean;
  /** Steps left in this sitting: not said back to the person who has just written them. */
  fresh: ReadonlySet<string>;
  /** One was marked done in this sitting, so the next one waits. */
  rested: boolean;
};
const OPENED: Turn = { edited: false, fresh: NONE, rested: false };

/** The steps of the workspace in front. `intention` is the line as it stands on the setup screen. */
export function useNextStep(on: boolean, workspace: string | undefined, block: TimerBlock | undefined, intention: string) {
  const kept = useKept(on, workspace, KEPT);
  const [turn, setTurn] = useState(OPENED);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [done, setDone] = useState<NextStep>();
  const [problem, setProblem] = useState("");
  const cleared = useRef(new Set<string>());
  const list = kept.value ?? [];
  const id = block?.startedAt ?? "", draft = drafts[id];

  const reset = () => { setTurn(OPENED); setDone(undefined); setProblem(""); };
  useEffect(() => {
    if (!on) return;
    reset();
    // Focus stays open behind other tabs, so coming back to it is opening it again.
    return mini.on("visibility", (v: boolean) => { if (v) reset(); });
  }, [on, workspace]);

  const over = finishedBy(list, block).filter((s) => !cleared.current.has(s.id));
  useEffect(() => {
    if (!over.length) return;
    for (const s of over) cleared.current.add(s.id);
    void kept.change((l) => l.filter((s) => !over.some((o) => o.id === s.id)));
  }, [over.map((s) => s.id).join()]);

  const left = list.find((s) => s.id === id && turn.fresh.has(s.id));
  const asking = on && kept.value !== undefined && (draft !== undefined ? block?.status === "completed" : asksAfter(list, block, Date.now()));
  const hidden = new Set([...turn.fresh, ...cleared.current]);
  const keep = async (): Promise<void> => {
    const step = cleanStep(draft ?? "");
    if (!block?.startedAt) return;
    if (!step) { if (list.some((s) => s.id === id)) setDrafts({}); return; } // emptied while changing one: it stays as it was
    const s: NextStep = { id: block.startedAt, title: block.title, step, at: Date.now() };
    setProblem(""); setDrafts({}); setDone(undefined);
    setTurn((t) => ({ ...t, fresh: new Set([...t.fresh, s.id]) }));
    if (await kept.change((l) => withStep(l, s))) return;
    // What was written is still there to try again, unless something else has been written since.
    setDrafts((d) => (Object.keys(d).length ? d : { [s.id]: step })); setProblem(NOT_SAVED);
  };
  return {
    ask: asking ? { title: block?.title ?? "", text: draft ?? "" } : undefined,
    left: asking || block?.status !== "completed" ? undefined : left,
    offer: on ? offered(list, intention, { edited: turn.edited, quiet: asking || turn.fresh.size > 0 || turn.rested, hidden }) : undefined,
    done: on ? done : undefined,
    problem: on ? problem : "",
    write: (text: string) => { setProblem(""); setDrafts({ [id]: text }); },
    keep,
    change: () => { if (left) setDrafts({ [left.id]: left.step }); },
    /** The intention was changed, by typing, "Again" or a pick. */
    edited: () => { if (on) { setDone(undefined); setTurn((t) => (t.edited && !t.fresh.size && !t.rested ? t : { edited: true, fresh: NONE, rested: false })); } },
    finish: async (s: NextStep) => {
      setProblem(""); setDone(s); setTurn((t) => ({ ...t, rested: true }));
      if (await kept.change((l) => withoutStep(l, s.id))) return;
      setDone(undefined); setTurn((t) => ({ ...t, rested: false })); setProblem(NOT_SAVED);
    },
    undo: async (s: NextStep) => {
      setProblem(""); setDone(undefined); setTurn((t) => ({ ...t, rested: false }));
      if (!(await kept.change((l) => (l.some((x) => x.id === s.id) ? l : [...l, s].sort((a, b) => a.at - b.at))))) setProblem(NOT_SAVED);
    },
    /** The step a block started with this intention takes up. */
    taking: (title: string) => (on ? list.filter((s) => s.step === cleanStep(title)).pop()?.id : undefined),
    started: (answer: unknown, step: string | undefined) => {
      const startedAt = (answer as { session?: { startedAt?: unknown } } | null | undefined)?.session?.startedAt;
      // A line written under the last block and not kept yet goes with it when the next one starts, so it is kept now.
      if (asking && draft?.trim()) void keep();
      if (step && typeof startedAt === "string") void kept.change((l) => takeStep(l, step, startedAt));
    },
  };
}
export type NextStepLab = ReturnType<typeof useNextStep>;

/** Under a block that has just ended: one line, never needed. */
export function NextStepField({ lab }: { lab: NextStepLab }) {
  const input = useRef<HTMLInputElement>(null), change = useRef<HTMLParagraphElement>(null);
  const composing = useRef(false);
  const goTo = useRef<"input" | "change">();
  useLayoutEffect(() => {
    const el = goTo.current === "input" ? input.current : goTo.current === "change" ? change.current?.querySelector("button") : undefined;
    if (el) { goTo.current = undefined; el.focus(); }
  });
  // One that could not be kept comes back to the line it was written in.
  useLayoutEffect(() => { if (lab.problem) input.current?.focus(); }, [lab.problem]);
  if (!lab.ask) {
    if (!lab.left) return null;
    return <p class="lab-line" ref={change}><span role="status">Kept for next time: {lab.left.step}</span> <LinkButton size="inline" tone="muted" underline="always" label="Change the next step" onClick={() => { goTo.current = "input"; lab.change(); }}>Change</LinkButton></p>;
  }
  const { title, text } = lab.ask;
  const keep = () => {
    if (composing.current) return;
    goTo.current = "change";
    void lab.keep();
  };
  return <div class="next-ask">
    <div class="intention park-field">
      <input ref={input} aria-label={`What comes next${title ? ` for ${title}` : ""}? (optional)`} placeholder="What comes next? (optional)" enterkeyhint="done" autocomplete="off" maxLength={STEP_MAX} value={text}
        onInput={(e) => lab.write(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; lab.write(e.currentTarget.value); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !composing.current) { e.preventDefault(); if (!e.repeat) keep(); } }} />
      {text.trim() && <LinkButton tone="muted" label="Keep the next step" onClick={keep}>Keep</LinkButton>}
    </div>
    {lab.problem && <p class="lab-line" role="alert">{lab.problem} Your line is still here.</p>}
  </div>;
}

/** The one step on offer. "Start with this" only fills the intention. */
export function NextStepCard({ lab, disabled, onUse }: { lab: NextStepLab; disabled: boolean; onUse: (step: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  const { offer, done } = lab;
  // The button that was pressed leaves with the card, so focus goes to what took its place.
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    box.current?.querySelector<HTMLElement>("button")?.focus();
  }, [offer?.id, done?.id]);
  const problem = !lab.ask && lab.problem;
  if (!offer && !done && !problem) return null;
  return <div class="next-step" ref={box}>
    {offer && <section class="next-card" aria-label="Next step">
      <p class="next-say">{offer.title ? <>Next step for <strong class="next-title">{offer.title}</strong>: </> : "Next step: "}{offer.step}</p>
      <div class="next-acts">
        <button type="button" class="sec-btn" disabled={disabled} title="Fills it in above; you still press Start" onClick={() => onUse(offer.step)}>Start with this</button>
        <LinkButton tone="muted" disabled={disabled} onClick={() => { follow.current = true; void lab.finish(offer); }}>Done with it</LinkButton>
      </div>
    </section>}
    {!offer && done && <p class="lab-line"><span role="status">Next step done.</span> <LinkButton size="inline" onClick={() => { follow.current = true; void lab.undo(done); }}>Undo</LinkButton></p>}
    {problem && <p class="lab-line" role="alert">{problem}</p>}
  </div>;
}
