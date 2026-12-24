// One subscription of the team: when it renews, what was decided, who uses it and who looks after it.
import { Button, IconButton, LinkButton, MenuItem, MenuSep, Popover, useKeepFocus, useListMotion, RollingFigures } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { agoText, askedText, asksUse, mayAsk, questionOf } from "./asking";
import { perYear } from "./core";
import { fullDate } from "./days";
import { mayEndOffer, mayOffer, offerText, wantsKeeper } from "./keeper";
import { capital } from "./outlook";
import { sayPrice } from "./Price";
import { howOften, isLong, looksAfter, type Row, spareText, stateText } from "./teamSubs";
import type { TeamSubs } from "./useTeamSubs";
import { Uses } from "./Uses";

const MENU = 230;

export interface TeamPageProps {
  row: Row; today: string; subs: TeamSubs;
  /** It is on this person's own list too. */
  onOwn?: () => void;
  onKeep: (row: Row) => void; onPlan: (row: Row) => void; onCancelled: (row: Row) => void; onResume: (row: Row) => void;
  /** Asks everyone whether they use it, or no longer. */
  onAsk: (row: Row, on: boolean) => void;
  /** Finds somebody else to look after it, or no longer. */
  onOffer: (row: Row) => void; onEndOffer: (row: Row) => void;
  onLookAfter: (row: Row) => void; onEdit: (row: Row) => void; onStop: (row: Row) => void; onUse: (row: Row, uses: boolean | undefined) => void;
}

export function TeamPage({ row, today, subs, onOwn, onKeep, onPlan, onCancelled, onResume, onAsk, onOffer, onEndOffer, onLookAfter, onEdit, onStop, onUse }: TeamPageProps) {
  const { me, can, team } = subs, { sub, where } = row, mine = looksAfter(sub, me), over = where === "over", price = (n: number) => sayPrice(n, sub.currency, sub.varies);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  const prices = row.past.length ? [{ amount: sub.amount, currency: sub.currency, until: "" }, ...row.past] : [];
  useListMotion(page, [...row.users.map((u) => u.id), ...prices.map((p) => `price ${p.until}`)]);
  const pick = (what: (row: Row) => void) => () => { setMenu(null); what(row); };
  const days = sub.cancelDays, renews = row.trial && row.trial === row.renewal ? "it is paid first" : "it renews", question = questionOf(row, today), ask = can && asksUse(row, me, today);
  const facts = [
    ["In a year", price(perYear(sub, sub.amount))],
    ["Seats", !!row.seats && `${row.seats}${row.seats > 1 ? `, ${price(perYear(sub, sub.amount) / row.seats)} a year each` : ""}`],
    [row.trial ? "First payment" : "Next payment", !over && fullDate(row.next)],
    ["Last day to cancel", !over && `${fullDate(row.by)}${days === undefined ? "" : days === 0 ? `, the day ${renews}` : `, ${days === 1 ? "a day" : `${days} days`} before ${renews}`}`],
    ["Looked after by", `${sub.owner.id === me.id ? "You" : sub.owner.name}${row.offer ? ", until someone else does" : ""}`],
    ["Decided", sub.plan?.say === "cancel" ? `${sub.plan.name} plans to cancel it` : sub.plan && sub.plan.for >= today && `${sub.plan.name} keeps it for ${fullDate(sub.plan.for)}`],
  ].filter((f): f is [string, string] => !!f[1]);
  // On the line of the buttons where there are any; beside the price where there are none, not on a line of its own.
  const more = can && <IconButton icon="more" label={`More for ${sub.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} />;
  return (
    <div ref={page} class="bi-page">
      <div class="bi-top">
        <p class="bi-price-now"><b class="num"><RollingFigures text={capital(price(sub.amount))} /></b> <span class="muted">{howOften(sub)}</span></p>
        <p>{stateText(row, today)}</p>
        {!mine && more}
      </div>
      {can && mine && <div class="bi-acts">
        {over ? <Button onClick={() => onResume(row)}>Use it again</Button>
          : where === "cancel" ? <><Button icon="check" onClick={() => onCancelled(row)}>It is cancelled</Button><Button onClick={() => onKeep(row)}>Keep it after all</Button></>
          : <>{where === "decide" && <Button onClick={() => onKeep(row)}>Keep it</Button>}<Button onClick={() => onPlan(row)}>Plan to cancel</Button></>}
        <span class="bi-grow" />
        {more}
      </div>}
      {row.offer && <section class="bi-offer" aria-label="Who looks after it">
        <p>{`${offerText(row, me)}${sub.owner.id === me.id ? "" : " Whoever does decides whether to keep it, and is asked in time."}`}</p>
        {can && <div class="bi-acts">{wantsKeeper(row, me) && <Button size="sm" onClick={() => onLookAfter(row)}>I'll look after it</Button>}
          {mayEndOffer(row, me) && <Button size="sm" kind={wantsKeeper(row, me) ? "ghost" : undefined} onClick={() => onEndOffer(row)}>Stop asking</Button>}</div>}
      </section>}
      {!mine && !row.offer && where === "decide" && <p class="hint">{`${sub.owner.name} decides. Say below whether you use it.`}</p>}
      {(!over || row.users.length > 0) && <Uses users={row.users} me={me} can={can && !over} ask={ask} ago={(u) => agoText(u, row, today)} onUse={(uses) => onUse(row, uses)} seats={over ? "" : spareText(row)}
        asked={question && <p class="hint bi-ask">{askedText(row, me, today)}{can && mine && <>{" "}<LinkButton size="inline" onClick={() => onAsk(row, false)}>Stop asking</LinkButton></>}</p>}
        {...(can && mayAsk(row, me, today) ? { onAsk: () => onAsk(row, true) } : {})} />}
      <dl class="bi-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {prices.length > 0 && <section>
        <h3 class="bi-group">Prices</h3>
        <ul class="bi-prices">{prices.map((p, i) => <li key={p.until} data-flip-key={`price ${p.until}`}><span>{p.until ? `Until ${fullDate(p.until)}` : `Since ${fullDate(row.past[0]?.until ?? "")}`}</span><span class="num">{sayPrice(p.amount, p.currency, i === 0 && sub.varies)}</span></li>)}</ul>
      </section>}
      {sub.about && <section><h3 class="bi-group">Good to know</h3><p class="bi-note">{sub.about}</p></section>}
      <p class="hint">{`Everyone in ${team} sees this page. Bills never pays or cancels anything itself${isLong(sub) || over || row.trial ? "." : ", and does not remind you to decide about one that is paid this often."}`}</p>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${sub.name}`} onClose={() => setMenu(null)}>
        {onOwn && <MenuItem icon="cal" onClick={() => { setMenu(null); onOwn(); }}>Open it in my bills</MenuItem>}
        {sub.owner.id !== me.id && !row.offer && <MenuItem icon="user" onClick={pick(onLookAfter)}>Look after it myself</MenuItem>}
        {mayOffer(row, me) && <MenuItem icon="users" onClick={pick(onOffer)}>Find someone to look after it</MenuItem>}
        {mine && <>
          {!over && <MenuItem icon="edit" onClick={pick(onEdit)}>{`Change what ${team} sees…`}</MenuItem>}
          {!over && where !== "cancel" && <MenuItem icon="check" onClick={pick(onCancelled)}>It is cancelled</MenuItem>}
          <MenuSep /><MenuItem icon="trash" danger onClick={pick(onStop)}>{`Take it off ${team}'s list`}</MenuItem>
        </>}
      </Popover>}
    </div>
  );
}
