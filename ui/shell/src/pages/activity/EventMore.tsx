// The rest of an event's sheet: step to the one before or after without closing it, see what happened around it, and how the same
// thing went before.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { Button, Icon, IconButton } from "@mini/kit";
import { api } from "../../api/client";
import { actorIcon, actorLabel, type AppNames } from "../common/actors";
import { appWords } from "../../state/askWords";
import { clock, dayHeading, fullTime, plural } from "../common/format";
import { AppIcon } from "../common/ui";
import { mergeEvents, resultView } from "./logic";
import { AROUND_MS, aroundOf, apart, latelyOf, placeIn } from "./around";
import { stripOf, toneOf } from "./stories";
import "./stories.css";
import "./eventMore.css";

const LATELY_READ = 500;
const FIELD = "input, select, textarea, [contenteditable]";

/** Previous and next, in the order of the list behind the sheet. Left and Right do the same, except in a field. */
export function EventSteps({ ids, id, onStep, onEnd }: { ids: readonly string[]; id: string; onStep: (id: string) => void; /** The end of what was read is near. */ onEnd: () => void }) {
  const { at, prev, next } = placeIn(ids, id);
  useEffect(() => { if (at >= 0 && at >= ids.length - 2) onEnd(); }, [at, ids.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as HTMLElement | null)?.closest?.(FIELD)) return;
      if (!(e.target as HTMLElement | null)?.closest?.(".mini-sheet")) return;
      const to = e.key === "ArrowLeft" ? prev : e.key === "ArrowRight" ? next : undefined;
      if (to) { e.preventDefault(); onStep(to); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [prev, next]);
  if (at < 0 || ids.length < 2) return null;
  return (
    <div class="act-nav">
      <IconButton icon="left" label="Previous" title="Previous (Left arrow)" disabled={!prev} onClick={() => prev && onStep(prev)} />
      <span class="num muted" aria-live="polite">{(at + 1).toLocaleString()} of {ids.length.toLocaleString()}</span>
      <IconButton icon="right" label="Next" title="Next (Right arrow)" disabled={!next} onClick={() => next && onStep(next)} />
    </div>
  );
}

/** What else happened within the hour, whoever did it and whatever the list behind is narrowed to. */
export function EventAround({ e, held, names, line, onStep }: { e: ActivityEvent; held: readonly ActivityEvent[]; names: AppNames; line: (e: ActivityEvent) => string; onStep: (e: ActivityEvent) => void }) {
  const [read, setRead] = useState<{ id: string; events: readonly ActivityEvent[] }>();
  const own = useMemo(() => aroundOf(e, held), [e, held]);
  useEffect(() => {
    if (own.whole) return;
    let on = true;
    // An event found far back: its hour is read by itself.
    api.activity({ since: e.at - AROUND_MS, before: e.at + AROUND_MS, limit: 1000 }).then((events) => { if (on) setRead({ id: e.id, events }); }).catch(() => { /* the ones the page holds stay */ });
    return () => { on = false; };
  }, [e.id, own.whole]);
  const near = read?.id === e.id && !own.whole ? aroundOf(e, mergeEvents(held.filter((x) => Math.abs(x.at - e.at) <= AROUND_MS), read.events)) : own;
  if (!near.before.length && !near.after.length) return null;
  const row = (x: ActivityEvent) => {
    const tone = toneOf(x), who = actorLabel(x.actor, names), app = x.appId ? names[x.appId] ?? appWords(x.appId) : undefined;
    return (
      <li key={x.id} data-tone={tone}>
        <button type="button" class="act-near" title={fullTime(x.at)} onClick={() => onStep(x)}>
          <span class="act-near-ic" aria-hidden="true">{x.actor.kind === "app" ? <AppIcon appId={x.actor.appId} name={who} size={18} /> : <Icon name={actorIcon(x.actor)} size={13} />}</span>
          <span class="act-near-t"><span>{line(x)}</span><span class="muted">{[app && app !== who ? `${who} in ${app}` : who, tone !== "ok" ? resultView(x).text : undefined].filter(Boolean).join(" · ")}</span></span>
          <span class="num muted act-near-w">{apart(e, x)}</span>
        </button>
      </li>
    );
  };
  return (
    <section class="act-more-part" aria-labelledby="act-around-t">
      <h3 id="act-around-t">Around this time</h3>
      <ol class="act-around">
        {near.before.map(row)}
        <li class="act-near-now" aria-current="true"><span class="act-near-ic" aria-hidden="true"><Icon name="clock" size={13} /></span><span>{line(e)}</span><span class="num act-near-w">{clock(e.at)}</span></li>
        {near.after.map(row)}
      </ol>
    </section>
  );
}

/** How often this very thing was done in the days Mini keeps, and how it went. */
export function EventLately({ e, onAll }: { e: ActivityEvent; onAll?: () => void }) {
  const [read, setRead] = useState<{ id: string; events: readonly ActivityEvent[] }>();
  const known = !!e.action && !!e.appId;
  useEffect(() => {
    if (!known) return;
    let on = true;
    api.activity({ app: e.appId, q: e.action, limit: LATELY_READ }).then((events) => { if (on) setRead({ id: e.id, events }); }).catch(() => { /* the sheet says nothing of it */ });
    return () => { on = false; };
  }, [e.id]);
  const so = read?.id === e.id ? latelyOf(e, read.events) : undefined;
  if (!so) return null;
  const many = read && read.events.length >= LATELY_READ;
  const bad = [so.failed ? `${so.failed} did not work` : "", so.denied ? `${so.denied} not allowed` : ""].filter(Boolean).join(", ");
  return (
    <section class="act-more-part" aria-labelledby="act-lately-t">
      <h3 id="act-lately-t">The same thing before</h3>
      <p>{plural(so.times, "time").replace(" time", `${many ? "+" : ""} time`)} in the last 90 days, {bad || "and it always worked"}.{so.lastBad && so.lastBad.id !== e.id ? ` The last trouble was ${dayHeading(so.lastBad.at).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())} at ${clock(so.lastBad.at)}.` : ""}</p>
      <span class="act-strip" aria-hidden="true">{stripOf(so.strip).map((t, i) => <i key={i} data-tone={t} />)}</span>
      {onAll && <div><Button size="sm" kind="ghost" onClick={onAll}>Show them in the list</Button></div>}
    </section>
  );
}
