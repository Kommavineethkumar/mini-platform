// The ideas of a shared trip that people want to do: a star to press beside each, how many pressed it, and who.
import { Avatar, Chip } from "@mini/kit";
import { useRef } from "preact/hooks";
import type { Entry } from "./plan";
import { useTicks, type Ticks } from "./parts";
import { want, type Desk } from "./shared";
import { names } from "./Together";
import type { TripOut } from "./worker";

const FACES = 3;

export const useWants = (data: TripOut, desk: Desk): Ticks<Entry> => useTicks(data, desk, (e) => !!e.iWant, (e, on) => want(data.trip.id, e.id, on));

export function Wants({ entry, wants }: { entry: Entry; /** Left out for who can only look. */ wants?: Ticks<Entry> }) {
  const others = entry.wants ?? [], mine = wants ? wants.on(entry) : !!entry.iWant, many = others.length + (mine ? 1 : 0);
  const all = [...(mine ? ["you"] : []), ...others], said = names(all), who = many > 0 ? `${said.charAt(0).toUpperCase()}${said.slice(1)} ${many === 1 && !mine ? "wants" : "want"} this` : "";
  return <>
    {others.length > 0 && <span class="tr-wants" title={who}><span class="tr-faces" aria-hidden="true">{others.slice(0, FACES).map((n, i) => <span key={`${n} ${i}`}><Avatar name={n} size={18} /></span>)}</span><span class="sr-only">{who}</span></span>}
    {wants ? <span data-col="want"><Chip icon="star" pressed={mine} count={many || undefined} label={`I want this: ${entry.text}`} title={who || "I want this"} onClick={() => wants.tick(entry, !mine)} /></span>
      : many > 0 && <Chip icon="star" count={many} title={who} />}
  </>;
}

/** The ideas come with the most wanted first. While they are on screen each keeps its place, and a new one goes last, so that no star
 *  moves away from under the pointer. */
export function useSteady(entries: readonly Entry[]): Entry[] {
  const order = useRef<string[]>([]), has = new Map(entries.map((e) => [e.id, e]));
  order.current = [...order.current.filter((id) => has.has(id)), ...entries.map((e) => e.id).filter((id) => !order.current.includes(id))];
  return order.current.flatMap((id) => has.get(id) ?? []);
}
