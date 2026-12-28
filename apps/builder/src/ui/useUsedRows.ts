// How an app is used, for the ideas under a finished change (core/nextIdeas.ts): its records in the person's Mini when it is there and
// has some, else what they put in while trying it. Read quietly for each version, after something was put in and when Builder is shown
// again, and only counted: nothing of it is sent.
import { useEffect, useState } from "preact/hooks";
import type { AppRecord } from "../core/app/records";
import { tablesOf } from "../core/app/records";
import { looked, TRIED, trialStore } from "../core/keptTrial";
import type { RowsHost } from "./useKeptRows";

export interface UsedHost { rows?: RowsHost; installed?: () => Promise<{ id: string }[]>; onShown?: (f: () => void) => () => void }
type Used = ReadonlyMap<string, readonly AppRecord[]>;

/** How many records are the person's own, not the app's examples. */
const own = (rows: Used) => [...rows.values()].reduce((n, list) => n + list.filter((r) => r.demo !== true).length, 0);

export async function readUsed(host: UsedHost, at: { project: string; id: string; html: string; live?: string }): Promise<Used | undefined> {
  const { readRows } = await import("../core/savedData");
  const found: Used[] = [];
  const page = at.live ?? at.html, tables = tablesOf(page);
  if (host.installed && host.rows && tables.length > 0 && (await host.installed()).some((a) => a.id === at.id)) {
    const { MiniData } = await import("../core/savedMini");
    const data = new MiniData(host.rows.call, at.id, tables), rows = new Map<string, AppRecord[]>();
    for (const t of tables) rows.set(t.name, await data.first(t));
    found.push(rows);
  }
  const here = tablesOf(at.html);
  for (const seat of ["empty", "sample"]) {
    const kv = looked.get(`${at.project}|${seat}`) ?? (host.rows ? await trialStore(host.rows.kv).read(at.project, seat) : null);
    if (kv) found.push(readRows(here, kv).rows);
  }
  const best = found.reduce<Used | undefined>((a, b) => (!a || own(b) > own(a) ? b : a), undefined);
  return best && own(best) > 0 ? best : undefined;
}

export function useUsedRows(on: boolean, host: UsedHost, at: { project?: string; id: string; html?: string; live?: string }): Used | undefined {
  const [used, setUsed] = useState<{ project: string; rows?: Used } | undefined>();
  const { project, html, id, live } = at;
  useEffect(() => {
    if (!on || !project || !html) return;
    let here = true, soon: ReturnType<typeof setTimeout> | undefined;
    // A storage or an app that does not answer only means that nothing is said about how it is used.
    const look = () => { void readUsed(host, { project, id, html, ...(live ? { live } : {}) }).then((rows) => { if (here) setUsed({ project, ...(rows ? { rows } : {}) }); }, () => {}); };
    const tried = () => { clearTimeout(soon); soon = setTimeout(look, 800); };
    look();
    window.addEventListener(TRIED, tried);
    const off = host.onShown?.(look);
    return () => { here = false; clearTimeout(soon); window.removeEventListener(TRIED, tried); off?.(); };
  }, [on, project, html, id, live, host.rows, host.installed, host.onShown]);
  return used && used.project === project ? used.rows : undefined;
}
