// Reads the dates of the apps the person picked (appDates.ts): which apps offer any, the picked ones asked one by one, again
// now and then while Schedule is in view, and when it comes back into view.
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type DatesProvider, findDatesProviders, ownActs, parseDatesList } from "@mini/sdk/dates";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { PICKED_KEY, dateItems, parsePicked, rangeAround, withPicked } from "./appDates";
import type { OverlayItem } from "./overlays";

const REFRESH_MS = 5 * 60_000;
/** An app that has not answered by then shows nothing until the next time (INTEGRATION rule 6). */
const WAIT_MS = 4000;

export interface AppDates {
  /** The apps that offer dates here; null until that is known. */
  apps: DatesProvider[] | null;
  /** The apps could not be listed. */
  failed: boolean;
  picked: string[];
  items: OverlayItem[];
  /** Picked apps that did not answer the last time, by id. */
  silent: ReadonlySet<string>;
  /** Picked apps that have been asked for the first time and have not answered yet. */
  asking: ReadonlySet<string>;
  pick: (app: string, on: boolean) => void;
  /** Asks the picked apps again now. */
  refresh: () => void;
  /** What Schedule may run of an app to tick a date off, and take that back. */
  acts: (app: string) => ReadonlySet<string>;
}
interface Read { place: unknown; apps: DatesProvider[] | null; failed: boolean; items: Record<string, OverlayItem[]>; silent: string[] }
const NONE: string[] = [];
const NOTHING: Omit<Read, "place"> = { apps: null, failed: false, items: {}, silent: [] };

const within = <T,>(p: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("No answer in time.")), WAIT_MS);
  p.then(resolve, reject).finally(() => clearTimeout(timer));
});

/** `place`: the schedule that is open. Another one is another set of apps and dates; null reads nothing (the switch is off). */
export function useAppDates(place: unknown): AppDates {
  const [picked, setPicked] = useState<string[] | null>(null);
  const pickedRef = useRef<string[] | null>(null);
  const [read, setRead] = useState<Read>({ place, ...NOTHING });
  const turn = useRef(0), acts = useRef(new Map<string, Set<string>>());
  const on = place !== null;

  const ask = useRef(() => {});
  ask.current = () => {
    const want = pickedRef.current;
    if (!on || !want) return;
    const mine = ++turn.current;
    const settle = (next: (was: Read) => Read) => { if (mine === turn.current) setRead((was) => next(was.place === place ? was : { place, ...NOTHING })); };
    void (async () => {
      let apps: DatesProvider[], catalog: unknown;
      try { catalog = await actionsHere(mini); apps = findDatesProviders(catalog, { exclude: "dev.mini.schedule" }); }
      catch { settle((was) => ({ ...was, failed: was.apps === null })); return; }
      if (mine !== turn.current) return;
      const here = new Set(apps.map((a) => a.appId));
      acts.current = new Map(apps.map((a) => [a.appId, ownActs(catalog, a.appId)]));
      // An app that was removed or switched off takes its dates with it.
      settle((was) => ({ ...was, apps, failed: false, items: Object.fromEntries(Object.entries(was.items).filter(([id]) => here.has(id))), silent: was.silent.filter((id) => here.has(id)) }));
      const range = rangeAround(Date.now());
      for (const app of apps.filter((a) => want.includes(a.appId))) {
        const { appId } = app;
        within(mini.call<unknown>(app.list, range)).then((out) => {
          const list = parseDatesList(out);
          if (!list) throw new Error("Not a list of dates.");
          settle((was) => ({ ...was, items: { ...was.items, [appId]: dateItems(list, app, acts.current.get(appId)) }, silent: was.silent.filter((id) => id !== appId) }));
        // What was read a moment ago stays: one failed read is not an empty app.
        }).catch(() => settle((was) => ({ ...was, silent: [...new Set([...was.silent, appId])] })));
      }
    })();
  };

  useEffect(() => {
    if (!on) return;
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: PICKED_KEY }).then((r) => parsePicked(r?.value), () => [])
      .then((was) => { if (alive && pickedRef.current === null) { pickedRef.current = was; setPicked(was); } });
    return () => { alive = false; };
  }, [on]);
  // Picked from elsewhere in Mini (schedule.dates.from.v1) while this is open: read again, and asked at once.
  useEffect(() => {
    if (!on) return;
    try {
      return mini.on("storage.changed", (e) => {
        if ((e as { key?: unknown } | null)?.key !== PICKED_KEY) return;
        void mini.cap<{ value?: unknown }>("storage.kv", "get", { key: PICKED_KEY }).then((r) => {
          const now = parsePicked(r?.value);
          if (pickedRef.current === null || JSON.stringify(now) === JSON.stringify(pickedRef.current)) return;
          pickedRef.current = now;
          setPicked(now);
          ask.current();
        }, () => { /* the next look finds it */ });
      });
    } catch { return undefined; /* not hosted */ }
  }, [on]);
  const loaded = picked !== null;
  useEffect(() => {
    if (!on || !loaded) return;
    const stop = mini.activeInterval(() => ask.current(), REFRESH_MS, { immediate: true, resume: "always" });
    return () => { turn.current++; stop(); };
  }, [place, on, loaded]);

  const pick = (app: string, want: boolean) => {
    const next = withPicked(pickedRef.current ?? [], app, want);
    pickedRef.current = next;
    setPicked(next);
    mini.cap("storage.kv", "set", { key: PICKED_KEY, value: next }).catch(() => { /* kept for this session only */ });
    // Left out: its dates go now, and are not kept in case it is picked again.
    if (!want) setRead((was) => { const { [app]: _gone, ...items } = was.items; return { ...was, items, silent: was.silent.filter((id) => id !== app) }; });
    ask.current();
  };

  const now = on && read.place === place ? read : NOTHING, chosen = picked ?? NONE;
  const items = useMemo(() => chosen.flatMap((id) => now.items[id] ?? []), [chosen, now.items]);
  return {
    apps: now.apps, failed: now.failed, picked: chosen, items, silent: new Set(now.silent), pick, refresh: () => ask.current(), acts: (app) => acts.current.get(app) ?? new Set(),
    asking: new Set(chosen.filter((id) => !now.items[id] && !now.silent.includes(id))),
  };
}
