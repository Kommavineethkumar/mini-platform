// The days dishes were cooked: on the page of a dish, and all of them by month. Finishing the steps writes a day down by itself.
import { Button, Chip, ChipGroup, DateField, Dialog, Disclosure, EmptyPanel, ErrorNote, KindTile, ListRow, NumberField, useAutoChunk, useListMotion } from "@mini/kit";
import { MONTHS } from "@mini/sdk/days";
import { useMemo, useRef, useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { type CookedOut, histories, historyText, mostOften, months, timesText, type Verdict, VERDICTS, verdictText } from "./cooked";
import { addDays } from "./days";
import { LIMITS } from "./dish";
import { dishPicture } from "./dishPicture";
import { Dots, More, type MoreItem, Top, useEscape, Words } from "./parts";
import { counted } from "./sentences";

/** For this many days it is asked how a dish was, and how many days of one dish are in sight at once. */
const ASKED_DAYS = 3, OFTEN = 3;

const day = (c: CookedOut): string => c.when.charAt(0).toUpperCase() + c.when.slice(1);
const about = (c: CookedOut): string => [c.servings ? `For ${c.servings}` : "", verdictText(c.verdict)].filter(Boolean).join(" · ");

/** What can be done with one day: say how it was, or take it off. */
function useDays(desk: Desk): { say: (c: CookedOut, v: Verdict | null) => void; menu: (c: CookedOut) => MoreItem[] } {
  const run = async (work: () => Promise<{ message: string; undo?: { action: string; input: Record<string, unknown>; title: string } }>): Promise<void> => {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); await desk.refresh(); }
  };
  const say = (c: CookedOut, v: Verdict | null): void => void run(() => call("cookbook.cooked.change.v1", { id: c.id, verdict: v }));
  return { say, menu: (c) => [
    ...VERDICTS.map((v) => ({ label: v.label, check: c.verdict === v.id, onSelect: () => say(c, c.verdict === v.id ? null : v.id) })),
    { label: "Remove this day", icon: "trash" as const, danger: true, onSelect: () => void run(() => call("cookbook.cooked.remove.v1", { id: c.id })) },
  ] };
}

/** On top of a dish that was made just now, until they say how it was. */
export function HowWasIt({ days, desk }: { days: readonly CookedOut[]; desk: Desk }) {
  const { say } = useDays(desk), [last] = days;
  if (!last || last.verdict !== null || last.date <= addDays(desk.today, -ASKED_DAYS)) return null;
  return (
    <div class="made-ask">
      <p id="how">{`You cooked this ${/^(?:today|yesterday)$/.test(last.when) ? last.when : `on ${last.when}`}. How was it?`}</p>
      <ChipGroup labelledBy="how">{VERDICTS.map((v) => <Chip key={v.id} onClick={() => say(last, v.id)}>{v.label}</Chip>)}</ChipGroup>
    </div>
  );
}

/** Under the steps of a dish: the days it was cooked. */
export function Made({ days, desk }: { days: readonly CookedOut[]; desk: Desk }) {
  const { menu } = useDays(desk), [last] = days, history = histories(days.map((c, i) => ({ ...c, at: -i }))).get(last?.dish ?? "");
  if (!last) return null;
  return (
    <section class="made" aria-label="When you cooked it">
      <Disclosure title={historyText(history, desk.today)}>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="made-days" role="list">
          {days.map((c) => <li key={c.id}><span class="made-text"><span>{day(c)}</span>{about(c) && <span class="muted small"><Dots text={about(c)} /></span>}</span><More label={`More for ${c.when}`} items={menu(c)} /></li>)}
        </ul>
      </Disclosure>
    </section>
  );
}

/** All that was cooked: what is made most, then every day by month. */
export function CookedPage({ days, isMine, desk, onBack }: { days: readonly CookedOut[]; isMine: (id: string) => boolean; desk: Desk; onBack: () => void }) {
  const { menu } = useDays(desk), box = useRef<HTMLDivElement>(null);
  useEscape(onBack);
  const often = useMemo(() => { const names = new Map(days.map((c) => [c.dish, c.name])); return mostOften(histories(days.map((c, i) => ({ ...c, at: -i }))), OFTEN).filter(([id]) => isMine(id)).map(([id, h]) => ({ id, name: names.get(id) ?? "", ...h })); }, [days, isMine]);
  const chunk = useAutoChunk(days.length), shown = days.slice(0, chunk.shown), here = days.filter((c) => c.date.slice(0, 7) === desk.today.slice(0, 7));
  useListMotion(box, shown.map((c) => c.id));
  const monthName = (m: string): string => `${MONTHS[Number(m.slice(5)) - 1] ?? ""}${m.slice(0, 4) === desk.today.slice(0, 4) ? "" : ` ${m.slice(0, 4)}`}`;
  return (
    <>
      <Top title={here.length ? `You cooked ${timesText(here.length)} this month` : "What you cooked"} back={{ label: "All dishes", go: onBack }} />
      {!days.length ? <EmptyPanel icon="book" title="Nothing is written down yet" body="Cook a dish step by step and press Finish: the day is kept here, and you can say how it was." action={{ label: "Go to your dishes", onClick: onBack }} /> : (
        <>
          {often.length > 0 && (
            <section class="often-made" aria-labelledby="often">
              <h2 class="mini-home-label" id="often">You make these most</h2>
              <div class="often-tiles">
                {often.map((o) => <button key={o.id} type="button" class="often-tile" onClick={() => desk.openDish(o.id)}><KindTile size="lg" {...dishPicture(o.name)} /><Words class="often-name">{o.name}</Words><span class="muted small">{[counted(o.times, "time"), verdictText(o.verdict).toLowerCase()].filter(Boolean).join(", ")}</span></button>)}
              </div>
            </section>
          )}
          <div class="groups" ref={box}>
            {months(shown).map((m) => (
              <section key={m.month} aria-label={monthName(m.month)}>
                <div class="group-head"><h2>{monthName(m.month)}</h2></div>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                <ul class="rows mini-home-list" role="list">
                  {m.days.map((c) => {
                    const mine = isMine(c.dish);
                    return <li key={c.id} data-flip-key={c.id}><ListRow size="lg" wrap lead={<KindTile {...dishPicture(c.name)} />} title={<Words>{c.name}</Words>} tip={c.name} sub={<Dots text={[day(c), about(c), mine ? "" : "No longer in your dishes"].filter(Boolean).join(" · ")} />} onClick={mine ? () => desk.openDish(c.dish) : undefined} actions={<More label={`More for ${c.name}, ${c.when}`} items={menu(c)} />} /></li>;
                  })}
                </ul>
              </section>
            ))}
          </div>
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
        </>
      )}
    </>
  );
}

/** "I cooked this", for a day that was not followed step by step. */
export function MadeDialog({ dish, desk, onClose }: { dish: { id: string; name: string; serves: number }; desk: Desk; onClose: () => void }) {
  const [date, setDate] = useState(desk.today), [people, setPeople] = useState<number | null>(dish.serves), [verdict, setVerdict] = useState<Verdict | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function save(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try { const r = await call("cookbook.cooked.add.v1", { dish: dish.id, date, ...(people ? { servings: people } : {}), ...(verdict ? { verdict } : {}) }); onClose(); await desk.refresh(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`You cooked ${dish.name}`} width={400} typed={[date, people, verdict]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={() => void save()}>Save</Button></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="pair"><DateField label="Day" value={date} max={desk.today} onInput={(v) => { setDate(v); setError(""); }} /><NumberField label="People" value={people} min={1} max={LIMITS.serves} steppers onInput={(n) => { setPeople(n); setError(""); }} /></div>
        <div class="how"><p class="muted" id="how-dialog">How was it?</p><ChipGroup labelledBy="how-dialog">{VERDICTS.map((v) => <Chip key={v.id} pressed={verdict === v.id} onClick={() => setVerdict(verdict === v.id ? null : v.id)}>{v.label}</Chip>)}</ChipGroup></div>
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
