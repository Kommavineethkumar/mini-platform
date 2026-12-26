// What is coming up, as the Agent read it from every app that holds dates (core/coming-up.ts): by day, each thing a row that opens it
// in its app. The answer above it says only what matters most, so the list stands once. An app that could not be read is named.
import { Button, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { COMING_UP, comingUpOf, openOf, type ComingItem, type ComingUp } from "../core/coming-up";
import { localDay } from "../core/prompt";
import { numbersMasked } from "../core/stain-number";
import type { Run } from "../core/types";
import { clock as clockWords } from "./bots/lookWords";
import { openView } from "./common";
import type { Controller } from "./controller";
import { onToNew } from "./keyFocus";

/** Rows before "Show all": a normal week fits, and a full one does not push the chat away. */
export const ROWS = 8;

/** The newest answer of the run: one asked again for other days takes the place of the first. */
export function comingUpIn(run: Pick<Run, "steps">): ComingUp | undefined {
  for (const s of [...run.steps].reverse()) if (s.action === COMING_UP && s.status === "ok") return comingUpOf(s.output);
  return undefined;
}

const at = (day: string) => new Date(`${day}T12:00:00`);
const shortDay = (day: string) => at(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
/** The day in words, by the day it is now: a list in yesterday's chat does not call yesterday "Today". */
export function dayHeading(day: string, today: string): string {
  const away = Math.round((at(day).getTime() - at(today).getTime()) / 86_400_000), date = at(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  return away === 0 ? `Today, ${date}` : away === 1 ? `Tomorrow, ${date}` : date;
}
const clock = (time: string) => { const [h, m] = time.split(":").map(Number); return clockWords((h ?? 0) * 60 + (m ?? 0)); };
export function whenOf(i: ComingItem): string {
  if (i.until) return i.since || !i.time ? `Until ${shortDay(i.until)}` : clock(i.time);
  return i.time ? clock(i.time) : "";
}
const moreOf = (i: ComingItem): string => [i.placeTime ? "Time at that place" : "", i.time && i.until && !i.since ? `Until ${shortDay(i.until)}` : "", i.detail ?? "", i.repeats ? i.repeats.charAt(0).toUpperCase() + i.repeats.slice(1) : ""].filter(Boolean).join(" · ");

/** `America/New_York` as a person says it. */
const zoneWords = (zone: string): string => zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone;

function Row({ item, was, c }: { item: ComingItem; was?: string; c: Controller }) {
  const open = openOf(item), when = was ?? whenOf(item), what = numbersMasked(item.what), more = numbersMasked(moreOf(item));
  const words = (
    <>
      <span class="ag-coming-what"><span>{what}</span>{more && <span class="muted">{more}</span>}</span>
      <span class="ag-coming-side muted">{when && <span>{when}</span>}<span>{item.app}</span></span>
    </>
  );
  // A reminder by itself has no page to open, so it is words and not a button that does nothing.
  return <li>{open ? <button type="button" class="ag-coming-row" aria-label={[what, when, more, `Open in ${item.app}`].filter(Boolean).join(", ")} onClick={() => openView(c, open)}>{words}</button> : <div class="ag-coming-row">{words}</div>}</li>;
}

export function ComingUpCard({ run, c }: { run: Pick<Run, "steps">; c: Controller }) {
  const [all, setAll] = useState(false), got = comingUpIn(run);
  if (!got) return null;
  const today = localDay(Date.now(), 0 - new Date().getTimezoneOffset()), missing = got.couldNotRead ?? [];
  const groups = [
    ...(got.late?.length ? [{ key: "late", title: "Late", rows: got.late.map((i) => ({ item: i as ComingItem, was: `Was ${shortDay(i.day)}` as string | undefined })) }] : []),
    ...got.days.map((d) => ({ key: d.day, title: dayHeading(d.day, today), rows: d.items.map((item) => ({ item, was: undefined as string | undefined })) })),
    ...(got.anyDay?.length ? [{ key: "any", title: "Any day", rows: got.anyDay.map((item) => ({ item, was: undefined as string | undefined })) }] : []),
  ];
  const count = groups.reduce((n, g) => n + g.rows.length, 0);
  if (!count && !missing.length) return null;
  // One over the limit is shown: "Show 1 more" would take its room.
  let left = all || count <= ROWS + 1 ? count : ROWS;
  const shown = groups.flatMap((g) => { const rows = g.rows.slice(0, left); left -= rows.length; return rows.length ? [{ ...g, rows }] : []; });
  return (
    <section class="card ag-offer ag-coming" aria-label="Coming up">
      <div class="ag-offer-head"><Icon name="cal" size={14} /><b>Coming up</b><span class="muted">{got.from === got.to ? shortDay(got.from) : `${shortDay(got.from)} to ${shortDay(got.to)}`}</span></div>
      {shown.map((g) => (
        <div key={g.key} role="group" aria-label={g.title}>
          <div class="ag-coming-day muted">{g.title}</div>
          <ul>{g.rows.map((r, i) => <Row key={i} item={r.item} {...(r.was ? { was: r.was } : {})} c={c} />)}</ul>
        </div>
      ))}
      {!all && count > ROWS + 1 && <div><Button size="sm" onClick={(e) => { onToNew(e, ".ag-coming", "li button"); setAll(true); }}>{`Show ${count - ROWS} more`}</Button></div>}
      {got.more && (all || count <= ROWS + 1) ? <div class="muted">{`${got.more} more after that. Ask for later days to see them.`}</div> : null}
      {got.timeZone && <div class="muted">{`Times are on your clock (${zoneWords(got.timeZone)}).`}</div>}
      {missing.map((m) => <div key={m.app} class="ag-coming-missing"><Icon name="warn" size={13} color="var(--warn-ink)" /><span>{`${m.app}: ${m.why}.`}</span></div>)}
    </section>
  );
}
