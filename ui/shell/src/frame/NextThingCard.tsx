// The next thing (labs.nextthing): the one suggestion the start page (the first empty pane) shows, with its because line,
// what the press opens, and two answers: the press itself and Not now. Nothing happens until you press, and the press
// only opens or arranges. When a desk or a season is offered first, that card stands alone
// (state/nextThingStore.ts `suggesting`), so the page never shows two.
import { Button } from "@mini/kit";
import { doWords, opensWords } from "../state/nextThing";
import { doNextThing, notNowNextThing, shownNextThing, useSuggestionUp } from "../state/nextThingStore";
import { appName } from "../state/sidebar";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";

/** When the card goes after an answer, keep the keyboard in the empty pane, not on the page body: on its first app button, or on the first
 *  thing in sight where the apps are further down. The page stays where it was read. */
export const keepHomeFocus = () => setTimeout(() => {
  if (document.activeElement && document.activeElement !== document.body) return;
  const inSight = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; };
  const app = document.querySelector<HTMLElement>(".slot-empty .home-app"), rows = [...document.querySelectorAll<HTMLElement>(".slot-empty :is(.home-ask-input, .home-row)")];
  (app && inSight(app) ? app : rows.find(inSight) ?? app)?.focus({ preventScroll: true });
}, 0);

export function NextThingCard() {
  const t = shownNextThing.value;
  useSuggestionUp(t !== null);
  useHomeCard("next", t && `${t.kind} ${t.title}`);
  if (!t) return null;
  return (
    <section class="next-thing" data-home-card="next" aria-labelledby="next-thing-title" aria-describedby="next-thing-because" data-next={t.kind}>
      <p class="next-thing-label">The next thing</p>
      <h2 class="next-thing-title" id="next-thing-title">{t.title}</h2>
      <p class="next-thing-because" id="next-thing-because">{t.because}</p>
      <p class="next-thing-opens">{opensWords(t, appName)}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => { void doNextThing(t).then((ok) => { if (!ok) keepHomeFocus(); }); }}>{doWords(t)}</Button>
        <Button size="sm" kind="ghost" onClick={() => { notNowNextThing(t); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
