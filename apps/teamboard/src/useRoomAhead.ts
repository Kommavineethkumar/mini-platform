// What Schedule says of the people of this board, asked while Who has room is open and again when the reader comes back to it.
// See roomAhead.ts for what is read. No Schedule here, a refusal or no answer: the view counts tasks alone, and says so.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Person } from "./core";
import { callInstalled } from "./installed";
import { onBack } from "./onBack";
import { EVENTS, daysAsked, neverOpened, readAhead } from "./roomAhead";
import type { Ahead } from "./roomAhead";

/** `ahead`: null until it is known, and when it cannot be. `unopened`: this team's schedule was never opened on this computer. */
export function useRoomAhead(people: readonly Person[], meId: string, today: string): { ahead: Ahead | null; asking: boolean; unopened: boolean } {
  const [answer, setAnswer] = useState<{ day: string; said: unknown } | null>(null);
  useEffect(() => {
    let live = true, turn = 0;
    const ask = () => {
      const mine = ++turn;
      void Promise.resolve().then(() => callInstalled<unknown>(EVENTS, daysAsked(today))).catch(() => null)
        // What was read before stays when a later try fails: it is still what was last said.
        .then((said) => { if (live && mine === turn) setAnswer((was) => (said === null && was?.day === today ? was : { day: today, said })); });
    };
    ask();
    const off = onBack(ask);
    return () => { live = false; off(); };
  }, [today]);
  const said = answer?.day === today ? answer.said : null;
  const ahead = useMemo(() => (said === null ? null : readAhead(said, people, meId, today)), [said, people, meId, today]);
  return { ahead, asking: answer?.day !== today, unopened: neverOpened(said) };
}
