// One calm card above the check-in form when nobody has talked about a goal for two weeks. It counts as seen once it was on the screen,
// stays for that visit, and does not come back for that goal until it was talked about and went quiet again. See quietNews() in goals.ts.
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton, KindTile, LinkButton } from "@mini/kit";
import { LINE_SEEN_MS } from "./CatchUpLine";
import { target } from "./goalGlyphs";
import { daysQuiet, longWords, nowWords } from "./goals";
import type { Goals } from "./useGoals";
import "./goals.css";

export function QuietGoal({ goals, visible, now, onSay, onOpen, onClose }: { goals: Goals; visible: boolean; now: number; onSay(goal: string): void; onOpen(goal: string): void; onClose(): void }) {
  const { quiet: g } = goals, box = useRef<HTMLElement>(null), seen = useRef(goals.seen), id = g?.id;
  seen.current = goals.seen;
  useEffect(() => {
    if (!id || !visible || !box.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (on: boolean) => { clearTimeout(timer); if (on) timer = setTimeout(() => seen.current(), LINE_SEEN_MS); };
    if (typeof IntersectionObserver !== "function") { arm(true); return () => clearTimeout(timer); }
    const watch = new IntersectionObserver(list => arm(!!list.at(-1)?.isIntersecting));
    watch.observe(box.current);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, [id, visible]);
  if (!g) return null;
  const title = `${goals.shared ? "Nobody has" : "You have not"} talked about this goal for ${longWords(daysQuiet(g, now))}`;
  return <section class="lab-card goal-hush" ref={box} aria-label={title}>
    <div class="goal-hush-head"><KindTile glyph={target} tone="teal" /><div><h2>{title}</h2><p><span dir="auto">{g.title}</span> <span class="muted">{nowWords(g)}</span></p></div><IconButton icon="x" label="Dismiss" size={14} onClick={() => { goals.putAway(); onClose(); }} /></div>
    <div class="actions"><Button size="sm" onClick={() => onSay(g.id)}>Say where it is</Button><LinkButton onClick={() => onOpen(g.id)}>Open the goal</LinkButton></div>
  </section>;
}
