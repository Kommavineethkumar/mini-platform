// "My sets" in the Widget Gallery's sidebar shelf (state/mySets.ts): the sets the person kept, each with one press to show it, and a
// menu to change what it holds, its name and its times. Nothing here before there are two widgets to keep.
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import { showingSet, widgetsOfSet, type MySet } from "../../state/mySets";
import { canKeepNow, keptNow, removeMySet, setAsk, setsApply, setsFull, shownNow, showSet, showsWords, updateToShown } from "../../state/mySetsStore";
import { places } from "../../state/projectsStore";
import { andList } from "../../state/widgetSets";
import { appById, mySets, sidebarWidgets } from "../../state/widgets";
import type { GalleryWidget } from "../../state/widgetsModel";
import "./mySets.css";

/** The rest waits behind "More sets". */
const FIRST = 4;

/** In the shelf's heading: keep what the sidebar shows, while it is not kept already. */
export function KeepButton() {
  if (!canKeepNow() || keptNow() || setsFull(mySets.value)) return null;
  return <Button size="sm" kind="ghost" onClick={() => { setAsk.value = { kind: "keep" }; }}>Keep as a set</Button>;
}

function SetRow({ s, on, changed, names }: { s: MySet; on: boolean; changed: boolean; names: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const shows = showsWords(s);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const can = sidebarWidgets.value.length > 0 && !(on && !changed);
  return (
    <li class="mset" data-my-set={s.id} data-on={on ? "" : undefined}>
      <div class="mset-tx">
        <b>{s.name}</b>
        <span>{names}{shows.map((x, i) => <Fragment key={x}> · <Icon name={s.when && !i ? "clock" : "folder"} size={11} /> {x}</Fragment>)}</span>
      </div>
      {on && <span class="mset-on"><Icon name="check" size={13} /> {changed ? "Showing, changed since" : "Showing"}</span>}
      {on && changed && <Button size="sm" label={`Update ${s.name} to what your sidebar shows`} onClick={() => updateToShown(s.id)}>Update</Button>}
      {!on && <Button size="sm" label={`Show ${s.name} in the sidebar`} onClick={() => showSet(s.id)}>Show</Button>}
      <IconButton icon="more" size={14} label={`More for ${s.name}`} haspopup="menu" expanded={!!menu}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 250), y: r.bottom + 4 }); }} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={250} onClose={() => setMenu(null)} label={`${s.name}, more`}>
          {on && changed && <MenuItem icon="refresh" onClick={pick(() => showSet(s.id))}>Show it as it was kept</MenuItem>}
          <MenuItem icon="edit" onClick={pick(() => { setAsk.value = { kind: "rename", id: s.id }; })}>{s.auto ? "Name it to keep it…" : "Rename…"}</MenuItem>
          {can && !changed && <MenuItem icon="refresh" onClick={pick(() => updateToShown(s.id))}>Update to what shows now</MenuItem>}
          {!s.auto && <MenuItem icon="clock" onClick={pick(() => { setAsk.value = { kind: "when", id: s.id }; })}>{shows.length ? "Change when it shows…" : places.value.length ? "Show by itself…" : "Show at set times…"}</MenuItem>}
          <MenuItem icon="trash" onClick={pick(() => removeMySet(s.id))}>Remove set</MenuItem>
        </Popover>
      )}
    </li>
  );
}

export function MySetsList({ widgets }: { widgets: GalleryWidget[] }) {
  const [more, setMore] = useState(false);
  const s = mySets.value;
  if (!setsApply() || !s.sets.length) return null;
  const shown = shownNow();
  const now = showingSet(s, shown);
  const title = (app: string, id: string) => widgets.find((x) => x.appId === app && x.widget === id)?.title ?? appById.value.get(app)?.manifest.widgets?.find((x) => x.id === id)?.title ?? null;
  const namesOf = (x: MySet) => {
    const all = widgetsOfSet(s, x, shown);
    const known = all.flatMap((w) => title(w.app, w.widget) ?? []);
    return known.length ? andList(known.length > 3 ? [...known.slice(0, 2), `${known.length - 2} more`] : known) : `${all.length} ${all.length === 1 ? "widget" : "widgets"}`;
  };
  const list = more ? s.sets : s.sets.slice(0, FIRST);
  return (
    <div class="msets" data-testid="my-widget-sets">
      <h3 id="msets-h">My sets</h3>
      <ul aria-labelledby="msets-h">{list.map((x) => <SetRow key={x.id} s={x} on={now?.set.id === x.id} changed={now?.set.id === x.id && now.changed} names={namesOf(x)} />)}</ul>
      {s.sets.length > FIRST && <div><Button size="sm" kind="ghost" expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer" : `${s.sets.length - FIRST} more`}</Button></div>}
    </div>
  );
}
