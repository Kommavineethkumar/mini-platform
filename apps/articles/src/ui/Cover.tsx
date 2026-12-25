// The front of the edition: what a wide window shows beside the list until something is opened. One line, one way in.
import { Button } from "@mini/kit";
import type { Post, SavedPage } from "../core/types";
import { Sun } from "./marks";
import { inOrder } from "./NewTab";
import type { Tab } from "./params";
import type { State } from "./store";
import { editionOf, mine, plural, savedGroup, savedTime, timeWords } from "./words";

export function Cover({ state, tab, onPost, onPage }: { state: State; tab: Tab; onPost: (p: Post) => void; onPage: (p: SavedPage) => void }) {
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const e = editionOf(state.news), first = inOrder(state).find((p) => !p.readAt);
  const stopped = mine(state.saved).filter((p) => savedGroup(p) === "left").sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))[0];
  const goOn = stopped && <><p class="cover-sub">You left off in this one, with {savedTime(stopped)}.</p><Button size="lg" onClick={() => onPage(stopped)}>Go on reading</Button></>;
  // Beside an empty list there is nothing to pick yet, so the line says what comes here instead.
  const beside = tab === "saved"
    ? mine(state.saved).length ? "Pick one to read it here, with or without a connection." : "What you save opens here, with or without a connection."
    : !state.sites.length ? "The posts of each site you follow open here."
    : tab === "new" ? "New posts come by themselves." : "Pick one to see all of its posts.";
  return (
    <section class="front mini-settle-sm" key={tab} aria-label="Start here">
      {tab === "new" && first ? <>
        <Sun done={1 - e.left / e.total} size={72} />
        <p class="cover-day">{today}</p>
        <p class="cover-line">{e.left === e.total ? `${plural(e.total, "new post")}${e.mixed ? "" : " to read"}` : `${e.left} of ${e.total} left${e.mixed ? "" : " to read"}`}</p>
        <p class="cover-sub">{`From ${plural(e.sites, "site")}, ${timeWords(e)}.`}</p>
        <div class="cover-go"><Button size="lg" onClick={() => onPost(first)}>{first.plays ? (e.left === e.total ? "Open the first" : "Open the next") : e.left === e.total ? "Start reading" : "Go on reading"}</Button></div>
      </> : tab !== "sites" && stopped ? <>
        <Sun done={0.5} size={72} />
        <p class="cover-line" dir="auto">{stopped.title}</p>
        {goOn}
      </> : <>
        <Sun done={1} size={72} />
        <p class="cover-day">{today}</p>
        <p class="cover-line">{tab === "new" ? (e.total ? "All read for now" : "A quiet day") : tab === "saved" ? "Your saved pages" : "The sites you follow"}</p>
        <p class="cover-sub">{beside}</p>
      </>}
    </section>
  );
}
