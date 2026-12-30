// The ways to a session's timeline from its board (Timeline.tsx): P, a row in the session's More menu and in a card's menu, and the days a
// card has, in a small line under its words. The view itself is read when it is first opened.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { Icon, laterPart, MenuItem, partsReady } from "@mini/kit";
import type { JSX } from "preact";
import { oneLine } from "./model";
import { PUT_ON, reach, SEE_ON, spanWords, TIMELINE, timelineTally, type Row } from "./cardDays";
import { Face } from "./ActionStamps";
import { RecapRow, type GoToCard } from "./RecapGo";
import { KEYS } from "./shortcuts";
import { useTimelineHere, type TimelineHere } from "./useTimeline";
import "./timelineDoor.css";

export const Timeline = laterPart(() => import("./Timeline").then((m) => m.Timeline), { soon: true });
// Tests draw it and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(Timeline);

const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/** Whether the timeline is open in place of the lanes, for which card, and what the cards need to know of it. `pointing`: P points at a
 *  card here (Everyone's pointers, Labs), so it opens nothing; over an open timeline there is no card to point at, and P goes back. */
export function useTimelineOpen(session: string, here: TimelineHere, can: boolean, pointing = false) {
  const [at, setAt] = useState<{ session: string; card?: string } | null>(null);
  const open = can && at?.session === session;
  const show = useCallback((card?: string) => setAt({ session, ...(card ? { card } : {}) }), [session]);
  const hide = useCallback(() => setAt(null), []);
  useEffect(() => {
    if (!can) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.timeline || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (pointing && !open) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      if (open) hide(); else show((e.target as Element | null)?.closest?.<HTMLElement>("li.card[data-card]")?.dataset.card);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [can, open, show, hide, pointing]);
  const { rows, readonly, add } = here;
  const byCard = useMemo(() => new Map(rows.map((r) => [r.card, r] as const)), [rows]);
  const value = useMemo(() => ({ row: (card: string): Row | undefined => byCard.get(card), readonly, show, add: (card: string) => add([card]) }), [byCard, readonly, show, add]);
  return { open, ...(at?.card ? { card: at.card } : {}), show, hide, value };
}

/** In a card's menu: puts it on the timeline, or shows it there. */
export function TimelineMenuRow({ card, pick }: { card: string; pick: (run: () => void) => () => void }) {
  const here = useTimelineHere();
  if (!here) return null;
  return here.row(card) ? <MenuItem icon="cal" onClick={pick(() => here.show(card))}>{SEE_ON}</MenuItem>
    : here.readonly ? null : <MenuItem icon="cal" onClick={pick(() => here.add(card))}>{PUT_ON}</MenuItem>;
}

/** On a card: its days, where nothing else on it says them. Pressing it shows the card on the timeline. */
export function CardWhenChip({ id }: { id: string }) {
  const here = useTimelineHere(), r = here?.row(id);
  if (!here || !r || !reach(r) || (r.keeper !== "here" && !r.start)) return null;
  const words = spanWords(r);
  return <button type="button" class="card-when" title={SEE_ON} aria-label={`${words}. ${SEE_ON}`} onClick={() => here.show(id)}><Icon name="cal" size={12} /><span class="ell">{words}</span></button>;
}

const RECAP_ROWS = 6;
/** In the recap: the days across, small, with the way to the whole of it. Nothing until somebody put a card on the timeline. */
export function TimelineRecap({ rows, here, rowStyle, onCard, onOpen }: { rows: readonly Row[]; here: Pick<TimelineHere, "hues" | "today">; rowStyle?: (i: number) => JSX.CSSProperties; onCard?: GoToCard; onOpen?: () => void }) {
  const dated = rows.filter((r) => reach(r));
  if (!dated.length) return null;
  const all = dated.map((r) => reach(r) as { from: number; to: number }), lo = Math.min(...all.map((x) => x.from)), hi = Math.max(...all.map((x) => x.to)), n = hi - lo + 1;
  const pct = (x: number) => `${((x / n) * 100).toFixed(2)}%`;
  return (
    <section class="tl-recap" aria-label={TIMELINE}>
      <div class="recap-group-head"><h3><span>{TIMELINE}</span><span class="muted recap-group-n">{timelineTally(rows, here.today)}</span></h3></div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul role="list" class="tl-recap-list">
        {dated.slice(0, RECAP_ROWS).map((r, i) => {
          const x = reach(r) as { from: number; to: number };
          return (
            <RecapRow key={r.card} id={r.card} text={r.text} onGo={onCard} class={`tl-recap-row${r.done ? " done" : ""}`} style={rowStyle?.(i)}>
              <Face person={r.who} hues={here.hues} />
              <span class="tl-recap-b"><span class="tl-recap-t" dir="auto">{oneLine(r.text, 90)}</span><span class="tl-recap-strip" aria-hidden="true"><i style={{ insetInlineStart: pct(x.from - lo), width: pct(x.to - x.from + 1) }} /></span><span class="muted">{[spanWords(r), r.who?.name].filter(Boolean).join(" · ")}</span></span>
            </RecapRow>
          );
        })}
      </ul>
      {onOpen && <button type="button" class="card-text-toggle recap-more" onClick={onOpen}>{dated.length > RECAP_ROWS ? `Open the timeline, with ${dated.length - RECAP_ROWS} more` : "Open the timeline"}</button>}
    </section>
  );
}
