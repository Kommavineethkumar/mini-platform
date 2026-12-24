// The home screen's lists: what is coming up, who it is time to say hello to, and everyone. Each row opens its person.
import { Avatar, Button, Icon, IconButton, ListRow, useAutoChunk } from "@mini/kit";
import { Fragment, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { talkFacts, type Coming, type PersonRow } from "./core";
import { fullDate, inDays, MONTHS, weekday } from "./days";
import { capital } from "./glances";
import { menuAt, type MenuAt } from "./PersonMenu";

/** People marked talked to a moment ago, as they were before: they keep their place, so nothing moves under a second press. */
export type Held = ReadonlyMap<string, PersonRow>;
interface RowActions { openId: string | null; held: Held; onOpen: (id: string) => void; onTalked: (row: PersonRow) => void; onMenu: (at: MenuAt) => void }

const COMING_SHOWN = 5;
const HELLO_SHOWN = 4;

/** Up and Down go to the same control of the next row; Tab still visits every one. */
export function moveRows(e: KeyboardEvent): void {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const next = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
  const to = next?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? next?.querySelector<HTMLElement>("[data-col]");
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

function Group({ id, title, count, children }: { id: string; title: string; count?: number; children: ComponentChildren }) {
  return (
    <section aria-labelledby={`kt-${id}`}>
      <h2 id={`kt-${id}`} class="kt-group">{title}{count !== undefined && <span class="num kt-count">{count}</span>}</h2>
      {children}
    </section>
  );
}

/** The first few of a list, and the rest one press away. */
function useMore<T>(all: readonly T[], few: number): [readonly T[], ComponentChildren] {
  const [open, setOpen] = useState(false);
  // One more row is no longer than the button that would hide it.
  if (open || all.length <= few + 1) return [all, null];
  return [all.slice(0, few), <Button key="more" size="sm" kind="ghost" class="kt-more" onClick={() => setOpen(true)}>{`Show ${all.length - few} more`}</Button>];
}

/** Short facts in a line, the first with a capital. A narrow pane breaks the line between two of them, never inside one. */
export const Facts = ({ facts }: { facts: readonly (string | undefined)[] }) => <>{facts.filter(Boolean).map((f = "", i, all) => <Fragment key={f}><span class="kt-fact">{i ? f : capital(f)}{i < all.length - 1 && " ·"}</span> </Fragment>)}</>;

export function ComingList({ coming, today, openId, onOpen }: { coming: readonly Coming[]; today: string } & Pick<RowActions, "openId" | "onOpen">) {
  const [shown, more] = useMore(coming, COMING_SHOWN);
  return (
    <Group id="coming" title="Coming up">
      <ul class="kt-card">
        {shown.map((c, i) => (
          <li key={`${c.id}-${i}`}>
            <ListRow size="lg" wrap selected={c.id === openId} data-col="open" onClick={() => onOpen(c.id)} aria-label={c.text}
              lead={<span class="kt-leaf" data-today={c.days === 0 ? "" : undefined}><span>{MONTHS[Number(c.date.slice(5, 7)) - 1]?.slice(0, 3)}</span><b class="num">{Number(c.date.slice(8))}</b></span>}
              title={c.kind === "birthday" ? c.title : `${c.title} · ${c.name}`}
              sub={<Facts facts={[c.days === 0 ? "today" : c.days === 1 ? `tomorrow, ${weekday(c.date)}` : `${weekday(c.date)}, ${inDays(c.date, today)}`, c.years, c.hint]} />} />
          </li>
        ))}
      </ul>
      {more}
    </Group>
  );
}

function Row({ row, sub, held, openId, onOpen, onTalked, onMenu, quiet }: Omit<RowActions, "held"> & { row: PersonRow; sub: ComponentChildren; held: boolean; quiet?: boolean }) {
  // Just pressed: it stays a button, so the keyboard stays on it and a second press of a double click does nothing.
  const talked = held ? <Button size="sm" class="kt-did" icon="check" label={`Talked to ${row.name}, noted`} pressed>Talked</Button>
    : row.talkedToday ? <span class="kt-did"><Icon name="check" size={14} />Talked</span>
      : <Button size="sm" label={`Talked to ${row.name} today`} onClick={() => onTalked(row)}>Talked today</Button>;
  return (
    <li data-id={row.id} data-quiet={quiet && !held ? "" : undefined}>
      <ListRow size="lg" wrap selected={row.id === openId} title={row.name} sub={sub} lead={<Avatar name={row.name} size={28} />} data-col="open" onClick={() => onOpen(row.id)}
        actions={<><span data-col="act">{talked}</span><span data-col="menu"><IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} /></span></>} />
    </li>
  );
}

export function HelloList({ people, ...on }: RowActions & { people: readonly PersonRow[] }) {
  const [shown, more] = useMore(people, HELLO_SHOWN);
  return (
    <Group id="hello" title="Say hello">
      <ul class="kt-card">{shown.map((r) => <Row key={r.id} {...on} row={r} held={on.held.has(r.id)} sub={<Facts facts={talkFacts(on.held.get(r.id) ?? r)} />} />)}</ul>
      {more}
    </Group>
  );
}

const plainSub = (r: PersonRow): ComponentChildren => (talkFacts(r).length ? <Facts facts={talkFacts(r)} /> : r.how ? capital(r.how) : r.birthday ? `Birthday ${fullDate(r.birthday)}` : r.circles?.join(", "));

export function EveryoneList({ people, found, title, resetKey, ...on }: RowActions & { people: readonly PersonRow[]; found: ReadonlyMap<string, string>; title: string; resetKey: string }) {
  const { shown, hasMore, sentinelRef } = useAutoChunk(people.length, { resetKey });
  return (
    <Group id="all" title={title} count={people.length}>
      <ul class="kt-card">{people.slice(0, shown).map((r) => { const inside = found.get(r.id); return <Row key={r.id} {...on} row={r} held={on.held.has(r.id)} quiet sub={inside ? `“${inside}”` : plainSub(r)} />; })}</ul>
      {hasMore && <div ref={sentinelRef} />}
    </Group>
  );
}
