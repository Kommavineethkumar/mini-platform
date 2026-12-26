// The three first steps on Overview: which are done, and whether an organisation is still being set up. Pure, from what the
// page reads already plus the policies.

const DAY = 86_400_000;
/** After this long, or with this many people, it is a team that works and needs no first steps. */
const YOUNG_MS = 30 * DAY, SMALL = 10;

export interface SetupFacts {
  members: number; invited: number; workspaces: number;
  /** Apps in the catalog, whatever their status. */
  listings: number;
  /** The Agent policy is published. `undefined` until it is read, and when it could not be. */
  agentPolicy: boolean | undefined;
  createdAt: number | undefined;
}
export type FirstStep = "invite" | "workspace" | "agents";

/** One person, nobody invited, no app: figures would be a row of zeros. */
export const looksNew = (f: SetupFacts): boolean => f.members <= 1 && f.invited === 0 && f.listings === 0;

/** Started this month and still small, so the steps stay while they are being done. Without a date only an empty one counts. */
export const settingUp = (f: SetupFacts, now: number): boolean =>
  looksNew(f) || (!!f.createdAt && now - f.createdAt < YOUNG_MS && f.members <= SMALL && f.listings === 0);

export function stepsDone(f: SetupFacts): Record<FirstStep, boolean> {
  return { invite: f.members > 1 || f.invited > 0, workspace: f.workspaces > 0, agents: f.agentPolicy === true };
}

/** Whether to show them. Once somebody has joined, not before it is known that a step is left: a list that is all ticked would only flash by. */
export function showsSteps(f: SetupFacts, now: number): boolean {
  if (looksNew(f)) return true;
  return settingUp(f, now) && f.agentPolicy !== undefined && Object.values(stepsDone(f)).some((d) => !d);
}
