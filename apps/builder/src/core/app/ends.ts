// An end kept as an hour alone, "17:00", in a ready-made app for a team (docs/design/builder-team-data.md "Times"). A shared record's
// start moves to the clock of whoever reads it. `mini.ends("shifts", "until", "starts")` is the table with its ends moved along with
// it, and written back as they came. It stands in Mini's part of the page, and only in a page that asks for it.
//
// `endsByStart` is serialised into the page with `toString()`: it may not reference anything outside its own body.

interface Row { readonly id: string; readonly [field: string]: unknown }
interface Rows {
  all(): Row[];
  get(id: string): Row | null;
  update(id: string, values: Record<string, unknown>, opened?: unknown): Row;
  remove(id: string): Row | null;
  restore(record: unknown, saved?: unknown): Row;
}

const ENDS_USE = /(?<![\w$.])mini\s*\.\s*ends(?![\w$])/;

/** The source the page runs before the app's script when the script uses `mini.ends`, or "" (runtime.ts `appBootSource`). */
export const endsBootSource = (html: string): string => (ENDS_USE.test(html)
  ? `\n((ends)=>{const mb=window.__mb;if(mb&&typeof mb.plug==="function")mb.plug((h,l,f,mini)=>({ends:(t,end,start)=>ends(mini().table(t),end,start,(id)=>mini().written?.(t,id))}))})(${endsByStart.toString()});`
  : "");

/** `written`: the times of a record that a teammate wrote on another clock, as they had them ("2026-03-31T14:30+05:30"). */
export function endsByStart(table: Rows, end: string, start: string, written: (id: string) => Record<string, string> | null | undefined): Rows {
  /** A record as it is shown, and as it is kept. */
  const kept = new WeakMap<object, Row>();
  const back = (r: unknown) => (typeof r === "object" && r !== null && kept.get(r)) || r;
  const minutes = (hour: string) => Number(hour.slice(0, 2)) * 60 + Number(hour.slice(3, 5));
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  /** How far this clock is from the one the start was written on. */
  const apart = (r: Row | null | undefined): number => {
    const at = r && written(r.id)?.[start], here = r && text(r[start]);
    return at && here ? minutes(here.slice(11)) - minutes(at.slice(11)) : 0;
  };
  const moved = (hour: string, by: number) => {
    if (!/^\d\d:\d\d/.test(hour)) return hour;
    const m = (minutes(hour) + by + 2880) % 1440, two = (n: number) => String(n).padStart(2, "0");
    return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
  };
  const shown = <R extends Row | null>(r: R): R => {
    const by = apart(r);
    if (!r || !by || !text(r[end])) return r;
    const mine = { ...r, [end]: moved(text(r[end]), by) };
    kept.set(mine, r);
    return mine;
  };
  const own: Rows = {
    all: () => table.all().map((r) => shown(r)),
    get: (id) => shown(table.get(id)),
    update(id, values, opened) {
      const was = table.get(id), by = apart(was), to = { ...values };
      // A start put at another time is on this clock from now on, and its end with it.
      if (was && by && start in to && to[start] !== was[start]) to[end] ??= shown(was)[end];
      else if (by && text(to[end])) to[end] = moved(text(to[end]), -by);
      return shown(table.update(id, to, opened && back(opened)));
    },
    remove(id) {
      const mine = shown(table.get(id)), gone = table.remove(id);
      if (!mine || !gone || !kept.has(mine)) return gone;
      kept.set(mine, gone);
      return mine;
    },
    restore(record, saved) {
      const r = record as Row;
      return shown(table.restore(saved && !apart(table.get(r.id)) ? r : back(r), saved && back(saved)));
    },
  };
  return Object.create(table, Object.getOwnPropertyDescriptors(own)) as Rows;
}
