// The view's copy of the groups, and of the one that is open: read through the actions, and read again when the data changed
// elsewhere, when the day turns, and when the view comes back on screen.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { dayOf } from "./days";
import { ENTRIES_MAX } from "./group";
import { costs, type GroupFull, type Lists, messageOf } from "./shared";

/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;
const DAY_CHECK_MS = 20_000;

/** The group a widget, the launcher or a link asks for. */
export const groupAsked = (params: unknown): string | null => { const g = (params as { group?: unknown } | null | undefined)?.group; return typeof g === "string" && g ? g : null; };

export function useCosts() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [group, setGroup] = useState<GroupFull | null>(null);
  const [openId, setOpenId] = useState<string | null>(() => groupAsked(mini.view?.params));
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState(() => dayOf(new Date()));
  const wanted = useRef(openId), turn = useRef(0), asked = useRef(openId !== null);

  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    try {
      const all = await costs.call("sharedcosts.groups.list.v1", { archived: true });
      if (mine !== turn.current) return;
      // With one group in use, that is the one the person came for.
      const used = all.groups.filter((g) => !g.archived), [only] = used;
      if (!asked.current && only && used.length === 1) { wanted.current = only.id; setOpenId(only.id); }
      asked.current = true;
      const id = wanted.current && all.groups.some((g) => g.id === wanted.current) ? wanted.current : null;
      const one = id ? await costs.call("sharedcosts.costs.list.v1", { group: id, limit: ENTRIES_MAX }) : null;
      if (mine !== turn.current) return;
      if (!id && wanted.current) { wanted.current = null; setOpenId(null); }
      setLists(all);
      setGroup(one);
      setToday(dayOf(new Date()));
      setError(null);
    } catch (e) {
      if (mine === turn.current) setError(messageOf(e));
    }
  }, []);

  const open = useCallback((id: string | null): Promise<void> => { wanted.current = id; asked.current = true; setOpenId(id); if (!id) setGroup(null); return refresh(); }, [refresh]);

  useEffect(() => {
    void refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    let day = dayOf(new Date());
    const offs = [
      mini.on("storage.changed", (e) => { if (!e.appId || e.appId === mini.app.id) soon(); }),
      mini.on("context", soon),
      mini.on("params", (p) => { const id = groupAsked(p); if (id) void open(id); }),
      mini.onResync(soon),
      mini.onActive((active) => { if (active) soon(); }),
      mini.activeInterval(() => { if (day !== dayOf(new Date())) { day = dayOf(new Date()); setToday(day); } }, DAY_CHECK_MS),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [refresh, open]);

  return { lists, group: group && group.id === openId ? group : null, openId, open, error, today, refresh };
}
