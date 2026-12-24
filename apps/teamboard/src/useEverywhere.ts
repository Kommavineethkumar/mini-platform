// Reads every place's open tasks for My tasks everywhere (Labs). Each place is asked on its own, so a slow or failing one holds up
// and hides nothing else. An organisation's answers are kept in this view's memory and nowhere else.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { apiFor } from "./api";
import { explain, inOrganisation } from "./core";
import type { Ctx, MyTask } from "./core";
import { dropDigests, loadDigest } from "./digest";
import { digestOf, localTasks, orgTasksOf, readPlaces, sourceHere, sourcesOf } from "./everywhere";
import type { EveryTask, Place, Source } from "./everywhere";
import { EVERYWHERE_LAB } from "./labs";
import { personalKey } from "./personal";
import { useBoardLab } from "./useBoardLabs";
import { viewPerson } from "./viewDigest";
import { viewStore } from "./viewStore";

export type Where = "here" | "everywhere";
const WHERE_KEY = "teamboard.mytasks.where";
const REFRESH_MS = 60_000;
/** How long one place may take before it says so; its late answer is dropped. */
export const LATE_MS = 20_000;

/** One place's last answer. `never`: a personal board that has not left its digest yet. `more`: open tasks its digest had no room for. */
export interface Read { state: "loading" | "ready" | "failed"; tasks: EveryTask[]; why?: string; never?: true; more?: number }
const LOADING: Read = { state: "loading", tasks: [] };

/** Mini is locked or the person is presenting: what belongs to other workspaces stays off the screen. */
const watched = (): boolean => { try { return !!(mini.audience?.presenting || mini.audience?.locked); } catch { return false; } };
function useWatched(): boolean {
  const [on, setOn] = useState(watched);
  useEffect(() => mini.on("audience", () => setOn(watched())), []);
  return on;
}

async function readSource(s: Source, ctx: Ctx): Promise<Read> {
  if (s.kind === "org") return { state: "ready", tasks: orgTasksOf(await apiFor({ account: s.account, org: s.org.id, workspace: "" }).orgTasks({ assignee: "me" }), s) };
  const { place } = s;
  // The board in front is read itself, and never made by looking.
  const live = s.key === sourceHere(ctx);
  const digest = live ? digestOf(await viewStore(ctx.workspace).get(personalKey(ctx.workspace)), Date.now()) : await loadDigest(viewPerson, place.id);
  if (!digest) return { state: "ready", tasks: [], ...(live ? {} : { never: true as const }) };
  const tasks = localTasks(digest, place), more = digest.total - tasks.length;
  return { state: "ready", tasks, ...(more > 0 ? { more } : {}) };
}
const inTime = <T,>(p: Promise<T>): Promise<T> => {
  let late: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("It took too long to answer.")), LATE_MS); })]).finally(() => clearTimeout(late));
};
/** The portal has said these tasks are not this person's to see (any more), so the ones read before go too. */
const shut = (e: unknown) => ["forbidden", "not_found", "unauthenticated"].includes(String((e as { code?: unknown } | null)?.code));

export interface Everywhere {
  /** The lab is on. */
  on: boolean;
  places: Place[];
  /** The places this list is made of: all of them, or only the one in front. */
  sources: Source[];
  /** Why the places could not be listed. */
  error: string | null;
  /** There is more than one place to look, and nobody else is looking on: "Here | Everywhere" is a choice. */
  choice: boolean;
  /** Kept to this workspace because Mini is locked or the person is presenting. */
  quiet: boolean;
  where: Where;
  choose: (w: Where) => void;
  read: (source: Source) => Read;
  refresh: () => void;
  retry: (source: Source) => void;
}

/** `given`: the list My tasks reads itself (the organisation in front), so it is not asked for twice. */
export function useEverywhere(ctx: Ctx, given?: { tasks: MyTask[] | null; error: string | null; retry: () => void }): Everywhere {
  const on = useBoardLab(EVERYWHERE_LAB), quiet = useWatched(), personal = !inOrganisation(ctx);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState<ReadonlyMap<string, Read>>(new Map());
  const [chosen, setChosen] = useState<Where | null>(null);
  const alive = useRef(false), tickets = useRef(new Map<string, number>()), touched = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // Which list a person wants is kept in this workspace's storage on this device: an organisation's screen does not start with
  // everything because a personal one does.
  useEffect(() => {
    if (!on) return;
    void Promise.resolve().then(() => mini.kv.get(WHERE_KEY, ctx.workspace)).then((v) => { if (alive.current && !touched.current && (v === "here" || v === "everywhere")) setChosen(v); }).catch(() => { /* the usual one */ });
  }, [on, ctx.workspace]);
  const choose = (w: Where) => {
    touched.current = true;
    setChosen(w);
    void mini.kv.set(WHERE_KEY, w, ctx.workspace).catch(() => { /* it holds while this view is open */ });
  };

  // A personal board is read even when the other places cannot be listed: it is right here.
  const known = useMemo(() => {
    const all = places ?? [], key = sourceHere(ctx);
    return !personal || all.some((p) => p.key === key) || (!places && !error) ? all : [{ key, kind: "local" as const, id: ctx.workspace, name: "This workspace", projects: [] }, ...all];
  }, [places, error, personal, ctx.workspace]);
  const sources = useMemo(() => sourcesOf(known), [known]);
  const choice = on && !quiet && sources.length > 1;
  const where: Where = choice ? chosen ?? (personal ? "everywhere" : "here") : "here";

  const next = (key: string) => { const n = (tickets.current.get(key) ?? 0) + 1; tickets.current.set(key, n); return () => alive.current && tickets.current.get(key) === n; };
  const list = useCallback(async () => {
    const current = next("places");
    try {
      const got = readPlaces(await viewPerson("contexts", {}));
      if (!current()) return;
      if (!got) throw new Error("Board received an incomplete list of workspaces.");
      // The same places keep their object, so their tasks are not read again for nothing.
      setPlaces((was) => (was && JSON.stringify(was) === JSON.stringify(got) ? was : got));
      setError(null);
      // A workspace that is gone leaves nothing behind. Never on an answer with no personal workspace in it: that one may be short.
      const local = got.filter((p) => p.kind === "local").map((p) => p.id);
      if (local.length) void dropDigests(viewPerson, local).catch(() => {});
    } catch (e) {
      if (!current()) return;
      const code = (e as { code?: unknown } | null)?.code;
      setError(code === "capability_not_granted" ? "Board is not allowed to see your other workspaces yet. Allow it on Board's page in the Library." : "Board could not list your workspaces, so only this one shows.");
    }
  }, [ctx.workspace]);

  const ask = useCallback(async (s: Source) => {
    const current = next(s.key);
    const put = (f: (was: Read | undefined) => Read) => { if (current()) setReads((m) => new Map(m).set(s.key, f(m.get(s.key)))); };
    // What was read before stays on screen while it is read again.
    put((was) => (was?.state === "ready" ? was : { ...(was ?? LOADING), state: "loading" }));
    try { const r = await inTime(readSource(s, ctx)); put(() => r); }
    catch (e) { put((was) => ({ state: "failed", tasks: shut(e) ? [] : was?.tasks ?? [], why: explain(e) })); }
  }, [ctx.account, ctx.org, ctx.workspace]);

  const here = sourceHere(ctx), givenKey = given && here;
  // In a personal workspace this list is the panel, so its own board is read also while only "Here" shows.
  const wanted = useMemo(() => sources.filter((s) => s.key !== givenKey && (where === "everywhere" || (personal && s.key === here))), [sources, givenKey, where, personal, here]);
  const askAll = useRef(() => {});
  askAll.current = () => { for (const s of wanted) void ask(s); };

  useEffect(() => { if (on) void list(); }, [on, list]);
  useEffect(() => { if (on) askAll.current(); }, [on, wanted, ask]);
  const refresh = useCallback(() => { void list(); askAll.current(); }, [list]);
  useEffect(() => {
    if (!on) return;
    window.addEventListener("focus", refresh);
    const off = [mini.on("visibility", (v) => { if (v) refresh(); }), mini.activeInterval(() => askAll.current(), REFRESH_MS, { resume: "never" })];
    return () => { window.removeEventListener("focus", refresh); for (const f of off) f(); };
  }, [on, refresh]);

  const givenRead = useMemo((): Read | null => {
    const s = sources.find((x) => x.key === here);
    if (!given || s?.kind !== "org") return null;
    const tasks = given.tasks ? orgTasksOf(given.tasks, s) : [];
    return given.error ? { state: "failed", tasks, why: given.error } : { state: given.tasks ? "ready" : "loading", tasks };
  }, [given?.tasks, given?.error, sources, here]);
  const shown = where === "everywhere" ? sources : sources.filter((s) => s.key === here);
  const read = (s: Source) => (givenRead && s.key === here ? givenRead : reads.get(s.key) ?? LOADING);

  return {
    on, places: known, sources: shown, error: on && !places ? error : null, choice, quiet: on && quiet && sources.length > 1, where, choose, refresh, read,
    retry: (s) => { if (given && s.key === here) given.retry(); else void ask(s); },
  };
}
