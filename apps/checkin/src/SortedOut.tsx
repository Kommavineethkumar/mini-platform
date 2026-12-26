// "Was it sorted out in Planning?": a blocker of this person's own whose meeting is over. Nobody else can say so, and until they do
// the others still see it in the way. It stands above the check-in form when Check-ins is opened. One whose meeting ends while the
// page shows it, or that comes while the person writes, is asked in its row of What is in the way instead, so nothing moves under
// their hands. See meet.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, useListMotion } from "@mini/kit";
import { useFocusNext } from "./keepFocus";
import type { Brought } from "./meet";
import { inCleared, shortText, type OpenBlocker } from "./openBlockers";
import type { Way } from "./useOpenBlockers";

export interface SortedRow { b: OpenBlocker; over: Brought }
export interface Sorted { top: SortedRow[]; /** Those are asked above the form, and not in the list too. */ keys: ReadonlySet<string>; /** Puts one above the form. */ raise(key: string): void }

/** `busy`: the person is writing in the form. */
export function useSorted(way: Way, busy: () => boolean): Sorted {
  const place = useRef(new Map<string, "top" | "below">()), [, redraw] = useState(0);
  const rows = !way.ready || !way.canWrite ? [] : way.open.filter(b => b.mine).flatMap((b): SortedRow[] => {
    const { ahead, over } = way.where(b);
    if (ahead.length) place.current.set(b.key, "below");
    return over ? [{ b, over }] : [];
  });
  for (const { b } of rows) if (!place.current.has(b.key)) place.current.set(b.key, busy() ? "below" : "top");
  useEffect(() => mini.on("visibility", v => { if (v) { place.current.clear(); redraw(n => n + 1); } }), []);
  const top = rows.filter(r => place.current.get(r.b.key) === "top");
  return { top, keys: new Set(top.map(r => r.b.key)), raise: key => { place.current.set(key, "top"); redraw(n => n + 1); } };
}

const FOLD = 3;
/** The second click of a double click is no press of its own: it would land on the next row. */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };

export function SortedOut({ rows, way }: { rows: SortedRow[]; way: Way }) {
  const [cleared, setCleared] = useState<OpenBlocker | null>(null), [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null), shown = rows.slice(0, FOLD);
  useListMotion(list, shown.map(r => r.b.key));
  const { focus, focusOn } = useFocusNext(root);
  const back = cleared && way.canWrite && inCleared(way, cleared) ? cleared : null;
  if (!rows.length && !back && !problem) return null;
  const inRow = (b: OpenBlocker) => `[data-sorted="${b.key}"] button`;
  const clear = async (b: OpenBlocker) => {
    setProblem(null); setCleared(b);
    focusOn(".need-said button");
    const failed = await way.clear(b);
    if (!failed) return;
    setCleared(null); setProblem(failed); focusOn(inRow(b));
  };
  const still = async ({ b, over }: SortedRow) => {
    setProblem(null);
    const next = rows.find(r => r.b.key !== b.key);
    if (next) focusOn(inRow(next.b));
    const failed = await way.still(b, over);
    if (failed) { setProblem(failed); focusOn(inRow(b)); }
  };
  const undo = async () => {
    if (!back) return;
    setProblem(null); focusOn(inRow(back));
    const failed = await way.reopen(back);
    if (failed) { focus.current = null; setProblem(failed); }
  };
  return <section ref={root} class="lab-card needs" aria-label="After a meeting">
    {shown.length > 0 && <ul class="lab-list" ref={list}>{shown.map(r => {
      const { b, over } = r, words = `“${shortText(b.text)}”`;
      return <li key={b.key} class="way-row" data-row={`sorted:${b.key}`} data-sorted={b.key} data-flip-key={b.key}>
        <div class="lab-text way-words"><strong>Was it sorted out in <bdi>{over.title}</bdi>?</strong><span dir="auto">{shortText(b.text)}</span></div>
        <div class="way-acts">
          <Button size="sm" label={`Yes, it was sorted out: ${words}`} onClick={once(() => void clear(b))}>Yes, sorted out</Button>
          <Button size="sm" label={`Still in the way after ${over.title}: ${words}`} onClick={once(() => void still(r))}>Still in the way</Button>
        </div>
      </li>;
    })}</ul>}
    {back && <div class="need-said"><p class="muted lab-small way-undo"><span role="status">Cleared for everyone: “{shortText(back.text)}”</span> <LinkButton onClick={() => void undo()}>Undo</LinkButton></p></div>}
    <ErrorNote error={problem} />
    {rows.length > 0 && <p class="muted lab-small">{way.offline ? "You are offline. What you press goes out when you are back online." : `Only you are asked. What is sorted out goes off the list for everyone in ${way.place}.`}</p>}
  </section>;
}
