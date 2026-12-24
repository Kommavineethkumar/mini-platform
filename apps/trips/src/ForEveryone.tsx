// The things that one person brings for everyone on a shared trip: who brings each, and what still needs somebody. Each person ticks
// off what they bring themselves.
import { Avatar, BusyButton, Button, Checkbox, Dialog, ErrorNote, Field, IconButton, MenuItem, MenuSep, NumberField, Popover, Select, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { AMOUNT_MAX, plural } from "./core";
import { AddSection, useSaving } from "./parts";
import type { Someone } from "./people";
import { attempt, bring, moveRows, trips, under, type Desk } from "./shared";
import type { Made } from "./teamRooms";
import type { BringOut, TripOut } from "./worker";

const MENU = 200;
/** Who a booking or a thing to bring is given to, on a form. */
export const WhoField = ({ label, people, value, onChange }: { label: string; people: readonly Someone[]; value: string; onChange: (id: string) => void }) =>
  <Select label={label} value={value} onChange={onChange} options={[...people.map((p) => ({ value: p.id, label: p.you ? "You" : p.name })), { value: "", label: "Nobody yet" }]} />;

function BringForm({ item, people, onSave, onClose }: { item: BringOut; people: readonly Someone[]; onSave: (f: { name: string; amount: number; who?: string }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState<number | null>(item.amount);
  const was = item.who ?? "", [who, setWho] = useState(was);
  const { busy, error, save } = useSaving(() => onSave({ name, amount: amount ?? 1, ...(who === was ? {} : { who }) }));
  return (
    <Dialog title="Edit thing for everyone" width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save changes</BusyButton></>}>
      <div class="tr-form">
        <Field label="What" value={name} onInput={setName} onEnter={save} autoFocus />
        <div class="tr-num"><NumberField label="How many" value={amount} onInput={setAmount} min={1} max={AMOUNT_MAX} steppers width={110} /></div>
        <WhoField label="Who brings it" people={people} value={who} onChange={setWho} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** What `on` says of the ticks that are on their way to the team. */
export interface BringTicks { on: (i: BringOut) => boolean; tick: (i: BringOut, packed: boolean) => void }
export function useBringTicks(data: TripOut, desk: Desk): BringTicks {
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map()), going = useRef(new Set<string>());
  useEffect(() => setTicks((t) => new Map([...t].filter(([id]) => going.current.has(id)))), [data]);
  return {
    on: (i) => ticks.get(i.id) ?? i.packed,
    tick: (i, packed) => {
      if (going.current.has(i.id)) return;
      going.current.add(i.id);
      setTicks((t) => new Map(t).set(i.id, packed));
      void attempt(desk, async () => { try { await bring.tick(data.trip.id, i.id, packed); } finally { going.current.delete(i.id); await desk.reload(); } });
    },
  };
}

export function BringList({ data, desk, ticks }: { data: TripOut; desk: Desk; ticks: BringTicks }) {
  const { trip, people = [], bring: items = [] } = data, { fixed } = desk;
  const [menu, setMenu] = useState<{ x: number; y: number; item: BringOut } | null>(null);
  const [editing, setEditing] = useState<{ item: BringOut; made: Made | undefined } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, items.map((i) => i.id));
  const me = people.find((p) => p.you)?.id ?? "", free = items.filter((i) => !i.who).length;

  const add = async (text: string) => { await bring.add(trip.id, text); await desk.reload(); };
  const give = (i: BringOut, who: string, instead = false) => attempt(desk, async () => {
    try {
      const r = await bring.update(trip.id, i.id, { who, instead });
      desk.tell(who ? `You bring it: ${i.name}` : `Nobody brings it now: ${i.name}`, r.undo);
    } finally { await desk.reload(); }
  });
  const remove = (i: BringOut) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [i.id] });
    await desk.reload();
    desk.tell(`Deleted: ${i.name}`, r.undo);
  });

  const row = (i: BringOut) => {
    const who = people.find((p) => p.id === i.who), packed = ticks.on(i);
    const what = <>{i.name}{i.amount > 1 && <span class="tr-amount num"><span class="sr-only">, </span>× {i.amount}</span>}</>;
    return (
      <li key={i.id} data-flip-key={i.id} data-packed={packed ? "" : undefined}>
        {who?.you ? <span data-col="tick" class="tr-grow"><Checkbox checked={packed} disabled={fixed} onChange={(v) => ticks.tick(i, v)} label={what} sub="You bring it" /></span>
          : <span class="tr-grow tr-bring">
            {i.who ? <Avatar name={who?.name ?? "?"} size={20} /> : <span class="tr-nobody" aria-hidden="true" />}
            <span class="tr-grow">{what}<span class="muted tr-small">{i.who ? `${who?.name ?? "Someone"} ${packed ? "has packed it" : "brings it"}` : "Nobody brings it yet"}</span></span>
            {!i.who && !fixed && <span data-col="tick"><Button size="sm" label={`I’ll bring it: ${i.name}`} onClick={() => void give(i, me)}>I’ll bring it</Button></span>}
          </span>}
        {!fixed && <span data-col="menu"><IconButton icon="more" label={`More for ${i.name}`} haspopup="menu" onClick={(e) => setMenu({ ...under(e, MENU), item: i })} /></span>}
      </li>
    );
  };
  const at = menu?.item, ask = (run: () => void) => () => { setMenu(null); run(); };
  return <>
    <div ref={box}>
      <AddSection title="For everyone" add="Add for everyone" placeholder="First-aid kit" onAdd={fixed ? undefined : add}
        aside={items.length > 0 && <span class="tr-aside num">{free ? `${plural(free, "thing")} without anyone` : "All taken care of"}</span>}>
        {items.length > 0 ? <ul class="tr-card tr-pack" onKeyDown={moveRows}>{items.map(row)}</ul>
          : <p class="tr-tip">{fixed ? "Nothing here yet." : "Add what only one of you needs to bring, like a first-aid kit. Then somebody says they bring it."}</p>}
      </AddSection>
    </div>
    {menu && at && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${at.name}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={ask(() => setEditing({ item: at, made: trips.reading(trip.id, `k.${at.id}`) }))}>Edit…</MenuItem>
      {at.who === me ? <MenuItem icon="x" onClick={ask(() => void give(at, ""))}>I can’t bring it</MenuItem>
        : <MenuItem icon="check" onClick={ask(() => void give(at, me, true))}>{at.who ? "I’ll bring it instead" : "I’ll bring it"}</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" danger onClick={ask(() => void remove(at))}>Delete</MenuItem>
    </Popover>}
    {editing && <BringForm item={editing.item} people={people} onClose={() => setEditing(null)} onSave={async (f) => {
      const r = await bring.update(trip.id, editing.item.id, { ...f, instead: true }, editing.made);
      setEditing(null);
      await desk.reload();
      desk.tell(`Saved: ${r.item.name}`, r.undo);
    }} />}
  </>;
}
