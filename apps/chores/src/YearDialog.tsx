// The year: how often each of the person's own chores was really done, month by month. Paused ones are in it, because what was done
// stays done; deleted ones are not. Pressing one opens its page.
import { Button, Dialog, Disclosure, EmptyPanel, KindTile, pictureOf, Segmented, Select, Skeleton, textPx, useDelayed, useKeepFocus } from "@mini/kit";
import { useRowStops } from "@mini/kit/src/rowStops";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ANY, moveRows } from "./ChoreList";
import { capital, MONTHS } from "./days";
import { chores, explain } from "./useChores";
import { monthCells, rowSaid, timesText, type Year, type YearRow } from "./year";
import { Months, shortMonth } from "./YearPicture";

/** More years than this are picked from a list. */
const TABS_MAX = 4;

export function YearDialog({ today, version, onOpen, onClose }: { today: string; /** Goes up when a chore may have changed. */ version: number; onOpen: (id: string) => void; onClose: () => void }) {
  const [asked, setAsked] = useState<number>(), [data, setData] = useState<Year | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0);
  // The year on show stays until the next one is here.
  useEffect(() => {
    let live = true;
    chores.call("chores.year.v1", asked === undefined ? {} : { year: asked }).then((y) => { if (live) { setData(y); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [asked, version, tries]);
  const box = useRef<HTMLDivElement>(null), slow = useDelayed(!data && !error);
  useKeepFocus(box);
  useRowStops(box);
  const pick = (y: string) => setAsked(Number(y)), years = (data?.years ?? []).map(String), shown = String(asked ?? data?.year ?? "");
  return (
    <Dialog title="The year" sub="How often each chore was really done, month by month." width={680} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside */}
      <div class="ch-yr" ref={box} onKeyDown={moveRows}>
        {error ? <EmptyPanel size="compact" kind="error" title="The year could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} />
          : !data ? slow && <Skeleton height={180} radius={10} />
          : !years.length ? <EmptyPanel size="compact" icon="cal" title="No dates yet" body="Mark a chore done, or open one and give the day it was last done. Its year shows here from then on." />
          : <>
            <div class="ch-yr-top">
              <p role="status">{data.answer}</p>
              {years.length > TABS_MAX ? <Select ariaLabel="Year" width={textPx(100)} value={shown} onChange={pick} options={years.map((y) => ({ value: y, label: y }))} />
                : years.length > 1 && <Segmented kind="choice" label="Year" value={shown} onChange={pick} items={years.map((y) => ({ value: y, label: y }))} />}
            </div>
            {data.chores.length > 1 && <Totals rows={data.chores} />}
            {data.chores.length > 0 && <>
              <div class="ch-yr-names" aria-hidden="true"><span class="ch-months">{data.chores[0]?.months.map((_, i) => <span key={i} class="ch-month-name">{shortMonth(i + 1)}</span>)}</span></div>
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              <ul role="list">{data.chores.map((r) => <Row key={r.id} id={r.id} name={r.name} said={rowSaid(r)} sub={[timesText(r.times), r.usually && `usually ${r.usually}`, r.paused && "paused"].filter(Boolean).join(" · ")} onOpen={onOpen}><Months cells={monthCells(r.months, data.year, today)} /></Row>)}</ul>
            </>}
            {data.without.length > 0 && <Disclosure title={`No dates in ${data.year} (${data.without.length})`} class="ch-yr-none">
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              <ul role="list">{data.without.map((c) => <Row key={c.id} id={c.id} name={c.name} onOpen={onOpen} />)}</ul>
            </Disclosure>}
          </>}
      </div>
    </Dialog>
  );
}

const Row = ({ id, name, said, sub, onOpen, children }: { id: string; name: string; said?: string; sub?: string; onOpen: (id: string) => void; children?: ComponentChildren }) => (
  <li><button type="button" class="ch-yr-row" data-col="open" aria-label={said} onClick={() => onOpen(id)}>
    <KindTile {...pictureOf(name, ANY)} />
    <span class="ch-yr-words"><span class="ch-yr-name">{name}</span>{sub && <span class="ch-yr-sub">{capital(sub)}</span>}</span>
    {children}
  </button></li>
);

/** All of them together, a bar for each month over its column. */
function Totals({ rows }: { rows: readonly YearRow[] }) {
  const sums = Array.from({ length: 12 }, (_, i) => rows.reduce((n, r) => n + (r.months[i] ?? 0), 0)), most = Math.max(...sums);
  return (
    <div class="ch-yr-sums" role="img" aria-label={`All together: ${sums.flatMap((n, i) => (n ? [`${n} in ${MONTHS[i]}`] : [])).join(", ")}`}>
      <span class="ch-months">{sums.map((n, i) => <span key={i} class="ch-yr-sum num">{n > 0 && <>{n}<i style={{ "--part": n / most }} /></>}</span>)}</span>
    </div>
  );
}
