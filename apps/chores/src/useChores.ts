// The view's copy of the list. The worker keeps the records and does all the counting; this reads it again whenever it may have
// changed: another window or the Agent wrote, the pane came back into sight, or the day turned while it was open.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { localDay } from "./days";
import type { Actions, ChoreList } from "./worker";

export const chores = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

export interface Loaded { list: ChoreList | null; /** Goes up with every read, for what is read beside the list. */ version: number; error: string; reload: () => Promise<void> }

export function useChores(): Loaded {
  const [state, setState] = useState<{ list: ChoreList | null; version: number; error: string }>({ list: null, version: 0, error: "" });
  const asked = useRef(0), day = useRef("");
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const list = await chores.call("chores.list.v1", {});
      if (turn !== asked.current) return; // a later read is on its way
      day.current = list.today;
      setState((s) => ({ list, version: s.version + 1, error: "" }));
    } catch (e) {
      if (turn === asked.current) setState((s) => ({ ...s, error: explain(e) }));
    }
  }, []);
  useEffect(() => {
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string; key?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace && change.key?.startsWith("chore:")) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState({ list: null, version: 0, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}

/** Whether the pane has room for a chore beside the list. */
export function useWide(): boolean {
  const query = "(min-width: 860px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query), on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
