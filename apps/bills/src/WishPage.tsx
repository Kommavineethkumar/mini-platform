// One that somebody asks the team to pay for: what it would cost, what for, who would use it, and what became of it.
import { Button, IconButton, MenuItem, MenuSep, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { perYear } from "./core";
import { withWish } from "./limit";
import { capital } from "./outlook";
import { sayPrice } from "./Price";
import { rhythmText } from "./days";
import type { Row } from "./teamSubs";
import type { TeamSubs } from "./useTeamSubs";
import { Uses } from "./Uses";
import { mayRefuse, mayWithdraw, wishText, type WishRow } from "./wishes";

const MENU = 230;

export interface WishActs {
  onStart: (row: WishRow) => void; onRefuse: (row: WishRow) => void; onAgain: (row: WishRow) => void; onRewish: (row: WishRow) => void; onWithdraw: (row: WishRow) => void;
  onUse: (row: Pick<Row, "key">, uses: boolean | undefined) => void;
}

export function WishPage({ row, today, subs, onStart, onRefuse, onAgain, onRewish, onWithdraw, onUse }: WishActs & { row: WishRow; today: string; subs: TeamSubs }) {
  const { me, can, team } = subs, { wish } = row, mine = wish.by.id === me.id, price = (n: number) => sayPrice(n, wish.currency), left = subs.limit && !wish.no ? withWish(subs.limit.limit, subs.rows, wish, sayPrice) : "";
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  useListMotion(page, row.users.map((u) => u.id));
  const pick = (what: (row: WishRow) => void) => () => { setMenu(null); what(row); };
  return (
    <div ref={page} class="bi-page">
      <div class="bi-top">
        <p class="bi-price-now"><b class="num">{capital(price(wish.amount))}</b> <span class="muted">{rhythmText(wish.every, wish.unit)}</span></p>
        <p>{wishText(row, me, today)}{`. ${capital(price(perYear(wish, wish.amount)))} a year.`}</p>
        {left && <p>{left}</p>}
      </div>
      {can && <div class="bi-acts">
        {!wish.no && <Button icon="check" haspopup="dialog" onClick={() => onStart(row)}>We pay for it now</Button>}
        {mayRefuse(row, me) && <Button onClick={() => onRefuse(row)}>Not now</Button>}
        {wish.no && mine && <Button onClick={() => onAgain(row)}>Ask again</Button>}
        <span class="bi-grow" />
        {(mayWithdraw(row, me) || wish.no) && <IconButton icon="more" label={`More for ${wish.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} />}
      </div>}
      {wish.about && <section><h3 class="bi-group">What it is for</h3><p class="bi-note">{wish.about}</p></section>}
      <Uses users={row.users} me={me} would can={can && !wish.no} onUse={(uses) => onUse(row, uses)} />
      <p class="hint">{`Everyone in ${team} sees this page. Bills buys nothing itself.`}</p>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${wish.name}`} onClose={() => setMenu(null)}>
        {wish.no && <MenuItem icon="check" onClick={pick(onStart)}>We pay for it now…</MenuItem>}
        {mine && !wish.no && <MenuItem icon="edit" onClick={pick(onRewish)}>Change what I asked for…</MenuItem>}
        {mayWithdraw(row, me) && <>{(wish.no || mine) && <MenuSep />}<MenuItem icon="trash" danger onClick={pick(onWithdraw)}>{`Take it off ${team}'s list`}</MenuItem></>}
      </Popover>}
    </div>
  );
}
