// Said before a teammate is asked who is away: until when, and who covers for them, to ask instead. See away.ts.
import { useEffect } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import { todayHere, untilWords, type DaysAway } from "./away";
import type { Person } from "./round";

/** `to`: who is about to be asked. `can`: who can still be asked, `me` cannot. */
export function AwayNote({ to, away, can, me, about, onInstead }: { to: readonly Person[]; away: DaysAway; can: readonly Person[] | undefined; me: string; /** The blocker, quoted. */ about: string; onInstead(p: Person, cover: Person): void }) {
  useEffect(() => away.want?.(), [away.want]);
  const today = todayHere();
  return <>{to.flatMap(p => {
    const off = away.on(p.id, today);
    if (!off) return [];
    const { cover } = off, until = untilWords(off, today), other = cover && !to.some(x => x.id === cover.id) && can?.find(x => x.id === cover.id);
    return [<div key={p.id} class="ask-line">
      <span role="status"><bdi>{p.name}</bdi> is away{until && ` ${until}`}.{cover && (cover.id === me ? " You cover for them." : <> <bdi>{cover.name}</bdi> covers.</>)}</span>
      {other && <LinkButton label={`Ask ${other.name} instead of ${p.name} about ${about}`} onClick={e => { if (e.detail < 2) onInstead(p, other); }}>{`Ask ${other.name} instead`}</LinkButton>}
    </div>];
  })}</>;
}
