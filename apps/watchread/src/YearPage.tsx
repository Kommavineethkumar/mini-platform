// The year looked back on: its goals, every month by kind, what was loved, and what is worth telling. A month opens to what was finished
// in it, and every title opens as it does in the lists.
import { Button, Icon, IconButton, ListRow, ProgressRing, RollingFigures, useKeepFocus, useMakesRoom, useSettle, SETTLE_SM } from "@mini/kit";
import { useRowStops } from "@mini/kit/src/rowStops";
import { useRef, useState } from "preact/hooks";
import { shortDate, yearOf } from "./days";
import { goalName, type GoalStand } from "./goals";
import { KIND_WORD, ONE_MANY, type Row, VERDICT_WORD } from "./rows";
import type { Kind } from "./title";
import { Dots, Tile } from "./Tile";
import type { Month, YearReview } from "./year";

/** Covers of what was loved in sight before the rest are asked for: two rows of them in the usual width. */
const LOVED_SHOWN = 12;
/** How deep a month's colour goes: the fullest month of the year is the deepest. */
const DEPTHS = 4;

const Goal = ({ goal }: { goal: GoalStand }) => (
  <li class="wr-goal" data-kind={goal.kind} data-reached={goal.reached ? "" : undefined}>
    <ProgressRing done={Math.min(goal.done, goal.target)} total={goal.target} size={56} stroke={6} label={`${goalName(goal.kind)}: ${goal.done} of ${goal.target}`} />
    <div><p class="wr-state"><RollingFigures text={`${goal.done} of ${goal.words}`} /></p><p class="muted">{goal.line}</p></div>
  </li>
);

/** The months side by side, one line for each kind. Each month is one button; the number stands in the colour, so nothing hangs on it. */
function Months({ months, kinds, today, year, open, onOpen }: { months: readonly Month[]; kinds: readonly Kind[]; today: string; year: number; open: number | null; onOpen: (month: number | null) => void }) {
  const row = useRef<HTMLDivElement>(null), countOf = (m: Month, k: Kind) => m.endings.filter((e) => e.row.kind === k).length;
  const most = Math.max(1, ...months.flatMap((m) => kinds.map((k) => countOf(m, k)))), can = months.filter((m) => m.endings.length), stop = open ?? can[can.length - 1]?.index;
  const ahead = (m: Month) => year === yearOf(today) && m.index + 1 > Number(today.slice(5, 7));
  const move = (e: KeyboardEvent) => {
    const at = can.findIndex((m) => String(m.index) === (e.target as HTMLElement).dataset.month), to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: can.length - 1 }[e.key];
    if (at < 0 || to === undefined || !can[to] || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    row.current?.querySelector<HTMLElement>(`[data-month="${can[to].index}"]`)?.focus();
  };
  return (
    <div class="wr-heat">
      <div class="wr-heat-kinds" aria-hidden="true">{kinds.map((k) => <span key={k} data-kind={k}>{KIND_WORD[k].many}</span>)}<span /></div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset has a look of its own */}
      <div ref={row} class="wr-heat-months" role="group" aria-label="Months" onKeyDown={move}>
        {months.map((m) => (
          <button key={m.index} type="button" class="wr-month" data-month={m.index} data-ahead={ahead(m) ? "" : undefined} disabled={!m.endings.length} aria-pressed={open === m.index} tabIndex={m.index === stop ? 0 : -1}
            aria-label={`${m.name}: ${m.text || "nothing finished"}`} title={m.endings.length ? `${m.name}: ${m.text}` : undefined} onClick={() => onOpen(open === m.index ? null : m.index)}>
            {kinds.map((k) => { const n = countOf(m, k); return <span key={k} class="wr-cell num" data-kind={k} data-depth={n ? Math.ceil((n / most) * DEPTHS) : undefined}>{n || ""}</span>; })}
            <span class="wr-month-name">{m.name.slice(0, 3)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export interface YearPageProps { review: YearReview; years: readonly number[]; today: string; openId: string | null; onYear: (year: number) => void; onOpen: (row: Row, keyboard: boolean) => void; /** Set or change the goals of this year. */ onGoal: (year: number) => void; onCopy: () => void }

export function YearPage({ review, years, today, openId, onYear, onOpen, onGoal, onCopy }: YearPageProps) {
  const [month, setMonth] = useState<{ year: number; index: number } | null>(null), [allLoved, setAllLoved] = useState(false);
  const page = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null), rows = useRef<HTMLUListElement>(null);
  const { year } = review, thisYear = year === yearOf(today), ahead = year > yearOf(today), at = years.indexOf(year), older = years[at + 1], newer = years[at - 1];
  const chosen = month?.year === year ? review.months[month.index] : undefined, open = chosen?.endings.length ? chosen : undefined;
  // In December people plan the next one.
  const plan = thisYear && today.slice(5, 7) === "12" && !years.includes(year + 1) ? year + 1 : undefined;
  useKeepFocus(page);
  useSettle(page, String(year), SETTLE_SM);
  useMakesRoom(under, open ? open.name : "");
  useRowStops(rows);
  const loved = allLoved || review.loved.length <= LOVED_SHOWN + 1 ? review.loved : review.loved.slice(0, LOVED_SHOWN);
  return (
    <div class="wr-year">
      <div class="wr-year-nav">
        {years.length > 1 && <IconButton icon="left" label={older ? `Go back to ${older}` : "No year before this one"} disabled={!older} onClick={() => older && onYear(older)} />}
        <h2 class="wr-year-name num" aria-live="polite">{year}</h2>
        {years.length > 1 && <IconButton icon="right" label={newer ? `Go on to ${newer}` : "No year after this one"} disabled={!newer} onClick={() => newer && onYear(newer)} />}
        {review.count > 0 && <Button size="sm" icon="copy" onClick={onCopy}>Copy as text</Button>}
      </div>
      <div ref={page} class="wr-year-parts">
        {review.count > 0 && <section class="mini-home-card wr-part" aria-label={`${year} in short`}>
          <p class="wr-state">{review.text.charAt(0).toUpperCase() + review.text.slice(1)}</p>
          {review.kinds.length > 1 && <span class="wr-share" aria-hidden="true">{review.kinds.map((k) => <i key={k.kind} data-kind={k.kind} style={{ flexGrow: k.count }} title={ONE_MANY(k.kind, k.count)} />)}</span>}
          {review.beside && <p class="muted">{review.beside}</p>}
        </section>}

        {(review.goals.length > 0 || thisYear) && <section class="mini-home-card wr-part" aria-labelledby="wr-goals">
          <div class="wr-part-head"><h3 id="wr-goals" class="mini-home-label">{review.goals.length === 1 ? "Your goal" : "Your goals"}</h3>{(thisYear || ahead) && review.goals.length > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => onGoal(year)}>Change</Button>}</div>
          {review.goals.length > 0 ? (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
            <ul role="list" class="wr-goals">{review.goals.map((g) => <Goal key={g.kind} goal={g} />)}</ul>
          ) : <div class="wr-ask"><Icon name="flag" size={22} /><p>{`How many books or films would you like to finish in ${year}? What you finish counts by itself.`}</p><Button haspopup="dialog" onClick={() => onGoal(year)}>Set a goal</Button></div>}
          {plan && <div><Button size="sm" kind="ghost" haspopup="dialog" onClick={() => onGoal(plan)}>{`Plan for ${plan}`}</Button></div>}
        </section>}

        {review.count > 0 ? <section class="mini-home-card wr-part" aria-labelledby="wr-months">
          <h3 id="wr-months" class="mini-home-label">Month by month</h3>
          <Months months={review.months} kinds={review.kinds.map((k) => k.kind)} today={today} year={year} open={open?.index ?? null} onOpen={(index) => setMonth(index === null ? null : { year, index })} />
          <div ref={under}>{open && <div key={open.index} class="wr-month-list">
            <h4 class="mini-home-label">{`Finished in ${open.name}`}</h4>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list" ref={rows}>{open.endings.map(({ row, day }) => <li key={`${row.id} ${day}`} data-id={row.id}><ListRow size="lg" wrap selected={row.id === openId} data-col="open" lead={<Tile row={row} />} title={row.name} sub={<Dots text={[KIND_WORD[row.kind].one, shortDate(day), row.ended === day && row.verdict && VERDICT_WORD[row.verdict]].filter(Boolean).join(" · ")} />} onClick={(e) => onOpen(row, (e as MouseEvent).detail === 0)} /></li>)}</ul>
          </div>}</div>
        </section>
          : <p class="muted wr-none">{thisYear ? "What you finish this year shows up here, month by month." : ahead ? "This year has not begun." : `Nothing was finished in ${year}.`}</p>}

        {loved.length > 0 && <section class="mini-home-card wr-part" aria-labelledby="wr-loved">
          <h3 id="wr-loved" class="mini-home-label">What you loved</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="wr-covers">{loved.map((r) => <li key={r.id}><button type="button" class="wr-cover" aria-label={`${r.name}, ${KIND_WORD[r.kind].one.toLowerCase()}`} aria-current={r.id === openId ? "true" : undefined} onClick={(e) => onOpen(r, e.detail === 0)}><Tile row={r} large /><span class="wr-cover-name">{r.name}</span><span class="muted">{KIND_WORD[r.kind].one}</span></button></li>)}</ul>
          {loved.length < review.loved.length && <Button size="sm" kind="ghost" onClick={() => setAllLoved(true)}>{`Show ${review.loved.length - loved.length} more`}</Button>}
        </section>}

        {review.facts.length > 0 && <section aria-labelledby="wr-told">
          <h3 id="wr-told" class="mini-home-label">Worth telling</h3>
          <dl class="wr-told">{review.facts.map((f) => <div key={f.label} class="mini-home-card"><dt class="muted">{f.label}</dt><dd><b>{f.value}</b>{f.note && <span class="muted">{f.note}</span>}</dd></div>)}</dl>
        </section>}
      </div>
    </div>
  );
}
