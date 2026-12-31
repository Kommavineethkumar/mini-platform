// Costs and mileage: what a year cost month by month, what one month was made of, how far each full tank went and what a litre cost.
// Everything follows from the book that is on screen already (over.ts), so nothing is read again and nothing is kept.
import { Button, Dialog, EmptyPanel, KindTile, ListRow, RollingFigures, Segmented, Select, textPx, useKeepFocus, useRovingGrid } from "@mini/kit";
import { SHORT_MONTHS } from "@mini/sdk/days";
import { useRef, useState } from "preact/hooks";
import { amountText, type Book, distanceText, economyText, economyUnit, type FillRow, fuelWords, isUse, workedText, type VehicleRow, type WorkRow } from "./core";
import { dateText } from "./days";
import { fillLook, workLook } from "./looks";
import { toKept } from "./money";
import { comparedWords, entriesIn, EVERY, lineWords, placed, type Point, type Slot, slotName, slotWords, type Span, spanOf, yearsOf } from "./over";
import { sayMoney } from "./viewMoney";

/** More choices than this are picked from a list. */
const TABS_MAX = 4;
/** With more points than this the dots would run into one another: the line stands alone. */
const DOTS_MAX = 40;
type Say = (cost: number) => string;

export function CostsDialog({ book, today, onFill, onWork, onClose }: { book: Book; today: string; onFill: (row: FillRow) => void; onWork: (row: WorkRow) => void; onClose: () => void }) {
  const v = book.vehicle, years = yearsOf(book), say: Say = (cost) => sayMoney(cost, v.currency);
  const [asked, setAsked] = useState(years[0] ?? EVERY), [picked, setPicked] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  // "See the months" goes with the year it was for.
  useKeepFocus(box);
  const at = asked === EVERY || years.includes(asked) ? asked : years[0] ?? EVERY, span = spanOf(book, at, today);
  const full = span.slots.filter((s) => s.fills + s.works > 0), slot = full.find((s) => s.key === picked) ?? full[full.length - 1];
  const show = (key: string) => { setAsked(key); setPicked(undefined); };
  const choices = [...years, ...(years.length > 1 ? [EVERY] : [])].map((y) => ({ value: y, label: y === EVERY ? "All years" : y }));
  const unit = fuelWords(v.fuel).one, charging = v.fuel === "kwh", uses = isUse(v);
  const facts: [string, string][] = [
    ...(span.distance === undefined ? [] : [["Driven", distanceText(span.distance, v)] as [string, string]]),
    ...(span.economy === undefined ? [] : [[uses ? (charging ? "Power used" : "Fuel used") : charging ? "On one kWh" : "How far it went", economyText(span.economy, v)] as [string, string]]),
    ...(span.price === undefined ? [] : [[`Price of one ${unit}`, say(span.price)] as [string, string]]),
    ...(span.perDistance === undefined ? [] : [[`All costs, per ${v.distance === "km" ? "km" : "mile"}`, say(span.perDistance)] as [string, string]]),
  ];
  return (
    <Dialog title="Costs and mileage" sub={v.name} width={640} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div ref={box} class="vh-over">
        {!slot ? <EmptyPanel size="compact" icon="chart" title="Nothing written down yet" body="Add a fill-up or a piece of work with its cost. It shows here from then on." /> : <>
          {choices.length > TABS_MAX ? <Select ariaLabel="Year" width={textPx(130)} value={at} onChange={show} options={choices} />
            : choices.length > 1 && <Segmented kind="choice" label="Year" value={at} onChange={show} items={choices} />}
          <div class="vh-over-top" role="status">
            <p class="mini-home-figure num">{span.all ? <RollingFigures text={say(span.all)} /> : "No costs written down"}</p>
            <p class="muted">{[at === EVERY ? "in all years" : `in ${at}`, span.compared ? comparedWords(span.compared, say) : ""].filter(Boolean).join(" · ")}</p>
          </div>
          {facts.length > 0 && <dl class="vh-figures">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd class="num">{value}</dd></div>)}</dl>}
          <Bars span={span} v={v} say={say} on={slot.key} onPick={setPicked} />
          <Entries book={book} slot={slot} today={today} say={say} onFill={onFill} onWork={onWork} onYear={at === EVERY ? show : undefined} />
          <Line title={uses ? `What each full ${charging ? "charge" : "tank"} used` : charging ? "On one kWh, each full charge" : "How far each full tank went"} more={uses ? "Less is better." : ""} tone="green" points={span.economies} today={today} say={(n) => `${workedText(n)} ${economyUnit(v)}`} />
          <Line title={`Price of one ${unit}`} tone="orange" points={span.prices} today={today} say={say} />
        </>}
      </div>
    </Dialog>
  );
}

const part = (n: number, most: number): string => `${((n / most) * 100).toFixed(2)}%`;

/** A bar for each month or year: fuel below, work on top. A press shows what it was made of, under the bars. */
function Bars({ span, v, say, on, onPick }: { span: Span; v: VehicleRow; say: Say; on: string; onPick: (key: string) => void }) {
  const most = span.slots.reduce((m, s) => Math.max(m, s.fuel + s.work), 1), grid = useRovingGrid<HTMLUListElement>(span.slots.filter((s) => s.fills + s.works > 0).length);
  let cell = 0;
  return (
    <div class="vh-chart" data-flat={span.all ? undefined : ""}>
      {span.all > 0 && <p class="vh-most muted num" aria-hidden="true">{say(most)}</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul {...grid.props} role="list" class="vh-bars" aria-label={span.key === EVERY ? "Years" : "Months"} style={{ "--vh-slots": span.slots.length }}>
        {span.slots.map((s) => {
          const name = s.key.length > 4 ? SHORT_MONTHS[Number(s.key.slice(5)) - 1] : s.key;
          const bar = <><span class="vh-bar" aria-hidden="true">{s.work > 0 && <i class="mini-tone" data-of="work" data-tone="violet" style={{ height: part(s.work, most) }} />}{s.fuel > 0 && <i class="mini-tone" data-of="fuel" data-tone={v.fuel === "kwh" ? "green" : "orange"} style={{ height: part(s.fuel, most) }} />}{!(s.fuel + s.work) && s.fills + s.works > 0 && <i data-of="none" />}</span><span class="vh-bar-name">{name}</span></>;
          if (!(s.fills + s.works)) return <li key={s.key} class="vh-slot" data-ahead={s.ahead ? "" : undefined} aria-label={`${slotName(s.key)}: ${s.ahead ? "still to come" : "nothing"}`}>{bar}</li>;
          const said = `${slotName(s.key)}: ${slotWords(s, v, say)}`;
          return <li key={s.key} data-grid-cell><button type="button" class="vh-slot" data-grid-focus tabIndex={grid.tabIndex(cell++)} aria-pressed={s.key === on} aria-label={said} title={said} onClick={() => onPick(s.key)}>{bar}</button></li>;
        })}
      </ul>
      {span.fuel > 0 && span.work > 0 && <p class="vh-legend muted">
        <span><i class="mini-tone" data-of="fuel" data-tone={v.fuel === "kwh" ? "green" : "orange"} aria-hidden="true" />{`${v.fuel === "kwh" ? "Charging" : "Fuel"}, ${say(span.fuel)}`}</span>
        <span><i class="mini-tone" data-of="work" data-tone="violet" aria-hidden="true" />{`Work, ${say(span.work)}`}</span>
        {span.without > 0 && <span>{`${span.without} with no cost`}</span>}
      </p>}
    </div>
  );
}

/** What the chosen month was made of; for a year, the way into its months. */
function Entries({ book, slot, today, say, onFill, onWork, onYear }: { book: Book; slot: Slot; today: string; say: Say; onFill: (row: FillRow) => void; onWork: (row: WorkRow) => void; onYear?: (year: string) => void }) {
  const v = book.vehicle, { fills, works } = entriesIn(book, slot.key), words = slotWords(slot, v, say);
  const rows = [...works.map((w) => ({ day: w.day, row: w, fill: undefined })), ...fills.map((f) => ({ day: f.day, row: undefined, fill: f }))].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return (
    <section class="vh-part" aria-label={slotName(slot.key)}>
      <h3 class="mini-home-label">{slotName(slot.key)}</h3>
      {words && <p class="num">{words}</p>}
      {onYear ? <Button size="sm" class="vh-all" onClick={() => onYear(slot.key)}>{`See the months of ${slot.key}`}</Button> : (
        <div class="vh-card mini-home-list">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list">{rows.map(({ row, fill }) => (fill
            ? <li key={fill.id}><ListRow wrap lead={<KindTile {...fillLook(v.fuel)} />} title={amountText(fill.amount, v)} sub={[dateText(fill.day, today), ...(fill.economy === undefined ? [] : [economyText(fill.economy, v)])].join(" · ")} meta={fill.cost === undefined ? undefined : <span class="num">{say(toKept(fill.cost))}</span>} onClick={() => onFill(fill)} /></li>
            : row && <li key={row.id}><ListRow wrap lead={<KindTile {...workLook(row.what)} />} title={row.what} sub={dateText(row.day, today)} meta={row.cost === undefined ? undefined : <span class="num">{say(toKept(row.cost))}</span>} onClick={() => onWork(row)} /></li>))}</ul>
        </div>
      )}
    </section>
  );
}

/** One figure over time. The words say what the line does, so the picture has their text and no controls of its own. */
function Line({ title, more = "", tone, points, today, say }: { title: string; /** Said after the words. */ more?: string; tone: string; points: readonly Point[]; today: string; say: (value: number) => string }) {
  const words = lineWords(points, today, say), at = placed(points), first = points[0], last = points[points.length - 1];
  if (!words || !first || !last) return null;
  const path = at.map(({ x, y }, i) => `${i ? "L" : "M"}${(x * 100).toFixed(2)} ${((1 - y) * 100).toFixed(2)}`).join("");
  return (
    <section class="vh-part">
      <h3 class="mini-home-label">{title}</h3>
      <p>{words}{more && ` ${more}`}</p>
      <div class="vh-line mini-tone" data-tone={tone} role="img" aria-label={`${title}, ${points.length} times from ${dateText(first.day, today)} to ${dateText(last.day, today)}`}>
        <div class="vh-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="vh-under" d={`${path}L100 100L0 100Z`} /><path class="vh-over-line" d={path} /></svg>
          {at.map(({ id, x, y }, i) => (at.length <= DOTS_MAX || i === at.length - 1) && <i key={id} data-last={i === at.length - 1 ? "" : undefined} style={{ left: `${x * 100}%`, bottom: `${y * 100}%` }} title={`${dateText(points[i]?.day ?? "", today)}: ${say(points[i]?.value ?? 0)}`} />)}
        </div>
        <p class="vh-ends muted"><span>{dateText(first.day, today)}</span><span>{dateText(last.day, today)}</span></p>
      </div>
    </section>
  );
}
