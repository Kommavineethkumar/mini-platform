// The things that one person brings for everyone on a shared trip: who brings each, and what still needs somebody. Each person ticks
// off what they bring themselves.
import { Avatar, BusyButton, Button, Checkbox, Dialog, ErrorNote, Field, IconButton, MenuItem, MenuSep, NumberField, Popover, Select, useListMotion, textPx } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { AMOUNT_MAX, plural } from "./core";
import { AddSection, useSaving, useTicks, type Ticks } from "./parts";
import type { Someone } from "./people";
import { attempt, bring, moveRows, trips, under, type Desk } from "./shared";
import type { BringOut, TripOut } from "./worker";

const MENU = 200;
/** Who a booking or a thing to bring is given to, on a form. */
export const WhoField = ({ label, people, value, onChange }: { label: string; people: readonly Someone[]; value: string; onChange: (id: string) => void }) =>
  <Select label={label} value={value} onChange={onChange} options={[...people.map((p) => ({ value: p.id, label: p.you ? "You" : p.name })), { value: "", label: "Nobody yet" }]} />;

export function BringForm({ item, people, onSave, onClose }: { item: BringOut; people: readonly Someone[]; onSave: (f: { name: string; amount: number; who?: string }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState<number | null>(item.amount);
  const was = item.who ?? "", [who, setWho] = useState(was);
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ name, amount: amount ?? 1, ...(who === was ? {} : { who }) }));
  return (
    <Dialog title="Edit thing for everyone" width={420} typed={[name, amount, who]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save changes</BusyButton></>}>
      <div class="tr-form">
        <Field label="What" {...wrong(name)} value={name} onInput={setName} onEnter={save} autoFocus />
        <div class="tr-num"><NumberField label="How many" value={amount} onInput={setAmount} min={1} max={AMOUNT_MAX} steppers width={textPx(110)} /></div>
        <WhoField label="Who brings it" people={people} value={who} onChange={setWho} />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export const useBringTicks = (data: TripOut, desk: Desk): Ticks<BringOut> => useTicks(data, desk, (i) => i.packed, (i, packed) => bring.tick(data.trip.id, i.id, packed));

export function BringList({ data, desk, ticks }: { data: TripOut; desk: Desk; ticks: Ticks<BringOut> }) {
  const { trip, people = [], bring: items = [] } = data, { fixed } = desk;
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [editing, setEditing] = useState<BringOut | null>(null);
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
    const what = <>{i.name}{i.amount > 1 && <span class="tr-amount num"><span class="sr-only">, {i.amount}</span><span aria-hidden="true">× {i.amount}</span></span>}</>;
    return (
      <li key={i.id} data-flip-key={i.id} data-packed={packed ? "" : undefined}>
        {who?.you ? <span data-col="tick" class="tr-grow"><Checkbox checked={packed} disabled={fixed} onChange={(v) => ticks.tick(i, v)} label={what} sub="You bring it" /></span>
          : <span class="tr-grow tr-bring">
            {i.who ? <Avatar name={who?.name ?? "?"} size={20} /> : <span class="tr-nobody" aria-hidden="true" />}
            <span class="tr-grow">{what}<span class="muted tr-small">{i.who ? `${who?.name ?? "Someone"} ${packed ? "has packed it" : "brings it"}` : "Nobody brings it yet"}</span></span>
            {!i.who && !fixed && <span data-col="tick"><Button size="sm" label={`I’ll bring it: ${i.name}`} onClick={() => void give(i, me)}>I’ll bring it</Button></span>}
          </span>}
        {!fixed && <span data-col="menu"><IconButton icon="more" label={`More for ${i.name}`} haspopup="menu" onClick={(e) => setMenu({ ...under(e, MENU), id: i.id })} /></span>}
      </li>
    );
  };
  // As it is now: a teammate may have changed it since the menu opened.
  const at = menu ? items.find((i) => i.id === menu.id) : undefined, ask = (run: () => void) => () => { setMenu(null); run(); };
  return <>
    <div ref={box}>
      <AddSection title="For everyone" add="Add for everyone" placeholder="First-aid kit" onAdd={fixed ? undefined : add}
        aside={items.length > 0 && <span class="tr-aside num">{free ? `${plural(free, "thing")} without anyone` : "All taken care of"}</span>}>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {items.length > 0 ? <ul role="list" class="tr-card mini-home-list tr-pack" onKeyDown={moveRows}>{items.map(row)}</ul>
          : <p class="tr-tip">{fixed ? "Nothing here yet." : "Add what only one of you needs to bring, like a first-aid kit. Then somebody says they bring it."}</p>}
      </AddSection>
    </div>
    {menu && at && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${at.name}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={ask(() => setEditing(at))}>Edit…</MenuItem>
      {at.who === me ? <MenuItem icon="x" onClick={ask(() => void give(at, ""))}>I can’t bring it</MenuItem>
        : <MenuItem icon="check" onClick={ask(() => void give(at, me, true))}>{at.who ? "I’ll bring it instead" : "I’ll bring it"}</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" danger onClick={ask(() => void remove(at))}>Delete</MenuItem>
    </Popover>}
    {editing && <BringForm item={editing} people={people} onClose={() => setEditing(null)} onSave={async (f) => {
      const r = await bring.update(trip.id, editing.id, { ...f, instead: true }, trips.reading(`k.${editing.id}`, editing));
      setEditing(null);
      await desk.reload();
      desk.tell(`Saved: ${r.item.name}`, r.undo);
    }} />}
  </>;
}
