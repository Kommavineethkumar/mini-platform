// The next thing (labs.nextthing): the one suggestion the start page (the first empty pane) shows, with its because line,
// what the press opens, and two answers: the press itself and Not now. Nothing happens until you press, and the press
// only opens or arranges. When Mise en place has a desk to offer, its card stands alone, so the page never shows two.
import { Button } from "@mini/kit";
import { doWords, opensWords } from "../state/nextThing";
import { doNextThing, notNowNextThing, theNextThing } from "../state/nextThingStore";
import { miseTop } from "../state/miseStore";
import { appName } from "../state/sidebar";
import "./nextThing.css";

/** When the card goes after an answer, keep the keyboard in the empty pane (its first app button), not on the page body. */
const keepFocus = () => setTimeout(() => {
  if (document.activeElement && document.activeElement !== document.body) return;
  document.querySelector<HTMLElement>(".slot-empty .apps .btn")?.focus();
}, 0);

export function NextThingCard() {
  const t = theNextThing.value;
  if (!t || miseTop.value) return null;
  return (
    <section class="next-thing" aria-labelledby="next-thing-title" aria-describedby="next-thing-because" data-next={t.kind}>
      <p class="next-thing-label">The next thing</p>
      <h2 class="next-thing-title" id="next-thing-title">{t.title}</h2>
      <p class="next-thing-because" id="next-thing-because">{t.because}</p>
      <p class="next-thing-opens">{opensWords(t, appName)}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => { void doNextThing(t).then((ok) => { if (!ok) keepFocus(); }); }}>{doWords(t)}</Button>
        <Button size="sm" kind="ghost" onClick={() => { notNowNextThing(t); keepFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
