// One column of the board: its value, how many rows it has and what they add up to, its cards, and "Add a card". Folded away it is a
// narrow strip that still takes a card. A long column draws its first cards, and more as it is scrolled.
import { Icon } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { count } from "../../words";
import { type CardActs, type Deck, RowCard } from "../cardParts";
import { Chip } from "../Chip";
import { type Lane as Value, REST } from "../lanes";

const STEP = 20, NEAR = 800;
export interface LaneActs { menu(key: string, el: HTMLElement): void; open(key: string): void; add(key: string): void }

function CardList({ rows, held, ...card }: { rows: readonly number[]; held?: number; deck: Deck; acts: CardActs; movable: (row: number) => boolean; extra?: number }) {
  const [most, setMost] = useState(STEP), box = useRef<HTMLDivElement>(null), left = rows.length - most, at = held === undefined ? -1 : rows.indexOf(held);
  const look = () => { const el = box.current; if (el && el.clientHeight > 0 && left > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR) setMost(most + STEP); };
  // A tall window has room for more than the first ones.
  useLayoutEffect(look);
  return (
    <div ref={box} class="bd-list" data-scrolls="" onScroll={look}>
      {/* The card that was just put here is there to see, wherever it stands in a long column. */}
      {at >= most && <RowCard key={held} {...card} row={rows[at]} movable={card.movable(rows[at])} held />}
      {rows.slice(0, most).map((r) => <RowCard key={r} {...card} row={r} movable={card.movable(r)} held={r === held} />)}
      {left > 0 && <button type="button" class="bd-more" data-stop="" tabIndex={-1} onClick={() => setMost(most + STEP)}>Show {Math.min(STEP, left)} more of {rows.length.toLocaleString("en-US")}</button>}
    </div>
  );
}

export function Lane({ lane, n, shut, sum, hue, grab, takes, adds, lanes, ...cards }: {
  lane: Value; /** Which one it is, from 0. */ n: number; shut: boolean; sum?: { name: string; shown: string; out: number }; hue: number | null;
  /** Its heading can be carried to another place. */ grab: boolean; takes: boolean; adds: boolean; lanes: LaneActs;
  deck: Deck; acts: CardActs; held?: number; movable: (row: number) => boolean; extra?: number;
}) {
  const { key, name, rows } = lane, size = rows.length.toLocaleString("en-US"), drop = takes && key !== REST ? { "data-drop": key } : {}, style = hue === null ? undefined : { "--h": `var(--peer-${hue})` };
  if (shut) return (
    <section class="bd-lane" data-lane={key} data-shut="" style={style} {...drop}>
      <button type="button" class="bd-strip" data-stop="" tabIndex={-1} aria-expanded="false" aria-label={`${name}, ${count(rows.length, "row")}. Open this column`} title={`Open ${name}`} onClick={() => lanes.open(key)}>
        <Icon name="right" size={14} /><span class="bd-n">{size}</span><span class="bd-strip-name"><i aria-hidden="true" />{name}</span>
      </button>
    </section>
  );
  return (
    <section class="bd-lane" data-lane={key} aria-label={`${name}, ${count(rows.length, "row")}`} style={style} {...drop}>
      <header class="bd-h">
        <div class="bd-grab" data-lift={grab ? "" : undefined} data-row={grab ? -1 - n : undefined}>
          <h3 class="bd-name">{key && key !== REST ? <Chip hue={hue}>{name}</Chip> : <span class="bd-none" data-cut-tip="">{name}</span>}</h3><span class="bd-n">{size}</span>
        </div>
        <button type="button" class="bd-btn" data-stop="" tabIndex={-1} aria-haspopup="menu" aria-label={`More for the column ${name}`} title="More" onClick={(e) => lanes.menu(key, e.currentTarget)}><Icon name="more" size={14} /></button>
      </header>
      {sum && <p class="bd-sum" title={sum.out ? `${count(sum.out, "cell")} without a number ${sum.out === 1 ? "is" : "are"} left out` : undefined}><b data-cut-tip="">{sum.shown}</b><span data-cut-tip="">{sum.name}</span></p>}
      {rows.length > 0 ? <CardList rows={rows} {...cards} /> : <div class="bd-list" data-scrolls=""><p class="bd-empty">{takes ? "Nothing here. Drag a card in." : "Nothing here."}</p></div>}
      {adds && key !== REST && <button type="button" class="bd-add" data-stop="" tabIndex={-1} onClick={() => lanes.add(key)}><Icon name="plus" size={14} />Add a card</button>}
    </section>
  );
}
