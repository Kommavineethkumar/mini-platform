// One shared thing: who has it, what can be done about that now, who asks for it, and who had it before.
import { Button, IconButton, ListRow, MenuItem, MenuSep, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { careDue, careText, dueText, lastText } from "./care";
import { checkText, lookText, lostText, seenText } from "./check";
import { dateText, fullDate } from "./days";
import { askWhom, type AskRow, booked, type Booking, faultText, type Had, has, looksAfter, mayBook, mayHand, mayTake, mayUnbook, type Row, spanText, stateText } from "./equipment";
import { mayEndOffer, mayLookAfter, mayOffer, offerText } from "./keeper";
import { mayEndRecall, mayRecall, recallText } from "./recall";
import { backText, freeOf, mineOf, takeText, together } from "./together";
import type { Equipment } from "./useEquipment";

const MENU = 230;

export interface SharedPageProps {
  row: Row; today: string; shared: Equipment;
  /** It is on this person's own list too. */
  onOwn?: () => void;
  onTake: (row: Row) => void; onBack: (row: Row) => void; onDay: (row: Row) => void; onAsk: (row: Row) => void; onUnask: (row: Row) => void;
  onBook: (row: Row) => void; onUnbook: (row: Row, b: Booking) => void;
  onHand: (row: Row, to: AskRow) => void; onNotNow: (row: Row, to: AskRow) => void; onEdit: (row: Row) => void; onStop: (row: Row) => void;
  onBroken: (row: Row) => void; onWorks: (row: Row) => void; onLooked: (row: Row, there: boolean) => void;
  onOffer: (row: Row) => void; onEndOffer: (row: Row) => void; onLookAfter: (row: Row) => void; onCare: (row: Row) => void; onCared: (row: Row) => void;
  onRecall: (row: Row) => void; onEndRecall: (row: Row) => void;
  /** Each of these at once. */
  onTakeAll: (rows: Row[]) => void; onBackAll: (rows: Row[]) => void; onGoes: (row: Row) => void; onOpen: (row: Row, keyboard: boolean) => void;
}

export function SharedPage({ row, today, shared, onOwn, onTake, onBack, onDay, onAsk, onUnask, onBook, onUnbook, onHand, onNotNow, onEdit, onStop, onBroken, onWorks, onLooked, onOffer, onEndOffer, onLookAfter, onCare, onCared, onRecall, onEndRecall, onTakeAll, onBackAll, onGoes, onOpen }: SharedPageProps) {
  const { me, can, team } = shared, { item } = row, holder = item.holder, iHave = has(item, me);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  const pick = (what: (row: Row) => void) => () => { setMenu(null); what(row); };
  const keeper = looksAfter(item, me), fixes = !!item.fault && (keeper || item.fault.id === me.id), asked = row.mine && !row.mine.no;
  const others = row.asks.filter((a) => a.id !== me.id), decides = mayHand(item, me);
  const lost = lostText(row, me, today);
  const facts = [
    ["Kept in", item.place], ["Last seen", seenText(row, me, today)], ["Looked after by", `${item.owner.id === me.id ? "You" : item.owner.name}${row.offer ? ", until someone else does" : ""}`],
    ["To take it", item.ask ? (item.owner.id === me.id ? "People ask you first" : `Ask ${item.owner.name} first`) : "Anyone takes it when it is free"],
  ].filter(([, v]) => v);
  const whom = askWhom(item), past = item.had ?? [], hadKey = (h: Had) => `${h.id} ${h.since} ${h.until}`;
  const days = booked(item, today), books = can && mayBook(item, me), dayKey = (b: Booking) => `${b.id} ${b.from}`;
  useListMotion(page, [...others.map((a) => a.key), ...days.map(dayKey), ...past.map(hadKey)]);
  // What goes with it, taken and brought back in one press.
  const all = together(row, shared.rows), free = freeOf(all, me, today), mine = mineOf(all, me), brings = iHave && mine.length > 1, takes = !iHave && mayTake(item, me, today) && free.length > 1;
  // Above the rest while it is due, as everything that waits is.
  const { care } = row, due = !item.fault && careDue(care, today);
  const cared = care && <section class={due ? "bl-look" : undefined}>
    {due ? <p>{`${careText(care)}. ${dueText(care, today)}. ${lastText(care, me, today)}`}</p>
      : <><h3 class="bl-group mini-home-label">Regular care</h3><p>{careText(care)}</p><p class="muted">{`${lastText(care, me, today)} ${item.fault ? "" : `${dueText(care, today)}.`}`}</p></>}
    {can && <div class={due ? "bl-acts" : "bl-acts bl-book"}>{(care.on < today || !care.done) && <Button size="sm" label={`Done today: ${care.what}`} onClick={() => onCared(row)}>Done today</Button>}
      {keeper && <Button size="sm" kind={care.on < today || !care.done ? "ghost" : undefined} label="Change its regular care" haspopup="dialog" onClick={() => onCare(row)}>Change</Button>}</div>}
  </section>;
  return (
    <div ref={page} class="bl-page">
      <div class="bl-top" data-first>{row.picture && <span class="bl-picked"><img src={row.picture} alt={item.name} /></span>}
        <div><p class="bl-state" data-first>{(!holder && lost) || stateText(item, me, today)}</p>
          {item.fault && <p class="bl-state">{faultText(item, me, today)}</p>}</div></div>
      {can && row.look && shared.check && <section class="bl-look">
        <p>{`${checkText(shared.check, me, today)} ${lookText(item)}`}</p>
        <div class="bl-acts"><Button size="sm" onClick={() => onLooked(row, true)}>{iHave ? "I still have it" : holder ? `${holder.name} has it` : "It is there"}</Button>
          {!holder && <Button size="sm" onClick={() => onLooked(row, false)}>I can't find it</Button>}</div>
      </section>}
      {row.recall && <section class="bl-look">
        <p>{`${recallText(row, me, today)}.${!iHave ? "" : row.item.holder?.back && row.item.holder.back <= row.recall.by ? " You said that it will be." : " Bring it back, or say when it will be."}`}</p>
        {can && mayEndRecall(row, me) && <div class="bl-acts"><Button size="sm" onClick={() => onEndRecall(row)}>Stop asking</Button></div>}
      </section>}
      {row.offer && <section class="bl-look">
        <p>{`${offerText(row, me)}${item.owner.id === me.id ? "" : " Whoever does is asked when someone wants it, and told when it does not work."}`}</p>
        {can && <div class="bl-acts">{mayLookAfter(row, me) && <Button size="sm" onClick={() => onLookAfter(row)}>I'll look after it</Button>}
          {mayEndOffer(row, me) && <Button size="sm" kind={mayLookAfter(row, me) ? "ghost" : undefined} onClick={() => onEndOffer(row)}>Stop asking</Button>}</div>}
      </section>}
      {due && cared}
      {row.mine?.no ? <p class="bl-state">{`${row.mine.no} said not now. You can ask again.`}</p>
        : asked && !mayTake(item, me, today) && <p class="bl-state">{`You asked for it. ${whom.id === me.id ? "" : `${whom.name} sees that here.`}`}</p>}
      {can && <div class="bl-acts">
        {lost && !holder && <Button icon="check" onClick={() => onLooked(row, true)}>I found it</Button>}
        {fixes && <Button icon="check" onClick={() => onWorks(row)}>It works again</Button>}
        {iHave ? <><Button {...(fixes ? {} : { icon: "check" as const })} onClick={() => onBack(row)}>It's back</Button><Button haspopup="dialog" onClick={() => onDay(row)}>{holder?.back ? "Change the day" : "Say when it's back"}</Button></>
          : mayTake(item, me, today) ? <Button onClick={() => onTake(row)}>Take it</Button>
          : asked ? <Button onClick={() => onUnask(row)}>I don't need it any more</Button>
          : holder && item.owner.id === me.id ? mayRecall(row, me) && <Button haspopup="dialog" onClick={() => onRecall(row)}>Ask for it back</Button>
          : <Button haspopup="dialog" onClick={() => onAsk(row)}>{row.mine?.no ? "Ask again" : "Ask for it"}</Button>}
        {(keeper || onOwn || !fixes) && <IconButton icon="more" label={`More for ${item.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} />}
      </div>}
      {all.length > 1 && <section>
        <h3 class="bl-group mini-home-label">Goes with</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="bl-card mini-home-list">{all.slice(1).map((r) => <li key={r.key}><ListRow wrap title={r.item.name} sub={stateText(r.item, me, today)} onClick={(e) => onOpen(r, e.detail === 0)} /></li>)}</ul>
        {can && (takes || brings || keeper) && <div class="bl-acts bl-book">
          {brings ? <Button size="sm" onClick={() => onBackAll(mine)}>{backText(mine.length, all.length)}</Button> : takes && <Button size="sm" onClick={() => onTakeAll(free)}>{takeText(free.length, all.length)}</Button>}
          {keeper && <Button size="sm" kind={takes || brings ? "ghost" : undefined} label="Change what goes with it" haspopup="dialog" onClick={() => onGoes(row)}>Change</Button>}</div>}
      </section>}
      {others.length > 0 && <section>
        <h3 class="bl-group mini-home-label">Asked for by</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="bl-asks">{others.map((a) => <li key={a.key} data-flip-key={a.key} class="bl-asker">
          <span class="bl-ask"><b>{a.name}</b>{a.note && <span>{a.note}</span>}</span>
          {can && decides && <span class="bl-acts"><Button size="sm" label={`Hand it to ${a.name}`} onClick={() => onHand(row, a)}>Hand it over</Button><Button size="sm" kind="ghost" label={`Not now, ${a.name}`} onClick={() => onNotNow(row, a)}>Not now</Button></span>}
        </li>)}</ul>
        {decides && holder && !iHave && <p class="hint">{`${holder.name} still has it. Hand it over once it has changed hands.`}</p>}
      </section>}
      {(books || days.length > 0) && <section>
        <h3 class="bl-group mini-home-label">Booked days</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {days.length > 0 ? <ul role="list" class="bl-past">{days.map((b) => <li key={dayKey(b)} data-flip-key={dayKey(b)} class="bl-booked">
          <span class="bl-ask"><b>{spanText(b, today)}</b><span>{b.id === me.id ? "You" : b.name}</span></span>
          {can && mayUnbook(item, b, me) && <IconButton icon="x" label={b.id === me.id ? `I don't need it ${spanText(b, today)}` : `Take away ${b.name}, ${spanText(b, today)}`} onClick={() => onUnbook(row, b)} />}
        </li>)}</ul> : <p class="muted">Nobody has booked it.</p>}
        {books && <div class="bl-acts bl-book"><Button size="sm" haspopup="dialog" onClick={() => onBook(row)}>Book days</Button></div>}
      </section>}
      {!due && cared}
      <dl class="bl-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {item.about && <section><h3 class="bl-group mini-home-label">Good to know</h3><p class="bl-notes">{item.about}</p></section>}
      {past.length > 0 && <section>
        <h3 class="bl-group mini-home-label">Had it before</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="bl-past">{past.map((h, i) => <li key={i} data-flip-key={hadKey(h)} class="bl-loan"><span>{h.id === me.id ? "You" : h.name}</span><span class="muted">{h.since === h.until ? fullDate(h.since) : `${dateText(h.since, h.until)} to ${fullDate(h.until)}`}</span></li>)}</ul>
      </section>}
      <p class="hint">{`Everyone in ${team} sees this page.`}</p>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${item.name}`} onClose={() => setMenu(null)}>
        {keeper && holder && !iHave && <><MenuItem icon="check" onClick={pick(onBack)}>{`${holder.name} brought it back`}</MenuItem>{can && item.owner.id !== me.id && mayRecall(row, me) && <MenuItem icon="clock" onClick={pick(onRecall)}>Ask for it back…</MenuItem>}<MenuSep /></>}
        {onOwn && <MenuItem icon="box" onClick={() => { setMenu(null); onOwn(); }}>Open it under Yours</MenuItem>}
        {item.fault ? !fixes && <MenuItem icon="check" onClick={pick(onWorks)}>It works again</MenuItem> : <MenuItem icon="warn" onClick={pick(onBroken)}>Say it does not work…</MenuItem>}
        {!holder && !lost && !row.look && <MenuItem icon="search" onClick={pick((r) => onLooked(r, false))}>I can't find it</MenuItem>}
        {keeper && all.length < 2 && shared.rows.length > 1 && <MenuItem icon="link" onClick={pick(onGoes)}>Choose what goes with it…</MenuItem>}
        {keeper && !care && <MenuItem icon="cal" onClick={pick(onCare)}>Write down its regular care…</MenuItem>}
        {me.manages && !row.offer && mayLookAfter(row, me) && <MenuItem icon="user" onClick={pick(onLookAfter)}>Look after it myself</MenuItem>}
        {mayOffer(row, me) && <MenuItem icon="users" onClick={pick(onOffer)}>Find someone to look after it</MenuItem>}
        {keeper && <><MenuItem icon="edit" onClick={pick(onEdit)}>{`Change what ${team} sees…`}</MenuItem><MenuItem icon="lock" danger onClick={pick(onStop)}>Stop sharing</MenuItem></>}
      </Popover>}
    </div>
  );
}
