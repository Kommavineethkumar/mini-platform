import { BusyButton, Button, Checkbox, Chip, ChipGroup, Dialog, Disclosure, ErrorNote, Field, IconButton, NumberField, Radio, Segmented, Skeleton, useKeepFocus, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { AMOUNT_MAX, plural, type PackItem } from "./core";
import { EXTRAS, GROUPS, groupsOf, missing, NIGHTS_MAX, suggest, type Extra, type Weather } from "./packs";
import { dots, enterSaves, useSaving } from "./parts";
import { explain, trips, type Desk } from "./shared";
import type { Lists, StartFrom, TripOut } from "./worker";

/** Changing one thing on the list. */
export function PackForm({ item, groups, onSave, onClose }: { item: PackItem; groups: readonly string[]; onSave: (f: { name: string; amount: number; group: string }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState<number | null>(item.amount);
  const [group, setGroup] = useState(item.group);
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ name, amount: amount ?? 1, group }));
  const known = [...new Set([...GROUPS, ...groups])];
  return (
    <Dialog title="Edit thing to pack" width={420} typed={[name, amount, group]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save changes</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <Field label="What" {...wrong(name)} value={name} onInput={setName} onEnter={save} autoFocus />
        <div class="tr-num"><NumberField label="How many" value={amount} onInput={setAmount} min={1} max={AMOUNT_MAX} steppers width={textPx(110)} /></div>
        <div class="tr-field">
          <Field label="Group" value={group} onInput={setGroup} onEnter={save} />
          <ChipGroup label="Groups you can pick">{known.map((g) => <Chip key={g} size="sm" pressed={g.toLowerCase() === group.trim().toLowerCase()} onClick={() => setGroup(g)}>{g}</Chip>)}</ChipGroup>
        </div>
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export const WEATHER: { value: Weather; label: string }[] = [{ value: "warm", label: "Warm" }, { value: "mixed", label: "Mixed" }, { value: "cold", label: "Cold" }];

/** Where a packing list starts: a few questions, an earlier trip, or a list the person kept. Only what is missing is added. */
export function StartPacking({ data, desk, onClose }: { data: TripOut; desk: Desk; onClose: () => void }) {
  const { trip, packing } = data;
  const [lists, setLists] = useState<Lists | null>(null);
  // A list that is deleted takes its button with it.
  const form = useRef<HTMLDivElement>(null);
  useKeepFocus(form);
  const [from, setFrom] = useState<StartFrom["from"]>("questions");
  const [source, setSource] = useState("");
  const [nights, setNights] = useState<number | null>(trip.days ? trip.days - 1 : 7);
  const [weather, setWeather] = useState<Weather>("mixed");
  const [plane, setPlane] = useState(() => data.bookings.some((b) => b.type === "flight"));
  const [extras, setExtras] = useState<Extra[]>([]);
  const read = () => trips.call("trips.packing.lists.v1", {}).then((l) => setLists({ ...l, trips: l.trips.filter((t) => t.id !== trip.id) }));
  useEffect(() => { read().catch(desk.fail); }, []);

  const have = packing.groups.flatMap((g) => g.items);
  const picked = from === "questions" ? missing(have, suggest({ nights: nights ?? 0, weather, plane, extras })).add : null;
  const count = picked?.length;
  const { busy, error, errorId, save } = useSaving(async () => {
    if (from === "questions" && nights === null) throw new Error("Say how many nights, 0 for a day out.");
    if (from !== "questions" && !source) throw new Error("Pick the list to start from.");
    const r = await trips.call("trips.packing.start.v1", from === "questions" ? { trip: trip.id, from, nights: nights ?? 0, weather, plane, extras } : { trip: trip.id, from, source });
    onClose();
    await desk.reload();
    desk.tell(r.added ? `Added ${plural(r.added, "thing")} to the packing list` : "Everything on that list is here already", r.undo, r.added && r.there ? `${r.there} ${r.there === 1 ? "was" : "were"} on it already.` : undefined);
  });
  async function forget(id: string) {
    try {
      const r = await trips.call("trips.packing.forget.v1", { list: id });
      if (source === id) setSource("");
      await read();
      desk.tell(`Deleted the list “${r.forgotten.name}”`, r.undo);
    } catch (e) { desk.fail(explain(e)); }
  }
  const rows = from === "trip" ? (lists?.trips ?? []).map((t) => ({ id: t.id, name: t.name, sub: dots(t.dates, plural(t.count, "thing")) }))
    : (lists?.lists ?? []).map((l) => ({ id: l.id, name: l.name, sub: plural(l.count, "thing") }));
  const items = [{ value: "questions" as const, label: "Questions" }, ...(lists?.trips.length ? [{ value: "trip" as const, label: "Earlier trip" }] : []), ...(lists?.lists.length || from === "list" ? [{ value: "list" as const, label: "My lists" }] : [])];
  return (
    <Dialog title={have.length ? "Add from a list" : "Make a packing list"} width={460} typed={[from, source, nights, weather, plane, [...extras].sort()]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={count === 0} onClick={save}>{count === undefined ? "Add the list" : count ? `Add ${plural(count, "thing")}` : "All of it is here already"}</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div ref={form} class="tr-form" onKeyDown={enterSaves(save)}>
        {!lists ? <Skeleton height={28} /> : items.length > 1 && <Segmented kind="choice" label="Start from" value={from} onChange={(v) => { setFrom(v); setSource((v === "trip" ? lists.trips : lists.lists)[0]?.id ?? ""); }} items={items} />}
        {from === "questions" ? <>
          <div class="tr-num"><NumberField label="How many nights" invalid={!!error && nights === null} describedBy={errorId} value={nights} onInput={setNights} min={0} max={NIGHTS_MAX} steppers width={textPx(110)} /></div>
          <div class="tr-field"><span class="lbl">What the weather will be like</span><Segmented kind="choice" label="What the weather will be like" value={weather} onChange={setWeather} items={WEATHER} /></div>
          <Checkbox checked={plane} onChange={setPlane} label="We go by plane" />
          <div class="tr-field"><span class="lbl">Also for</span>
            <ChipGroup label="Also for">{EXTRAS.map((x) => <Chip key={x.id} pressed={extras.includes(x.id)} onClick={() => setExtras((all) => (all.includes(x.id) ? all.filter((e) => e !== x.id) : [...all, x.id]))}>{x.title}</Chip>)}</ChipGroup>
          </div>
          {picked && picked.length > 0 && <Disclosure title="See what goes on it">
            <dl class="tr-preview">{groupsOf(picked.map((p) => ({ ...p, id: p.name, packed: false }))).map((g) => <div key={g.name}><dt>{g.name}</dt><dd>{g.items.map((i) => (i.amount > 1 ? `${i.name} × ${i.amount}` : i.name)).join(", ")}</dd></div>)}</dl>
          </Disclosure>}
          <p class="hint">Clothes go by the nights, up to about a week’s worth. Change anything afterwards.</p>
        </> : <>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="tr-sources">{rows.map((r) => <li key={r.id}><div class="tr-grow"><Radio name="tr-source" checked={source === r.id} onChange={() => setSource(r.id)} label={r.name} sub={r.sub} /></div>
            {from === "list" && <IconButton icon="trash" label={`Delete the list ${r.name}`} onClick={() => void forget(r.id)} />}</li>)}</ul>
          {!rows.length && <p class="muted">No lists of your own are left.</p>}
          <p class="hint">Nothing on it will be ticked. What is on this trip’s list already is not added twice.</p>
        </>}
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}
