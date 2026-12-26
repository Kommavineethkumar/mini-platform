// What to begin a routine from. With none yet it is the Routines tab: up to three recipes that suit a schedule, each one press
// from its routine sheet with the days and time filled in (`suggested`), and the way to all the others. With the lab on
// (`labsWhen`), the ready-made ones that something starts (../ready/starts.ts) are in the same list, and behind one quiet row
// where there are routines already. The ones for what happens in the everyday apps (../ready/happened.ts) need no lab.
import { Button, Empty, Icon, LinkButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { scheduleThese, usesAgent } from "../gallery";
import { eventWhen } from "../events";
import type { Happened } from "../ready/happened";
import { type Start, startWords as ownWords } from "../ready/starts";
import { scheduleWords } from "../routineWords";
import { watchesPage } from "../watchPage";
import type { ActionInfo } from "./api";
import { useLab } from "./useLab";

interface Offer { id: string; title: string; says: string; agent: boolean; pick: () => void }
/** In sight before "Show more". */
const FIRST = 6;

export type Begin = Start | Happened;
const startWords = (s: Begin): string => ("event" in s ? `When ${eventWhen(s.event)}` : ownWords(s));
const startOffers = <T extends Begin>(starts: readonly T[], pick: (s: T) => void): Offer[] =>
  starts.map((s) => ({ id: s.id, title: s.title, says: startWords(s), agent: usesAgent(s.recipe), pick: () => pick(s) }));

function Offers({ offers }: { offers: readonly Offer[] }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const more = offers.length - FIRST;
  const cut = more > 1 && !all; // "Show 1 more" would take the room of the one
  // "Show more" goes away with its press: the first row it brought takes the focus.
  useLayoutEffect(() => { if (all) list.current?.querySelectorAll<HTMLElement>("button")[FIRST]?.focus(); }, [all]);
  return (
    <>
      <ul ref={list} class="pk">
        {(cut ? offers.slice(0, FIRST) : offers).map((o) => (
          <li key={o.id}>
            <button type="button" class="pk-row" onClick={o.pick}>
              <span class="pk-what"><span class="pk-t">{o.title}</span><span class="pk-d">{o.says}{o.agent ? ". Uses the Agent" : ""}</span></span>
              <Icon name="right" size={14} />
            </button>
          </li>
        ))}
      </ul>
      {cut && <LinkButton onClick={() => setAll(true)}>Show {more} more</LinkButton>}
    </>
  );
}

export function RoutineOffers({ recipes, actions, starts = [], onOffer, onStart, onBrowse }: { recipes: readonly Recipe[]; actions: readonly ActionInfo[]; starts?: readonly Begin[]; onOffer: (r: Recipe) => void; onStart?: (s: Begin) => void; onBrowse: () => void }) {
  const watching = useLab("labsPageWatch");
  const offers: Offer[] = [
    ...scheduleThese({ recipes: watching ? recipes : recipes.filter((r) => !watchesPage(r)), actions, routines: [] }).map((r) => ({ id: r.id, title: r.title, says: r.suggested ? scheduleWords(r.suggested) : "", agent: usesAgent(r), pick: () => onOffer(r) })),
    ...(onStart ? startOffers(starts, onStart) : []),
  ];
  if (!offers.length) return <Empty icon="clock" title="No routines yet" sub="Open a recipe and choose “Make it a routine” to run it on a schedule while Mini is open." action={<Button kind="primary" icon="wand" onClick={onBrowse}>Browse recipes</Button>} />;
  return (
    <Empty icon="clock" title="No routines yet" sub={`A routine runs a recipe by itself while Mini is open. ${starts.length ? "Choose one to begin with. Nothing runs until you save." : "Choose one to set its days and time."}`}
      action={<div class="rc-offers">
        <Offers offers={offers} />
        <Button kind="ghost" icon="wand" onClick={onBrowse}>Browse recipes</Button>
      </div>} />
  );
}

/** The ready-made ones where there are routines: one row, until it is opened. */
export function StartsFold({ starts, onStart }: { starts: readonly Begin[]; onStart: (s: Begin) => void }) {
  return (
    <details class="rc-more st-fold">
      <summary>Start from a ready-made one</summary>
      <div class="rc-more-body"><Offers offers={startOffers(starts, onStart)} /></div>
    </details>
  );
}

/** The ready-made ones that a search on the Recipes tab found too: each opens the sheet it opens under Routines. */
export function StartsFound({ starts, onStart }: { starts: readonly Start[]; onStart: (s: Start) => void }) {
  return (
    <section class="rc-sec st-found" aria-labelledby="rc-sec-starts">
      <div class="rc-sec-h"><h2 id="rc-sec-starts">Ready-made routines</h2></div>
      <Offers offers={startOffers(starts, onStart)} />
    </section>
  );
}

/** In the sheet of a ready-made one, under what it does: the rest of it, and what is good to know before it is saved. */
export function StartNote({ start }: { start: Start }) {
  return <div class="st-note rc-sub"><p>{start.recipe.description}{usesAgent(start.recipe) ? " Uses the Agent." : ""}</p>{start.tip && <p>{start.tip}</p>}</div>;
}
