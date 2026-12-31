// What the team pays for: what has to be decided or cancelled, what runs on, and what is over folded away.
import { AskForAccess, Button, Disclosure, EmptyPanel, SearchField, IconButton, ListRow, Skeleton, useListMotion, RollingFigures } from "@mini/kit";
import { mini } from "@mini/sdk";
import { Fragment } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { AheadPart } from "./AheadPart";
import { worthLooking } from "./ahead";
import { asksFirst } from "./asking";
import { Rows } from "./BillList";
import { dateText, rhythmText, spokenDates, whenText } from "./days";
import { keeperText, offerText, wantsKeeper } from "./keeper";
import { isOver, limitText } from "./limit";
import { capital } from "./outlook";
import { Price, sayPrice, sayYear } from "./Price";
import { byText, changeText, countText, freeText, holds, howOften, looksAfter, newPrice, type Row, search, stateText, useText, yearly } from "./teamSubs";
import type { TeamSubs } from "./useTeamSubs";
import { type WishRow, wishText, wouldText } from "./wishes";

/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;

export interface TeamActs {
  onOpen: (key: string) => void; onAdd: () => void; onKeep: (row: Row) => void; onPlan: (row: Row) => void; onCancelled: (row: Row) => void;
  /** I would use what somebody asks for. */
  onWould: (row: WishRow) => void;
  onUse: (row: Row, uses: boolean) => void;
  onLookAfter: (row: Row) => void;
}

/** One sentence in place of the list, or above it, about what cannot be done now. */
export function TeamNote({ subs }: { subs: TeamSubs }) {
  const { team } = subs;
  const words = subs.state === "offline" ? `What ${team} pays for could not be opened. It comes back when you are online again.`
    : subs.state === "slow" ? `Opening what ${team} pays for is taking longer than usual.`
    : subs.state === "removed" ? `You no longer have access to what ${team} pays for.`
    : subs.stale ? "You are offline. This is the list as it was last read here, so nothing can be changed just now."
    : subs.viewOnly ? `You can look at what ${team} pays for. Changing it needs edit access to the workspace.` : "";
  const ask = subs.state === "ready" && !subs.stale && subs.viewOnly;
  return <p class="hint bi-team-note" role="status">{words}{ask && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>;
}

/** What it all costs in a year, in place of the person's own sums. */
export function TeamHead({ subs, onAdd, onMore }: { subs: TeamSubs; onAdd: () => void; onMore: (e: MouseEvent) => void }) {
  const { rows, wishes, can, state, limit: set } = subs, limit = set?.limit, sums = yearly(rows);
  if (state !== "ready" || (!rows.length && !wishes.length)) return null;
  return (
    <header class="bi-head">
      <div class="bi-sum">
        <p class="bi-to-come mini-home-figure">{sums.length ? <RollingFigures text={capital(sayYear(sums))} /> : countText(rows)}</p>
        {sums.length > 0 && <p class="muted">{countText(rows)}</p>}
        {limit && <p class={isOver(limit, rows) ? "bi-over-limit" : "muted"}>{limitText(limit, rows, sayPrice)}</p>}
      </div>
      <span class="bi-head-acts">
        {can && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onAdd}>Add a subscription</Button>}
        <IconButton icon="more" label="More" haspopup="menu" onClick={onMore} />
      </span>
    </header>
  );
}

export function TeamList({ subs, today, openKey, onOpen, onAdd, onKeep, onPlan, onCancelled, onWould, onUse, onLookAfter }: TeamActs & { subs: TeamSubs; today: string; openKey: string | null }) {
  const { rows, wishes, me, can, state, team } = subs, list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(""), looking = !!query.trim(), shown = useMemo(() => search(rows, query), [rows, query]);
  const wanted = useMemo(() => wishes.filter(({ wish, users }) => holds(query, [wish.name, wish.about, wish.by.name, ...users.map((u) => u.name)])), [wishes, query]);
  // What I am asked stands apart until I have said it: the answer is one press, and nothing else on the list is mine to do.
  const asked = can ? shown.filter((r) => asksFirst(r, me, today)) : [];
  // One that nobody looks after is seen by everyone who could: who takes it over decides about it, and finds it under "Decide soon" then.
  const keep = can ? shown.filter((r) => wantsKeeper(r, me) && !asked.includes(r)) : [];
  const of = (where: Row["where"]) => shown.filter((r) => r.where === where && !asked.includes(r) && !keep.includes(r));
  const decide = of("decide"), cancel = of("cancel"), running = of("running"), over = of("over");
  // A subscription is seen to go where it was sent. Those that are over may be folded away, so there it is another row.
  useListMotion(list, [["asked", asked], ["keep", keep], ["decide", decide], ["cancel", cancel], ["wanted", wanted], ["running", running]].flatMap(([title, all]) => (all?.length ? [title as string, ...(all as { key: string }[]).map((r) => r.key)] : [])).concat(over.map((r) => `over ${r.key}`)), { view: query, ready: state === "ready" });
  if (state === "opening") return <div class="bi-team" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>;
  if (state !== "ready") return <TeamNote subs={subs} />;

  const add = { label: "Add a subscription", onClick: onAdd, haspopup: "dialog" as const };
  if (rows.length === 0 && wishes.length === 0) return <>
    <EmptyPanel fill level={2} icon="users" title={`What does ${team} pay for?`} body={subs.viewOnly ? "Nothing is listed yet. What a teammate adds shows here, with what it costs and who looks after it." : "The design tool, the hosting, the shared mailbox. Everyone sees what each one costs, who looks after it, and when to keep or cancel it, and can ask for a new one. Bills never pays or cancels anything itself."} {...(can ? { action: add } : {})} />
    <TeamNote subs={subs} />
  </>;

  const price = ({ sub }: Row) => <span class="bi-cost" aria-hidden="true"><Price amount={sub.amount} currency={sub.currency} about={sub.varies} /></span>;
  const spoken = ({ sub }: Row) => `${sayPrice(sub.amount, sub.currency, sub.varies)} ${howOften(sub)}`;
  const rise = (r: Row) => (r.where !== "over" && newPrice(r, today) ? changeText(r, sayPrice) : "");
  const line = (words: readonly string[]) => words.filter(Boolean).map((w, i, all) => <Fragment key={i}><span class="bi-fact">{i ? w : capital(w)}{i < all.length - 1 && " ·"}</span> </Fragment>);

  const plain = (r: Row) => {
    const words = r.where === "over" ? [stateText(r, today), howOften(r.sub)] : [r.trial ? `free until ${dateText(r.trial, today)}` : `renews ${whenText(r.next, today)}`, howOften(r.sub), rise(r), keeperText(r, me), useText(r)];
    return (
      <li key={r.key} data-id={r.key} data-flip-key={r.where === "over" ? `over ${r.key}` : r.key}>
        <ListRow size="lg" wrap selected={r.key === openKey} title={r.sub.name} data-col="open" aria-label={spokenDates([r.sub.name, spoken(r), ...words].filter(Boolean).join(", "))} onClick={() => onOpen(r.key)} sub={line(words)} actions={price(r)} />
      </li>
    );
  };
  const asks = (r: Row) => {
    const mine = can && looksAfter(r.sub, me), { name } = r.sub;
    const what = r.where === "cancel" ? (r.by < today ? `Cancel ${name}: the last day was ${dateText(r.by, today)}` : `Cancel ${name} ${byText(r.by, today)}`) : `Keep or cancel ${name} ${byText(r.by, today)}`;
    const words = [`${r.trial ? `${freeText(r, today)}, then` : `Renews ${dateText(r.renewal, today)} for`} ${sayPrice(r.sub.amount, r.sub.currency, r.sub.varies)}${r.trial ? ` ${howOften(r.sub)}` : ""}${rise(r) && `, ${rise(r)}`}`, keeperText(r, me), useText(r)];
    return (
      <li key={r.key} class="bi-decide" data-id={r.key} data-flip-key={r.key}>
        <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={() => onOpen(r.key)}
          title={what} aria-label={spokenDates(`${what}. ${words.filter(Boolean).join(", ")}`)} sub={line(words)} />
        {mine && <span class="bi-decide-acts" data-col="act">{r.where === "cancel" ? <Button size="sm" label={`${name} is cancelled`} onClick={() => onCancelled(r)}>It is cancelled</Button> : <>
          <Button size="sm" label={`Keep ${name}`} onClick={() => onKeep(r)}>Keep it</Button>
          <Button size="sm" label={`Plan to cancel ${name}`} onClick={() => onPlan(r)}>Plan to cancel</Button></>}</span>}
      </li>
    );
  };
  const uses = (r: Row) => {
    const { name } = r.sub, words = [`${r.question?.by.name} asks`, `${r.trial ? `free until ${dateText(r.trial, today)}, then` : `renews ${dateText(r.renewal, today)} for`} ${sayPrice(r.sub.amount, r.sub.currency, r.sub.varies)}${r.trial ? ` ${howOften(r.sub)}` : ""}`, useText(r)];
    return (
      <li key={r.key} class="bi-decide" data-id={r.key} data-flip-key={r.key}>
        <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={() => onOpen(r.key)} title={name} aria-label={spokenDates([`Do you use ${name}`, ...words].filter(Boolean).join(", "))} sub={line(words)} />
        <span class="bi-decide-acts" data-col="act"><Button size="sm" label={`I use ${name}`} onClick={() => onUse(r, true)}>I use it</Button><Button size="sm" label={`I don't need ${name}`} onClick={() => onUse(r, false)}>I don't need it</Button></span>
      </li>
    );
  };
  const needs = (r: Row) => {
    const { name } = r.sub, words = [offerText(r, me).replace(/\.$/, ""), r.where === "decide" ? `keep or cancel it ${byText(r.by, today)}` : r.where === "cancel" ? `to be cancelled ${byText(r.by, today)}` : howOften(r.sub), r.where === "running" ? useText(r) : ""];
    return (
      <li key={r.key} class="bi-decide" data-id={r.key} data-flip-key={r.key}>
        <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={() => onOpen(r.key)} title={name} aria-label={spokenDates([name, spoken(r), ...words].filter(Boolean).join(", "))} sub={line(words)} actions={price(r)} />
        <span class="bi-decide-acts" data-col="act"><Button size="sm" label={`I'll look after ${name}`} onClick={() => onLookAfter(r)}>I'll look after it</Button></span>
      </li>
    );
  };
  const wants = (r: WishRow) => {
    const { wish } = r, words = [wishText(r, me, today), wouldText(r.users)], silent = !wish.no && can && !r.users.some((u) => u.id === me.id);
    return (
      <li key={r.key} class="bi-decide" data-id={r.key} data-flip-key={r.key}>
        <ListRow size="lg" wrap selected={r.key === openKey} data-col="open" onClick={() => onOpen(r.key)} title={wish.name}
          aria-label={spokenDates([wish.name, `${sayPrice(wish.amount, wish.currency)} ${rhythmText(wish.every, wish.unit)}`, ...words].filter(Boolean).join(", "))} sub={line([...words, rhythmText(wish.every, wish.unit)])}
          actions={<span class="bi-cost" aria-hidden="true"><Price amount={wish.amount} currency={wish.currency} /></span>} />
        {silent && <span class="bi-decide-acts" data-col="act"><Button size="sm" label={`I would use ${wish.name}`} onClick={() => onWould(r)}>I would use it</Button></span>}
      </li>
    );
  };
  const group = <R,>(key: string, title: string, all: readonly R[], row: (r: R) => preact.JSX.Element, now?: boolean) => all.length > 0 && (
    <section aria-labelledby={`bi-t-${key}`}><h2 id={`bi-t-${key}`} class="bi-group mini-home-label" data-flip-key={key} data-now={now ? "" : undefined}>{title}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="bi-card mini-home-list" role="list">{all.map(row)}</ul></section>
  );
  return (
    <div class="bi-team">
      <TeamNote subs={subs} />
      {(rows.length >= SEARCH_FROM || looking) && <SearchField label={`Search what ${team} pays for`} placeholder="Search" value={query} onInput={setQuery} />}
      <p class="sr-only" role="status">{looking && shown.length + wanted.length ? `${shown.length + wanted.length} found` : ""}</p>
      {shown.length === 0 && wanted.length === 0 && <EmptyPanel size="compact" icon="search" announce title="Nothing fits" action={{ label: "Show all subscriptions", onClick: () => setQuery("") }} />}
      <Rows box={list}>
        {group("asked", asked.length === 1 ? "Do you use this?" : "Do you use these?", asked, uses, true)}
        {group("keep", keep.length === 1 ? "Needs someone to look after it" : "Need someone to look after them", keep, needs)}
        {group("decide", "Decide soon", decide, asks, true)}
        {group("cancel", "To be cancelled", cancel, asks, true)}
        {group("wanted", "Asked for", wanted, wants)}
        {group("running", "Running", running, plain)}
        {looking ? group("over", "Cancelled", over, plain) : over.length > 0 && <Disclosure class="bi-over" title={`Cancelled (${over.length})`} sub={`${team} no longer pays ${sayYear(yearly(over.map((r) => ({ ...r, where: "running" }))))}`}>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="bi-card mini-home-list" role="list">{over.map(plain)}</ul></Disclosure>}
      </Rows>
      {!looking && worthLooking(rows) && <AheadPart rows={rows} today={today} onOpen={onOpen} />}
    </div>
  );
}
