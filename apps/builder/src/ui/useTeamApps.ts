// Apps shown to the team while they are being made (core/teamApps.ts), for the App: opened after the first frame and only in a
// workspace or project, with the app a teammate is looked at in, what is new since the maker last read, and the open app named as
// one of the team's shared items (CONTRACT § 5), so Mini can show who else has it open and hand it on.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { MiniShared } from "@mini/sdk";
import { TEAM_KEY } from "../core/teamBase";
import type { TeamAnswer, TeamApp, TeamApps, TeamComment } from "../core/teamApps";
import { type TellDid, tellingTeam } from "../core/teamDid";
import type { TeamHand } from "../core/teamHand";
import type { TeamPick } from "../core/teamPicks";

export interface TeamHost {
  /** The apps shown in the workspace or project that Builder is open in; null in a person's own copy. */
  teamApps?: () => Promise<TeamApps | null>;
  /** Says when the workspace or project in front is another one: Mini has closed the rooms of the one before. */
  onTeam?: (f: () => void) => () => void;
  /** When the person last read what was said about each of their apps, by its key, kept on this device. */
  teamSeen?: { get(): Promise<unknown>; set(v: Record<string, number>): Promise<void> };
  /** `mini.shared`. Absent outside Mini. */
  shared?: Pick<MiniShared, "show" | "onOpen"> & Partial<Pick<MiniShared, "handOver" | "onInfo" | "did" | "gone">>;
}

/** How long something that was just done waits for its app to be the one on screen. */
const SOON_MS = 5000;

const readSeen = (v: unknown): Record<string, number> =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number")) : {};

/** What is new for the maker, in one line: a version to try first, then comments, since each may need something done; undefined when nothing is. */
export function teamNews(comments: readonly TeamComment[], answers: readonly TeamAnswer[], since = 0, suggested: readonly TeamApp[] = [], usedBy?: string, picks: readonly TeamPick[] = [], hand?: TeamHand): string | undefined {
  if (hand?.next && hand.next.at > since) return `${hand.next.by} carries on with this app.`;
  const versions = suggested.filter((a) => !a.mine && !a.used && a.at > since);
  if (versions.length) return versions.length === 1 ? `${versions[0].by} suggests a version of this app.` : `Your team suggests ${versions.length} versions of this app.`;
  if (usedBy) return `${usedBy} used the version you suggested.`;
  const said = newComments(comments, since), latest = answers.filter((a) => !a.mine && a.at > since).at(-1);
  if (said) return said === 1 ? "There is a new comment on this app from your team." : `There are ${said} new comments on this app from your team.`;
  const pick = picks.filter((p) => !p.mine && p.at > since).at(-1);
  if (pick && !(latest && latest.at > pick.at)) return `${pick.by} prefers version ${pick.number}.`;
  return latest && (latest.good ? `${latest.by} says version ${latest.number} looks good.` : `${latest.by} wants changes in version ${latest.number}.`);
}

export interface Since { replies: number; version: boolean }
/** Nothing is new about an app that was never opened: all of it is. `seen` is when it was last opened. */
export function sinceSeen(app: Pick<TeamApp, "at" | "mine">, comments: readonly TeamComment[], seen: number | undefined): Since {
  if (app.mine || !seen) return { replies: 0, version: false };
  const mine = new Set(comments.filter((c) => c.mine).map((c) => c.to ?? c.id));
  return { replies: comments.filter((c) => !c.mine && c.to && mine.has(c.to) && c.at > seen).length, version: app.at > seen };
}

/** What teammates said since `since`, that the maker has not dealt with. */
export const newComments = (comments: readonly TeamComment[], since = 0): number => comments.filter((c) => !c.mine && !c.done && !c.from && c.at > since).length;

export interface TeamAppsUi {
  /** Null until it is open, and always in a person's own copy. */
  team: TeamApps | null;
  /** The open app as the team has it, and what they said. */
  card?: TeamApp;
  comments: TeamComment[];
  answers: TeamAnswer[];
  /** Which of two versions they prefer, where the maker asked. */
  picks: TeamPick[];
  /** The versions of it that teammates suggest. */
  suggested: TeamApp[];
  /** Where it stands, once its maker hands it over. */
  hand?: TeamHand;
  /** The app that the open one carries on from: who made it, and their note. */
  carries?: { by: string; note: string };
  /** What is new about the open app since the maker last read, in one line. */
  news?: string;
  /** How many comments on one of the person's apps they have not read. */
  fresh: (key: string) => number;
  /** What happened to a teammate's app since the person last opened it: answers to their comments, and another version. */
  since: (key: string) => Since;
  /** The person has not opened this version of a teammate's app on this device. */
  unopened: (app: TeamApp) => boolean;
  read: (key: string) => void;
  /** Opens Mini's own way to hand the open app to a teammate, who then hears of it. Absent where Mini has none for it. */
  tell?: () => void;
}

/**
 * `open` is the app on the working screen, and `viewing` the one that is looked at as a teammate sees it. `onOwn` opens the person's
 * own project that `is` names, with what the team said, and answers false when that project is not on this device.
 * `looking` is an app of their own that they asked to see as the team does, with the comments on it.
 */
export function useTeamApps(host: TeamHost, open: string | undefined, viewing: string | null, view: (key: string | null) => void, onOwn: (is: (projectId: string) => boolean) => Promise<boolean>, looking: string | null = null): TeamAppsUi {
  const [team, setTeam] = useState<TeamApps | null>(null);
  const [, redraw] = useState(0);
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [place, setPlace] = useState(0);
  // Mini lists what is said about the item on show only. A first version is on show a moment after it was shown.
  const onShow = useRef<string>(), soon = useRef<{ key: string; words: string; at: number }>();
  const tell = useCallback<TellDid>((key, words) => { if (onShow.current === key) host.shared?.did?.(words); else soon.current = { key, words, at: Date.now() }; }, [host]);
  // An app that was open there is no app here, and in a person's own copy there is none at all.
  useEffect(() => host.onTeam?.(() => { setTeam(null); view(null); setPlace((n) => n + 1); }), [host]);
  useEffect(() => {
    if (!host.teamApps) return;
    let gone = false, stop: (() => void) | undefined, mine: TeamApps | null = null;
    const wait = setTimeout(() => {
      void Promise.all([host.teamApps?.() ?? null, host.teamSeen?.get().catch(() => null)]).then(([opened, kept]) => {
        if (gone) { opened?.close(); return; }
        const told = opened && tellingTeam(opened, tell, (k) => { if (soon.current?.key === k) soon.current = undefined; host.shared?.gone?.(k); });
        mine = opened;
        // What was read while this was on its way stays read.
        setSeen((now) => ({ ...readSeen(kept), ...now }));
        if (opened) stop = opened.onChange(() => redraw((n) => n + 1));
        else view(null);
        setTeam(told);
      }, () => { if (!gone) view(null); /* no team to show: Builder is as it is for one person */ });
    }, 0);
    return () => { gone = true; clearTimeout(wait); stop?.(); mine?.close(); };
  }, [host, place]);

  const key = team && open ? team.keyOf(open) : undefined;
  const card = team && key ? team.list().find((a) => a.key === key) : undefined;
  const comments = team && card ? team.comments(card.key) : [], answers = team && card ? team.answers(card.key) : [], picks = team && card ? team.picks(card.key) : [];
  const suggested = team && card ? team.suggested(card.key) : [];
  const hand = team && card ? team.hand(card.key) : undefined, before = team && key ? team.handedFrom(key) : undefined;
  const usedNow = card?.used && card.used.at > (seen[card.key] ?? 0) ? (team?.list().find((a) => a.key === card.of?.app)?.by ?? "The maker") : undefined;
  const news = card && teamNews(comments, answers, seen[card.key], suggested, usedNow, picks, hand);

  // Only an app that the team has is named to them.
  const item = viewing ? team?.list().find((a) => a.key === viewing) : card;
  const itemKey = item?.key, title = item?.name;
  useEffect(() => {
    host.shared?.show(itemKey && title ? { key: itemKey, title } : null);
    onShow.current = title ? itemKey : undefined;
    const late = soon.current;
    if (!late || late.key !== itemKey) return;
    soon.current = undefined;
    if (Date.now() - late.at < SOON_MS) host.shared?.did?.(late.words);
  }, [host, itemKey, title]);
  const [canTell, setCanTell] = useState(false);
  useEffect(() => host.shared?.onInfo?.((i) => setCanTell(i.available)), [host]);
  // A key is a teammate's word: the view looks it up in the list, and says so when the app is not there.
  useEffect(() => host.shared?.onOpen((k) => { if (TEAM_KEY.test(k)) view(k); }), [host]);
  // One's own app is opened to be worked on, not to be looked at, wherever it was pressed.
  const mine = Boolean(viewing && viewing !== looking && item?.mine);
  useEffect(() => {
    if (!mine || !team || !viewing) return;
    let gone = false;
    void onOwn((id) => team.keyOf(id) === viewing).then((here) => { if (here && !gone) view(null); }, () => { /* it is shown as the team has it */ });
    return () => { gone = true; };
  }, [mine, team, viewing]);

  const fresh = useCallback((k: string) => (team ? newComments(team.comments(k), seen[k]) : 0), [team, seen]);
  const since = useCallback((k: string): Since => {
    const app = team?.list().find((a) => a.key === k);
    return team && app ? sinceSeen(app, team.comments(k), seen[k]) : { replies: 0, version: false };
  }, [team, seen]);
  const read = useCallback((k: string) => {
    const app = team?.list().find((a) => a.key === k);
    // What the person wrote themselves is no news to them, and has this computer's time until it is sent: with a clock that is ahead,
    // what a teammate says after it would count as read.
    const taken = team?.hand(k)?.next, others = [...(app ? [app] : []), ...(taken ? [taken] : []), ...(team ? [...team.comments(k), ...team.answers(k), ...team.picks(k), ...team.suggested(k)] : [])].filter((c) => !c.mine);
    const last = Math.max(app?.used?.at ?? 0, ...others.map((c) => c.at));
    if (!last || last <= (seen[k] ?? 0)) return;
    const next = { ...seen, [k]: last };
    setSeen(next);
    void host.teamSeen?.set(next).catch(() => { /* shown as new once more the next time */ });
  }, [host, team, seen]);
  return { team, ...(card ? { card } : {}), comments, answers, picks, suggested, ...(hand ? { hand } : {}), ...(team && before ? { carries: { by: before.by, note: team.hand(before.key)?.note ?? "" } } : {}), ...(news ? { news } : {}), fresh, since, unopened: (a) => a.at > (seen[a.key] ?? 0), read, ...(canTell && card && host.shared?.handOver ? { tell: () => host.shared?.handOver?.() } : {}) };
}
