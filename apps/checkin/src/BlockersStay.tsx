// "Blockers that stay" (Labs): the short list above Recent check-ins, and the jump to the check-in a row came from. See standing.ts.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Button, reducedMotion } from "@mini/kit";
import type { Context, Update } from "./core";
import { isCapped, sameWords } from "./checkinBody";
import type { OpenBlocker } from "./openBlockers";
import { asText, howLong, quietSince, standingBlockers } from "./standing";

/** `brief`: another card is on the page too, so only the one that has stood longest shows until asked. `cleared`: what its writer took off the shared list since (openBlockers.ts). `above`: the shared list that shows just above this one. What was written only once is already there, so here only what stays is said again. */
export function BlockersStay({ feed, cleared, above, shared, brief, onOpen, onNotice }: { feed: Update[]; cleared: ReadonlySet<string>; above?: { ready: boolean; open: readonly OpenBlocker[] }; shared: boolean; brief: boolean; onOpen(id: string): void; onNotice(text: string): void }) {
  const [all, setAll] = useState(false);
  const listed = useMemo(() => new Set(above?.ready ? above.open.map(b => `${b.who}:${sameWords(b.text)}`) : []), [above?.ready, above?.open]);
  const list = useMemo(() => standingBlockers(feed, shared).filter(s => !cleared.has(s.key) && (s.times > 1 || !listed.has(s.key))), [feed, shared, cleared, listed]);
  if (!list.length) return null;
  const now = Date.now(), fold = brief ? 1 : 3, rest = list.length - fold;
  const copy = async () => {
    try { await navigator.clipboard.writeText(asText(list, Date.now())); onNotice("Blockers copied."); }
    catch { onNotice("Could not copy the blockers."); }
  };
  return <section class="lab-card" aria-labelledby="standing-title">
    <div class="lab-head"><h2 id="standing-title">Still in the way</h2><Button size="sm" kind="ghost" onClick={() => void copy()}>Copy list</Button></div>
    <p class="muted lab-small">Blockers from {shared ? "each person’s" : "your"} latest check-in. The same blocker is matched by its words.{isCapped(feed, shared) ? ` Only the ${feed.length} most recent updates are counted.` : ""}</p>
    <ul class="lab-list">{(all ? list : list.slice(0, fold)).map(s => {
      const quiet = quietSince(s, now);
      return <li key={s.key}><button type="button" class="standing-row lab-text" title="Go to the check-in" onClick={() => onOpen(s.update)}>
        <span>{s.text}</span>
        <span class="muted lab-small">{shared ? `${s.who} · ` : ""}{howLong(s, now)}{quiet ? ` · ${quiet}` : ""}</span>
      </button></li>;
    })}</ul>
    {rest > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${rest} more`}</Button>}
  </section>;
}

/** One check-in brought into view and outlined until focus leaves it. `props` goes on each check-in and is empty while this is off. */
export function useMarkedEntry(on: boolean, ctx: Context, root: RefObject<HTMLElement>) {
  const [marked, setMarked] = useState<{ ctx: Context; id: string } | null>(null);
  const id = on && marked?.ctx === ctx ? marked.id : null;
  useEffect(() => { if (!on) setMarked(null); }, [on]);
  useEffect(() => {
    const entry = id ? root.current?.querySelector<HTMLElement>(".entry-marked") : null;
    if (!entry) return;
    entry.focus({ preventScroll: true });
    entry.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [marked, id, root]);
  return {
    open: (entry: string) => setMarked({ ctx, id: entry }),
    is: (entry: string) => entry === id,
    props: (entry: string) => entry !== id ? {} : {
      class: "entry entry-marked", tabIndex: -1,
      onFocusOut: (e: FocusEvent) => {
        // Switching to another window is not leaving the check-in.
        if (document.hasFocus() && !(e.relatedTarget instanceof Node && (e.currentTarget as HTMLElement).contains(e.relatedTarget))) setMarked(null);
      },
    },
  };
}
