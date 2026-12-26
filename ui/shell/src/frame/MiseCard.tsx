// Mise en place (labs.mise): the desk an empty pane offers before a known moment, with the reason, a miniature of the
// panes it would set, and three answers: Set it up (one undo step, Put it back in the toast and the palette), Not now
// and Never for this. Nothing happens until you press; it only ever arranges panes.
import { Button } from "@mini/kit";
import { miseApps, type MiseProposal } from "../state/mise";
import { neverForMise, notNowMise, setUpMise } from "../state/miseStore";
import { shownMise, useSuggestionUp } from "../state/nextThingStore";
import type { Room } from "../state/rooms";
import { appName } from "../state/sidebar";
import { Miniature } from "./sidebar/Miniature";
import { useHomeCard } from "./homeMoves";
import "./sidebar/rooms.css";
import "./mise.css";

/** A proposal drawn as a room, so the miniature reads the same as the Rooms list. */
function asRoom(p: MiseProposal): Room {
  return {
    id: p.roomId ?? `mise_${p.key}`, name: p.name, layout: p.layout, tabs: {}, members: [], focus: "c0", zoom: null, origin: "layout",
    pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
  };
}

/** When the card goes after an answer, keep the keyboard in the empty pane (its first app button), not on the page body. */
const keepFocus = () => setTimeout(() => {
  if (document.activeElement && document.activeElement !== document.body) return;
  document.querySelector<HTMLElement>(".slot-empty .home-app")?.focus();
}, 0);

/** The card for the best proposal now, or nothing (also while the season's offer comes first). */
export function MiseCard() {
  const p = shownMise.value;
  useSuggestionUp(p !== null);
  useHomeCard("mise", p?.key);
  if (!p) return null;
  const id = "mise-title";
  return (
    <section class="mise" data-home-card="mise" aria-labelledby={id} aria-describedby="mise-because" data-mise={p.source.kind}>
      <div class="mise-mini"><Miniature room={asRoom(p)} size="small" /></div>
      <h2 class="mise-title" id={id}>{p.title}</h2>
      <p class="mise-because" id="mise-because">{p.because}</p>
      <p class="mise-apps">Opens {miseApps(p.layout, appName)}. It only arranges panes, and nothing is sent.</p>
      <div class="mise-acts">
        <Button size="sm" kind="primary" onClick={() => setUpMise(p)}>Set it up</Button>
        <Button size="sm" kind="ghost" onClick={() => { notNowMise(p); keepFocus(); }}>Not now</Button>
        <Button size="sm" kind="ghost" onClick={() => { neverForMise(p); keepFocus(); }}>Never for this</Button>
      </div>
    </section>
  );
}
