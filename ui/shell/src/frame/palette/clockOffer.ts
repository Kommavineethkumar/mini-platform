// The row under a city's time in the launcher ("time in tokyo"): keep that city on the World clock widget. Offered only for a city
// that is not there yet, which Platform tools is asked once an opening, after typing pauses. Nothing is added before a press.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { canonicalZone, type Zone } from "@mini/types/zones";
import { api } from "../../api/client";
import type { CalcResult } from "../../state/calc";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { CITY_MADE, type QuickMade } from "./quickAddMade";

export const CLOCK_ADD = "platform.clock.add.v1", CLOCK_READ = "platform.widget.clock.v1";
const OFFER_ID = "verb:city", GROUP_KEY = "clock:offer", AFTER_MS = 180;

export interface CityOffer { action: ActionInfo; input: { city: string; label: string }; made: string }
export const cityOfferOf = (it: PaletteItem | undefined): CityOffer | null => (it?.id === OFFER_ID ? (it.data as CityOffer) : null);
export const cityMade = (o: CityOffer): QuickMade => ({ made: o.made, kind: CITY_MADE, appId: o.action.appId });

/** The cities the widget holds, as "zone label" in lower case; null when the answer is not the widget's. */
export function keptCities(output: unknown): Set<string> | null {
  const o = output as { kind?: unknown; items?: { title?: unknown; clock?: unknown }[] } | null;
  if (o?.kind === "empty") return new Set();
  return Array.isArray(o?.items) ? new Set(o.items.map((i) => `${i?.clock} ${i?.title}`.toLowerCase())) : null;
}

/** The row for a time that was worked out, or null: the city is the person's own, or it is on the widget. */
export function cityOffer(to: Zone | undefined, kept: ReadonlySet<string> | null, add: ActionInfo | undefined, local: string): PaletteItem | null {
  const zone = to && canonicalZone(to.zone);
  if (!to || !zone || !kept || !add || zone === canonicalZone(local) || kept.has(`${zone} ${to.label}`.toLowerCase())) return null;
  const data: CityOffer = { action: add, input: { city: zone, label: to.label }, made: `${to.label} is on your World clock.` };
  return { id: OFFER_ID, kind: "verb", title: `Keep ${to.label} on the World clock`, icon: "globe", data };
}

/** Straight under the time it belongs to. */
export function placeCityOffer(groups: PaletteGroup[], item: PaletteItem | null): PaletteGroup[] {
  const at = item ? groups.findIndex((g) => g.kind === "calc") : -1;
  return item && at >= 0 ? [...groups.slice(0, at + 1), { kind: "verb", key: GROUP_KEY, title: "World clock", items: [item] }, ...groups.slice(at + 1)] : groups;
}

export function useCityOffer({ calc, actions, workspace, context, opening, before }: { calc: CalcResult | null; actions: readonly ActionInfo[]; workspace: string; context?: Context; opening: number; before: () => void }): PaletteItem | null {
  const to = calc?.to, add = actions.find((a) => a.id === CLOCK_ADD), reads = actions.some((a) => a.id === CLOCK_READ && a.sideEffect === "none");
  const key = `${workspace} ${opening}`, wanted = !!to && !!add && reads;
  const [got, setGot] = useState<{ key: string; kept: Set<string> | null } | null>(null);
  useEffect(() => {
    if (!wanted || got?.key === key) return;
    let live = true;
    const t = setTimeout(() => {
      api.invoke({ action: CLOCK_READ, input: {}, ...(context ? { context } : {}) }).then((r) => {
        if (!live) return;
        before();
        setGot({ key, kept: r.status === "ok" ? keptCities(r.output) : null });
      }).catch(() => { /* the time is the answer; without the list there is no offer */ });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [wanted, key, got]);
  return useMemo(() => cityOffer(to, got?.key === key ? got.kept : null, add, new Intl.DateTimeFormat().resolvedOptions().timeZone), [to?.zone, to?.label, got, key, add]);
}
