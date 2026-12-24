// The ⋯ button and its menu, as the Dashboard's cards and bar use it, and what a person can start for the whole team.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { IconButton, MenuItem, Popover } from "@mini/kit";
import { notices } from "../noticesState";
import type { Store } from "../store";
import { teamDates } from "../teamDatesState";
import { modal } from "./ctx";

/** Close the menu, then do it. */
export type Pick = (fn: () => void) => () => void;

/** `menu`: what the open menu is called, when that is not the button's name. */
export function MoreMenu({ label, menu = label, width = 240, children }: { label: string; menu?: string; width?: number; children: (pick: Pick) => ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={!!at} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, r.right - width), y: r.bottom + 4 });
      }} />
      {at && <Popover x={at.x} y={at.y} width={width} label={menu} onClose={() => setAt(null)}>{children((fn) => () => { setAt(null); fn(); })}</Popover>}
    </>
  );
}

/** Whether the team's dates stand on this person's page: then a new one is added there. */
export const datesOnPage = (store: Store): boolean => store.datesHidden.value === false && teamDates(store).list(store.minute.value).length > 0;

/** What a member may put on everyone's Dashboard, in whichever menu is the place for it. The notices are always open, so they know the role. */
export function ForEveryone({ store, pick }: { store: Store; pick: Pick }) {
  if (!notices(store).canWrite.value) return null;
  return (
    <>
      <MenuItem icon="pin" onClick={pick(() => { modal.value = { t: "notice" }; })}>Put up a notice…</MenuItem>
      <MenuItem icon="chat" onClick={pick(() => { modal.value = { t: "question" }; })}>Ask the team…</MenuItem>
      {!datesOnPage(store) && <MenuItem icon="cal" onClick={pick(() => { modal.value = { t: "date" }; })}>Add a date for the team…</MenuItem>}
    </>
  );
}
