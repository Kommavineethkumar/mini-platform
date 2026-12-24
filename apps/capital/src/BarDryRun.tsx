// "The bar knows the pane", a dry run in the Capital pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over Capital and the person arrows onto planning, closing or deleting an hour, changing the backlog or the Agent queue,
// what it would do is drawn in the pane before anything runs: the hour, opportunity or task it touches is outlined where the
// page shows it, a new one shows as a dashed ghost row, and a strip along the bottom of the pane (the bar covers the top)
// says what would happen and whether Undo in the bar could take it back. Only drawn: nothing here can be pressed, nothing is
// read, written or stored, the page shown stays the page shown, and the drawing goes when the shell says so (the row moved,
// the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { clockOf } from "./dayTime";
import { capitalDryRun, dryCaption, dryDetail, dryTarget, dryUndo, type CapitalDryContext, type CapitalDryRun, type DryAsk, type DryTarget } from "./barPreview";

/** The part of `mini.bar` Capital uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** A dry run being drawn, the day it was worked out for, and what it outlines. */
export interface DrawnDryRun { run: CapitalDryRun; today: string; target: DryTarget | null }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => CapitalDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): DrawnDryRun | null {
  const [drawn, setDrawn] = useState<DrawnDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const ctx = held.current();
      const r = capitalDryRun(req, ctx);
      if (!r) return null;
      const mine: DrawnDryRun = { run: r.run, today: ctx.today, target: dryTarget(r.run, ctx.today) };
      setDrawn(mine);
      return { label: r.label, end: () => setDrawn((cur) => (cur === mine ? null : cur)) };
    });
    return () => { off(); setDrawn(null); };
  }, [bar]);
  return drawn;
}

/** The strip along the bottom of the pane: what would happen, the details, where it shows, then whether Undo can take it back. */
export function BarDryRunView({ drawn, tab }: { drawn: DrawnDryRun; tab: string }) {
  const { run, today, target } = drawn;
  const undo = dryUndo(run);
  const elsewhere = target && target.tab !== tab ? `It shows on the ${target.tab} page.` : null;
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{dryCaption(run)}. Nothing has run yet.</span></div>
      {dryDetail(run, today).map((line) => <div class="bar-dry-sub" key={line}>{line}</div>)}
      {elsewhere && <div class="bar-dry-sub">{elsewhere}</div>}
      {undo && <div class="bar-dry-sub bar-dry-undo">{undo}</div>}
    </div>
  );
}

/** What a page outlines for the dry run drawn now: the record with that id, or a ghost row. Null when nothing is on this page. */
export interface DryMark { id: string | null; ghost: { title: string; meta: string; time?: string } | null }

/** The mark for page `tab`, from the dry run drawn now. */
export function dryMarkFor(drawn: DrawnDryRun | null, tab: string): DryMark | null {
  const t = drawn?.target;
  if (!drawn || !t || t.tab !== tab) return null;
  if (!t.ghost) return { id: t.id, ghost: null };
  const r = drawn.run;
  switch (r.kind) {
    case "plan": return { id: null, ghost: { title: r.intention, meta: `planned · ${r.category}`, time: r.startTime } };
    case "add": return { id: null, ghost: { title: r.title, meta: `${r.minutes} minutes · ${r.energy}` } };
    case "queue": return { id: null, ghost: { title: r.title, meta: "inbox" } };
    default: return null;
  }
}

/** The dashed ghost row a new hour, opportunity or task would be. Hidden from screen readers: the strip says the same. */
export function DryGhost({ ghost }: { ghost: NonNullable<DryMark["ghost"]> }) {
  if (ghost.time) return (
    <article class="dry-ghost tl-row" aria-hidden="true">
      <span class="time">{clockOf(ghost.time)}</span><span class="tl-mark"/>
      <div class="tl-body"><strong>{ghost.title}</strong><p>{ghost.meta}</p></div>
    </article>
  );
  return (
    <article class="dry-ghost" aria-hidden="true">
      <strong>{ghost.title}</strong>
      <p>{ghost.meta}</p>
    </article>
  );
}
