// What the team shares: what waits for this person, what they have now, and everything there is. A row opens its thing; where one press
// is all it needs, the press is in the row.
import { AskForAccess, Button, EmptyPanel, SearchField, IconButton, KindTile, ListRow, MenuItem, Popover, ProgressLine, Skeleton, useAutoChunk, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { dueText } from "./care";
import { type Check, checkText, lookText, lostText, tally, tallyText } from "./check";
import { faultText, has, needsMe, type AskRow, type Row, rowText, search, stateText, sumText, wants } from "./equipment";
import { keepers, mayLookAfter, offerText } from "./keeper";
import { useOpensRest } from "./motion";
import { Dots, NamedTile, Rows } from "./ThingList";
import { recallText } from "./recall";
import type { Equipment } from "./useEquipment";
import { type WantRow, wantsFor, wantText } from "./wanted";

const SEARCH_FROM = 8;
const SHOWN = 4;
const MENU = 270;

export interface SharedActions {
  onOpen: (row: Row, keyboard: boolean) => void; onAdd: () => void;
  onTake: (row: Row) => void; onBack: (row: Row) => void; onHand: (row: Row, to: AskRow) => void; onWorks: (row: Row) => void; onRemind: () => void; onCopy: () => void; onLooked: (row: Row, there: boolean) => void; onCheck: () => void; onEndCheck: () => void; onLookAfter: (row: Row) => void; onCared: (row: Row) => void; onStepBack: () => void; onWant: (what: string) => void; onHaveOne: (want: WantRow) => void; onEndWant: (want: WantRow) => void;
}
type Section = "waiting" | "mine" | "keep" | "all";
const keyboard = (e: Event) => (e as MouseEvent).detail === 0;

/** One sentence in place of the list, or above it, about what cannot be done now. */
export function TeamNote({ shared }: { shared: Equipment }) {
  const { team } = shared;
  const words = shared.state === "offline" ? `The things ${team} shares could not be opened. They come back when you are online again.`
    : shared.state === "slow" ? `Opening what ${team} shares is taking longer than usual.`
    : shared.state === "removed" ? `You no longer have access to what ${team} shares.`
    : shared.stale ? "You are offline. This is the list as it was last read here, so nothing can be changed just now."
    : shared.viewOnly ? `You can look at what ${team} shares. Taking a thing or adding one needs edit access to the workspace.` : "";
  const ask = shared.state === "ready" && !shared.stale && shared.viewOnly;
  return <p class="hint bl-note" role="status">{words}{ask && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>;
}

/** How far everyone is with looking for the team's things. */
function CheckNote({ check, rows, shared: { me, can }, today, left, onLeft, onEnd }: { check: Check; rows: readonly Row[]; shared: Equipment; today: string; left: boolean; onLeft: (on: boolean) => void; onEnd: () => void }) {
  const t = tally(rows), open = t.left + t.lost;
  return <section class="bl-look" aria-label="Check what is where">
    <p>{`${checkText(check, me, today)} `}<span role="status">{tallyText(t)}</span></p>
    <ProgressLine value={t.all ? (t.all - t.left) / t.all : 1} label="Looked for" color="var(--accent)" />
    <div class="bl-acts">
      {(open > 0 || left) && <Button size="sm" onClick={() => onLeft(!left)}>{left ? "Show all things" : `Show the ${open === 1 ? "one" : open} still to find`}</Button>}
      {can && (me.manages || check.id === me.id) && <Button size="sm" kind={t.left ? "ghost" : undefined} onClick={onEnd}>{t.left ? "End the check" : "Done"}</Button>}
    </div>
  </section>;
}

export function SharedList({ shared, today, openKey, onOpen, onAdd, onTake, onBack, onHand, onWorks, onRemind, onCopy, onLooked, onCheck, onEndCheck, onLookAfter, onCared, onStepBack, onWant, onHaveOne, onEndWant }: SharedActions & { shared: Equipment; today: string; openKey: string | null }) {
  const { rows, me, can, state, team } = shared;
  const [query, setQuery] = useState(""), [allWaiting, setAllWaiting] = useState(false), [left, setLeft] = useState(false), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const groups = useRef<HTMLDivElement>(null);
  // Only what nobody has looked for yet, or looked for in vain.
  const onlyLeft = left && !!shared.check;
  const shown = useMemo(() => search(onlyLeft ? rows.filter((r) => r.look || r.last?.not) : rows, query), [rows, query, onlyLeft]);
  const chunk = useAutoChunk(shown.length, { resetKey: `${onlyLeft} ${query}` });
  const looking = !!query.trim() || onlyLeft;
  const waiting = looking ? [] : rows.filter((r) => needsMe(r, me, today));
  const withMe = looking ? [] : rows.filter((r) => has(r.item, me) && !waiting.includes(r));
  // What needs somebody to look after it, asked of everyone: of no use to those who may only look, or who look after it now.
  const toKeep = looking || !can ? [] : rows.filter((r) => r.offer && mayLookAfter(r, me) && !waiting.includes(r) && !withMe.includes(r));
  const asked = looking ? [] : wantsFor(shared.wants, me, can);
  // What was taken or handed over is seen to go from one group to the other.
  const waits = useRef<HTMLUListElement>(null);
  useListMotion(groups, [...([["waiting", waiting], ["mine", withMe], ["keep", toKeep], ["all", shown]] as const).flatMap(([section, all]) => all.map((r) => `${section}:${r.key}`)), ...asked.map((w) => w.key)], { view: query, ready: state === "ready" });
  useOpensRest(waits, allWaiting, SHOWN);
  if (state === "opening") return <div class="bl-wait" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>;
  if (state !== "ready") return <TeamNote shared={shared} />;

  const pick = (what: () => void) => () => { setMenu(null); what(); };
  const add = { label: "Add a shared thing", onClick: onAdd, haspopup: "dialog" as const };
  if (rows.length === 0 && asked.length === 0) return <>
    <EmptyPanel fill level={2} icon="users" title={`What does ${team} share?`} body="The projector, the test phones, the good camera. Everyone sees who has each one, takes it, and says when it is back." {...(can ? { action: add, secondary: { label: "Ask who has a thing", onClick: () => onWant(""), haspopup: "dialog" as const } } : {})} />
    <TeamNote shared={shared} />
  </>;

  const lineOf = (row: Row, section: Section) => {
    const why = section === "waiting" ? needsMe(row, me, today) : null;
    if (why === "asks") { const [a, ...more] = row.asks.filter((x) => x.id !== me.id); return `${a?.name} asks for it${a?.note ? `: ${a.note}` : ""}${more.length ? ` · ${more.length} more` : ""}`; }
    if (why === "recall") return recallText(row, me, today);
    if (why === "next") { const b = wants(row.item, today); return b ? `${b.name} has booked it from ${b.from <= today ? "today" : "tomorrow"}` : ""; }
    if (why === "fault") return `Does not work. ${faultText(row.item, me, today)}`;
    if (why === "lost") return lostText(row, me, today);
    if (why === "care" && row.care) return `${row.care.what}. ${dueText(row.care, today)}`;
    if (why === "look") return [lookText(row.item), row.item.holder ? "" : row.item.place].filter(Boolean).join(" · ");
    if (why === "free") return "Free now. You asked for it.";
    if (section === "keep") return offerText(row, me);
    return section === "all" ? rowText(row, me, today) : stateText(row.item, me, today);
  };
  const act = (row: Row, section: Section): ComponentChildren => {
    if (!can || section === "all") return undefined;
    if (section === "keep") return <span data-col="act"><Button size="sm" label={`I'll look after ${row.item.name}`} onClick={() => onLookAfter(row)}>I'll look after it</Button></span>;
    const why = section === "waiting" ? needsMe(row, me, today) : null, first = row.asks.find((x) => x.id !== me.id);
    return <span data-col="act">{why === "asks" && first
      // Handing over what someone else has would say it changed hands when it did not.
      ? (!row.item.holder || has(row.item, me)) && <Button size="sm" label={`Hand ${row.item.name} to ${first.name}`} onClick={() => onHand(row, first)}>Hand it over</Button>
      : why === "fault" ? <Button size="sm" label={`${row.item.name} works again`} onClick={() => onWorks(row)}>It works again</Button>
      : why === "lost" ? <Button size="sm" label={`I found ${row.item.name}`} onClick={() => onLooked(row, true)}>I found it</Button>
      : why === "care" ? <Button size="sm" label={`${row.item.name}: ${row.care?.what}, done today`} onClick={() => onCared(row)}>Done today</Button>
      : why === "look" ? <Button size="sm" label={has(row.item, me) ? `I still have ${row.item.name}` : `${row.item.name} is there`} onClick={() => onLooked(row, true)}>{has(row.item, me) ? "I have it" : "It is there"}</Button>
      : why === "free" || why === "booked" ? <Button size="sm" label={`Take ${row.item.name}`} onClick={() => onTake(row)}>Take it</Button>
      : <Button size="sm" label={`${row.item.name} is back`} onClick={() => onBack(row)}>It's back</Button>}</span>;
  };
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const list = (all: readonly Row[], section: Section) => <ul role="list" ref={section === "waiting" ? waits : undefined} class="bl-card mini-home-list">{all.map((r) => (
    <li key={r.key} data-flip-key={`${section}:${r.key}`} data-id={section === "all" ? r.key : undefined}>
      <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={(e) => onOpen(r, keyboard(e))} title={r.item.name} sub={<Dots text={lineOf(r, section)} />}
        lead={r.picture ? <span class="bl-thumb" aria-hidden="true"><img src={r.picture} alt="" /></span> : <NamedTile name={r.item.name} />} actions={act(r, section)} />
    </li>))}</ul>;
  const wantRow = (w: WantRow) => {
    const { key, want: { id, what }, got } = w, own = id === me.id;
    return <li key={key} data-flip-key={key}>
      <ListRow size="lg" wrap title={what} sub={wantText(w, me, today)} lead={<KindTile icon="search" />}
        actions={can && <span class="bl-want" data-col="act">{!own ? <Button size="sm" haspopup="dialog" label={`I have one: ${what}`} onClick={() => onHaveOne(w)}>I have one</Button> : got && <Button size="sm" label={`Show ${got.item.name}`} onClick={(e) => onOpen(got, keyboard(e))}>Show it</Button>}
          {own && <IconButton icon="x" label={`I no longer need it: ${what}`} onClick={() => onEndWant(w)} />}</span>} />
    </li>;
  };

  return <>
    <header class="bl-head"><p class="bl-sum mini-home-figure">{rows.length ? sumText(rows) : "Nothing shared yet"}</p>{can && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onAdd}>{add.label}</Button>}
      {can ? <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 }); }} />
        : <IconButton icon="bell" label="Remind me in the morning" haspopup="dialog" onClick={onRemind} />}</header>
    <TeamNote shared={shared} />
    {shared.check && <CheckNote check={shared.check} rows={rows} shared={shared} today={today} left={onlyLeft} onLeft={setLeft} onEnd={onEndCheck} />}
    {(rows.length >= SEARCH_FROM || looking) && <div class="bl-filters"><SearchField label={`Search what ${team} shares`} placeholder="Search" value={query} onInput={setQuery} /></div>}
    {/* Nothing found is said by the panel below. */}
    <p class="sr-only" role="status">{looking && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} found` : ""}</p>
    {looking && shown.length === 0 ? <EmptyPanel size="compact" icon="search" announce title={onlyLeft && !query.trim() ? "All of it was found" : "Nothing fits"} action={{ label: "Show all things", onClick: () => { setQuery(""); setLeft(false); } }}
        {...(can && query.trim() ? { secondary: { label: "Ask who has one", onClick: () => onWant(query.trim()), haspopup: "dialog" as const } } : {})} />
      : <Rows box={groups}>
        {waiting.length > 0 && <section aria-labelledby="bl-s-wait"><h2 id="bl-s-wait" class="bl-group mini-home-label" data-first>For you</h2>{list(allWaiting ? waiting : waiting.slice(0, SHOWN), "waiting")}
          {!allWaiting && waiting.length > SHOWN && <Button size="sm" kind="ghost" class="bl-more" onClick={() => setAllWaiting(true)}>{`Show all ${waiting.length}`}</Button>}</section>}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {asked.length > 0 && <section aria-labelledby="bl-s-want"><h2 id="bl-s-want" class="bl-group mini-home-label" data-first={waiting.length ? undefined : ""}>Who has one?</h2><ul role="list" class="bl-card mini-home-list">{asked.map(wantRow)}</ul></section>}
        {withMe.length > 0 && <section aria-labelledby="bl-s-mine"><h2 id="bl-s-mine" class="bl-group mini-home-label">You have</h2>{list(withMe, "mine")}</section>}
        {toKeep.length > 0 && <section aria-labelledby="bl-s-keep"><h2 id="bl-s-keep" class="bl-group mini-home-label">{toKeep.length === 1 ? "Needs someone to look after it" : "Need someone to look after them"}</h2>{list(toKeep, "keep")}</section>}
        {shown.length > 0 && <section aria-labelledby="bl-s-all"><h2 id="bl-s-all" class={waiting.length + asked.length + withMe.length + toKeep.length ? "bl-group" : "sr-only"}>Everything shared</h2>{list(shown.slice(0, chunk.shown), "all")}
          {chunk.hasMore && <div ref={chunk.sentinelRef} class="bl-sentinel" aria-hidden="true" />}</section>}
      </Rows>}
    {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More" onClose={() => setMenu(null)}>
      <MenuItem icon="search" onClick={pick(() => onWant(""))}>Ask who has a thing</MenuItem>
      {me.manages && !shared.check && rows.length > 0 && <MenuItem icon="eye" onClick={pick(onCheck)}>Check what is where</MenuItem>}
      {keepers(rows, me).length > 0 && <MenuItem icon="users" onClick={pick(onStepBack)}>{me.manages ? "Find someone to look after things" : "Find someone to look after yours"}</MenuItem>}
      {rows.length > 0 && <MenuItem icon="copy" onClick={pick(onCopy)}>Copy as text</MenuItem>}
      <MenuItem icon="bell" onClick={pick(onRemind)}>Remind me in the morning</MenuItem>
    </Popover>}
  </>;
}
