// The list, in groups that show only when they hold something. Each row opens its chore, marks it done, or opens its menu.
import { Button, Disclosure, Icon, IconButton, type KindPicture, KindTile, ListRow, listStep, pictureOf, useKeepFocus, useListMotion } from "@mini/kit";
import { Component, Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { compareRows, type ChoreRow, type Status } from "./core";
import { capital, spokenDates } from "./days";
import { menuAt, type MenuAt } from "./ChoreMenu";
import { useFolding } from "./motion";
import { useRowStops } from "@mini/kit/src/rowStops";
import { circleCheckGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { same } from "./same";

/** Rows marked done a moment ago, as they were before: they keep their place, so nothing moves under a second press. */
export type Held = ReadonlyMap<string, ListedChore>;

/** What a shared chore says beside its dates, and who did it last. */
export interface ListedChore extends ChoreRow { turn?: string; yours?: boolean; /** This person has the turn, or is on it: what "Your turns" shows. */ mine?: boolean; /** How far it is, for one that people do together. */ parts?: string; /** Someone left a note for whoever does it next. */ note?: string; thanked?: string }

export interface RowActions { /** For someone who may only look. */ look?: boolean; onOpen: (row: ChoreRow) => void; onDone: (row: ChoreRow) => void; onResume: (row: ChoreRow) => void; onMenu: (at: MenuAt) => void }

/** What a chore looks like when its name says nothing the kit knows. */
export const ANY: KindPicture = { glyph: circleCheckGlyph, tone: "green" };

interface RowProps extends RowActions { row: ListedChore; held: boolean; open: boolean; showPlace: boolean; /** The row is not on screen, so nothing travels to it. */ folded: boolean }

/** One row, drawn again only when something it shows has changed. Every read of the list makes new rows that mostly say the same. */
class Row extends Component<RowProps> {
  override shouldComponentUpdate(next: RowProps) { return !same(this.props, next); }
  render() { return drawRow(this.props); }
}

function drawRow({ row, held, open, showPlace, folded, look, onOpen, onDone, onResume, onMenu }: RowProps) {
  const facts = [<span key="when" class="ch-when" data-status={row.status}>{capital(row.when)}</span>, row.turn && <span key="turn" class="ch-turn" data-yours={row.yours ? "" : undefined}>{row.turn}</span>, row.parts, row.note, row.rhythm, row.last, showPlace && row.place, row.thanked].filter(Boolean);
  const said = [row.name, capital(row.when), row.turn, row.parts, row.note, row.rhythm, row.last, showPlace && row.place, row.thanked].filter(Boolean).join(", ");
  const action = row.status === "paused" ? <Button size="sm" label={`Turn on ${row.name} again`} onClick={() => onResume(row)}>Turn on</Button>
    // Just pressed: it stays a button, so the keyboard stays on it and a second press of a double click does nothing.
    : held ? <Button size="sm" class="ch-did" icon="check" label={`${row.name}, marked done`} pressed>Done</Button>
    : row.doneToday ? <span class="ch-did"><Icon name="check" size={14} />Done</span>
      : <Button size="sm" label={`Mark ${row.name} done`} onClick={() => onDone(row)}>Done</Button>;
  return (
    <li data-id={row.id} data-flip-key={folded ? undefined : row.id}>
      <ListRow size="lg" wrap selected={open} lead={row.status === "paused" ? <KindTile glyph={pictureOf(row.name, ANY).glyph} /> : <KindTile {...pictureOf(row.name, ANY)} />} title={row.name} data-col="open" aria-label={spokenDates(said)} onClick={() => onOpen(row)}
        sub={facts.map((f, i) => <Fragment key={i}><span class="ch-fact">{f}{i < facts.length - 1 && " ·"}</span> </Fragment>)}
        actions={look ? undefined : <><span data-col="act">{action}</span><span data-col="menu"><IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} /></span></>} />
    </li>
  );
}

const GROUPS: readonly { status: Status; title: string }[] = [{ status: "due", title: "Due" }, { status: "soon", title: "Soon" }, { status: "later", title: "Later" }];

/** Up and Down go to the same control of the next row, or to its first; Home and End to the first and last row (the kit's rowStops.ts has the Tab stops). */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]");
  const row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0 && li.querySelector("[data-col]"));
  const next = rows[listStep(e.key, rows.indexOf(row), rows.length) ?? -1];
  if (!next || next === row) return;
  const to = next.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? next.querySelector<HTMLElement>("[data-col]");
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

/** `view`: the place it shows. `above`: words over the list, which push it when they come or go. */
export function ChoreList({ rows, view, above, finding, held, openId, showPlace, ...on }: RowActions & { view: string; above: string; /** Someone looks for words: a paused chore that has them is shown too. */ finding?: boolean; rows: readonly ListedChore[]; held: Held; openId: string | null; showPlace: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useRowStops(list);
  const [opened, setPausedOpen] = useState(false), pausedOpen = opened || !!finding;
  // The same four functions for as long as the list is there, so that a row need not be drawn for them; each does what is asked for now.
  const now = useRef(on);
  now.current = on;
  const [acts] = useState<Omit<RowActions, "look">>(() => ({ onOpen: (r) => now.current.onOpen(r), onDone: (r) => now.current.onDone(r), onResume: (r) => now.current.onResume(r), onMenu: (at) => now.current.onMenu(at) }));
  const place = (r: ChoreRow): ChoreRow => held.get(r.id) ?? r;
  const ordered = [...rows].sort((a, b) => compareRows(place(a), place(b)));
  const folded = (r: ChoreRow): boolean => place(r).status === "paused" && !pausedOpen;
  useListMotion(list, ordered.filter((r) => !folded(r)).map((r) => r.id), { view, layout: `${above} ${ordered.map((r) => place(r).status).join(" ")}`, still: useFolding(pausedOpen) });
  const group = (status: Status) => ordered.filter((r) => place(r).status === status)
    .map((r) => <Row key={r.id} row={r} held={held.has(r.id)} open={r.id === openId} showPlace={showPlace} folded={folded(r)} look={on.look} {...acts} />);
  const paused = group("paused");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
    <div ref={list} class="ch-groups" onKeyDown={moveRows}>
      {GROUPS.map(({ status, title }) => {
        const items = group(status);
        return items.length > 0 && (
          <section key={status} aria-labelledby={`ch-${status}`}>
            <h2 id={`ch-${status}`} class="ch-group mini-home-label" data-group={status}>{title}</h2>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="ch-card mini-home-list" role="list">{items}</ul>
          </section>
        );
      })}
      {paused.length > 0 && <Disclosure title={`Paused (${paused.length})`} class="ch-paused" open={pausedOpen} onToggle={setPausedOpen}>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="ch-card mini-home-list" role="list">{paused}</ul>
      </Disclosure>}
    </div>
  );
}
