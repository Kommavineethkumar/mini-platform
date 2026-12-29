// Building one app together with the team (docs/design/builder-team-apps.md, "Building it together"), for the App: the room of the open app,
// what this person made shown to the others as soon as it is a version here, and each step between their app and the one that they all have.
// Nothing that the others do changes this person's app: that takes a press here, and Undo goes back.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { BuildChange, BuildVersion, Builder, TeamBuild } from "../core/teamBuild";
import type { TeamApp, TeamApps, TeamPage } from "../core/teamApps";
import type { Meeting, Side } from "../core/teamMerge";
import type { Standing } from "../core/teamOwn";
import type { Draft } from "../core/types";

const own = () => import("../core/teamOwn");
type Own = Awaited<ReturnType<typeof own>>;
/** Undo and Redo pressed a few times in a row are one thing to tell the others. */
const SHARE_MS = 400;

/** What is looked at: the newest version, or what a teammate made and has not added. */
export type Look = { kind: "version" } | { kind: "change"; owner: string };
/** A look, once its page is here. `met`: it and the person's own app, where that has something of its own; `base`: the page that both came from. */
export interface Looked { of: BuildVersion | BuildChange; page: TeamPage; mine: TeamPage; at: string; met?: Meeting; base: string }

export interface TeamBuildUi {
  /** The open app is built together with others here. */
  on: boolean;
  /** Null until its room is open. */
  build: TeamBuild | null;
  /** It was, and whoever shows the app stopped it. */
  ended: boolean;
  /** Its room could not be opened. */
  failed?: string;
  /** The others can't see what was made here, and why. */
  unseen?: string;
  standing?: Standing;
  /** What teammates made that is neither in the app nor in this person's, newest first. */
  changes: BuildChange[];
  here: Builder[];
  /** People use a version of this app, by what its maker's Builder says. */
  used: boolean;
  look: Look | null;
  onLook: (l: Look | null) => void;
  retry: () => void;
  read: (l: Look) => Promise<Looked>;
  /** Puts what this person made into the app that they all have. "late": somebody added something first. */
  add: () => Promise<"added" | "late">;
  /** The newest version into this person's app. False: both changed the same somewhere, so there is something to choose first. */
  bringIn: () => Promise<boolean>;
  /** What is looked at into this person's app, with a choice for each place. */
  take: (l: Looked, sides: readonly Side[]) => Promise<void>;
  /** What a teammate made into the app that they all have, as it is. */
  addTheirs: (c: BuildChange) => Promise<"added" | "late">;
  start: () => Promise<void>;
  /** This person's own app that builds it with the others; undefined when there is none here. */
  mine: (app: TeamApp) => Promise<string | undefined>;
  join: (app: TeamApp) => Promise<string>;
  stop: () => Promise<void>;
}

export interface TeamBuildHost {
  team: TeamApps | null;
  /** The app on the working screen; undefined when there is none. */
  draft?: Draft;
  /** That app at this moment, and whether a change to it is being made. */
  now: () => { draft: Draft | null; busy: boolean };
  /** What is being asked for now. */
  asking?: string;
  /** People use a version that was shared from here. */
  used?: boolean;
  update: (d: Draft) => void;
  store: { projects(): Promise<{ id: string }[]>; project(id: string): Promise<Draft>; create(name: string): Promise<Draft>; save(d: Draft): Promise<unknown>; remove(id: string): Promise<unknown> };
}

const BUSY = "Builder is still making a change to your app. Do this when that is done.", MOVED = "Your app was changed just now. Try again.";

export function useTeamBuild({ team, draft, now, asking, used, update, store }: TeamBuildHost): TeamBuildUi {
  const [build, setBuild] = useState<TeamBuild | null>(null), [mod, setMod] = useState<Own | null>(null);
  const [failed, setFailed] = useState<string>(), [unseen, setUnseen] = useState<string>(), [tries, setTries] = useState(0);
  const [look, onLook] = useState<Look | null>(null), [, redraw] = useState(0);
  const from = draft?.build && team && (!draft.build.in || draft.build.in === team.name) ? draft.build : undefined, key = from?.app;
  const there = Boolean(key && team?.built(key)), on = Boolean(key), project = draft?.projectId;
  // The room that a person just opened to start or to join is the one that the app then goes on with.
  const opened = useRef<TeamBuild | null>(null);
  useEffect(() => {
    onLook(null); setUnseen(undefined);
    if (!team || !key || !there) return;
    let gone = false, stop: (() => void) | undefined, mine: TeamBuild | undefined;
    setFailed(undefined);
    const ready = opened.current?.key === key ? opened.current : undefined;
    opened.current = null;
    void Promise.all([own(), ready ?? team.openBuild(key)]).then(([m, b]) => {
      if (gone) { b.close(); return; }
      mine = b; stop = b.onChange(() => redraw((n) => n + 1));
      setMod(m); setBuild(b);
    }, (e: unknown) => { if (!gone) setFailed(e instanceof Error ? e.message : "The app you build together couldn't be opened."); });
    return () => { gone = true; stop?.(); mine?.close(); setBuild(null); };
  }, [team, key, there, project, tries]);

  const versions = build?.versions() ?? [], known = mod && draft ? mod.caughtUp(draft, versions) : undefined, standing = mod && known && build ? mod.standing(known, versions) : undefined;
  const took = mod && known ? mod.hasNow(known) : [], changes = build?.changes().filter((c) => !took.includes(c.version)) ?? [];
  const live = Boolean(build && !build.offline() && build.canWrite());

  // What is made here is there for the others to look at, once it is a version.
  const sha = draft?.app?.turns[draft.app.head]?.sha, base = mod && known ? mod.buildOf(known)?.number : undefined, shared = useRef(false);
  useEffect(() => { shared.current = false; }, [build]);
  useEffect(() => {
    if (!build || !mod || !live || asking || !versions.length) return;
    const t = setTimeout(() => {
      const d = now().draft, s = d && mod.standing(d, build.versions()), n = d && mod.buildOf(mod.caughtUp(d, build.versions()))?.number;
      if (!d?.app || !s || !n || d.build?.app !== build.key) return;
      const had = build.own();
      // The same person may have the app open on another device: what was made there is not taken away from here.
      if (!s.changed && !(had && (shared.current || d.app.turns.some((turn) => turn.sha === had.version)))) return;
      shared.current = s.changed;
      build.share(s.changed ? { n, note: s.note, page: mod.pageOf(d.app) } : null).then(() => setUnseen(undefined), (e: unknown) => setUnseen(e instanceof Error ? e.message : "Your team can't see this yet."));
    }, SHARE_MS);
    return () => clearTimeout(t);
  }, [build, mod, live, sha, base, standing?.changed, standing?.note, Boolean(asking), versions.length > 0]);
  useEffect(() => { build?.doing(asking ?? null); }, [build, asking]);
  // The others hear what a change means for people too, once its maker's Builder said that there are some. Not worth a word when it
  // doesn't go: it is tried again the next time.
  useEffect(() => { if (used && live && versions.length > 0) void build?.setUsed().catch(() => {}); }, [build, used, live, versions.length > 0]);

  /** The app as it is now, for a step that changes it. */
  const still = (b: TeamBuild | null): { d: Draft & { app: NonNullable<Draft["app"]> }; m: Own; b: TeamBuild } => {
    const { draft: d, busy } = now();
    if (busy) throw new Error(BUSY);
    if (!b || !mod || !d?.app || d.build?.app !== b.key) throw new Error("This app isn't built together any more.");
    return { d: { ...mod.caughtUp(d, b.versions()), app: d.app }, m: mod, b };
  };
  /** Into the app, unless it became another one meanwhile. */
  const put = (was: Draft, next: Draft) => {
    const { draft: d, busy } = now();
    if (busy || d?.projectId !== was.projectId || d?.app !== was.app) throw new Error(MOVED);
    update(next);
  };
  const read = async (l: Look): Promise<Looked> => {
    const { d, m, b } = still(build), all = b.versions(), of = l.kind === "version" ? all[0] : b.changes().find((c) => c.owner === l.owner);
    if (!of) throw new Error(l.kind === "version" ? "This app isn't built together any more." : "This is in the app by now, or whoever made it took it back.");
    const page = await b.page(of), mine = m.pageOf(d.app), at = d.app.turns[d.app.head]?.sha ?? "", s = m.standing(d, all);
    const common = m.commonPage(d, all) ?? page.html;
    if (l.kind === "version") return { of, page, mine, at, base: common, ...(s?.changed ? { met: m.meetNewest(d, all, page) ?? m.oneOf(mine, page) } : {}) };
    // A change is told from the version that it was made from, which this person may be past.
    const made = all.find((v) => v.n === of.n), start = made && await b.page(made).catch(() => undefined);
    if (made && start && mine.html === start.html) return { of, page, mine, at, base: start.html };
    return { of, page, mine, at, base: start?.html ?? common, met: (start && m.meetChange(d, start, page)) ?? m.oneOf(mine, page) };
  };
  const take = async (l: Looked, sides: readonly Side[]) => {
    const { d, m, b } = still(build), version = "has" in l.of, page = l.met ? l.met.put(sides) : l.page;
    if (d.app.turns[d.app.head]?.sha !== l.at) throw new Error(MOVED);
    if (!page) throw new Error("These choices don't work together. Choose the others.");
    if (version && b.versions()[0]?.version !== l.of.version) throw new Error("Someone added something just now. Open the newest one.");
    const mine = m.keptMine(sides), theirs = m.keptTheirs(sides);
    put(d, "has" in l.of ? await m.bringIn(d, l.of, l.page, l.met ? { page, mine, theirs } : undefined) : await m.takeIn(d, l.of, page, !mine));
    onLook(null);
  };
  const bringIn = async (): Promise<boolean> => {
    const l = await read({ kind: "version" });
    if (l.met && (l.met.places.length || !l.met.put([]))) { onLook({ kind: "version" }); return false; }
    await take(l, []);
    return true;
  };
  const add = async (): Promise<"added" | "late"> => {
    const { d, m, b } = still(build), s = m.standing(d, b.versions()), at = m.buildOf(d);
    if (!s?.changed || !at) return "added";
    const v = await b.add({ after: at.number, note: s.note, page: m.pageOf(d.app), has: m.hasNow(d), ...(at.left ? { left: true } : {}) });
    if (v === "late") return "late";
    // It went, whatever the person did here meanwhile: what they asked for after it comes on top of it.
    const next = m.nowAdded(d, v).build, cur = now().draft;
    if (cur && cur.projectId === d.projectId) update({ ...cur, ...(next ? { build: next } : {}) });
    else if (d.projectId && next) await store.save({ ...await store.project(d.projectId), build: next });
    return "added";
  };
  const addTheirs = async (c: BuildChange): Promise<"added" | "late"> => {
    const { b } = still(build), page = await b.page(c);
    const v = await b.add({ after: c.n, note: c.note, page, of: c.by });
    if (v === "late") return "late";
    const d = now().draft, s = d && mod?.standing(d, b.versions());
    // Whoever has nothing of their own goes along with it. For the others it is something to bring in, like all that is added.
    if (d && s && !s.changed && !now().busy) await bringIn().catch(() => false);
    onLook(null);
    return "added";
  };
  const start = async () => {
    const { draft: d, busy } = now();
    if (busy) throw new Error(BUSY);
    if (!team || !d?.app || !d.projectId) throw new Error("There is no app to build yet.");
    const m = await own(), k = team.keyOf(d.projectId), b = await team.startBuild(k, { page: m.pageOf(d.app), note: d.app.turns[d.app.head]?.ask ?? "" }), v = b.versions()[0];
    if (!v) { b.close(); throw new Error("Your team didn't get this. Try again in a moment."); }
    opened.current = b;
    const next = m.nowAdded({ ...d, build: undefined }, v, k, team.name).build, cur = now().draft;
    if (cur?.projectId === d.projectId && next) { update({ ...cur, build: next }); return; }
    // Another app was opened meanwhile: this one goes on when it is opened again.
    opened.current = null; b.close();
    if (next) await store.save({ ...await store.project(d.projectId), build: next });
  };
  const mine = async (app: TeamApp) => {
    if (now().draft?.build?.app === app.key) return now().draft?.projectId;
    for (const a of await store.projects()) {
      const d = await store.project(a.id).catch(() => undefined);
      if (d?.build?.app === app.key && (!d.build.in || d.build.in === team?.name)) return a.id;
    }
    return undefined;
  };
  const join = async (app: TeamApp): Promise<string> => {
    if (now().busy) throw new Error("Builder is still making a change to your own app. Do this when that is done.");
    const had = await mine(app);
    if (had) return had;
    if (!team) throw new Error("Your team's apps aren't open. Try again in a moment.");
    const [m, b] = await Promise.all([own(), team.openBuild(app.key)]);
    try {
      const v = b.versions()[0];
      if (!v) throw new Error(`${app.by} doesn't build this app together with others any more.`);
      const page = await b.page(v), fresh = await store.create(app.name);
      if (!fresh.projectId) throw new Error("Builder couldn't make your app. Try again in a moment.");
      try { await store.save(await m.joinBuilding(fresh, app, v, page, team.name)); } catch (e) { await store.remove(fresh.projectId).catch(() => {}); throw e; }
      return fresh.projectId;
    } finally { b.close(); }
  };
  const stop = async () => {
    const d = now().draft, k = d?.build?.app;
    if (!d || !k) return;
    const maker = Boolean(team?.list().some((a) => a.key === k && a.mine));
    if (maker && there) await team?.stopBuild(k);
    else if (build?.own()) await build.share(null).catch(() => {});
    const { build: _build, ...rest } = now().draft ?? d;
    if (now().draft?.projectId === d.projectId) update(rest);
    onLook(null);
  };
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return {
    on, build, ended: on && Boolean(team?.ready()) && !there, ...(failed && there ? { failed } : {}), ...(unseen ? { unseen } : {}), ...(standing ? { standing } : {}), changes, here: build?.here() ?? [], used: build?.used() ?? false,
    look: build ? look : null, onLook, retry, read, add, bringIn, take, addTheirs, start, mine, join, stop,
  };
}
