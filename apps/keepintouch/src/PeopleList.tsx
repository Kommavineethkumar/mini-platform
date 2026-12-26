// The home screen's lists: what is coming up, who it is time to say hello to, and everyone. Each row opens its person.
import { Avatar, Button, Icon, IconButton, ListRow, listStep, RollingTally, useAutoChunk } from "@mini/kit";
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { talkFacts, type Coming, type Owed, type Passed, type PersonRow } from "./core";
import { fullDate, inDays, MONTHS, weekday } from "./days";
import { capital } from "./glances";
import { useOpensRest } from "./motion";
import { menuAt, type MenuAt } from "./PersonMenu";
import { useRowStops } from "@mini/kit/src/rowStops";

/** People marked talked to a moment ago, as they were before: they keep their place, so nothing moves under a second press. */
export type Held = ReadonlyMap<string, PersonRow>;
interface RowActions { openId: string | null; held: Held; onOpen: (id: string) => void; onTalked: (row: PersonRow) => void; onMenu: (at: MenuAt) => void }

const COMING_SHOWN = 5;
const HELLO_SHOWN = 4;
const PROMISES_SHOWN = 3;

/** Up and Down go to the same control of the next row, Home and End to the first and last (the kit's rowStops.ts has the Tab stops). */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0 && li.querySelector("[data-col]"));
  const next = rows[listStep(e.key, rows.indexOf(row), rows.length) ?? -1];
  if (next === row) return;
  const to = next?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? next?.querySelector<HTMLElement>("[data-col]");
  if (!to) return;
  e.preventDefault();
  (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
}

function Group({ id, title, count, children }: { id: string; title: string; count?: number; children: ComponentChildren }) {
  const box = useRef<HTMLElement>(null);
  useRowStops(box);
  return (
    <section ref={box} aria-labelledby={`kt-${id}`}>
      <h2 id={`kt-${id}`} class="kt-group mini-home-label">{title}{count !== undefined && <><span class="sr-only">, </span><RollingTally class="num kt-count" value={count} /><span class="sr-only">{count === 1 ? " person" : " people"}</span></>}</h2>
      {children}
    </section>
  );
}

/** The first few of a list, and the rest one press away. */
function useMore<T>(all: readonly T[], few: number): [readonly T[], ComponentChildren, RefObject<HTMLUListElement>] {
  const [open, setOpen] = useState(false), list = useRef<HTMLUListElement>(null);
  useOpensRest(list, open, few);
  // One more row is no longer than the button that would hide it.
  if (open || all.length <= few + 1) return [all, null, list];
  return [all.slice(0, few), <Button key="more" size="sm" kind="ghost" class="kt-more" onClick={() => setOpen(true)}>{`Show ${all.length - few} more`}</Button>, list];
}

/** Short facts in a line, the first with a capital. The dot between two is only drawn: a screen reader hears a comma. A narrow pane breaks the line between two of them, never inside one. */
export const Facts = ({ facts }: { facts: readonly (string | undefined)[] }) => <>{facts.filter(Boolean).map((f = "", i, all) => <Fragment key={f}><span class="kt-fact">{i ? f : capital(f)}{i < all.length - 1 && <><span aria-hidden="true"> ·</span><span class="sr-only">,</span></>}</span> </Fragment>)}</>;
/** The same for facts that are one text already. */
export const Dots = ({ text }: { text: string }) => <>{text.split(" · ").map((f, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true"> · </span><span class="sr-only">, </span></>}{f}</Fragment>)}</>;

/** One person can have several dates coming up, and one of them twice in a year. */
export const comingKeys = (coming: readonly Coming[]): string[] => coming.map((c) => `coming ${c.id} ${c.kind} ${c.title} ${c.date}`);

const Leaf = ({ date, today }: { date: string; today?: boolean }) => <span class="kt-leaf" data-today={today ? "" : undefined}><span>{MONTHS[Number(date.slice(5, 7)) - 1]?.slice(0, 3)}</span><b class="num">{Number(date.slice(8))}</b></span>;

interface Wish { /** Notes that they talked, and whether they did. */ rowOf: (id: string) => PersonRow | undefined; onTalked: (row: PersonRow) => void }
/** For the day itself and just after it: a birthday is when people talk, so it is noted from the row. */
function Wished({ id, rowOf, onTalked }: Wish & { id: string }) {
  const row = rowOf(id);
  return !row ? null : <span data-col="act">{row.talkedToday ? <span class="kt-did"><Icon name="check" size={14} />Talked</span> : <Button size="sm" label={`Talked to ${row.name} today`} onClick={() => onTalked(row)}>Talked today</Button>}</span>;
}

export function ComingList({ coming, today, openId, onOpen, ...wish }: { coming: readonly Coming[]; today: string } & Wish & Pick<RowActions, "openId" | "onOpen">) {
  const [shown, more, list] = useMore(coming, COMING_SHOWN), keys = comingKeys(coming);
  return (
    <Group id="coming" title="Coming up">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" ref={list} class="kt-card mini-home-list">
        {shown.map((c, i) => (
          <li key={keys[i]} data-flip-key={keys[i]}>
            <ListRow size="lg" wrap selected={c.id === openId} data-col="open" onClick={() => onOpen(c.id)} aria-label={c.text}
              lead={<Leaf date={c.date} today={c.days === 0} />}
              title={c.kind === "birthday" ? <><bdi>{c.name}</bdi>&#39;s birthday</> : <><bdi>{c.title}</bdi> · <bdi>{c.name}</bdi></>}
              sub={<Facts facts={[c.days === 0 ? "today" : c.days === 1 ? `tomorrow, ${weekday(c.date)}` : `${weekday(c.date)}, ${inDays(c.date, today)}`, c.years, c.hint]} />} actions={c.days === 0 && c.kind === "birthday" ? <Wished id={c.id} {...wish} /> : undefined} />
          </li>
        ))}
      </ul>
      {more}
    </Group>
  );
}

/** Birthdays that went by: it is not too late to write. A talk noted since takes them away. */
export function PassedList({ passed, openId, onOpen, ...wish }: { passed: readonly Passed[] } & Wish & Pick<RowActions, "openId" | "onOpen">) {
  const [shown, more, list] = useMore(passed, COMING_SHOWN);
  return (
    <Group id="passed" title="Just passed">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" ref={list} class="kt-card mini-home-list">
        {shown.map((p) => <li key={p.id} data-flip-key={`passed ${p.id}`}><ListRow size="lg" wrap selected={p.id === openId} data-col="open" onClick={() => onOpen(p.id)} aria-label={[p.title, p.when, p.years].filter(Boolean).join(", ")} lead={<Leaf date={p.date} />} title={<><bdi>{p.name}</bdi>&#39;s birthday</>} sub={<Facts facts={[p.when, p.years]} />} actions={<Wished id={p.id} {...wish} />} /></li>)}
      </ul>
      {more}
    </Group>
  );
}

/** What the person said they would do for someone, until it is done. */
export function PromiseList({ promises, openId, onOpen, onDone }: { promises: readonly Owed[]; onDone: (o: Owed) => void } & Pick<RowActions, "openId" | "onOpen">) {
  const [shown, more, list] = useMore(promises, PROMISES_SHOWN);
  return (
    <Group id="promises" title="You promised">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" ref={list} class="kt-card mini-home-list">
        {shown.map((o) => <li key={o.promise} data-flip-key={`promise ${o.promise}`}><ListRow size="lg" wrap selected={o.id === openId} data-col="open" onClick={() => onOpen(o.id)} aria-label={[o.text, o.name, o.when].filter(Boolean).join(", ")} lead={<Avatar name={o.name} size={28} />} title={o.text} sub={<Facts facts={[o.name, o.when]} />}
          actions={<span data-col="act"><Button size="sm" label={`${o.text}, done`} onClick={() => onDone(o)}>Done</Button></span>} /></li>)}
      </ul>
      {more}
    </Group>
  );
}

function Row({ row, sub, held, openId, onOpen, onTalked, onMenu, quiet, above, list }: Omit<RowActions, "held"> & { row: PersonRow; sub: ComponentChildren; held: boolean; quiet?: boolean; /** "Say hello" is above this list. */ above?: boolean; /** The list it stands in: a person can be in two. */ list: string }) {
  // Just pressed: it stays a button, so the keyboard stays on it and a second press of a double click does nothing.
  const talked = held ? <Button size="sm" class="kt-did" icon="check" label={`Talked to ${row.name}, noted`} pressed>Talked</Button>
    : row.talkedToday ? <span class="kt-did"><Icon name="check" size={14} />Talked</span>
      // Under "Say hello" the same person has this button already.
      : above && row.hello ? null : <Button size="sm" label={`Talked to ${row.name} today`} onClick={() => onTalked(row)}>Talked today</Button>;
  return (
    <li data-id={row.id} data-flip-key={`${list} ${row.id}`} data-quiet={quiet && !held ? "" : undefined}>
      <ListRow size="lg" wrap selected={row.id === openId} title={row.name} sub={sub} lead={<Avatar name={row.name} size={36} />} data-col="open" onClick={() => onOpen(row.id)}
        actions={<><span data-col="act">{talked}</span><span data-col="menu"><IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} /></span></>} />
    </li>
  );
}

export function HelloList({ people, ...on }: RowActions & { people: readonly PersonRow[] }) {
  const [shown, more, list] = useMore(people, HELLO_SHOWN);
  return (
    <Group id="hello" title="Say hello">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" ref={list} class="kt-card mini-home-list">{shown.map((r) => <Row key={r.id} {...on} list="hello" row={r} held={on.held.has(r.id)} sub={<Facts facts={talkFacts(on.held.get(r.id) ?? r)} />} />)}</ul>
      {more}
    </Group>
  );
}

const plainSub = (r: PersonRow): ComponentChildren => (talkFacts(r).length ? <Facts facts={talkFacts(r)} /> : r.how ? capital(r.how) : r.birthday ? `Birthday ${fullDate(r.birthday)}` : r.circles?.join(", "));

export function EveryoneList({ people, found, title, resetKey, above, ...on }: RowActions & { above: boolean; people: readonly PersonRow[]; found: ReadonlyMap<string, string>; title: string; resetKey: string }) {
  const { shown, hasMore, sentinelRef } = useAutoChunk(people.length, { resetKey });
  return (
    <Group id="all" title={title} count={people.length}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="kt-card mini-home-list">{people.slice(0, shown).map((r) => { const inside = found.get(r.id); return <Row key={r.id} {...on} list="all" row={r} held={on.held.has(r.id)} quiet above={above} sub={inside ? `“${inside}”` : plainSub(r)} />; })}</ul>
      {hasMore && <div ref={sentinelRef} />}
    </Group>
  );
}
