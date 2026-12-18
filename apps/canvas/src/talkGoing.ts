// How the talk is going (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "How the talk is going").
// Pick the talk up again (talkAgain.ts) says "This frame was talked over in Creative." as soon as the hand-off went, even when the
// person closed Creative's start sheet without starting a session, and the board never learned how the talk went. Now, when
// "Saved sketch and current frame" opens for a frame talked over from this device, Canvas asks Creative once, by the talk's key,
// over `work.feedback.creative` (`talk`, @mini/sdk workFeedback.ts 1.6):
//
// - a session was started and is still listed there: the quiet line says how it is going, "Talked over in Creative · 3 of 5 cards
//   done" (or "· all 5 cards done"), counts only, and the action stays "Open the talk" or "Add N new differences";
// - none was started for that key (or it is gone): the list shows as before the talk, "Talk it over" and no line, and the same key
//   goes with it, so the session it starts is found next time;
// - no answer (Creative not there, older, its lab off, late): say it was not confirmed; keep the action.
//
// One ask each time the list opens, never on a render and never on a timer; nothing extra shows while it waits, and the button is
// never held for it. The answer is words-free counts; nothing about the board goes to Creative but the key.
import { useEffect, useMemo } from "preact/hooks";
import { mini, workFeedbackSource, type MiniLink, type WorkTalk } from "@mini/sdk";
import { TALKED_LINE } from "./talkAgain";

/** How the talk's cards are going, in words: "3 of 5 cards done", "all 5 cards done", "1 of 1 card done". */
export function talkProgressWords(cards: number, done: number): string {
  if (cards >= 2 && done >= cards) return `all ${cards} cards done`;
  return `${Math.min(done, cards)} of ${cards} ${cards === 1 ? "card" : "cards"} done`;
}

/** No usable reply cannot confirm whether the earlier offer started a review. */
export const TALK_UNCONFIRMED = "Creative review not confirmed";

/** The quiet line after a local offer: show progress only when Creative reports it. */
export function talkedLine(going: WorkTalk | null | undefined): string {
  if (going?.state !== "started") return TALK_UNCONFIRMED;
  if (going.cards === undefined || going.done === undefined || going.cards === 0) return TALKED_LINE;
  return `Talked over in Creative · ${talkProgressWords(going.cards, going.done)}`;
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Ask Creative how a talk is going, while the lab is on; undefined when off or on a host without links. */
export function useTalkAsk(on: boolean): ((key: string) => Promise<WorkTalk>) | undefined {
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);
  return useMemo(() => (source ? (key: string) => source.talk(key) : undefined), [source]);
}
