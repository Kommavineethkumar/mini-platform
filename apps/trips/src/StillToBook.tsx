// What is not booked yet, over the bookings. On a shared trip somebody says that they will do it, so nobody books it twice.
import { Avatar, Button, IconButton } from "@mini/kit";
import { AddSection, dots, TypeIcon } from "./parts";
import { plural } from "./core";
import { names, type Someone } from "./people";
import { moveRows } from "./shared";
import type { BookingOut } from "./worker";

export function StillToBook({ items, people = [], onAdd, onTake, onBooked, onMenu }: { items: readonly BookingOut[]; /** On a shared trip. */ people?: readonly Someone[]; /** Left out, like the ones below, where the bookings can only be read. */ onAdd?: (text: string) => Promise<void>; onTake?: (b: BookingOut) => void; onBooked?: (b: BookingOut) => void; onMenu?: (e: MouseEvent, b: BookingOut) => void }) {
  const shared = people.length > 0, free = items.filter((b) => !b.taker).length;
  const row = (b: BookingOut) => {
    const who = people.find((p) => p.id === b.taker), its = b.for && people.filter((p) => b.for?.includes(p.id));
    const status = shared && (b.taker ? `${who?.you ? "You" : (who?.name ?? "Someone")} will book it` : "Nobody will book it yet");
    const about = dots(status || undefined, b.from && b.when, its?.length ? `For ${names(its.map((p) => (p.you ? "you" : p.name)))}` : undefined, b.place);
    return (
      <li key={b.id} class="tr-tobook" data-id={b.id} data-flip-key={b.id} tabIndex={-1} aria-label={b.title}>
        <span class="tr-grow tr-bring">
          {!shared ? <span class="tr-kind"><TypeIcon type={b.type} /></span> : b.taker ? <Avatar name={who?.name ?? "?"} size={20} /> : <span class="tr-nobody" aria-hidden="true" />}
          <span class="tr-grow">{b.title}{about && <span class="muted tr-small num">{about}</span>}{b.note && <span class="tr-note tr-small">{b.note}</span>}</span>
          {shared && !b.taker ? onTake && <span data-col="act"><Button size="sm" label={`I’ll book it: ${b.title}`} onClick={() => onTake(b)}>I’ll book it</Button></span>
            : (!shared || who?.you) && onBooked && <span data-col="act"><Button size="sm" haspopup="dialog" label={`I booked it: ${b.title}`} onClick={() => onBooked(b)}>I booked it</Button></span>}
        </span>
        {onMenu && <span data-col="menu"><IconButton icon="more" label={`More for ${b.title}`} haspopup="menu" onClick={(e: MouseEvent) => onMenu(e, b)} /></span>}
      </li>
    );
  };
  return (
    <AddSection title="Still to book" add="Add something to book" placeholder="Hotel in Pisa" onAdd={onAdd}
      aside={shared && items.length > 0 && <span class="tr-aside num">{free ? `${plural(free, "thing")} without anyone` : "All taken"}</span>}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {items.length > 0 ? <ul role="list" class="tr-card mini-home-list tr-pack" onKeyDown={moveRows}>{items.map(row)}</ul>
        : <p class="tr-tip">{shared ? "Add what nobody has booked yet, like a hotel. Then somebody says they will book it." : "Add what you have not booked yet, like a hotel, so nothing is forgotten."}</p>}
    </AddSection>
  );
}
