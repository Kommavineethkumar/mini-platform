// What a card of a shared deck said before, under its edit dialog, and the cards that were taken out of the deck (earlier.ts).
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";
import { onDate } from "./CheckView";
import { counted, dayOf } from "./days";
import type { CardRow, Pair } from "./decks";
import { earlierRoom, type Former, formerOf, KEEP_DAYS, type TakenOut, takenOutOf, type Was, wasProblem } from "./earlier";
import { Words } from "./parts";
import { useTeamRoom } from "./teamRoom";
import type { TeamDecks } from "./useTeamDecks";

/** Of more than this, the ones taken out last are shown. */
const SHOWN = 50;

export interface Earlier {
  /** What it said before, the newest first. */
  of: (card: CardRow) => Former[];
  /** Taken out by anybody, and not in the deck again. */
  out: TakenOut[];
}
/** For the deck on screen. Empty for one that is not shared where the person is, for someone who may only look, and until its room answers. */
export function useEarlier(team: TeamDecks | undefined, shared: { id: string; place: string } | undefined, cards: readonly CardRow[] | undefined): Earlier {
  const link = team?.mayWrite && shared?.place === team.key ? shared : undefined;
  const { room, rs } = useTeamRoom<Was>(earlierRoom(link?.id ?? ""), link?.place, wasProblem);
  if (!link || !room || !cards) return { of: () => [], out: [] };
  return { of: (c) => (c.shared ? formerOf(rs.entries, c.shared.id, c) : []), out: takenOutOf(rs.entries, new Set(cards.flatMap((c) => c.shared?.id ?? [])), dayOf(Date.now())) };
}

const by = (f: Former, me: string, you: string) => (f.from === me ? you : <bdi>{f.by}</bdi>);

/** Under the two sides in the edit dialog. Taking one over fills them in, and Save card is still the person's to press. */
export function Before({ former, me, onUse }: { former: readonly Former[]; me: string; onUse: (pair: Pair) => void }) {
  if (!former.length) return null;
  return (
    <section class="before" aria-label="What it said before">
      <h3>What it said before</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list">
        {former.map((f) => (
          <li class="former" key={`${f.day} ${f.front} ${f.back}`}>
            <div><Words lines>{f.front}</Words><Words lines class="muted">{f.back}</Words><p class="muted">Until {by(f, me, "you")} changed it {onDate(f.day)}.</p></div>
            <Button size="sm" label={`Use this: ${f.front}`} onClick={() => onUse({ front: f.front, back: f.back })}>Use this</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TakenOutCards({ team, deck, out, tell, onClose }: { team: TeamDecks; deck: { id: string; name: string }; out: readonly TakenOut[]; tell: Tell; onClose: () => void }) {
  const [error, setError] = useState(""), busy = useRef(false);
  // The last one is back, here or by somebody else.
  useEffect(() => { if (!out.length) onClose(); }, [!out.length]);
  async function back(card: TakenOut) {
    if (busy.current) return;
    busy.current = true;
    try { const undo = await team.bringBack(deck.id, card); setError(""); tell(undo ? `${card.front} is back for everyone in ${team.place}.` : `Somebody put ${card.front} back already.`, undo); } catch (e) { setError(words(e)); }
    busy.current = false;
  }
  return (
    <Dialog title="Cards taken out" sub={`${deck.name}. They are kept for ${KEEP_DAYS} days.`} width={480} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      <div class="before">
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" aria-label="Cards taken out">
          {out.slice(0, SHOWN).map((c) => (
            <li class="former" key={c.card}>
              <div><Words lines>{c.front}</Words><Words lines class="muted">{c.back}</Words><p class="muted">{by(c, team.me, "You")} took it out {onDate(c.day)}.</p></div>
              <Button size="sm" label={`Put back: ${c.front}`} onClick={() => void back(c)}>Put back</Button>
            </li>
          ))}
          {out.length > SHOWN && <li class="muted">{`And ${counted(out.length - SHOWN, "card")} taken out before.`}</li>}
        </ul>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
