// The body of the card in Up next that helps to get ready (getReady.ts, Labs). Quiet: a part with nothing in it is not drawn, each part
// says three lines at most, and everything in it is one press away in the event itself.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, IconButton, ListRow } from "@mini/kit";
import { mini } from "@mini/sdk";
import { thingIcon, thingWhere, type Brought } from "./bring";
import { changedSaid, useChanged } from "./bringChanged";
import { bringClient, bringHost } from "./BringList";
import { openAll, openThing } from "./bringOpen";
import type { GetReady as Gathered, Line, Part } from "./getReady";

function Lines({ title, part, onMore }: { title: string; part: Part; onMore: () => void }) {
  const id = useId();
  if (part.lines.length === 0) return null;
  return (
    <section class="gr-part" aria-labelledby={id}>
      <h3 class="gr-title" id={id}>{title}</h3>
      <ul class="gr-lines">{part.lines.map((l: Line) => <li key={l.id} class="gr-line"><bdi>{l.text}</bdi>{l.sub && <span class="gr-sub">{l.sub}</span>}</li>)}</ul>
      {part.more > 0 && <Button size="sm" kind="ghost" class="gr-more" onClick={onMore}>{`${part.more} more in the event`}</Button>}
    </section>
  );
}

export interface GetReadyProps {
  /** The event's title: the name of the group its pages open in. */
  title: string;
  ready: Gathered;
  /** The whole list of what to have ready, in its order. */
  all: readonly Brought[];
  /** When the time before this one ended, for a repeating event. */
  last: number | null;
  /** Reads that list; called once, and again when the schedule is back in view. */
  load: (again?: boolean) => void;
  onOpenEvent: () => void;
  onHide: () => void;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
}

export function GetReady({ title, ready, all, last: before, load, onOpenEvent, onHide, current }: GetReadyProps) {
  const id = useId(), live = useRef(true), here = useRef(current);
  here.current = current;
  const [seen, setSeen] = useState(0), changed = useChanged(bringClient, ready.things.items, seen);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    live.current = true;
    load();
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) { load(true); setSeen((n) => n + 1); } }); } catch { /* not hosted: read once */ }
    return () => { live.current = false; off(); };
  }, []);
  const { who, talk, last, things } = ready;
  const still = () => live.current && here.current();
  const open = async (what: Brought | null) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = what ? { problem: await openThing(what, title, bringHost, still), said: null } : await openAll(all, title, bringHost, still);
      if (r.said) try { mini.ui.toast(r.said); } catch { /* not hosted */ }
      if (r.problem) { if (live.current) setProblem(r.problem); else mini.ui.toastError(r.problem); }
    } finally { if (live.current) setBusy(false); }
  };
  const lastDay = last.start === null ? "" : new Date(last.start).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (talk.lines.length + last.lines.length + things.items.length === 0) return null;
  return (
    <div class={`get-ready${who ? "" : " bare"}`}>
      <div class="gr-top">
        {who && <p class="gr-who">{who}</p>}
        <IconButton icon="x" size={12} label={`Hide what to get ready for ${title}`} title="Hide for this meeting" onClick={onHide} />
      </div>
      <div class="gr-parts">
        <Lines title="To talk about" part={talk} onMore={onOpenEvent} />
        <Lines title={`Left from ${lastDay}`} part={last} onMore={onOpenEvent} />
        {things.items.length > 0 && (
          <section class="gr-part" aria-labelledby={id}>
            <div class="gr-head">
              <h3 class="gr-title" id={id}>Have ready</h3>
              {all.length > 1 && <Button size="sm" icon="popout" busy={busy} onClick={() => void open(null)}>Open all {all.length}</Button>}
            </div>
            <ul class="bring-list">
              {things.items.map((b) => (
                <li key={b.id} class="bring-row">
                  <ListRow size="sm" title={<bdi>{b.title}</bdi>} tip={b.title} meta={changedSaid(b, changed.get(b.id), before, Date.now()) ?? thingWhere(b.what)} lead={<span class="bring-mark"><Icon name={thingIcon(b.what)} size={14} /></span>}
                    aria-label={`Open “${b.title}”`} onClick={() => void open(b)} />
                </li>
              ))}
            </ul>
            {things.more > 0 && <Button size="sm" kind="ghost" class="gr-more" onClick={onOpenEvent}>{`${things.more} more in the event`}</Button>}
          </section>
        )}
      </div>
      {problem && <ErrorNote error={problem} />}
    </div>
  );
}
