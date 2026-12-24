// The question to whoever a teammate says they paid: did it reach you? It stands above the group until it is answered. The balances
// count the payment from the start, so nothing waits for the answer; it is there so that both know.
import { Button, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { dayInWords } from "./days";
import { type Desk, type EntryOut, type GroupFull, minorOf, personCalled } from "./shared";
import { countWord, paymentWords } from "./words";

/** Asked at once. The others come up as these are answered. */
const AT_ONCE = 3;

export function DidItCome({ desk, group: g, onConfirm, onOpen }: { desk: Desk; group: GroupFull; onConfirm: (e: EntryOut) => void; onOpen: (e: EntryOut) => void }) {
  const box = useRef<HTMLElement>(null), answered = useRef(false);
  const me = g.people.find((p) => p.me)?.name, open = g.entries.filter((e) => e.confirmed === false && e.to === me), shown = open.slice(0, AT_ONCE), more = open.length - shown.length;
  useKeepFocus(box);
  useListMotion(box, shown.map((e) => e.id));
  // With the last answer the question goes, and the keyboard goes on from the top of the group.
  useEffect(() => {
    if (open.length || !answered.current) return;
    answered.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>("h1[tabindex]")?.focus({ preventScroll: true });
  }, [open.length]);
  if (!open.length) return null;
  return (
    <section ref={box} class="who" aria-labelledby="come">
      <h2 id="come">{open.length === 1 ? "Did this payment reach you?" : "Did these payments reach you?"}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="pays" role="list">
        {shown.map((e) => {
          const words = paymentWords(personCalled(g, e.from), personCalled(g, e.to)), amount = desk.say(minorOf(e.value, g.currency), g.currency);
          return (
            <li key={e.id} class="pay" data-flip-key={e.id}>
              <span class="pay-who">{words} <b class="num">{amount}</b> <span class="muted">{dayInWords(e.date, desk.today)}</span></span>
              <Button size="sm" kind="ghost" haspopup="dialog" label={`Open: ${words} ${amount}`} title="Look at it, change it or delete it" onClick={() => onOpen(e)}>Open</Button>
              <Button size="sm" label={`Confirm: ${words} ${amount}`} title="Say that it came" onClick={() => { answered.current = true; onConfirm(e); }}>Confirm</Button>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p class="muted">{`${countWord(more, "more payment")}.`}</p>}
    </section>
  );
}
