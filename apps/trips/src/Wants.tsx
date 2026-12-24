// What people on a shared trip say of one thing: a button to press beside it, how many pressed it, and who. A star for an idea they want to do.
import { Avatar, Chip } from "@mini/kit";
import { useRef } from "preact/hooks";
import type { Entry } from "./plan";
import { useTicks, type Ticks } from "./parts";
import { want, type Desk } from "./shared";
import { names } from "./Together";
import type { TripOut } from "./worker";

const FACES = 3;

export const useWants = (data: TripOut, desk: Desk): Ticks<Entry> => useTicks(data, desk, (e) => !!e.iWant, (e, on) => want(data.trip.id, e.id, on));

/** `say`: what one of them, and what several of them, say of it. `onTick` is left out for who can only look. */
export function Votes({ icon, others, mine, say: [one, more], label, hint, words, onTick }: { /** Left out where the kit's own tick on a pressed button says enough. */ icon?: "star" | "check"; others: readonly string[]; mine: boolean; say: [string, string]; label: string; hint: string; /** On the button, beside its icon. */ words?: string; onTick?: () => void }) {
  const many = others.length + (mine ? 1 : 0);
  const all = [...(mine ? ["you"] : []), ...others], said = names(all), who = many > 0 ? `${said.charAt(0).toUpperCase()}${said.slice(1)} ${many === 1 && !mine ? one : more}` : "";
  return <>
    {others.length > 0 && <span class="tr-wants" title={who}><span class="tr-faces" aria-hidden="true">{others.slice(0, FACES).map((n, i) => <span key={`${n} ${i}`}><Avatar name={n} size={18} /></span>)}</span><span class="sr-only">{who}</span></span>}
    {onTick ? <span data-col="want"><Chip icon={icon} pressed={mine} count={many || undefined} label={label} title={who || hint} onClick={onTick}>{words}</Chip></span>
      : many > 0 && <Chip icon={icon} count={many} title={who} />}
  </>;
}
export function Wants({ entry, wants }: { entry: Entry; /** Left out for who can only look. */ wants?: Ticks<Entry> }) {
  const mine = wants ? wants.on(entry) : !!entry.iWant;
  return <Votes icon="star" others={entry.wants ?? []} mine={mine} say={["wants this", "want this"]} label={`I want this: ${entry.text}`} hint="I want this" onTick={wants && (() => wants.tick(entry, !mine))} />;
}

/** The ideas come with the most wanted first. While they are on screen each keeps its place, and a new one goes last, so that no star
 *  moves away from under the pointer. */
export function useSteady(entries: readonly Entry[]): Entry[] {
  const order = useRef<string[]>([]), has = new Map(entries.map((e) => [e.id, e]));
  order.current = [...order.current.filter((id) => has.has(id)), ...entries.map((e) => e.id).filter((id) => !order.current.includes(id))];
  return order.current.flatMap((id) => has.get(id) ?? []);
}
