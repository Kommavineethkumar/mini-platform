// The view's copy of the groups, and of the one that is open: read through the actions, and read again when the data changed
// elsewhere, when the day turns, and when the view comes back on screen.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { dayOf } from "./days";
import { ENTRIES_MAX } from "./group";
import { isPeriod, type Period } from "./insights";
import { costs, type GroupFull, type Lists, messageOf } from "./shared";
import { tripAsked } from "./trip";
import { useTeam } from "./useTeam";

/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;
const DAY_CHECK_MS = 20_000;

/** The group a widget, the launcher or a link asks for. */
export const groupAsked = (params: unknown): string | null => { const g = (params as { group?: unknown } | null | undefined)?.group; return typeof g === "string" && g ? g : null; };

/** The period of the insights that a link or the Agent opens a group with (`insights`: true, or a period by its name), or null for the group itself. */
export const insightsAsked = (params: unknown): Period | null => { const v = (params as { insights?: unknown } | null | undefined)?.insights; return groupAsked(params) === null ? null : isPeriod(v) ? v : v === true ? "all" : null; };

/** `tell` says something nobody pressed for. `gone` hears that the shared group on screen is not shared with the person any more. */
export function useCosts(tell: (text: string) => void, gone: (group: GroupFull) => void) {
  const later = useRef<() => void>(() => {}), last = useRef<GroupFull | null>(null), heard = useRef(gone);
  heard.current = gone;
  const team = useTeam(() => later.current(), tell);
  const [lists, setLists] = useState<Lists | null>(null);
  const [group, setGroup] = useState<GroupFull | null>(null);
  const [openId, setOpenId] = useState<string | null>(() => groupAsked(mini.view?.params));
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState(() => dayOf(new Date()));
  const wanted = useRef(openId), turn = useRef(0), asked = useRef(openId !== null || !!tripAsked(mini.view?.params));

  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    try {
      const every = await costs.call("sharedcosts.groups.list.v1", { archived: true });
      // In someone's personal Mini, and before Mini has said where the view is, what a team shares stays out of sight.
      const all = !team || team.personal ? { ...every, groups: every.groups.filter((g) => !g.shared) } : every;
      if (mine !== turn.current) return;
      // With one group in use, that is the one the person came for.
      const used = all.groups.filter((g) => !g.archived), [only] = used;
      if (!asked.current && only && used.length === 1) { wanted.current = only.id; setOpenId(only.id); }
      asked.current = true;
      const id = wanted.current && all.groups.some((g) => g.id === wanted.current) ? wanted.current : null;
      const one = id ? await costs.call("sharedcosts.costs.list.v1", { group: id, limit: ENTRIES_MAX }) : null;
      if (mine !== turn.current) return;
      if (!id && wanted.current) {
        if (last.current?.id === wanted.current && last.current.shared && team && !team.personal) heard.current(last.current);
        wanted.current = null;
        setOpenId(null);
      }
      last.current = one;
      setLists(all);
      setGroup(one);
      setToday(dayOf(new Date()));
      setError(null);
    } catch (e) {
      if (mine === turn.current) setError(messageOf(e));
    }
  }, [team]);

  const open = useCallback((id: string | null): Promise<void> => { wanted.current = id; asked.current = true; setOpenId(id); if (!id) setGroup(null); return refresh(); }, [refresh]);

  useEffect(() => {
    void refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    later.current = soon;
    let day = dayOf(new Date());
    const offs = [
      mini.on("storage.changed", (e) => { if (!e.appId || e.appId === mini.app.id) soon(); }),
      mini.on("context", soon),
      mini.on("params", (p) => { const id = groupAsked(p); if (id) void open(id); }),
      mini.onResync(soon),
      mini.onActive((active) => { if (active) soon(); }),
      mini.activeInterval(() => { if (day !== dayOf(new Date())) { day = dayOf(new Date()); setToday(day); void refresh(); } }, DAY_CHECK_MS),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [refresh, open]);

  // The room of a shared group stays open while the group is on screen. Asked for each time: it opens again with the view.
  const showing = group && group.id === openId && group.shared ? group.id : null;
  useEffect(() => team?.show(showing));

  return { team, lists, group: group && group.id === openId ? group : null, openId, open, error, today, refresh };
}
