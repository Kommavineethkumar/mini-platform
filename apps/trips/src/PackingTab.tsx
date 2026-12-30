// The packing list in its groups, under what the person's team brings for everyone. A tick is one press anywhere on the line; the rest of a thing (how many, its group) is behind "More".
import { Button, Checkbox, Chip, EmptyPanel, Field, IconButton, MenuItem, Popover, RollingTally, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { BringList, useBringTicks } from "./ForEveryone";
import type { PackItem } from "./core";
import { editedIn } from "./edits";
import { PackForm, StartPacking } from "./PackingForms";
import { groupsOf, progressText, thingsIn, type PackGroup } from "./packs";
import { useLineOpens } from "./motion";
import { AddSection, useTicks } from "./parts";
import { useRowStops } from "@mini/kit/src/rowStops";
import { attempt, bring, moveRows, trips, under, type Desk } from "./shared";
import type { TripOut } from "./worker";

const MENU = 200;

/** `starting` and `onStart` belong to the page: its menu can also open the lists to start from. */
export function PackingTab({ data, desk, starting, onStart }: { data: TripOut; desk: Desk; starting: boolean; onStart: (open: boolean) => void }) {
  const { trip, packing } = data, team = !!trip.shared && !trip.shared.unread;
  const forAll = useBringTicks(data, desk), me = data.people?.find((p) => p.you)?.id;
  /** What the person brings for everyone is theirs to pack too. */
  const mine = me ? (data.bring ?? []).filter((b) => b.who === me) : [];
  const all = packing.groups.flatMap((g) => g.items);
  /** What was packed when "left to pack first" was pressed. What is ticked after that keeps its place, so nothing moves under the next press. */
  const [away, setAway] = useState<ReadonlySet<string> | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: PackItem } | null>(null);
  const [editing, setEditing] = useState<PackItem | null>(null);
  /** A group of the person's own that has nothing in it yet. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const ticks = useTicks<PackItem>(data, desk, (i) => i.packed, (i, packed) => trips.call("trips.packing.tick.v1", { trip: trip.id, items: [i.id], packed }));
  const box = useRef<HTMLDivElement>(null), whole = useRef<HTMLDivElement>(null);
  useKeepFocus(whole);
  useRowStops(whole);

  const add = (group: string) => async (text: string) => {
    const r = await trips.call("trips.packing.add.v1", { trip: trip.id, item: text, group });
    if (r.there.length) throw new Error(`“${r.there[0]}” is on the list already.`);
    await desk.reload();
  };
  const remove = (i: PackItem) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [i.id] });
    await desk.reload();
    desk.tell(`Deleted: ${i.name}`, r.undo);
  });

  const give = (i: PackItem) => attempt(desk, async () => {
    const r = await bring.give(trip.id, i.id);
    await desk.reload();
    desk.tell(`You bring it for everyone: ${i.name}`, r.undo);
  });

  const front = away ? groupsOf(all.filter((i) => !away.has(i.id))) : packing.groups, back = away ? all.filter((i) => away.has(i.id)) : [];
  const empty = !all.length && !fresh;
  useListMotion(box, [...front.flatMap((g) => g.items), ...back].map((i) => i.id), { view: empty ? "none" : "", layout: away ? "away" : "" });
  useLineOpens(box, naming !== null);

  /** Closes the line for a new group. One that is made opens its own line; else the keyboard goes back to the button, or to the group of that name. */
  const named = (name: string) => {
    setFresh(name || null);
    setNaming(null);
    const there = groupsOf(all).find((g) => g.name.toLowerCase() === name.toLowerCase());
    if (!name || there) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(there ? `[aria-label="${CSS.escape(`Add to ${there.name}`)}"]` : "[data-new-group] button")?.focus());
  };
  const row = (i: PackItem) => {
    const packed = ticks.on(i);
    return (
      <li key={i.id} data-flip-key={i.id} data-packed={packed ? "" : undefined}>
        <span data-col="tick" class="tr-grow"><Checkbox checked={packed} onChange={(v) => ticks.tick(i, v)} label={<>{i.name}{i.amount > 1 && <span class="tr-amount num"><span class="sr-only">, {i.amount}</span><span aria-hidden="true">× {i.amount}</span></span>}</>} /></span>
        <span data-col="menu"><IconButton icon="more" label={`More for ${i.name}`} haspopup="menu" onClick={(e) => setMenu({ ...under(e, MENU), item: i })} /></span>
      </li>
    );
  };
  const part = (g: PackGroup, full: PackGroup | undefined) => {
    const items = full?.items ?? [], done = items.filter(ticks.on).length;
    return (
      <AddSection key={g.name.toLowerCase()} title={g.name} open={g.name === fresh} fresh={g.name === fresh && !items.length && all.length > 0} add={`Add to ${g.name}`} placeholder="3 socks, sun hat" splits={thingsIn} reads={(typed) => { const all = thingsIn(typed); return all.length > 1 ? `${all.length} things: ${all.join(" · ")}` : ""; }} keep={`${trip.id} pack ${g.name.toLowerCase()}`} onAdd={add(g.name)}
        aside={items.length > 0 && <span class="tr-aside num"><RollingTally value={done} /> of <RollingTally value={items.length} /><span class="sr-only"> packed</span></span>}>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {g.items.length > 0 && <ul role="list" class="tr-card mini-home-list tr-pack" onKeyDown={moveRows}>{g.items.map(row)}</ul>}
      </AddSection>
    );
  };

  const forms = <>
    {starting && <StartPacking data={data} desk={desk} onClose={() => onStart(false)} />}
    {editing && <PackForm item={editing} groups={packing.groups.map((g) => g.name)} onClose={() => setEditing(null)} onSave={async (f) => {
      const r = await trips.call("trips.packing.update.v1", { trip: trip.id, item: editing.id, ...editedIn({ name: editing.name, amount: editing.amount, group: editing.group }, f) });
      setEditing(null);
      await desk.reload();
      desk.tell(`Saved: ${r.item.name}`, r.undo);
    }} />}
    {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${menu.item.name}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={() => { setMenu(null); setEditing(menu.item); }}>Edit…</MenuItem>
      {team && !desk.fixed && <MenuItem icon="users" onClick={() => { setMenu(null); void give(menu.item); }}>Bring it for everyone</MenuItem>}
      <MenuItem icon="trash" danger onClick={() => { setMenu(null); void remove(menu.item); }}>Delete</MenuItem>
    </Popover>}
  </>;

  const total = all.length + mine.length, packed = all.filter(ticks.on).length + mine.filter(forAll.on).length;
  const progress = total > 0 && <div class="tr-progress">
    <div class="tr-bar">
      {/* The digits roll one by one, so what is said stands beside them, whole. */}
      <p class="tr-grow tr-count num" aria-hidden="true">{packed === total ? progressText({ packed, total }) : <><RollingTally value={packed} /> of <RollingTally value={total} /> packed</>}</p>
      <span class="sr-only" role="status">{progressText({ packed, total })}</span>
      {packed === total ? all.length > 0 && <Button size="sm" onClick={() => void untickAll(data, desk)}>Untick all</Button>
        : (away || all.some(ticks.on)) && <Chip pressed={!!away} onClick={() => setAway(away ? null : new Set(all.filter((i) => i.packed).map((i) => i.id)))}>Left to pack first</Chip>}
    </div>
    <span class="tr-track" aria-hidden="true"><span style={{ width: `${(packed / total) * 100}%` }} /></span>
  </div>;
  const forEveryone = team && <BringList data={data} desk={desk} ticks={forAll} />;

  // The forms stand outside the box: it settles as a whole, and a form that is fading out must not go with it.
  if (empty) return <div ref={whole} class="tr-parts">
    {progress}{forEveryone}
    <div ref={box}>
      <EmptyPanel level={2} icon="list" title="Nothing on the packing list yet" body="Answer three short questions for a list that suits this trip, or start from one you used before."
        action={{ label: "Make a list", onClick: () => onStart(true), haspopup: "dialog" }} secondary={{ label: "Write my own", onClick: () => setFresh("Clothes") }} />
    </div>
    {forms}
  </div>;

  const groups = new Map(packing.groups.map((g) => [g.name, g]));
  const shown = fresh && !front.some((g) => g.name.toLowerCase() === fresh.toLowerCase()) ? [...front, { name: fresh, items: [] }] : front;
  return <div ref={whole} class="tr-parts">
    {progress}{forEveryone}
    <div ref={box} class="tr-parts">
      {shown.map((g) => part(g, groups.get(g.name)))}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {back.length > 0 && <section class="tr-part" aria-label="Already packed"><header class="tr-part-head"><h2>Already packed</h2></header><ul role="list" class="tr-card mini-home-list tr-pack" onKeyDown={moveRows}>{back.map(row)}</ul></section>}
      {naming === null ? <div data-new-group=""><Button size="sm" kind="ghost" icon="plus" onClick={() => setNaming("")}>Add a group</Button></div> : (
        <fieldset class="tr-add" aria-label="New group" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); named(""); } }}>
          <div class="tr-grow"><Field ariaLabel="Name of the group" placeholder="Snorkelling" value={naming} onInput={setNaming} autoFocus onEnter={() => named(naming.trim())} /></div>
          <Button onClick={() => named(naming.trim())}>Add group</Button>
        </fieldset>
      )}
    </div>
    {forms}
  </div>;
}

/** Everything off again, for packing to go home. */
export const untickAll = (data: TripOut, desk: Desk): Promise<void> => attempt(desk, async () => {
  const r = await trips.call("trips.packing.tick.v1", { trip: data.trip.id, all: true, packed: false });
  await desk.reload();
  desk.tell(data.bring?.length ? "Nothing on your own list is ticked now, ready for packing to go home" : "Nothing is ticked now, ready for packing to go home", r.undo ?? undefined);
});
