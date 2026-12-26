// What pulled you away (Labs): the row of chips under a paused timer, and what is kept of every pause (pauses.ts).
import { Chip, ChipGroup, LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CHIP, packPauses, parsePauses, pauseOf, PAUSES_KEY, REASONS, WORDS_MAX, withPause, withReason, cleanWords, type Pauses, type Reason } from "./pauses";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<Pauses> = { key: PAUSES_KEY, parse: parsePauses, pack: packPauses };
type Block = Parameters<typeof pauseOf>[0];

export function usePulledAway(on: boolean, workspace: string | undefined, block: Block) {
  const kept = useKept(on, workspace, KEPT);
  const [problem, setProblem] = useState(false);
  const pause = on ? pauseOf(block) : undefined, list = kept.value?.list ?? [];
  const noted = pause && list.find((p) => p.block === pause.block && p.end === pause.end);
  // The worker notes a pause as it is made; one from before the switch was turned on is noted here.
  const missing = !!pause && kept.value !== undefined && !noted;
  useEffect(() => { if (missing && pause) void kept.change((p) => withPause(p, pause)); }, [missing, pause?.end]);
  useEffect(() => { setProblem(false); }, [pause?.end, on, workspace]);
  return {
    /** The timer is paused and the pause can be spoken for. */
    asks: !!pause && kept.value !== undefined,
    reason: noted?.reason, words: noted?.words,
    own: kept.value?.own ?? [],
    list, problem,
    say: async (reason: Reason, words?: string) => { if (!pause) return; setProblem(false); if (!(await kept.change((p) => withReason(p, pause, reason, words)))) setProblem(true); },
  };
}
export type PulledAwayLab = ReturnType<typeof usePulledAway>;

/** One press answers, the same press takes it back, and nothing needs an answer. `onThought`: "A thought" was pressed. */
export function PulledAway({ lab, onThought }: { lab: PulledAwayLab; onThought: () => void }) {
  const [writing, setWriting] = useState(false), [draft, setDraft] = useState("");
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), composing = useRef(false), goTo = useRef<"input" | "chip">();
  useLayoutEffect(() => {
    const to = goTo.current, el = to === "input" ? input.current : to === "chip" ? box.current?.querySelector<HTMLElement>("button[aria-pressed=true]") : undefined;
    if (el) { goTo.current = undefined; el.focus(); }
  });
  const { reason, words, own } = lab;
  const keep = () => {
    const text = cleanWords(input.current?.value ?? draft);
    if (composing.current || !text) return;
    goTo.current = "chip"; setWriting(false); setDraft("");
    if (reason !== "other" || (words ?? "").toLowerCase() !== text.toLowerCase()) void lab.say("other", text);
  };
  // An answer whose words have since dropped off the remembered ones still shows as given.
  const mine = words && !own.some((o) => o.toLowerCase() === words.toLowerCase()) ? [words, ...own] : own;
  return <div class="away" ref={box}>
    <p class="away-ask" id="away-h">What pulled you away?</p>
    <ChipGroup labelledBy="away-h" class="away-chips">
      {REASONS.filter((r) => r !== "other").map((r) => <Chip key={r} size="sm" pressed={reason === r} onClick={() => { setWriting(false); if (r === "thought" && reason !== r) onThought(); void lab.say(r); }}>{CHIP[r]}</Chip>)}
      {mine.map((o) => <Chip key={`own ${o}`} size="sm" title={o} pressed={reason === "other" && words?.toLowerCase() === o.toLowerCase()} onClick={() => { setWriting(false); void lab.say("other", o); }}>{o}</Chip>)}
      <Chip size="sm" expanded={writing} onClick={() => { if (!writing) goTo.current = "input"; setWriting(!writing); }}>{CHIP.other}</Chip>
    </ChipGroup>
    {writing && <div class="intention park-field">
      <input ref={input} aria-label="What it was" placeholder="In a word or two" enterkeyhint="done" autocomplete="off" maxLength={WORDS_MAX} value={draft}
        onInput={(e) => setDraft(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setDraft(e.currentTarget.value); }}
        onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229 || composing.current) return; if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) keep(); } }} />
      {draft.trim() && <LinkButton tone="muted" onClick={keep}>Keep</LinkButton>}
    </div>}
    {lab.problem && <p class="lab-line" role="alert">That could not be kept on this device. Press it again to try once more.</p>}
  </div>;
}
