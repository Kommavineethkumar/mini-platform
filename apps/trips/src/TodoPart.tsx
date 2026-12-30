// What has to be done before the trip, over its plan. A tick is one press anywhere on the line. On a shared trip each thing says who does it,
// or that everyone does it for themselves, with how many have and who has not yet.
import { Avatar, BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Select, textPx } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { dateText } from "./days";
import { editedIn } from "./edits";
import { AddSection, dots, enterSaves, useSaving, useTicks } from "./parts";
import { names, type Someone } from "./people";
import { attempt, finish, moveRows, trips, under, type Desk } from "./shared";
import { dayRead, parseTodoLine, type TodoOut } from "./todo";
import type { TripOut } from "./worker";

const MENU = 210, EVERYONE = "everyone", TITLE = "To do before you go";

export function TodoForm({ item, people, onSave, onClose }: { item: TodoOut; /** None on a trip of one's own. */ people: readonly Someone[]; onSave: (f: { text: string; day: string; who?: string }) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(item.text), [day, setDay] = useState(item.day ?? "");
  const was = item.everyone ? EVERYONE : (item.who ?? ""), [who, setWho] = useState(was);
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ text, day, ...(who === was ? {} : { who }) }));
  return (
    <Dialog title="Edit thing to do" width={420} typed={[text, day, who]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save changes</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <Field label="What" {...wrong(text)} value={text} onInput={setText} onEnter={save} autoFocus />
        <DateField label="Do it by (optional)" value={day} onInput={setDay} width={textPx(170)} />
        {people.length > 0 && <Select label="Who does it" value={who} onChange={setWho} options={[...people.map((p) => ({ value: p.id, label: p.you ? "You" : p.name })), { value: EVERYONE, label: "Everyone, each for themselves" }, { value: "", label: "Nobody yet" }]} />}
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export function TodoPart({ data, desk, asked, onAsked }: { data: TripOut; desk: Desk; /** The trip's menu asks to add to it. */ asked: boolean; onAsked: () => void }) {
  const { trip, people = [], todo: items = [], today } = data, { fixed } = desk, shared = !!trip.shared, me = people.find((p) => p.you)?.id ?? "";
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null), [editing, setEditing] = useState<TodoOut | null>(null);
  /** Counts the times that the menu opened the line to type into. */
  const [opened, setOpened] = useState(0);
  useEffect(() => { if (asked) { setOpened((n) => n + 1); onAsked(); } }, [asked]);
  /** What was done when this came on screen is folded away. What is ticked after that keeps its place, so nothing moves under the next press. */
  const [away] = useState<ReadonlySet<string>>(() => new Set(items.filter((t) => t.done).map((t) => t.id)));
  const ticks = useTicks<TodoOut>(data, desk, (t) => (t.everyone ? t.everyone.did.includes(me) : t.done), (t, on) => (t.everyone ? finish(trip.id, t.id, on) : trips.call("trips.todo.update.v1", { trip: trip.id, item: t.id, done: on })));
  /** With a press that is still on its way. */
  const asPressed = (t: TodoOut): TodoOut => {
    const on = ticks.on(t), e = t.everyone;
    if (!e) return { ...t, done: on };
    const did = e.did.filter((id) => id !== me), left = e.left.filter((id) => id !== me), goes = did.length + left.length < e.did.length + e.left.length;
    const now = goes ? (on ? { did: [me, ...did], left } : { did, left: [me, ...left] }) : e;
    return { ...t, everyone: now, done: now.did.length > 0 && !now.left.length };
  };

  const read = (typed: string) => parseTodoLine(typed, today, trip.to);
  const add = async (typed: string) => { await trips.call("trips.todo.add.v1", { trip: trip.id, ...read(typed) }); await desk.reload(); };
  const give = (t: TodoOut, say: string, change: { who?: string; done?: boolean; instead?: boolean }) => attempt(desk, async () => {
    try { const r = await trips.call("trips.todo.update.v1", { trip: trip.id, item: t.id, ...change }, change.instead ? trips.reading(`j.${t.id}`, t) : undefined); desk.tell(`${say}: ${t.text}`, r.undo); } finally { await desk.reload(); }
  });
  const remove = (t: TodoOut) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [t.id] });
    await desk.reload();
    desk.tell(`Deleted: ${t.text}`, r.undo);
  });

  const row = (t: TodoOut) => {
    const who = people.find((p) => p.id === t.who), e = t.everyone, mine = !shared || !!who?.you || !!(e && [...e.did, ...e.left].includes(me));
    const nameOf = (id: string): string => { const p = people.find((x) => x.id === id); return p?.you ? "you" : (p?.name ?? "someone"); };
    const state = e ? (t.done ? "Everyone has done it" : `${e.did.length} of ${e.did.length + e.left.length} done`)
      : shared && (t.who ? (who?.you ? (t.done ? "You did it" : "You do it") : `${who?.name ?? "Someone"} ${t.done ? "has done it" : "does it"}`) : "Nobody does it yet");
    const about = [e && !t.done && "For everyone", state, e && !t.done && e.left.length > 0 && `Not yet: ${names(e.left.map(nameOf))}`, !t.done && t.day && `${t.day < today ? "Was due" : "By"} ${dateText(t.day, today)}`], sub = about.some(Boolean) ? <span class="num">{dots(...about)}</span> : undefined;
    return (
      <li key={t.id} data-id={t.id} data-flip-key={t.id} data-packed={t.done ? "" : undefined}>
        {mine ? <span data-col="tick" class="tr-grow"><Checkbox checked={ticks.on(t)} disabled={fixed} onChange={(v) => ticks.tick(t, v)} label={t.text} sub={sub} /></span>
          : <span class="tr-grow tr-bring">
            {e ? <Icon name="users" size={20} /> : t.who ? <Avatar name={who?.name ?? "?"} size={20} /> : <span class="tr-nobody" aria-hidden="true" />}
            <span class="tr-grow">{t.text}<span class="muted tr-small">{sub}</span></span>
            {!e && !t.who && !fixed && <span data-col="tick"><Button size="sm" label={`I’ll do it: ${t.text}`} onClick={() => void give(t, "You do it", { who: me })}>I’ll do it</Button></span>}
          </span>}
        {!fixed && <span data-col="menu"><IconButton icon="more" label={`More for ${t.text}`} haspopup="menu" onClick={(ev) => setMenu({ ...under(ev, MENU), id: t.id })} /></span>}
      </li>
    );
  };
  const all = items.map(asPressed), back = all.filter((t) => t.done && away.has(t.id)), front = all.filter((t) => !back.includes(t)), done = all.filter((t) => t.done).length;
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const list = (some: readonly TodoOut[]) => some.length > 0 && <ul role="list" class="tr-card mini-home-list tr-pack" onKeyDown={moveRows}>{some.map(row)}</ul>;
  // As it is now: a teammate may have changed it since the menu opened.
  const at = menu ? items.find((t) => t.id === menu.id) : undefined, ask = (run: () => void) => () => { setMenu(null); run(); };
  return <>
    {/* Once the trip is on there is no before: it waits, folded away. */}
    {trip.status === "now" || trip.status === "past" ? items.length > 0 && <Disclosure title={done < all.length ? `${TITLE} (${all.length - done} not done)` : TITLE}>{list(all)}</Disclosure>
      : <AddSection key={opened} title={TITLE} open={opened > 0} add="Add something to do" placeholder="Get a visa" keep={`${data.trip.id} to do`} reads={(typed) => dayRead(read(typed).day, today)} onAdd={fixed ? undefined : add}
        aside={all.length > 0 && <span class="tr-aside num">{`${done} of ${all.length} done`}</span>}>
        {list(front)}
        {back.length > 0 && <Disclosure title={`Done before (${back.length})`}>{list(back)}</Disclosure>}
        {!all.length && !fixed && <p class="tr-tip">Add what is neither a booking nor something to pack, like a visa or telling the neighbour.</p>}
      </AddSection>}
    {menu && at && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${at.text}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={ask(() => setEditing(at))}>Edit…</MenuItem>
      {shared && !at.everyone && !at.done && (at.who === me ? <MenuItem icon="x" onClick={ask(() => void give(at, "Nobody does it now", { who: "" }))}>I can’t do it</MenuItem>
        : at.who ? <MenuItem icon="check" onClick={ask(() => void give(at, "You do it", { who: me, instead: true }))}>I’ll do it instead</MenuItem>
        : <MenuItem icon="check" onClick={ask(() => void give(at, "Done", { done: true }))}>I did it</MenuItem>)}
      {shared && !at.everyone && !at.done && <MenuItem icon="users" onClick={ask(() => void give(at, "Everyone does it", { who: EVERYONE, instead: true }))}>Everyone does it</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" danger onClick={ask(() => void remove(at))}>Delete</MenuItem>
    </Popover>}
    {editing && <TodoForm item={editing} people={people} onClose={() => setEditing(null)} onSave={async (f) => {
      const r = await trips.call("trips.todo.update.v1", { trip: trip.id, item: editing.id, ...editedIn({ text: editing.text, day: editing.day }, f), instead: true }, trips.reading(`j.${editing.id}`, editing));
      setEditing(null);
      await desk.reload();
      desk.tell(`Saved: ${r.item.text}`, r.undo);
    }} />}
  </>;
}
