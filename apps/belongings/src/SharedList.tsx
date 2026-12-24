// What the team shares: what waits for this person, what they have now, and everything there is. A row opens its thing; where one press
// is all it needs, the press is in the row.
import { Button, EmptyPanel, Field, IconButton, ListRow, Skeleton, useAutoChunk, useKeepFocus, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { faultText, has, needsMe, type AskRow, type Row, rowText, search, stateText, sumText, wants } from "./equipment";
import { useOpensRest } from "./motion";
import { Dots, moveRows } from "./ThingList";
import type { Equipment } from "./useEquipment";

const SEARCH_FROM = 8;
const SHOWN = 4;

export interface SharedActions {
  onOpen: (row: Row, keyboard: boolean) => void; onAdd: () => void;
  onTake: (row: Row) => void; onBack: (row: Row) => void; onHand: (row: Row, to: AskRow) => void; onWorks: (row: Row) => void; onRemind: () => void;
}
const keyboard = (e: Event) => (e as MouseEvent).detail === 0;

/** One sentence in place of the list, or above it, about what cannot be done now. */
export function TeamNote({ shared }: { shared: Equipment }) {
  const { team } = shared;
  const words = shared.state === "offline" ? `The things ${team} shares could not be opened. They come back when you are online again.`
    : shared.state === "slow" ? `Opening what ${team} shares is taking longer than usual.`
    : shared.state === "removed" ? `You no longer have access to what ${team} shares.`
    : shared.stale ? "You are offline. This is the list as it was last read here, so nothing can be changed just now."
    : shared.viewOnly ? `You can look at what ${team} shares. Taking a thing or adding one needs edit access to the workspace.` : "";
  return <p class="hint bl-note" role="status">{words}</p>;
}

export function SharedList({ shared, today, openKey, onOpen, onAdd, onTake, onBack, onHand, onWorks, onRemind }: SharedActions & { shared: Equipment; today: string; openKey: string | null }) {
  const { rows, me, can, state, team } = shared;
  const [query, setQuery] = useState(""), [allWaiting, setAllWaiting] = useState(false);
  const groups = useRef<HTMLDivElement>(null);
  useKeepFocus(groups);
  const shown = useMemo(() => search(rows, query), [rows, query]);
  const chunk = useAutoChunk(shown.length, { resetKey: query });
  const looking = !!query.trim();
  const waiting = looking ? [] : rows.filter((r) => needsMe(r, me, today));
  const withMe = looking ? [] : rows.filter((r) => has(r.item, me) && !waiting.includes(r));
  // What was taken or handed over is seen to go from one group to the other.
  const waits = useRef<HTMLUListElement>(null);
  useListMotion(groups, ([["waiting", waiting], ["mine", withMe], ["all", shown]] as const).flatMap(([section, all]) => all.map((r) => `${section}:${r.key}`)), { view: query, ready: state === "ready" });
  useOpensRest(waits, allWaiting, SHOWN);
  if (state === "opening") return <div class="bl-wait" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>;
  if (state !== "ready") return <TeamNote shared={shared} />;

  const add = { label: "Add a shared thing", onClick: onAdd, haspopup: "dialog" as const };
  if (rows.length === 0) return <>
    <EmptyPanel fill level={2} icon="users" title={`What does ${team} share?`} body="The projector, the test phones, the good camera. Everyone sees who has each one, takes it, and says when it is back." {...(can ? { action: add } : {})} />
    <TeamNote shared={shared} />
  </>;

  const lineOf = (row: Row, section: "waiting" | "mine" | "all") => {
    const why = section === "waiting" ? needsMe(row, me, today) : null;
    if (why === "asks") { const [a, ...more] = row.asks.filter((x) => x.id !== me.id); return `${a?.name} asks for it${a?.note ? `: ${a.note}` : ""}${more.length ? ` · ${more.length} more` : ""}`; }
    if (why === "next") { const b = wants(row.item, today); return b ? `${b.name} has booked it from ${b.from <= today ? "today" : "tomorrow"}` : ""; }
    if (why === "fault") return `Does not work. ${faultText(row.item, me, today)}`;
    if (why === "free") return "Free now. You asked for it.";
    return section === "all" ? rowText(row, me, today) : stateText(row.item, me, today);
  };
  const act = (row: Row, section: "waiting" | "mine" | "all"): ComponentChildren => {
    if (!can || section === "all") return undefined;
    const why = section === "waiting" ? needsMe(row, me, today) : null, first = row.asks.find((x) => x.id !== me.id);
    return <span data-col="act">{why === "asks" && first
      // Handing over what someone else has would say it changed hands when it did not.
      ? (!row.item.holder || has(row.item, me)) && <Button size="sm" label={`Hand ${row.item.name} to ${first.name}`} onClick={() => onHand(row, first)}>Hand it over</Button>
      : why === "fault" ? <Button size="sm" label={`${row.item.name} works again`} onClick={() => onWorks(row)}>It works again</Button>
      : why === "free" || why === "booked" ? <Button size="sm" label={`Take ${row.item.name}`} onClick={() => onTake(row)}>Take it</Button>
      : <Button size="sm" label={`${row.item.name} is back`} onClick={() => onBack(row)}>It's back</Button>}</span>;
  };
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const list = (all: readonly Row[], section: "waiting" | "mine" | "all") => <ul role="list" ref={section === "waiting" ? waits : undefined} class="bl-card">{all.map((r) => (
    <li key={r.key} data-flip-key={`${section}:${r.key}`} data-id={section === "all" ? r.key : undefined}>
      <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={(e) => onOpen(r, keyboard(e))} title={r.item.name} sub={<Dots text={lineOf(r, section)} />}
        lead={<span class="bl-thumb" data-out={r.item.holder ? "" : undefined} aria-hidden="true">{r.picture ? <img src={r.picture} alt="" /> : [...r.item.name][0]?.toUpperCase()}</span>} actions={act(r, section)} />
    </li>))}</ul>;

  return <>
    <header class="bl-head"><p class="bl-sum">{sumText(rows)}</p>{can && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onAdd}>{add.label}</Button>}
      <IconButton icon="bell" label="Remind me in the morning" haspopup="dialog" onClick={onRemind} /></header>
    <TeamNote shared={shared} />
    {(rows.length >= SEARCH_FROM || looking) && <div class="bl-filters"><Field ariaLabel={`Search what ${team} shares`} type="search" icon="search" placeholder="Search" value={query} onInput={setQuery} /></div>}
    {/* Nothing found is said by the panel below. */}
    <p class="sr-only" role="status">{looking && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} found` : ""}</p>
    {shown.length === 0 ? <EmptyPanel size="compact" icon="search" announce title="Nothing fits" action={{ label: "Show all things", onClick: () => setQuery("") }} />
      // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
      : <div ref={groups} class="bl-groups" onKeyDown={moveRows}>
        {waiting.length > 0 && <section aria-labelledby="bl-s-wait"><h2 id="bl-s-wait" class="bl-group" data-first>For you</h2>{list(allWaiting ? waiting : waiting.slice(0, SHOWN), "waiting")}
          {!allWaiting && waiting.length > SHOWN && <Button size="sm" kind="ghost" class="bl-more" onClick={() => setAllWaiting(true)}>{`Show all ${waiting.length}`}</Button>}</section>}
        {withMe.length > 0 && <section aria-labelledby="bl-s-mine"><h2 id="bl-s-mine" class="bl-group">You have</h2>{list(withMe, "mine")}</section>}
        <section aria-labelledby="bl-s-all"><h2 id="bl-s-all" class={waiting.length + withMe.length ? "bl-group" : "sr-only"}>Everything shared</h2>{list(shown.slice(0, chunk.shown), "all")}
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="bl-sentinel" aria-hidden="true" />}</section>
      </div>}
  </>;
}
