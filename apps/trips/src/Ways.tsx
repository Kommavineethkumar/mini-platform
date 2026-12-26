// How each of those who go on a shared trip gets there and, once everyone is there, home: who arrives when, and who has nothing booked yet.
import { Avatar, Button, ListRow, useListMotion } from "@mini/kit";
import { useRef } from "preact/hooks";
import type { Coming } from "./coming";
import { dots, TypeIcon } from "./parts";
import { names, type Someone } from "./people";
import { seatsText } from "./seats";
import { moveRows } from "./shared";

const FACES = 3;
const WORDS = { there: { title: "Getting there", none: "no way there yet", add: "Add how I get there" }, home: { title: "Getting home", none: "no way home yet", add: "Add how I get home" } } as const;

export function Ways({ coming: { way, ways, none, all }, people, onPick, onAdd, onRide }: { coming: Coming; people: readonly Someone[]; /** Brings a booking into sight. */ onPick: (booking: string) => void; /** Left out where the bookings can only be read. */ onAdd?: () => void; /** Takes a seat in the car of this booking. */ onRide?: (booking: string, driver?: string) => void }) {
  const say = WORDS[way], box = useRef<HTMLUListElement>(null);
  useListMotion(box, ways.map((w) => w.booking), { view: way });
  /** In the order they are named everywhere else, the person first. */
  const of = (ids: readonly string[]): Someone[] => people.filter((p) => ids.includes(p.id));
  const said = (some: readonly Someone[], most?: number): string => { const s = names(some.map((p) => (p.you ? "you" : p.name)), most); return s.charAt(0).toUpperCase() + s.slice(1); };
  const missing = of(none), me = missing.find((p) => p.you);
  return (
    <section class="tr-part" aria-label={say.title}>
      <header class="tr-part-head"><h2>{say.title}</h2>{all && <span class="tr-aside num">{`All there by ${all}`}</span>}</header>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {ways.length > 0 && <ul ref={box} role="list" class="tr-card mini-home-list" onKeyDown={moveRows}>
        {ways.map((w) => { const who = of(w.who), driver = people.find((p) => p.id === w.driver)?.name, ride = driver ? `Ride with ${driver}` : "Take a seat"; return <li key={w.booking} class="tr-way" data-flip-key={w.booking}>
          <ListRow size="lg" wrap title={said(who, 4)} sub={dots(w.text, w.title, !!w.free && seatsText(w.free))} onClick={() => onPick(w.booking)}
            lead={<span class="tr-kind"><TypeIcon type={w.type} /></span>}
            actions={<>{onRide && me && w.fits?.includes(me.id) && <span data-col="act"><Button size="sm" label={`${ride}: ${w.title}`} onClick={() => onRide(w.booking, driver)}>{ride}</Button></span>}<span class="tr-faces tr-way-faces" aria-hidden="true">{who.slice(0, FACES).map((p) => <span key={p.id}><Avatar name={p.name} size={22} /></span>)}</span></>} />
        </li>; })}
      </ul>}
      {missing.length > 0 && <div class="tr-tip tr-missing"><p class="tr-grow" aria-live="polite">{`${said(missing)} ${missing.length === 1 && !me ? "has" : "have"} ${say.none}.`}</p>{me && onAdd && <Button size="sm" haspopup="dialog" onClick={onAdd}>{say.add}</Button>}</div>}
    </section>
  );
}
