// "What this run did" with "Undo this run" (../runDid.ts for every word, ../runUndo.ts for the undo): after a run, in a
// recipe's earlier runs and in a routine's history. The steps that changed something by name, each with Open where its answer
// says what to open; the ones that only read are folded. One button, only when something can be undone, beside what it will do.
import { Button, Icon, useMakesRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RunRecord } from "../core";
import { type DidStep, type Listing, type RunDid as Did, canUndo, didLine, didOf, readLine, undoBack, undoDeleting, undoPlan, undoStays, undoneText, withUndone } from "../runDid";
import { api, explain } from "./api";
import { focusFell } from "./focus";
import { WroteText } from "./WroteText";
import { type Wrote, wroteOf } from "../wrote";
import { Question } from "./Question";
import { UNDO_GOING, undoCutOff, useUndoState } from "./undoState";

export interface RunDidProps {
  run: RunRecord;
  actions: readonly Listing[];
  /** Read the runs again: what is kept says now what was undone. */
  onUndone?: () => unknown;
  /** Show the text of a note it wrote (WroteText.tsx). Not where the answers are listed already. */
  reads?: boolean;
  /** Under the undo: what else there is to do about this run, as it is now. */
  after?: (run: RunRecord) => ComponentChildren;
}

function Row({ c, wrote }: { c: DidStep; wrote?: Wrote | null }) {
  const open = c.open;
  return (<>
    <li>
      <span class={`rdid-icon${c.undone ? " undone" : ""}`}><Icon name={c.undone ? "undo" : "check"} size={12} /></span>
      <span class="rdid-what">
        <span>{c.label}</span>{c.name && !c.label.includes(c.name) ? <b> {c.name}</b> : null}
        {c.undone && <span class="rc-sub"> · Undone</span>}
        {c.note && <span class="rc-sub"> · {c.note}</span>}
        {c.left && <span class="rc-sub rdid-left">{c.partly ? "Partly undone." : "Not undone."} {c.left}</span>}
      </span>
      {open && <Button size="sm" kind="ghost" label={`Open ${c.name ?? c.label}`} onClick={() => mini.ui.openView({ app: open.app, view: "main", params: open.params })}>Open</Button>}
    </li>
    {wrote && <li class="rdid-wrote"><WroteText wrote={wrote} name={c.name ?? c.label} /></li>}
  </>);
}

/** Nothing while the host's list of actions is not known, or when the run did nothing. */
export function RunDid({ run: given, actions, onUndone, reads = true, after }: RunDidProps) {
  // What this press undid shows at once; the record read again says the same.
  const [mine, setMine] = useState<RunRecord | null>(null);
  const run = mine?.id === given.id && (mine.undone?.at ?? 0) > (given.undone?.at ?? 0) ? mine : given;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  const going = useRef(false);
  const box = useRef<HTMLElement>(null);
  const question = useRef<HTMLFieldSetElement>(null);
  const plan = useId();
  useEffect(() => () => { live.current = false; }, []);
  // The question takes the button's place, and the answer the question's: focus goes along.
  const was = useRef(false);
  useLayoutEffect(() => {
    if (asking) question.current?.focus();
    else if (was.current && focusFell()) (box.current?.querySelector<HTMLElement>(".rdid-undo .btn") ?? box.current)?.focus({ preventScroll: true });
    was.current = asking || busy;
  }, [asking, busy]);

  const did = didOf(run, actions, Date.now());
  // Another undo of it: at work in another window, or cut off when Mini closed.
  const other = useUndoState(run.id, !busy && !!did && canUndo(did).length > 0, () => onUndone?.());
  const back = did ? canUndo(did) : [];
  // The button, its question and nothing at all take one another's place; what is under them makes room.
  useMakesRoom(box, asking ? "ask" : back.length ? "undo" : "", ":scope > :is(.rdid-undo, .rc-ask)");
  if (!did || (!did.changed.length && !did.read.length)) return null;
  const deleting = undoDeleting(did);
  const stays = undoStays(did);
  const some = !!run.undone?.steps.length || run.steps.some((s) => s.takenBack);
  const again = some || other === "cut", elsewhere = other === "going";
  const undo = async (confirmed: number[]) => {
    if (going.current) return;
    going.current = true;
    setAsking(false); setBusy(true); setError(null); setSaid(null);
    try {
      const r = await api.undoRun(run, back.map((c) => c.step), confirmed);
      if (live.current) { setMine(withUndone(run, r.undone, r.left, Date.now())); setSaid(undoneText({ ...run, started: undefined }, r.undone, r.left)); /* what followed is said beside it already */ }
      await onUndone?.();
    } catch (e) { if (live.current) setError(explain(e)); }
    finally { going.current = false; if (live.current) setBusy(false); }
  };
  return (
    <section ref={box} tabIndex={-1} class="rdid" aria-label="What this run did">
      {did.changed.length > 0 && <>
        <div class="pr-cap">What this run did</div>
        <ul class="rdid-list">{did.changed.map((c) => <Row key={c.step} c={c} wrote={reads ? wroteOf(run, c.step) : null} />)}</ul>
      </>}
      {did.read.length > 0 && (
        <details class="rc-more"><summary>{readLine(did)}</summary><ul class="rdid-read rc-sub">{did.read.map((name, i) => <li key={i}>{name}</li>)}</ul></details>
      )}
      {back.length > 0 && !asking && other !== "none" && <div class="rc-sub" role="status">{elsewhere ? UNDO_GOING : undoCutOff(some)}</div>}
      {back.length > 0 && !asking && (
        <div class="rdid-undo">
          <Button size="sm" icon="undo" describedBy={`${plan}${stays ? ` ${plan}-stays` : ""}`} busy={busy || elsewhere} disabled={busy || elsewhere} onClick={() => (deleting.length ? setAsking(true) : void undo([]))}>{busy || elsewhere ? "Undoing…" : again ? "Undo the rest" : "Undo this run"}</Button>
          <span class="rc-sub rdid-plan" id={plan}>{undoBack(did)}</span>
        </div>
      )}
      {/* What no undo takes back is said with the button, without one, and after the undo. */}
      {stays && !asking && <div class="rc-sub rdid-stays" id={`${plan}-stays`}>{!back.length && !again && "This run can’t be undone. "}{stays}</div>}
      {asking && (
        <Question box={question} title={again ? "Undo the rest?" : "Undo this run?"} onNo={() => setAsking(false)}>
          <div class="rc-sub">{undoPlan(did)}</div>
          <div class="rdid-acts">
            <Button kind="danger" onClick={() => void undo(deleting.map((c) => c.step))}>{again ? "Undo the rest" : "Undo this run"}</Button>
            <Button onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </Question>
      )}
      {!asking && !busy && after?.(run)}
      {/* The rows say it too, for the eye. */}
      <div class="sr-only" role="status">{said}</div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </section>
  );
}

/** Does a kept run have anything to show or undo here? */
export const changedOf = (run: RunRecord, actions: readonly Listing[]): Did | null => {
  const did = didOf(run, actions, Date.now());
  return did?.changed.length ? did : null;
};

/** A run's line in a routine's history with what it did folded under it. `start`: opened from the message, or just run. */
export function RunDidFold({ start, children, ...p }: RunDidProps & { start?: boolean; children: ComponentChildren }) {
  const [open, setOpen] = useState(!!start);
  useEffect(() => { if (start) setOpen(true); }, [start]);
  const did = changedOf(p.run, p.actions);
  if (!did) return <div class="h">{children}</div>;
  return (
    <div class="rdid-fold">
      <div class="h">{children}</div>
      <details class="rc-more" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{didLine(did)}</summary>
        {open && <RunDid {...p} />}
      </details>
    </div>
  );
}
