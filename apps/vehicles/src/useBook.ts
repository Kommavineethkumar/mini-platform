// The view's copy of what the worker keeps, read again whenever it may have changed: another window or the Agent wrote, the pane
// came back into sight, or the day turned.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, vehicles } from "./api";
import type { Book, VehicleRow } from "./core";
import { localDay } from "./days";
import type { Coming } from "./worker";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

/** `gone`: with no vehicle left, whether something that was deleted can still be brought back.
 *  `elsewhere`: what is due or soon on the vehicles that are not on screen, by vehicle, the most pressing first. */
export interface Shown { today: string; cars: VehicleRow[]; book: Book | null; dueSoon: number; gone: boolean; elsewhere: { id: string; name: string; coming: Coming[] }[] }

export function useBook(wanted: string): { shown: Shown | null; error: string; reload: (id?: string) => Promise<void> } {
  const [state, setState] = useState<{ shown: Shown | null; error: string }>({ shown: null, error: "" });
  const turn = useRef(0), day = useRef(""), want = useRef(wanted);
  want.current = wanted;
  const reload = useCallback(async (id = want.current) => {
    const mine = ++turn.current;
    try {
      const list = await vehicles.call("vehicles.list.v1", {}), car = list.vehicles.find((c) => c.id === id) ?? list.vehicles[0];
      const book = car ? await vehicles.call("vehicles.get.v1", { vehicle: car.id }) : null;
      // Not known is no reason to hide the way back.
      const gone = !car && (await vehicles.call("vehicles.history.v1", {}).then((r) => (r.deleted ?? []).length > 0, () => true));
      if (mine !== turn.current) return; // a later read is on its way
      day.current = list.today;
      const due = list.coming.filter((c) => c.state !== "later"), others = [...new Set(due.map((c) => c.vehicle))].filter((v) => v !== car?.id);
      const elsewhere = others.flatMap((of) => { const c = list.vehicles.find((x) => x.id === of); return c ? [{ id: of, name: c.name, coming: due.filter((x) => x.vehicle === of) }] : []; });
      setState({ shown: { today: list.today, cars: list.vehicles, book, dueSoon: due.length, gone, elsewhere }, error: "" });
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ ...s, error: explain(e) }));
    }
  }, []);
  useEffect(() => { void reload(); }, [wanted]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string; key?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace && !change.key?.startsWith("bin:")) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { turn.current++; setState({ shown: null, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}
