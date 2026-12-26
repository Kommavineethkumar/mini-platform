// Library › Installed: the pressed chip and the selected apps. A press on a row selects it, with Shift from the last one to this
// one; on the keyboard the rows keep their arrow keys, Space selects, and Shift with an arrow takes the next row too.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ShellApp } from "../../api/client";
import { announce } from "../../state/announce";
import { rangeOf, whyNotPicked, type TidyFilter } from "./installedTidy";

const NONE: ReadonlySet<string> = new Set();
type Rows = readonly { app: ShellApp }[];

export interface InstalledTidy {
  filter: TidyFilter;
  setFilter: (f: TidyFilter) => void;
  /** Rows select instead of opening settings. */
  on: boolean;
  start: () => void;
  stop: () => void;
  picked: ReadonlySet<string>;
  pick: (ids: Iterable<string>) => void;
  /** A press on a row, by pointer or key. */
  press: (id: string, shown: Rows) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  list: RefObject<HTMLDivElement>;
  /** For the box around the table. */
  keys: (shown: Rows) => { ref: RefObject<HTMLDivElement>; onClickCapture: (e: MouseEvent) => void; onKeyDownCapture: (e: KeyboardEvent) => void; onKeyDown: (e: KeyboardEvent) => void };
}

/** `place` is the workspace: another one has other apps, so nothing stays selected. `here` is false while the list is not on screen. */
export function useInstalledTidy(place: string, here: boolean): InstalledTidy {
  const [filter, setFilter] = useState<TidyFilter>("all");
  const [on, setOn] = useState(false);
  const [picked, setPicked] = useState(NONE);
  const [busy, setBusy] = useState(false);
  const anchor = useRef<string>();
  const shift = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  /** The keyboard goes to the row it was on last: to start with, and from the bar as that goes. */
  const toRow = useRef(false);
  const clear = () => { setOn(false); setPicked(NONE); anchor.current = undefined; };
  const seen = useRef(place);
  useEffect(() => { if (seen.current !== place) { seen.current = place; clear(); setFilter("all"); } }, [place]);
  useEffect(() => { if (!here) clear(); }, [here]);
  useLayoutEffect(() => {
    if (!toRow.current) return;
    toRow.current = false;
    list.current?.querySelector<HTMLElement>('tr[tabindex="0"]')?.focus({ preventScroll: true });
  }, [on]);

  const press = (id: string, shown: Rows) => {
    const app = shown.find((r) => r.app.id === id)?.app;
    if (!app || busy) return;
    const why = whyNotPicked(app);
    if (why) { announce(`${app.manifest.name}: ${why}`); return; }
    const to = !picked.has(id), next = new Set(picked);
    const can = new Set(shown.filter((r) => !whyNotPicked(r.app)).map((r) => r.app.id));
    for (const x of shift.current ? rangeOf(shown.map((r) => r.app.id), anchor.current, id) : [id]) if (can.has(x)) { if (to) next.add(x); else next.delete(x); }
    anchor.current = id;
    setPicked(next);
    announce(`${app.manifest.name} ${to ? "selected" : "not selected"}. ${next.size} selected`);
  };

  const onKeyDown = (shown: Rows) => (e: KeyboardEvent) => {
    if (!on || busy || e.altKey) return;
    const row = (e.target as HTMLElement).closest("tr")?.querySelector<HTMLElement>("[data-app-row]")?.dataset.appRow;
    const add = (ids: readonly string[]) => {
      const can = shown.filter((r) => ids.includes(r.app.id) && !whyNotPicked(r.app)).map((r) => r.app.id);
      const next = new Set([...picked, ...can]);
      setPicked(next);
      announce(`${next.size} selected`);
    };
    const order = shown.map((r) => r.app.id);
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); add(order); return; }
    const at = row === undefined ? -1 : order.indexOf(row);
    if (at < 0 || !e.shiftKey || e.ctrlKey || e.metaKey) return;
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : -1;
    const end = order[to];
    if (end === undefined) return;
    anchor.current = end;
    add(rangeOf(order, row, end)); // the table moves the keyboard itself
  };

  return {
    filter, setFilter, on, picked, busy, setBusy, list, press,
    start: () => { toRow.current = true; setPicked(NONE); setOn(true); },
    stop: () => { toRow.current = !!document.activeElement?.closest(".lib-tidy"); clear(); },
    pick: (ids) => setPicked(new Set(ids)),
    keys: (shown) => ({
      ref: list,
      onClickCapture: (e) => { shift.current = e.shiftKey; },
      onKeyDownCapture: (e) => { shift.current = e.shiftKey; },
      onKeyDown: onKeyDown(shown),
    }),
  };
}
