// Reads the dates of the apps the person picked, and of the team's own apps whose dates stand here for everyone (appDates.ts): which
// apps offer any, each asked by itself, again now and then while Schedule is in view, when it comes back into view, and when Mini says
// that a record changed. It also puts a date on another day, and shows it there while that is being saved.
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { actionsHere, useCollabRoom } from "@mini/kit";
import { type DatesProvider, findDatesProviders, ownActs, parseDatesList } from "@mini/sdk/dates";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { HIDDEN_KEY, PICKED_KEY, TEAM_ROOM, dateItems, moveFields, movedItem, once, parsePicked, rangeAround, readTeamDates, sharedIn, validTeamDates, withPicked, type PutAt, type TeamDates } from "./appDates";
import type { ScheduleEvent } from "./model";
import type { OverlayItem } from "./overlays";
import { NAME_MAX, cut } from "./talk";

type EventRoom = CollabRoom<ScheduleEvent, never>;
type DatesRoom = CollabRoom<TeamDates, never>;
type Fields = Record<string, string | number | boolean | null>;

const REFRESH_MS = 5 * 60_000;
/** An app that has not answered by then shows nothing until the next time (INTEGRATION rule 6). */
const WAIT_MS = 4000;
/** Several records changed together are read once. */
const TOGETHER_MS = 300;

/** What became of a change to a date: how to take it back, or why it was not made, in words for the person. */
export type Changed = { ok: true; back: () => Promise<Changed>; /** Of a move: the date where it ended up. */ at?: OverlayItem } | { ok: false; why: string };

export interface AppDates {
  /** The apps that offer dates here; null until that is known. */
  apps: DatesProvider[] | null;
  /** The apps could not be listed. */
  failed: boolean;
  /** The apps this person picked for themselves. */
  picked: string[];
  items: OverlayItem[];
  /** Apps on show that did not answer the last time, by id. */
  silent: ReadonlySet<string>;
  /** Apps on show that have been asked for the first time and have not answered yet. */
  asking: ReadonlySet<string>;
  pick: (app: string, on: boolean) => void;
  /** Asks them again now: all of them, or one. */
  refresh: (app?: string) => void;
  /** What Schedule may run of an app to tick a date off, and take that back. */
  acts: (app: string) => ReadonlySet<string>;
  team: TeamDatesHere;
  /** Puts a date on another day. Null when it is there already, or while an earlier move of it is still being saved: that one answers. */
  move: (item: OverlayItem, to: PutAt) => Promise<Changed | null>;
  /** Sets fields of a record that a made app shares, as the person. */
  set: (app: string, record: string, fields: Fields) => Promise<Changed>;
}
/** The dates of the team's own apps, for everyone with this schedule. */
export interface TeamDatesHere {
  /** The apps made in Builder that share records with dates. Empty in a personal workspace. */
  apps: DatesProvider[];
  /** Whose dates stand here, and who put them here. */
  on: ReadonlyMap<string, string>;
  /** Those this person has put away for themselves. */
  hidden: readonly string[];
  /** This person may change which. */
  canChange: boolean;
  failed: boolean;
  retry: () => void;
  hide: (app: string, away: boolean) => void;
  /** Rejects with a sentence for the person. */
  put: (app: string, on: boolean) => Promise<void>;
}

interface Read { place: unknown; apps: DatesProvider[] | null; shares: Map<string, Set<string>>; failed: boolean; items: Record<string, OverlayItem[]>; silent: string[] }
const NONE: string[] = [], NOBODY: ReadonlyMap<string, string> = new Map();
const NOTHING: Omit<Read, "place"> = { apps: null, shares: new Map(), failed: false, items: {}, silent: [] };
/** What was read of an app for everyone is kept beside what was read of it for the person. */
const TEAM = "team/", appOf = (key: string): string => (key.startsWith(TEAM) ? key.slice(TEAM.length) : key);
const explain = (e: unknown): string => (isCollabPermissionError(e) ? "Your role can see this schedule, but not change it." : e instanceof Error ? e.message : String(e));

const within = <T,>(p: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("No answer in time.")), WAIT_MS);
  p.then(resolve, reject).finally(() => clearTimeout(timer));
});
const kept = (key: string): Promise<string[]> => mini.cap<{ value?: unknown }>("storage.kv", "get", { key }).then((r) => parsePicked(r?.value), () => []);
const keep = (key: string, value: string[]): void => { mini.cap("storage.kv", "set", { key, value }).catch(() => { /* kept for this session only */ }); };

/**
 * `place`: the schedule that is open. Another one is another set of apps and dates; null reads nothing. `own`: the person may pick apps
 * for themselves (Labs). `room`: the shared schedule, which has the team's dates beside it.
 */
export function useAppDates({ place, own, room }: { place: unknown; own: boolean; room: EventRoom | null }): AppDates {
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const [picked, setPicked] = useState<string[] | null>(null), [hidden, setHidden] = useState<string[]>(NONE);
  const pickedRef = useRef<string[] | null>(null);
  const [read, setRead] = useState<Read>({ place, ...NOTHING });
  const [held, setHeld] = useState<ReadonlyMap<string, OverlayItem>>(new Map());
  const age = useRef(0), asks = useRef(new Map<string, number>()), asked = useRef(0), acts = useRef(new Map<string, Set<string>>());
  const on = place !== null && (own || !!self?.id);
  const now = on && read.place === place ? read : NOTHING;

  // ---- the room that says whose dates everyone sees, opened only where the team has such an app
  const teamApps = useMemo(() => (self?.id ? (now.apps ?? []).filter((a) => now.shares.has(a.appId)) : []), [now.apps, now.shares, self?.id]);
  const has = teamApps.length > 0;
  const [opened, setOpened] = useState<{ of: EventRoom; room: DatesRoom } | null>(null), [noRoom, setNoRoom] = useState(false), [attempt, setAttempt] = useState(0);
  const live = useRef<DatesRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id || !has) return;
    let alive = true, mine: DatesRoom | null = null;
    setNoRoom(false);
    (mini as { collab: MiniCollab }).collab.room<TeamDates, never>(TEAM_ROOM, { validate: validTeamDates, presenceMs: 0 }).then((r) => {
      // The workspace can change while a room opens.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r; live.current = r;
      setOpened({ of: room, room: r });
    }).catch(() => { if (alive) setNoRoom(true); });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, has, attempt]);
  const mine = opened?.of === room ? opened.room : null, rs = useCollabRoom<TeamDates, never>(mine);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const everyones = useMemo(() => (ready ? readTeamDates(rs.entries) : NOBODY), [ready, rs.entries]);

  const chosen = own ? picked ?? NONE : NONE;
  const shown = useMemo(() => teamApps.map((a) => a.appId).filter((id) => everyones.has(id) && !hidden.includes(id)), [teamApps, everyones, hidden]);
  /** What is asked for: an app by its id for the person, and with TEAM before it for everyone. */
  const wanted = useRef<() => string[]>(() => []);
  wanted.current = () => [...(own ? pickedRef.current ?? [] : []), ...shown.map((id) => `${TEAM}${id}`)];

  // ---- reading
  const readDates = (keys: readonly string[], apps: readonly DatesProvider[], shares: ReadonlyMap<string, Set<string>>) => {
    const mineAge = age.current, range = rangeAround(Date.now());
    for (const key of keys) {
      const appId = appOf(key), app = apps.find((a) => a.appId === appId), team = key !== appId;
      if (!app) continue;
      const turn = ++asked.current;
      asks.current.set(key, turn);
      // Only the newest answer of each counts: one asked for before a change must not bring the old day back.
      const settle = (next: (was: Read) => Read) => { if (mineAge === age.current && asks.current.get(key) === turn) setRead((was) => (was.place === place ? next(was) : was)); };
      within(mini.call<unknown>(app.list, team ? { ...range, shared: true } : range)).then((out) => {
        const list = parseDatesList(out);
        if (!list) throw new Error("Not a list of dates.");
        const items = dateItems(list, app, { ...(acts.current.has(appId) ? { acts: acts.current.get(appId) as Set<string> } : {}), ...(shares.has(appId) ? { tables: shares.get(appId) as Set<string> } : {}) }, team);
        settle((was) => ({ ...was, items: { ...was.items, [key]: items }, silent: was.silent.filter((k) => k !== key) }));
      // What was read a moment ago stays: one failed read is not an empty app.
      }).catch(() => settle((was) => ({ ...was, silent: [...new Set([...was.silent, key])] })));
    }
  };
  const ask = useRef((_only?: string) => {});
  ask.current = (only) => {
    if (!on || (own && !pickedRef.current)) return;
    const mineAge = age.current;
    void (async () => {
      let apps: DatesProvider[], catalog: unknown;
      try { catalog = await actionsHere(mini); apps = findDatesProviders(catalog, { exclude: "dev.mini.schedule" }); }
      catch { if (mineAge === age.current) setRead((was) => (was.place === place ? { ...was, failed: was.apps === null } : { place, ...NOTHING, failed: true })); return; }
      if (mineAge !== age.current) return;
      const here = new Set(apps.map((a) => a.appId)), shares = sharedIn(catalog);
      acts.current = new Map(apps.map((a) => [a.appId, ownActs(catalog, a.appId)]));
      // An app that was removed or switched off takes its dates with it.
      setRead((last) => { const was = last.place === place ? last : { place, ...NOTHING }; return { ...was, apps, shares, failed: false, items: Object.fromEntries(Object.entries(was.items).filter(([k]) => here.has(appOf(k)))), silent: was.silent.filter((k) => here.has(appOf(k))) }; });
      readDates(wanted.current().filter((k) => only === undefined || appOf(k) === only), apps, shares);
    })();
  };

  useEffect(() => {
    if (!on) return;
    let alive = true;
    void kept(PICKED_KEY).then((was) => { if (alive && pickedRef.current === null) { pickedRef.current = was; setPicked(was); } });
    void kept(HIDDEN_KEY).then((was) => { if (alive) setHidden((h) => (h === NONE ? was : h)); });
    return () => { alive = false; };
  }, [on]);
  // Picked from elsewhere in Mini (schedule.dates.from.v1) while this is open: read again, and asked at once.
  useEffect(() => {
    if (!on) return;
    try {
      return mini.on("storage.changed", (e) => {
        if ((e as { key?: unknown } | null)?.key !== PICKED_KEY) return;
        void mini.cap<{ value?: unknown }>("storage.kv", "get", { key: PICKED_KEY }).then((r) => {
          const next = parsePicked(r?.value);
          if (pickedRef.current === null || JSON.stringify(next) === JSON.stringify(pickedRef.current)) return;
          pickedRef.current = next;
          setPicked(next);
          ask.current();
        }, () => { /* the next look finds it */ });
      });
    } catch { return undefined; /* not hosted */ }
  }, [on]);
  // A teammate, or this person in the app itself, changed a record: Mini says of which app, and it is read again.
  useEffect(() => {
    if (!on || !has) return;
    const soon = new Map<string, ReturnType<typeof setTimeout>>();
    let off: (() => void) | undefined;
    try {
      off = mini.on("records.changed", (e) => {
        const app = (e as { app?: unknown } | null)?.app;
        if (typeof app !== "string" || soon.has(app) || !wanted.current().some((k) => appOf(k) === app)) return;
        soon.set(app, setTimeout(() => { soon.delete(app); ask.current(app); }, TOGETHER_MS));
      });
    } catch { /* not hosted */ }
    return () => { off?.(); for (const t of soon.values()) clearTimeout(t); };
  }, [on, has]);
  const loaded = picked !== null;
  useEffect(() => {
    if (!on || !loaded) return;
    const stop = mini.activeInterval(() => ask.current(), REFRESH_MS, { immediate: true, resume: "always" });
    return () => { age.current++; setHeld(new Map()); stop(); };
  }, [place, on, own, loaded]);
  // Put here for everyone, or shown again: asked at once, and what is no longer on show is let go.
  const showing = shown.join(" ");
  useEffect(() => {
    if (!now.apps) return;
    setRead((was) => ({ ...was, items: Object.fromEntries(Object.entries(was.items).filter(([k]) => k === appOf(k) || shown.includes(appOf(k)))), silent: was.silent.filter((k) => k === appOf(k) || shown.includes(appOf(k))) }));
    readDates(shown.map((id) => `${TEAM}${id}`).filter((k) => !now.items[k]), now.apps, now.shares);
  }, [showing, place]);

  const pick = (app: string, want: boolean) => {
    const next = withPicked(pickedRef.current ?? [], app, want);
    pickedRef.current = next;
    setPicked(next);
    keep(PICKED_KEY, next);
    // Left out: its dates go now, and are not kept in case it is picked again.
    if (!want) setRead((was) => { const { [app]: _gone, ...items } = was.items; return { ...was, items, silent: was.silent.filter((id) => id !== app) }; });
    ask.current(app);
  };
  const hide = (app: string, away: boolean) => { const next = withPicked(hidden, app, away); setHidden(next); keep(HIDDEN_KEY, next); };
  const put = async (app: string, want: boolean): Promise<void> => {
    const to = live.current;
    if (!to || to !== mine || !self) throw new Error("This schedule changed. Try again.");
    try {
      if (want) await to.update(app, { v: 1, by: cut(self.name, NAME_MAX), at: Date.now() }, { ifSeq: to.get(app)?.seq ?? 0 });
      else await to.remove(app);
    } catch (e) {
      // Two people pressed at once: either way they are here.
      if (!(want && e instanceof CollabConflictError)) throw new Error(explain(e));
    }
    // Whoever puts them here wants to see them.
    if (want && hidden.includes(app)) hide(app, false);
  };

  // ---- changing a date
  const set = async (app: string, record: string, fields: Fields, expect?: Fields): Promise<Changed> => {
    const r = await mini.shared.set({ app, key: record, fields, ...(expect ? { expect } : {}) });
    return r.ok ? { ok: true, back: async () => { const back = await set(app, record, r.was, fields); ask.current(app); return back; } } : { ok: false, why: r.why };
  };
  /** The one way a date is written: a team's record by Mini, the person's own by the app's own action. */
  const write = async (it: OverlayItem, fields: Fields, expect: Fields): Promise<{ was: Fields } | { why: string }> => {
    const m = it.move;
    if (!m) return { why: "This date can’t be moved from here." };
    if ("record" in m) { const r = await mini.shared.set({ app: it.open.app, key: m.record, fields, expect }); return r.ok ? { was: r.was } : { why: r.why }; }
    try { await mini.call(m.action, { ...m.input, ...fields }); return { was: expect }; } catch (e) { return { why: explain(e) }; }
  };
  /** The same date in everything read of its app. */
  const stands = (at: OverlayItem) => setRead((was) => ({ ...was, items: Object.fromEntries(Object.entries(was.items).map(([k, list]) => [k, list.map((i) => (i.id === at.id ? { ...at, ...(i.team ? { team: true as const } : {}) } : i))])) }));
  const hold = (id: string, at: OverlayItem | null) => setHeld((h) => { const next = new Map(h); if (at) next.set(id, at); else next.delete(id); return next; });
  const running = useRef(new Map<string, { next: OverlayItem | null; to: PutAt | null }>());
  const move = async (it: OverlayItem, to: PutAt): Promise<Changed | null> => {
    const ahead = running.current.get(it.id), at = movedItem(it, to), app = it.open.app;
    if (ahead) { ahead.next = at; ahead.to = to; hold(it.id, at); return null; }
    if (!moveFields(it, to)) return null;
    const run: { next: OverlayItem | null; to: PutAt | null } = { next: at, to };
    running.current.set(it.id, run);
    hold(it.id, at);
    const mineAge = age.current;
    let here = it, first: Fields | null = null, last: Fields = {}, why = "";
    // Pressed again before it was saved: the last place it was put is saved after this one, and one Undo takes back all of it.
    while (run.next && run.to) {
      const next = run.next, change = moveFields(here, run.to);
      run.next = null; run.to = null;
      if (!change) continue;
      const r = await write(here, change.fields, change.expect);
      if ("why" in r) { why = r.why; break; }
      first ??= r.was; last = change.fields; here = next;
    }
    running.current.delete(it.id);
    if (mineAge === age.current) { if (first) stands(here); hold(it.id, null); ask.current(app); }
    if (why) return { ok: false, why };
    const was = first;
    if (!was) return null;
    const back = async (): Promise<Changed> => {
      const r = await write(here, was, last);
      if (mineAge === age.current) { if ("was" in r) stands(it); ask.current(app); }
      return "was" in r ? { ok: true, back } : { ok: false, why: r.why };
    };
    return { ok: true, back, at: here };
  };

  const items = useMemo(() => once([...chosen, ...shown.map((id) => `${TEAM}${id}`)].flatMap((k) => now.items[k] ?? [])).map((i) => held.get(i.id) ?? i), [chosen, shown, now.items, held]);
  const keys = [...chosen, ...shown.map((id) => `${TEAM}${id}`)];
  return {
    apps: now.apps, failed: now.failed, picked: chosen, items, silent: new Set(now.silent.map(appOf)), pick, refresh: (app) => ask.current(app), acts: (app) => acts.current.get(app) ?? new Set(),
    asking: new Set(keys.filter((k) => !now.items[k] && !now.silent.includes(k)).map(appOf)),
    team: { apps: teamApps, on: everyones, hidden, canChange: ready && !rs.readOnly, failed: noRoom, retry: () => setAttempt((n) => n + 1), hide, put },
    move, set: (app, record, fields) => set(app, record, fields),
  };
}
