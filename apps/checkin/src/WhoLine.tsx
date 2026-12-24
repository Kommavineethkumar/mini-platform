// "Who has checked in" (Labs): the line under Recent check-ins in a shared project. See whosin.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Segmented, useFieldId } from "@mini/kit";
import type { Context, Update } from "./core";
import { key, projectPeople, type Client } from "./service";
import { readSpan, whoLine, whosIn, type Member, type Span } from "./whosin";

const SPANS = [{ value: "today", label: "Today" }, { value: "week", label: "This week" }] as const;
/** The people change rarely: they are read once, then again with a reading of the check-ins after this long, or after a failure. */
const FRESH = 10 * 60_000;

/** Undefined while the first answer is on its way, null when the people cannot be read. */
function usePeople(ctx: Context, client: Client, feed: readonly Update[]): Member[] | null | undefined {
  const [people, setPeople] = useState<Member[] | null>();
  const read = useRef(-Infinity), live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    if (Math.abs(Date.now() - read.current) < FRESH) return;
    read.current = Date.now();
    const settle = (next: Member[] | null) => {
      if (!next) read.current = -Infinity;
      if (live.current) setPeople(next);
    };
    projectPeople(client, ctx).then(settle, () => settle(null));
  }, [client, ctx, feed]);
  return people;
}

export function WhoLine({ feed, ctx, client }: { feed: Update[]; ctx: Context; client: Client }) {
  const people = usePeople(ctx, client, feed);
  const [span, setSpan] = useState<Span | null>(null), [open, setOpen] = useState(false);
  const id = useFieldId("who"), saved = key(ctx, "whosin");
  useEffect(() => {
    let live = true;
    client.get(saved).then(v => { if (live) setSpan(readSpan(v)); }, () => { if (live) setSpan("week"); });
    return () => { live = false; };
  }, [client, saved]);
  if (!span || people === undefined) return null;
  const now = Date.now(), w = whosIn(feed, people, span, now);
  if (people?.length === 1 && w.posted.every(p => p.id === people[0]?.id)) return null;
  const choose = (next: Span) => { setSpan(next); void client.set(saved, next).catch(() => { /* kept until the app closes */ }); };
  return <div class="who">
    <button type="button" class="who-line" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(v => !v)}>
      <span class="who-chev" aria-hidden="true"><Icon name="right" size={12} /></span><span>{whoLine(w, span)}</span>
    </button>
    <div id={`${id}-body`} class="who-body" hidden={!open}>
      <Segmented kind="choice" label="Count check-ins from" value={span} onChange={choose} items={[...SPANS]} />
      <dl class="who-lists">
        {w.posted.length > 0 && <div><dt>Checked in</dt><dd>{w.posted.map(p => p.name).join(", ")}</dd></div>}
        {!!w.notYet?.length && <div><dt>Not yet</dt><dd>{w.notYet.map(p => p.name).join(", ")}</dd></div>}
      </dl>
      <p class="muted">{people ? "The people counted are those who can add to this project’s board." : "The people on this project could not be read, so only those who have checked in show."}{w.partial ? " Only the most recent updates are loaded, so earlier check-ins may be missing." : ""}{w.unsigned ? " Some check-ins do not say who wrote them." : ""}</p>
    </div>
  </div>;
}
