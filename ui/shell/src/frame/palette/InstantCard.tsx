// The card beside an answer the command bar worked out: the answer large, a picture of it where one helps (a month, the clocks of other
// cities), what else it is, and the answers before it. Every value on it is copied by a press.
import { useMemo } from "preact/hooks";
import { Button, Icon, Kbd } from "@mini/kit";
import { localZone, wallIn, type CalcResult } from "../../state/calc";
import { dateOrder } from "../../state/quickAdd";
import type { PastAnswer } from "../../state/calcHistory";
import { formatRelativeTime } from "./system";
import { awake, cityTimes, monthOf, type MoreAnswer } from "./instant";
import type { Instant } from "./useInstant";
import "./instant.css";

const DAY_NAMES = (locale?: string) => Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 1, 1 + i)).toLocaleDateString(locale, { timeZone: "UTC", weekday: "narrow" }));

/** The month the day is in. A picture of what the lines under it say, so a screen reader hears those. */
export function Month({ days, today }: { days: [number, number]; today: number }) {
  const { title, heads, weeks } = useMemo(() => monthOf(days, today, dateOrder() === "mdy" ? 0 : 1), [days, today]), names = DAY_NAMES();
  return (
    <div class="pal-month" aria-hidden="true">
      <div class="pal-month-name">{title.toLocaleDateString(undefined, { timeZone: "UTC", month: "long", year: "numeric" })}</div>
      <div class="pal-month-days">
        {heads.map((h) => <span key={h} class="head">{names[h]}</span>)}
        {weeks.flat().map((d, i) => <span key={d?.n ?? `gap${i}`} data-on={d?.on ? "" : undefined} data-within={d?.within ? "" : undefined} data-today={d?.today ? "" : undefined}>{d?.n}</span>)}
      </div>
    </div>
  );
}

/** Each city with the hour it is there: a sun in working hours, a moon at night. */
function Clocks({ calc, on, copy }: { calc: CalcResult; on: string | null; copy: (m: MoreAnswer) => void }) {
  const list = useMemo(() => cityTimes(calc, localZone()), [calc]);
  return (
    <ul class="pal-more" aria-label="The same moment elsewhere">
      {list.map((t) => {
        const id = `z:${t.zone}`, part = awake(t.hour), display = `${t.time}${t.day ? `, ${t.day}` : ""}`;
        return (
          <li key={id}>
            <button type="button" class="pal-more-row" data-on={on === id ? "" : undefined} title={`Copy ${display}`} onClick={() => copy({ id, label: t.label, display, copy: `${display} ${t.own ? "" : t.label}`.trim() })}>
              <span class="pal-clock" data-part={part} role="img" aria-label={part === "work" ? "Working hours" : part === "day" ? "Awake" : "Night"}><Icon name={part === "night" ? "moon" : "sun"} size={13} /></span>
              <span class="pal-more-name">{t.label}</span><span class="pal-more-is">{t.time}{t.day && <span class="pal-more-day"> {t.day}</span>}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function InstantCard({ calc, asked, instant, on }: { calc: CalcResult; asked: string; instant: Instant; /** The line that is the selected row. */ on: string | null }) {
  const now = wallIn(new Date(), localZone()), today = Date.UTC(now.y, now.mo - 1, now.d);
  const take = (m: MoreAnswer) => { instant.note(); instant.copy(m.copy); };
  return (
    <div class="pal-instant">
      <div class="pal-instant-top">
        <div class="muted pal-calc-of">{asked}</div>
        <div class="num" data-long={calc.display.length > 13 ? "" : undefined}>{calc.display}</div>
        <div><Button size="sm" kind="primary" icon="copy" onClick={() => take({ id: "", label: "", display: calc.display, copy: calc.copy })}>Copy</Button></div>
      </div>
      {calc.days && <Month days={calc.days} today={today} />}
      {calc.kind === "tz" ? <Clocks calc={calc} on={on} copy={take} /> : instant.more.length > 0 && (
        <ul class="pal-more" aria-label="The same answer in other words">
          {instant.more.map((m) => (
            <li key={m.id}><button type="button" class="pal-more-row" data-on={on === m.id ? "" : undefined} title={`Copy ${m.copy}`} onClick={() => take(m)}><span class="pal-more-name">{m.label}</span><span class="pal-more-is">{m.display}</span></button></li>
          ))}
        </ul>
      )}
      {instant.earlier.length > 0 && (
        <section class="pal-earlier" aria-label="Your recent answers">
          <div class="pal-earlier-head"><span class="lbl">Recent</span><span class="muted">all with <Kbd>=</Kbd></span></div>
          {instant.earlier.map((a) => <button type="button" key={a.q} class="pal-more-row" title={`Work out ${a.q} again`} onClick={() => instant.again(a)}><span class="pal-more-name">{a.q}</span><span class="pal-more-is">{a.display}</span></button>)}
        </section>
      )}
    </div>
  );
}

export function PastCard({ past, instant }: { past: PastAnswer; instant: Instant }) {
  return (
    <div class="pal-instant">
      <div class="pal-instant-top">
        <div class="muted pal-calc-of">{past.q}</div>
        <div class="num" data-long={past.display.length > 13 ? "" : undefined}>{past.display}</div>
        <div class="muted pal-instant-tip">{formatRelativeTime(past.at)}</div>
      </div>
      <div class="pal-kept-acts">
        <Button size="sm" kind="primary" icon="copy" onClick={() => instant.copy(past.copy)}>Copy</Button>
        <Button size="sm" icon="edit" onClick={() => instant.again(past)}>Change it</Button>
      </div>
    </div>
  );
}
