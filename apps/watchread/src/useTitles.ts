// The view's copy of the list. The worker keeps the records; this reads them again whenever they may have changed: another window or the
// Agent wrote, the pane came back into sight, or the day turned while it was open.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, watchread } from "./api";
import { localDay } from "./days";
import { TITLES_MAX } from "./title";
import type { Actions } from "./worker";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

type TitleList = Actions["watchread.list.v1"]["output"];

export function useTitles(): { list: TitleList | null; error: string; reload: () => Promise<void> } {
  const [state, setState] = useState<{ list: TitleList | null; error: string }>({ list: null, error: "" });
  const asked = useRef(0), day = useRef("");
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const list = await watchread.call("watchread.list.v1", { limit: TITLES_MAX });
      if (turn !== asked.current) return; // a later read is on its way
      day.current = list.today;
      setState({ list, error: "" });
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
        const change = e as { appId?: string; workspace?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState({ list: null, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}

/** Whether the pane has room for a title beside the list. */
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
