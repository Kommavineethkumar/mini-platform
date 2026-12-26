// "Add to a collection" for one app or several: the person's own collections with a tick at those that have it, and a new one. Opened
// from a card, from an app's details and from what is picked in Installed.
import { useState } from "preact/hooks";
import { Button, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { heldWords, myCollections } from "../../../state/collections";
import { openNew, putApps, takeApp } from "./acts";

const FEW = 8, WIDTH = 250;
type Spot = { x: number; y: number };
export interface MenuFor { ids: readonly string[]; nameOf: (id: string) => string; at: Spot; /** Rows of the caller's own, over the collections. */ first?: { icon: "right"; text: string; onClick: () => void } }

export function CollectionMenu({ ids, nameOf, at, first, onClose }: MenuFor & { onClose: () => void }) {
  const [all, setAll] = useState(false);
  const mine = myCollections.value, held = heldWords.value;
  const has = (apps: readonly string[]) => ids.every((id) => apps.includes(id));
  const one = ids.length === 1 ? ids[0] as string : undefined;
  // Those that have it first, so what a person may want to take it out of is never behind "More".
  const order = one ? [...mine.filter((c) => has(c.apps)), ...mine.filter((c) => !has(c.apps))] : mine;
  const shown = all || order.length <= FEW + 1 ? order : order.slice(0, FEW);
  const pick = (run: () => void) => () => { onClose(); run(); };
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} label={one ? `Collections for ${nameOf(one)}` : `Collections for ${ids.length} apps`} onClose={onClose}>
      {first && <MenuItem icon={first.icon} onClick={pick(first.onClick)}>{first.text}</MenuItem>}
      {first && <MenuSep />}
      {held ? <div class="col-menu-note">{held}</div> : <>
        {shown.map((c) => { const inIt = has(c.apps); return (
          <MenuItem key={c.id} icon={inIt ? "check" : "plus"} onClick={pick(() => (one && inIt ? takeApp(c, one, nameOf(one)) : putApps(c, ids, nameOf)))}>{one && inIt ? `Take out of “${c.name}”` : `Add to “${c.name}”`}</MenuItem>
        ); })}
        {shown.length < order.length && <MenuItem icon="down" onClick={() => setAll(true)}>More…</MenuItem>}
        {mine.length > 0 && <MenuSep />}
        <MenuItem icon="layers" onClick={pick(() => openNew(ids))}>New collection…</MenuItem>
      </>}
    </Popover>
  );
}

const under = (e: MouseEvent): Spot => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 }; };

/**
 * The small button of a card. It shows with the pointer on the card, and always for a finger. The grid keeps its one Tab stop, so the keyboard
 * has the same menu on the card itself (the menu key, Shift+F10), and a button in the app's details.
 */
export function CardCollections({ id, name, onDetails, at, setAt }: { id: string; name: string; onDetails: () => void; at: Spot | undefined; setAt: (at: Spot | undefined) => void }) {
  return (
    <span class="col-card-more" data-rest="hover">
      <IconButton icon="more" label={`More for ${name}`} title="More" tabIndex={-1} haspopup="menu" expanded={!!at} onClick={(e) => setAt(under(e))} />
      {at && <CollectionMenu ids={[id]} nameOf={() => name} at={at} first={{ icon: "right", text: "Details", onClick: onDetails }} onClose={() => setAt(undefined)} />}
    </span>
  );
}

/** A button that opens the same menu, for one app or for several. */
export function AddToCollection({ ids, nameOf, small, onDone }: { ids: readonly string[]; nameOf: (id: string) => string; small?: boolean; onDone?: () => void }) {
  const [at, setAt] = useState<Spot>();
  return <>
    <Button size={small ? "sm" : ""} icon="layers" haspopup="menu" expanded={!!at} disabled={!ids.length} onClick={(e) => setAt(under(e))}>Add to a collection</Button>
    {at && <CollectionMenu ids={ids} nameOf={nameOf} at={at} onClose={() => { setAt(undefined); onDone?.(); }} />}
  </>;
}
