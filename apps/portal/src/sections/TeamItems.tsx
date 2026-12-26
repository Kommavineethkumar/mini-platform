// What a team is working from, opened in one press: on a project's Home the things kept or discussed in that project, on a
// workspace's Home the same over it and its projects, and on Portal's Home across every place ("With your teams"). Apps say what they show and Mini keeps it
// (docs/design/collaboration-framework.md, "Shared items"); nothing here writes. The pure part is ../teamItems.ts.
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, LinkButton, Pill, Section, ago } from "@mini/kit";
import { mayWriteTasks } from "../answerHere";
import { appsAt, isForbidden, mini } from "../host";
import { appAt, appsIn, openItem, placeId, type AppHere, type Place } from "../itemDiscussions";
import { useResource } from "../kitx";
import { useOnScreen } from "../onScreen";
import { PackageIcon } from "../PackageIcon";
import * as api from "../portal";
import { boardContext, isClosed, type ProjectRow } from "../projects";
import { UnderOfflineLine } from "../reach";
import { useSession, type Session } from "../session";
import { TEAM_LIMIT, TEAM_PLACES, appChips, inTurn, isWith, itemAt, itemWords, lately, placesOf, teamItems, type AppChip, type NamedPlace, type TeamItem } from "../teamItems";
import { bare } from "../util";
import { ownFirst } from "../workspaceHome";
import { meOf } from "./answerParts";

/** The rooms say nothing when they change (no scope of `portal.invalidate` is theirs), so what is older than this is read again when it is next looked at. */
const STALE_MS = 60_000;
/** Places read at the same time. */
const AT_ONCE = 4;
/** Two parts of one page that ask about a place within this time share the read. */
const SAME_LOOK_MS = 1_000;

/** What one workspace or project answered. `failed`: one of its lists could not be read, and `items` is what is known. */
interface Read { items: TeamItem[]; apps: ReadonlyMap<string, AppHere> | null; failed: boolean; at: number }

// What was read, by person, organisation and place, so that Home and a project's page show it at once when one comes back to them.
const kept = new Map<string, Read>();
const KEPT_MAX = 64;
/** The reads on their way, by the same key. */
const begun = new Map<string, { at: number; read: Promise<Read> }>();
/** Test hook: forget what was read. */
export function forgetTeamItems() { kept.clear(); begun.clear(); }

/** What is installed in a place, or null when it could not be asked. */
async function readApps(account: string, org: string, place: Place): Promise<Read["apps"]> {
  try { return appsIn(await appsAt(place.kind === "project" ? boardContext(account, org, place.workspaceId, place.id) : boardContext(account, org, place.id))); }
  catch { return null; }
}

/** Reads a place and keeps the answer, or waits for the read another part of the page has just begun. */
function readOnce(key: string, start: () => Promise<Read>): Promise<Read> {
  const other = begun.get(key);
  if (other && Date.now() - other.at < SAME_LOOK_MS) return other.read;
  const read = start().then((r) => {
    kept.delete(key);
    kept.set(key, r);
    for (const old of kept.keys()) { if (kept.size <= KEPT_MAX) break; kept.delete(old); }
    return r;
  }).finally(() => { if (begun.get(key)?.read === read) begun.delete(key); });
  begun.set(key, { at: Date.now(), read });
  return read;
}

async function readPlace(account: string, org: string, me: string, { place }: NamedPlace, was: Read | undefined): Promise<Read> {
  const scope = { kind: place.kind, id: bare(place.id) };
  // A Portal without these rooms, or a place that is not this person's to read, has nothing to show; that is no failure.
  const room = async (read: typeof api.shelvedItems) => {
    try { return await api.orMissing(read(account, org, scope)); } catch (e) { if (isForbidden(e)) return null; throw e; }
  };
  const [shelf, items] = await Promise.allSettled([room((...a) => api.shelvedItems(...a)), room((...a) => api.discussedItems(...a))]);
  const failed = shelf.status === "rejected" || items.status === "rejected";
  if (failed && was) return { ...was, failed };
  const found = teamItems({ shelf: shelf.status === "fulfilled" ? shelf.value : null, items: items.status === "fulfilled" ? items.value : null }, place, me);
  // With nothing here no row needs an app's name; the "Open in" row of the place asks for itself then (useAppsHere).
  const apps = found.length ? await readApps(account, org, place) ?? was?.apps ?? null : null;
  return { items: found, apps, failed, at: Date.now() };
}

/** The items of these places, read while `on`: what was read in the last minute (`fresh`) is not read again, except when the organisation changed. */
export function useTeamItems(places: readonly NamedPlace[], on: boolean, fresh = STALE_MS) {
  const s = useSession();
  const org = bare(s.org.id), me = bare(s.me.user.id);
  const list = JSON.stringify([s.account, me, org, ...places.map((p) => placeId(p.place))]);
  const keyOf = (p: NamedPlace) => JSON.stringify([s.account, me, org, placeId(p.place)]);
  const turn = useRef(0), ran = useRef(""), onlyOld = useRef(false);
  useEffect(() => () => { turn.current++; }, []);
  const res = useResource(async () => {
    const mine = ++turn.current, all = ran.current === list && !onlyOld.current;
    ran.current = list;
    onlyOld.current = false;
    return inTurn(places, AT_ONCE, async (at) => {
      const key = keyOf(at), was = kept.get(key);
      if (was && !was.failed && !all && Date.now() - was.at < fresh) return { at, read: was };
      return { at, read: await readOnce(key, () => readPlace(s.account, org, me, at, was)) };
    }, () => turn.current === mine);
  }, [list], !on, ["tree"]);
  const again = () => { onlyOld.current = true; return res.reload(); };
  const oldest = useRef(0);
  oldest.current = res.data?.length ? Math.min(...res.data.map((r) => r.read.at)) : 0;
  useEffect(() => {
    if (!on) return;
    try { return mini.onActive?.((active) => { if (active && oldest.current && Date.now() - oldest.current >= fresh) void again(); }); }
    catch { return; /* outside the shell nothing says so */ }
  }, [on]);
  return { reads: res.data, failed: !!res.data?.some((r) => r.read.failed), loading: res.loading, again };
}

export interface Row { key: string; item: TeamItem; app: string; off: string | null; /** Said on the row only where the rows are of several places. */ where?: string | undefined }

export const rowOf = (item: TeamItem, read: Read): Row => ({ key: `${placeId(item.place)} ${item.id}`, item, ...appAt(item.app, read.apps, item.place.kind) });

function ItemRow({ row, s, now }: { row: Row; s: Session; now: number }) {
  const { item, app, off, where } = row, me = bare(s.me.user.id), at = itemAt(item, now);
  const when = at ? ago(at, now) : "", mine = isWith(item, me), words = itemWords(item, me);
  const factsWith = (w: string) => [...(off ? [off] : [app, w]), where].filter(Boolean);
  const facts = factsWith(words);
  // The pill says "With you" already, so the line on screen only adds from whom.
  const line = factsWith(mine ? words.slice("With you".length).replace(/^, f/, "F").trim() : words).join(" · ");
  const body = <>
    <PackageIcon id={item.app} name={app} size={26} />
    <span class="pt-team-main"><span class="ell">{item.title}</span><span class="muted ell" title={line}>{line}</span></span>
    {(mine || when) && <span class="pt-team-end">{mine && <Pill kind="progress">With you</Pill>}{when && <span class="muted num">{when}</span>}</span>}
  </>;
  return (
    <li class="portal-row">
      {off ? <div class="portal-rowbtn pt-team-off">{body}</div>
        : <button type="button" class="portal-rowbtn" aria-label={`${[item.title, ...facts, when].filter(Boolean).join(". ")}. Open in ${app}`}
          onClick={() => openItem(s, { appId: item.app, key: item.key, place: item.place })}>{body}</button>}
    </li>
  );
}

/** A chip for each app, to see the things of that one alone. Draws nothing for a list that needs none (`appChips`). */
export function AppChips({ chips, total, pick, onPick }: { chips: readonly AppChip[]; total: number; pick: string; onPick: (app: string) => void }) {
  if (!chips.length) return null;
  const on = (c: AppChip) => c.apps[0] === pick;
  return <ChipGroup label="Show the things of one app">
    <Chip size="sm" pressed={!chips.some(on)} count={total} onClick={() => onPick("")}>All</Chip>
    {chips.map((c) => <Chip key={c.apps[0]} size="sm" pressed={on(c)} count={c.count} onClick={() => onPick(on(c) ? "" : c.apps[0] ?? "")}>{c.name}</Chip>)}
  </ChipGroup>;
}

/** The rows, five until all are asked for. */
export function ItemRows({ rows, label }: { rows: readonly Row[]; label: string }) {
  const s = useSession();
  const [all, setAll] = useState(false);
  const now = Date.now();
  return (
    <div>
      <ul class="portal-list" aria-label={label}>{(all ? rows : rows.slice(0, TEAM_LIMIT)).map((r) => <ItemRow key={r.key} row={r} s={s} now={now} />)}</ul>
      {rows.length > TEAM_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
    </div>
  );
}

/** The rows, with a chip for each app when a long list mixes several. */
function ItemList({ rows, label }: { rows: readonly Row[]; label: string }) {
  const [pick, setPick] = useState("");
  const chips = appChips(rows.map((r) => ({ app: r.item.app, name: r.app }))), chip = chips.find((c) => c.apps[0] === pick);
  return <>
    <AppChips chips={chips} total={rows.length} pick={pick} onPick={setPick} />
    <ItemRows rows={chip ? rows.filter((r) => chip.apps.includes(r.item.app)) : rows} label={label} />
  </>;
}

export function NotChecked({ words, checking, onRetry }: { words: string; checking: boolean; onRetry: () => void }) {
  // Under "You are offline" there is nothing to press: it is read again when the connection is back.
  if (useContext(UnderOfflineLine)) return <p class="muted pt-team-note">{words.startsWith("This ") ? "Not available without a connection." : "Some of this is not available without a connection."}</p>;
  return <p class="muted pt-team-note" role="status">{checking ? "Checking…" : words} <LinkButton size="inline" disabled={checking} onClick={onRetry}>Try again</LinkButton></p>;
}

const placeOf = (row: ProjectRow, projectId: string): NamedPlace => ({ place: { kind: "project", id: projectId, workspaceId: bare(row.workspaceId) }, name: row.name });

/**
 * The apps of a project or workspace and what its team has in them, for "Open in" (ProjectApps.tsx), from the same read as the list below it.
 * Null while the apps are not known. Once known they stay on show while they are read again.
 */
export function useAppsHere(place: Place): { items: readonly TeamItem[]; apps: ReadonlyMap<string, AppHere> } | null {
  const s = useSession(), org = bare(s.org.id);
  const read = useTeamItems([{ place, name: "" }], true).reads?.[0]?.read;
  const [, asked] = useState(0);
  const last = useRef<Read["apps"]>(null);
  useEffect(() => {
    if (!read || read.items.length || read.apps) return;
    let here = true;
    void readApps(s.account, org, place).then((apps) => { read.apps = apps; if (here) asked((n) => n + 1); });
    return () => { here = false; };
  }, [read]);
  if (read?.apps) last.current = read.apps;
  return read && last.current ? { items: read.items, apps: last.current } : null;
}

/** What is discussed or kept in a project, for writing it up (WriteUp.tsx): what the page has read, or the read on its way, and only else a new one. */
export async function projectTalk(s: Session, row: ProjectRow, projectId: string): Promise<{ items: readonly TeamItem[]; failed: boolean }> {
  const org = bare(s.org.id), me = bare(s.me.user.id), at = placeOf(row, projectId), key = JSON.stringify([s.account, me, org, placeId(at.place)]);
  return begun.get(key)?.read ?? kept.get(key) ?? readOnce(key, () => readPlace(s.account, org, me, at, undefined));
}

/** What is discussed or kept across these places, for a talk with one teammate (TalkMenu.tsx): `known` is what was read, and `read` asks only for what is missing or old. */
export function teamTalk(s: Session, places: readonly NamedPlace[]): { known: TeamItem[]; read: (go: () => boolean) => Promise<{ items: TeamItem[]; failed: boolean }> } {
  const org = bare(s.org.id), me = bare(s.me.user.id), keyOf = (at: NamedPlace) => JSON.stringify([s.account, me, org, placeId(at.place)]);
  return {
    known: places.flatMap((at) => kept.get(keyOf(at))?.items ?? []),
    read: async (go) => {
      const reads = await inTurn(places, AT_ONCE, (at) => {
        const key = keyOf(at), was = kept.get(key);
        return was && !was.failed && Date.now() - was.at < STALE_MS ? Promise.resolve(was) : readOnce(key, () => readPlace(s.account, org, me, at, was));
      }, go);
      return { items: reads.flatMap((r) => r.items), failed: reads.some((r) => r.failed) };
    },
  };
}

export const withYou = (rows: readonly Row[], me: string): string => { const n = rows.filter((r) => isWith(r.item, me)).length; return n ? `${n} with you` : ""; };

/** On a project's Home. Someone who may write reads in one line how things get here; anyone else sees nothing until there is something. */
export function ProjectItems({ row }: { row: ProjectRow }) {
  const s = useSession();
  if (!row.projectId) return null;
  return <ProjectItemList key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.workspaceId, row.projectId])} row={row} projectId={bare(row.projectId)} />;
}

function ProjectItemList({ row, projectId }: { row: ProjectRow; projectId: string }) {
  const s = useSession();
  const { reads, failed, loading, again } = useTeamItems([placeOf(row, projectId)], true);
  const read = reads?.[0]?.read;
  if (!read) return null;
  const rows = read.items.map((i) => rowOf(i, read));
  if (!rows.length && !failed && (isClosed(row) || !mayWriteTasks(meOf(s), row.workspaceId, projectId))) return null;
  return (
    <Section title="What we are working from" sub={withYou(rows, bare(s.me.user.id)) || undefined}>
      {rows.length > 0 && <ItemList rows={rows} label={`What people in ${row.name} are working from`} />}
      {failed ? <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={loading} onRetry={() => void again()} />
        : rows.length === 0 && <p class="muted pt-team-note">Keep a board, note or file for the team from its own menu and it shows up here.</p>}
    </Section>
  );
}

/** On a workspace's Home: what is kept or discussed in it and in these projects of it, whose rows say their name. `none` stands there when that is nothing. */
export function WorkspaceItems({ row, projects, none }: { row: ProjectRow; projects: readonly ProjectRow[]; none?: ComponentChildren }) {
  const s = useSession(), me = bare(s.me.user.id);
  const places: NamedPlace[] = [{ place: { kind: "workspace", id: bare(row.workspaceId) }, name: row.workspaceName }, ...projects.map((p) => placeOf(p, bare(p.projectId)))];
  const asked = places.slice(0, TEAM_PLACES);
  const { reads, failed, loading, again } = useTeamItems(asked, true);
  if (!reads) return null;
  const rows = ownFirst(reads.flatMap(({ at, read }) => read.items.map((i) => ({ ...rowOf(i, read), where: at.place.kind === "project" ? at.name : undefined }))), me, Date.now());
  if (!rows.length && !failed) return <>{none}</>;
  return (
    <Section title="What we are working from" sub={withYou(rows, me) || undefined}>
      {rows.length > 0 && <ItemList rows={rows} label={`What people in ${row.workspaceName} are working from`} />}
      {rows.length > 0 && places.length > asked.length && <p class="muted pt-team-note">These are from the workspace and {asked.length - 1} of its {places.length - 1} open projects.</p>}
      {failed && <NotChecked words={rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={loading} onRetry={() => void again()} />}
    </Section>
  );
}

/** On Portal's Home, over every workspace and project of the organisation. Nothing is read before it is nearly on screen. */
export function WithYourTeams() {
  const s = useSession();
  const [near, seen] = useOnScreen();
  return <>
    {!seen && <div class="pt-team-near" aria-hidden="true"><i ref={near} /></div>}
    <TeamsList key={JSON.stringify([s.account, s.me.user.id, s.org.id])} on={seen} />
  </>;
}

function TeamsList({ on }: { on: boolean }) {
  const s = useSession(), me = bare(s.me.user.id);
  const places = placesOf(s.org.workspaces), asked = places.slice(0, TEAM_PLACES);
  const { reads, failed, loading, again } = useTeamItems(asked, on && asked.length > 0);
  const every = (reads ?? []).flatMap(({ at, read }) => read.items.map((i) => ({ ...rowOf(i, read), where: at.name })));
  const found = lately(every, me, Date.now());
  if (!found.length && !failed) return null;
  // Said once, beside the title, when it is the same for every row.
  const one = new Set(found.map((r) => placeId(r.item.place))).size === 1 ? found[0]?.where : undefined;
  const rows = one ? found.map((r) => ({ ...r, where: undefined })) : found;
  return (
    <Section title="With your teams" sub={[one, withYou(rows, me)].filter(Boolean).join(" · ") || undefined}
      // Only when something older is left out here: the rest of a long list opens in place.
      right={every.length > found.length && <Button size="sm" kind="ghost" label="See all kept by your teams" onClick={() => s.go("shared", { tab: "kept" })}>See all</Button>}>
      {rows.length > 0 && <ItemList rows={rows} label="What your teams are working from" />}
      {rows.length > 0 && places.length > asked.length && <p class="muted pt-team-note">These are from the first {asked.length} of your {places.length} workspaces and projects.</p>}
      {failed && <NotChecked words="Some workspaces and projects could not be checked." checking={loading} onRetry={() => void again()} />}
    </Section>
  );
}
