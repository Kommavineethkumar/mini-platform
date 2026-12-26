// "Clashes" from the More menu (clashList.ts): each two events that are at the same time, one press to a free time for one of them, and Undo
// where the move was made. Nothing is moved by itself.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Disclosure, EmptyPanel, ErrorNote, Icon, useListMotion } from "@mini/kit";
import { iconFor } from "./about";
import { CLASH_DAYS, type ClashPair } from "./clashList";
import { dayLabel } from "./freeTime";
import { dayKey, rangeLabel, type Occurrence, type Span } from "./model";
import { cut } from "./talk";

/** A clash with what can be done about it. `move`: the one that could go, null when neither is the person's to move; `to`: null when no free time was found. */
export interface ClashRow { pair: ClashPair; move: { o: Occurrence; to: Span | null; /** Others are on it, so they see the new time. */ told: boolean } | null }

export function ClashesDialog({ rows, left, hour12, missing, onOpen, onMove, onLeave, onClose }: {
  rows: readonly ClashRow[]; /** The ones left as they are. */ left: readonly ClashRow[]; hour12: boolean;
  /** Something could not be read, so a clash may be missing. */ missing: string | null;
  onOpen: (o: Occurrence) => void;
  /** Moves it and answers what takes it back. Throws in plain words. */
  onMove: (o: Occurrence, to: Span) => Promise<() => void>;
  onLeave: (key: string, on: boolean) => void; onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null), alive = useRef(true), news = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ said: string; undo: () => void } | null>(null);
  useListMotion(root, rows.map((r) => r.pair.key), {});
  // The row that was pressed is gone: the keyboard goes on to what was done, and its Undo.
  useLayoutEffect(() => { if (done) news.current?.querySelector("button")?.focus({ preventScroll: true }); }, [done]);
  const when = (s: Span, day: boolean) => `${day ? `${dayLabel(s.start)}, ` : ""}${rangeLabel(s.start, s.end, hour12)}`;
  const move = async (r: ClashRow) => {
    const m = r.move;
    if (busy || !m?.to) return;
    setBusy(r.pair.key); setProblem(null);
    try {
      const undo = await onMove(m.o, m.to);
      if (alive.current) setDone({ said: `“${cut(m.o.value.title, 60)}” is now ${when(m.to, true)}.`, undo });
    } catch (e) { if (alive.current) setProblem(e instanceof Error ? e.message : String(e)); }
    finally { if (alive.current) setBusy(null); }
  };
  const row = (r: ClashRow, isLeft: boolean) => {
    const { pair, move: m } = r;
    return (
      <li key={pair.key} class="clash-row" data-flip-key={pair.key}>
        <p class="clash-when">{dayLabel(Math.max(pair.a.value.start, pair.b.value.start))}{pair.again > 0 ? ` and ${pair.again} more ${pair.again === 1 ? "time" : "times"}` : ""}{pair.travel ? " · only the way there or back is in the way" : ""}</p>
        {[pair.a, pair.b].map((o) => (
          <button key={o.id} type="button" class={`clash-ev ${o.value.kind}`} title="Open the event" onClick={() => onOpen(o)}>
            <Icon name={iconFor(o.value)} size={13} /><span class="t"><bdi>{o.value.title}</bdi></span><span class="clash-time">{rangeLabel(o.value.start, o.value.end, hour12)}</span>
          </button>
        ))}
        <div class="clash-acts">
          {m?.to ? <Button size="sm" disabled={busy !== null} onClick={() => void move(r)}>{busy === pair.key ? "Moving…" : `Move “${cut(m.o.value.title, 28)}” to ${when(m.to, dayKey(m.to.start) !== dayKey(m.o.value.start))}`}</Button>
            : <span class="when-said">{m ? "No free time was found near it. Open one to move it." : "Neither is yours to move. Open one to answer it."}</span>}
          <Button size="sm" kind="ghost" onClick={() => onLeave(pair.key, !isLeft)}>{isLeft ? "Show it again" : "Leave it"}</Button>
        </div>
        {m?.to && (m.told || m.o.repeating) && <p class="when-said">{[m.o.repeating ? "Only this date moves." : "", m.told ? "Everyone on it sees the new time." : ""].filter(Boolean).join(" ")}</p>}
      </li>
    );
  };
  return (
    <Dialog title="Clashes" sub={`Your events at the same time, in the next ${CLASH_DAYS / 7} weeks`} width={500} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div ref={root} class="clash-list">
        <p ref={news} class="clash-done" role="status">{done && <><Icon name="check" size={13} /><span>{done.said}</span><Button size="sm" kind="ghost" onClick={() => { done.undo(); setDone(null); }}>Undo</Button></>}</p>
        {problem && <ErrorNote error={problem} />}
        {rows.length === 0 ? <EmptyPanel size="compact" icon="check" title="Nothing is at the same time" body={left.length ? "What you left as it is stands below." : "Two events at once in the coming weeks come here."} />
          /* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */
          : <ul role="list" aria-label="Clashes">{rows.map((r) => row(r, false))}</ul>}
        {/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
        {left.length > 0 && <Disclosure title={`${left.length} left as ${left.length === 1 ? "it is" : "they are"}`}><ul role="list" aria-label="Left as they are">{left.map((r) => row(r, true))}</ul></Disclosure>}
        {missing && <p class="when-said">{missing}</p>}
      </div>
    </Dialog>
  );
}
