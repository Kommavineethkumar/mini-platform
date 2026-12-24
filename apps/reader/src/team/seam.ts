// Team highlights (Labs, `labsTeamMarks`): the small part every Reader loads. The switch, the team the person is with, and what
// the App and the Study panel are given by the rest (TeamMarks.tsx), which is fetched only with the switch on and in a team.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini, type CollabScope, type MiniCollab } from "@mini/sdk";
import type { Excerpt, MapBranch } from "../study/model";
import type { ScrollerStudy, StudyMark } from "../view/PageScroller";
import type { TeamSpot } from "./ReadingMarks";

export interface TeamApi {
  /** The one row in More: share, or stop. Null when there is nothing this person can do there. */
  row: { label: string; run(): void } | null;
  /** Teammates' highlights, for the pages and the reading view. */
  marks: TeamSpot[];
  /** How many of those, and of replies, the person has not looked at. */
  fresh: number;
  /** One of its questions is up: the Reader's own keys wait. */
  asking: boolean;
  /** What the Study panel shows more of. */
  panel: TeamPanel;
}
export interface TeamPanel {
  /** Under the panel's title: whose highlights show, and whether mine are shared. */
  bar: ComponentChildren;
  /** The person's own cards with their teammates' among them; null while only their own show. */
  map: MapBranch[] | null;
  /** A teammate's card; null when `e` is the person's own. */
  card(e: Excerpt, p: { focused: boolean; onFocus(): void; onStep(by: number): void }): JSX.Element | null;
  /** Under one of the person's own cards: what teammates replied. */
  under(e: Excerpt): ComponentChildren;
  /** What is new, by the `data-news` its card carries, and what to call once some of it has been on screen for a moment. */
  fresh: ReadonlySet<string>;
  looked(ids: readonly string[]): void;
}

const collab = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const scopeNow = (): CollabScope | undefined => { try { return collab()?.scope(); } catch { return undefined; } };
const teamMarksOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsTeamMarks === true;
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

/** The team workspace or project in front, while the switch is on; undefined alone, in a personal workspace, or with it off. */
export function useTeamScope(): CollabScope | undefined {
  const [on, setOn] = useState(() => teamMarksOn(settingsNow()));
  const [scope, setScope] = useState<CollabScope>();
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(teamMarksOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  useEffect(() => {
    if (!on) { setScope(undefined); return; }
    setScope(scopeNow());
    return collab()?.onScope((s) => setScope(s));
  }, [on]);
  if (!on || !scope || scope.kind === "personal" || !scope.capabilities.canRead || !scope.self?.id) return undefined;
  // The scope and the workspace come in two messages: until both name the same one there is nothing to open.
  return scope.workspaceId === mini.context?.workspace ? scope : undefined;
}

/** The page view's marks with the teammates' among them. */
export const withTeam = (mine: ScrollerStudy | null, team: readonly StudyMark[], onPick: (id: string) => void): ScrollerStudy | null =>
  team.length ? { marks: [...(mine?.marks ?? []), ...team], onPick: (id) => (team.some((m) => m.id === id) ? onPick(id) : mine?.onPick(id)) } : mine;
