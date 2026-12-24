// The list, in groups that show only when they hold something. Each row opens its chore, marks it done, or opens its menu.
import { Button, Disclosure, Icon, IconButton, ListRow, useKeepFocus } from "@mini/kit";
import { Fragment } from "preact";
import { useRef } from "preact/hooks";
import { compareRows, type ChoreRow, type Status } from "./core";
import { capital } from "./glances";
import { menuAt, type MenuAt } from "./ChoreMenu";

/** Rows marked done a moment ago, as they were before: they keep their place, so nothing moves under a second press. */
export type Held = ReadonlyMap<string, ChoreRow>;

interface RowActions { onOpen: (row: ChoreRow) => void; onDone: (row: ChoreRow) => void; onResume: (row: ChoreRow) => void; onMenu: (at: MenuAt) => void }

function Row({ row, held, open, showPlace, onOpen, onDone, onResume, onMenu }: RowActions & { row: ChoreRow; held: boolean; open: boolean; showPlace: boolean }) {
  const facts = [<span key="when" class="ch-when" data-status={row.status}>{capital(row.when)}</span>, row.rhythm, row.last, showPlace && row.place].filter(Boolean);
  const action = row.status === "paused" ? <Button size="sm" label={`Turn on ${row.name} again`} onClick={() => onResume(row)}>Turn on</Button>
    // Just pressed: it stays a button, so the keyboard stays on it and a second press of a double click does nothing.
    : held ? <Button size="sm" class="ch-did" icon="check" label={`${row.name}, marked done`} pressed>Done</Button>
    : row.doneToday ? <span class="ch-did"><Icon name="check" size={14} />Done</span>
      : <Button size="sm" label={`Mark ${row.name} done`} onClick={() => onDone(row)}>Done</Button>;
  return (
    <li data-id={row.id}>
      <ListRow size="lg" wrap selected={open} title={row.name} data-col="open" onClick={() => onOpen(row)}
        sub={facts.map((f, i) => <Fragment key={i}><span class="ch-fact">{f}{i < facts.length - 1 && " ·"}</span> </Fragment>)}
        actions={<><span data-col="act">{action}</span><span data-col="menu"><IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} /></span></>} />
    </li>
  );
}

const GROUPS: readonly { status: Status; title: string }[] = [{ status: "due", title: "Due" }, { status: "soon", title: "Soon" }, { status: "later", title: "Later" }];

/** Up and Down go to the same control of the next row; Tab still visits every one. */
function moveRows(e: KeyboardEvent): void {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]");
  const row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const to = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)]?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`);
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

export function ChoreList({ rows, held, openId, showPlace, ...on }: RowActions & { rows: readonly ChoreRow[]; held: Held; openId: string | null; showPlace: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  const place = (r: ChoreRow): ChoreRow => held.get(r.id) ?? r;
  const ordered = [...rows].sort((a, b) => compareRows(place(a), place(b)));
  const group = (status: Status) => ordered.filter((r) => place(r).status === status)
    .map((r) => <Row key={r.id} row={r} held={held.has(r.id)} open={r.id === openId} showPlace={showPlace} {...on} />);
  const paused = group("paused");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
    <div ref={list} class="ch-groups" onKeyDown={moveRows}>
      {GROUPS.map(({ status, title }) => {
        const items = group(status);
        return items.length > 0 && (
          <section key={status} aria-labelledby={`ch-${status}`}>
            <h2 id={`ch-${status}`} class="ch-group" data-group={status}>{title}</h2>
            <ul class="ch-card">{items}</ul>
          </section>
        );
      })}
      {paused.length > 0 && <Disclosure title={`Paused (${paused.length})`} class="ch-paused"><ul class="ch-card">{paused}</ul></Disclosure>}
    </div>
  );
}
