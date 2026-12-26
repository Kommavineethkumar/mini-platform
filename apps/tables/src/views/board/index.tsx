/** biome-ignore-all lint/a11y/noStaticElementInteractions: the keys are heard for the cards and buttons on it, which take the focus themselves */
// The board: the rows of a table as cards under the values of a column. Moving a card changes its cell, through the desk. Which rows are
// under which value is ../lanes.ts, a card is ../cardParts.tsx, what is done to it ../useCards.tsx, carrying it ../calendar/carry.ts.
import { Button, Checkbox, EmptyPanel, Field, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { codeOf, wordsOf } from "@mini/tables/ask";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { count } from "../../words";
import { beenOn } from "../been";
import { useCarry } from "../calendar/carry";
import { CardChoices, ColumnPick, deckOf, type Found, foundFor, laneOfRow, under } from "../cardParts";
import { adding, bestLanes, foldOf, keeping, type Kept, keptOf, lanesHues, lanesOf, REST, sortingColumns, sumOn } from "../lanes";
import { colOf, type Ref, refOf, TABLE } from "../look";
import type { ViewProps } from "../registry";
import { useCards, useOneStop } from "../useCards";
import { onKeys } from "./keys";
import { Lane } from "./Lane";
import "./board.css";

interface Been { by?: Ref; found?: { for: string; is: Found } }
type At = { x: number; y: number };

export function BoardView(p: ViewProps) {
  const { file, view: { shown }, set } = p, b = beenOn<Been>(file, "board");
  // A column that was chosen stays the one. One that was found stays while the person works in it.
  const by = useMemo(() => { const own = colOf(shown, set.by), had = own < 0 ? colOf(shown, b.by) : own; return had >= 0 ? had : bestLanes(shown); }, [shown, set.by]);
  if (by < 0) return <NoLanes {...p} />;
  b.by = refOf(shown, by);
  return <Board key={`${by}\n${shown.columns[by].name}`} {...p} by={by} been={b} />;
}

function Board({ by, been: b, ...p }: ViewProps & { by: number; been: Been }) {
  const { desk, view: { shown, rows }, set, onSet, canType } = p, column = shown.columns[by], root = useRef<HTMLDivElement>(null);
  const kept = useMemo(() => keptOf(shown, set.per, by), [shown, set.per, by]), lanes = useMemo(() => lanesOf(shown, rows, by, kept.order), [shown, rows, by, kept.order.join("\n")]);
  const deck = useMemo(() => deckOf(shown, set, foundFor(b, shown, by), [by]), [shown, by, set.title, set.show]);
  const total = colOf(shown, set.sum), sums = useMemo(() => (adding(shown.columns[total]) ? new Map(lanes.map((l) => [l.key, { name: shown.columns[total].name, ...sumOn(shown, total, l.rows) }])) : undefined), [lanes, total]);
  const hue = lanesHues(lanes), hides = set.empty === false, rest = lanes.find((l) => l.key === REST);

  // ---- what is kept of the columns -----------------------------------------------------------------------------
  const named = lanes.filter((l) => l.key !== REST), order = named.map((l) => l.label);
  const keep = (change: Partial<Kept>) => onSet({ by: refOf(shown, by), per: keeping(shown, set.per, by, { order, ...change }) });
  const pin = () => { if (colOf(shown, set.by) < 0 || order.join("\n") !== kept.order.join("\n")) desk.saved.pinned(p.file, () => keep({})); };
  const shift = (key: string, to: number) => {
    const from = named.findIndex((l) => l.key === key), next = [...order];
    if (from < 0 || to < 0 || to >= next.length || from === to) return;
    next.splice(to, 0, ...next.splice(from, 1));
    keep({ order: next });
    work.tell(`${named[from].name} is column ${to + 1} of ${next.length} now.`);
  };
  const isShut = (key: string): boolean => kept.shut.includes(key);
  const fold = (key: string, on: boolean) => { keep({ shut: on ? [...kept.shut, key] : kept.shut.filter((k) => k !== key) }); toLane.current = key; };
  /** Where the keyboard goes once a column was folded, opened or made. */
  const toLane = useRef<string | null>(null);
  const work = useCards(p, root, { deck, by, lanes, hue, pin });
  const seen = lanes.filter((l) => !hides || l.rows.length > 0);

  // ---- moving ----------------------------------------------------------------------------------------------------
  // A heading is carried like a card, by a number below 0: its column takes the place of the one it is dropped on.
  const carried = useCarry(root, {
    may: (row) => row < 0 || work.movable(row), no: work.cannot,
    drop: (row, where) => { if (row >= 0) work.put(row, where, false); else shift(seen[-1 - row]?.key ?? REST, named.findIndex((l) => l.key === where)); },
  });
  const move = (row: number, step: number) => {
    const places = seen.filter((l) => l.key !== REST), now = laneOfRow(deck, by, row), at = places.findIndex((l) => l.key === now);
    // From "Everything else" the way is back to the last column that has a value of its own.
    const to = at < 0 ? (step < 0 ? places.at(-1) : undefined) : places[at + step];
    if (!work.movable(row)) work.cannot(); else if (to) work.put(row, to.key, true); else work.tell("There is no column further that way.");
  };
  useOneStop(root);
  useLayoutEffect(() => {
    const key = toLane.current;
    if (key === null) return;
    toLane.current = null;
    const lane = [...(root.current?.querySelectorAll<HTMLElement>("[data-lane]") ?? [])].find((el) => el.dataset.lane === key);
    lane?.querySelector<HTMLElement>("[data-stop]")?.focus();
  });

  // ---- what is open -------------------------------------------------------------------------------------------------
  const [picking, setPicking] = useState<At>(), [choosing, setChoosing] = useState<At>(), [making, setMaking] = useState<At>(), [menu, setMenu] = useState<{ key: string; at: At; from: HTMLElement }>();
  const start = (name: string) => {
    const said = name.trim().replace(/\s+/g, " "), key = foldOf(said), code = codeOf(shown, by, said);
    setMaking(undefined);
    toLane.current = key;
    // One that is among "Everything else" gets a column of its own the same way.
    if (named.some((l) => l.key === key)) { if (hides) onSet({ empty: undefined }); keep({ shut: kept.shut.filter((k) => k !== key) }); return; }
    const at = order.at(-1) === "" ? order.length - 1 : order.length;
    onSet({ ...(hides ? { empty: undefined } : {}), by: refOf(shown, by), per: keeping(shown, set.per, by, { order: [...order.slice(0, at), code > 0 ? wordsOf(shown, by).labels[code] : said, ...order.slice(at)] }) });
    work.tell(`${said} is a column now.`);
  };
  const takeAway = (key: string) => { const was = set.per; keep({ order: named.filter((l) => l.key !== key).map((l) => l.label) }); desk.offer(`Took the column ${named.find((l) => l.key === key)?.name ?? ""} away`, () => onSet({ per: was })); };
  const inMenu = menu && lanes.find((l) => l.key === menu.key), menuAt = menu ? named.findIndex((l) => l.key === menu.key) : -1;
  /** A value no row of the table has: only its column is left of it. */
  const unused = (key: string): boolean => { const code = codeOf(shown, by, key); return code < 0 || wordsOf(shown, by).counts[code] === 0; };
  const bare = !shown.rows || (rows.length > 0 && named.length === 1 && !named[0].key);

  return (
    <div ref={root} class="bd" onKeyDown={(e) => onKeys(e, root.current, { move, menu: (row, el) => { const r = el.getBoundingClientRect(); work.acts.menu(row, { x: r.left + 8, y: r.bottom }, el); } })}>
      <div class="vb">
        <button type="button" class="vb-pick" aria-haspopup="menu" aria-expanded={!!picking} title="Choose the column the cards stand under" onClick={(e) => setPicking(picking ? undefined : under(e.currentTarget, 240))}><Icon name="kanban" size={14} /><span>By <b>{column.name}</b></span><Icon name="down" size={12} /></button>
        <span class="vb-n">{count(rows.length, "row")}</span>
        <span class="grow" />
        <button type="button" class="vb-pick" aria-haspopup="dialog" aria-expanded={!!choosing} title="Choose what the cards show" onClick={(e) => setChoosing(choosing ? undefined : under(e.currentTarget, 288))}><Icon name="sliders" size={14} /><span>Cards</span></button>
      </div>
      {work.line || (rest ? <div class="vb-say"><span>{column.name} has many different values. The most common ones have a column, and {count(rest.values ?? 0, "other")} {rest.values === 1 ? "is" : "are"} under Everything else.</span><button type="button" class="vb-link" onClick={(e) => setPicking(under(e.currentTarget, 240))}>Choose another column</button></div>
        : bare ? <div class="vb-say"><span>{!shown.rows ? (work.adds ? `There are no rows yet. ${named.length ? "Add a card to a column" : `Start a column for a ${column.name}, then add a card to it`}.` : "There are no rows yet.") : work.adds ? `No row has a ${column.name} yet. Start a column, then drag cards into it.` : `No row has a ${column.name} yet.`}</span></div> : null)}
      <div class="bd-lanes" data-scrolls="" data-lifted={carried === null ? undefined : carried < 0 ? "lane" : "card"}>
        {seen.map((l, n) => <Lane key={l.key} lane={l} n={n} shut={isShut(l.key)} sum={sums?.get(l.key)} hue={l.key && l.key !== REST ? hue(l.label) : null} grab={l.key !== REST && named.length > 1} takes={work.adds} adds={work.adds} deck={deck} acts={work.acts} held={work.held} movable={work.movable} extra={l.key === REST ? by : undefined}
          lanes={{ menu: (key, el) => setMenu({ key, at: under(el, 220), from: el }), open: (key) => fold(key, false), add: work.add }} />)}
        {hides && !seen.length && <p class="bd-empty">Every column is empty, and empty ones are hidden.</p>}
        {work.adds && <div class="bd-new" data-lane={"\t"}><button type="button" class="bd-add" data-stop="" tabIndex={-1} aria-haspopup="dialog" aria-expanded={!!making} onClick={(e) => setMaking(making ? undefined : under(e.currentTarget, 260))}><Icon name="plus" size={14} />New column</button></div>}
      </div>
      {work.over}
      {picking && <Popover x={picking.x} y={picking.y} width={240} label="Columns from" onClose={() => setPicking(undefined)}>
        {[...new Set([...sortingColumns(shown), by])].sort((a, c) => a - c).map((c) => <MenuItem key={c} check={c === by} onClick={() => { setPicking(undefined); if (c !== by) onSet({ by: refOf(shown, c) }); }}>{shown.columns[c].name}</MenuItem>)}
      </Popover>}
      {choosing && <CardChoices deck={deck} label="What the board shows" at={choosing} not={[by]} onSet={onSet} onClose={() => setChoosing(undefined)}>
        {shown.columns.some(adding) && <ColumnPick sheet={shown} label="Add up on each column" none="Nothing" value={sums ? total : -1} from={shown.columns.flatMap((c, i) => (adding(c) ? [i] : []))} onPick={(c) => onSet({ sum: c < 0 ? undefined : refOf(shown, c) })} />}
        <Checkbox size="sm" checked={hides} label="Hide empty columns" onChange={(on) => onSet({ empty: on ? false : undefined })} />
      </CardChoices>}
      {making && <NewLane at={making} name={column.name} onStart={start} onClose={() => setMaking(undefined)} />}
      {menu && inMenu && <Popover x={menu.at.x} y={menu.at.y} width={220} label={`Column ${inMenu.name}`} from={menu.from} onClose={() => setMenu(undefined)}>
        <MenuItem icon="minus" onClick={() => { setMenu(undefined); fold(menu.key, true); }}>Collapse</MenuItem>
        {menuAt > 0 && <MenuItem icon="left" onClick={() => { setMenu(undefined); toLane.current = menu.key; shift(menu.key, menuAt - 1); }}>Move left</MenuItem>}
        {menuAt >= 0 && menuAt < named.length - 1 && <MenuItem icon="right" onClick={() => { setMenu(undefined); toLane.current = menu.key; shift(menu.key, menuAt + 1); }}>Move right</MenuItem>}
        {canType && menuAt >= 0 && named.length > 1 && unused(menu.key) && <><MenuSep /><MenuItem icon="x" onClick={() => { setMenu(undefined); takeAway(menu.key); }}>Take this column away</MenuItem></>}
      </Popover>}
    </div>
  );
}

/** A new value: its column is there at once, and the value is in the table with the first card that comes to it. */
function NewLane({ at, name, onStart, onClose }: { at: At; name: string; onStart: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(""), [tried, setTried] = useState(false), go = () => { setTried(true); if (value.trim()) onStart(value.trim().slice(0, 80)); };
  return (
    <Popover x={at.x} y={at.y} width={260} role="dialog" label="New column" onClose={onClose}>
      <div class="rc-choices bd-make"><Field label={`New ${name}`} value={value} onInput={setValue} onEnter={go} autoFocus placeholder="In review" error={tried && !value.trim() ? "Give it a name." : undefined} /><Button kind="primary" onClick={go}>Add column</Button></div>
    </Popover>
  );
}

/** A table without a column that sorts its rows. There are two ways on: give it one, or go by one that is there. */
function NoLanes({ desk, view: { shown }, canType, onSet }: ViewProps) {
  const [picking, setPicking] = useState<At>(), some = sortingColumns(shown);
  const add = async (): Promise<void> => {
    const col = await desk.addColumn();
    if (col === null) return;
    const names = new Set(desk.view()?.shown.columns.map((c) => c.name));
    let name = "Status";
    for (let n = 2; names.has(name); n++) name = `Status ${n}`;
    await desk.renameColumn(col, name);
    const now = desk.view()?.shown;
    if (now?.columns[col]) onSet({ by: refOf(now, col), per: keeping(now, undefined, col, { order: ["To do", "Doing", "Done", ""] }) });
  };
  const table = { label: "See it as a table", onClick: () => desk.setLook(TABLE) }, pick = { label: "Choose a column", onClick: () => setPicking({ x: Math.max(8, window.innerWidth / 2 - 120), y: Math.max(8, window.innerHeight / 2) }) }, other = some.length ? pick : table;
  return <>
    <EmptyPanel fill icon="kanban" level={2} title="No column sorts these rows yet" body="A board puts each row under a value, such as To do or Done, so it needs a column with a few values that come back."
      action={canType ? { label: "Add a Status column", onClick: () => void add() } : other} secondary={canType ? other : some.length ? table : undefined} />
    {picking && <Popover x={picking.x} y={picking.y} width={240} label="Columns from" onClose={() => setPicking(undefined)}>{some.map((c) => <MenuItem key={c} onClick={() => { setPicking(undefined); onSet({ by: refOf(shown, c) }); }}>{shown.columns[c].name}</MenuItem>)}</Popover>}
  </>;
}

export const boardSketch = () => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <g fill="currentColor" opacity=".16"><rect x="4" y="4" width="14" height="28" rx="2" /><rect x="21" y="4" width="14" height="28" rx="2" /><rect x="38" y="4" width="14" height="28" rx="2" /></g>
    <g fill="currentColor" opacity=".45"><rect x="6" y="6" width="10" height="6" rx="1.5" /><rect x="6" y="14" width="10" height="6" rx="1.5" /><rect x="40" y="6" width="10" height="6" rx="1.5" /><rect x="6" y="22" width="10" height="6" rx="1.5" /></g>
    <g fill="var(--accent)"><rect x="23" y="6" width="10" height="6" rx="1.5" opacity=".85" /><rect x="23" y="14" width="10" height="6" rx="1.5" opacity=".5" /></g>
  </svg>
);
