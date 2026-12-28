// Who may do what with the records an app made in Builder shares (docs/design/builder-team-data.md, "Who can do what").
//
// The Portal holds everybody to it (crates/mini-portal/src/service/collab_roles.rs); this is the same rule for the screen, so nobody
// is offered a change that would be refused. It is kept beside the sharing switch: `roles` for everybody, `role-<id>` for one person.
// A Portal from before levels says nothing of them (`made` is missing in its answer), and then the app offers none. Pure.
import { isRecord } from "./protocol";

/** From the least to the most. `none`: they do not see the records. `add`: they change what they added. `manage`: they also say who can do what. */
export const TEAM_LEVELS = ["none", "view", "add", "edit", "manage"] as const;
export type TeamLevel = (typeof TEAM_LEVELS)[number];
export const isLevel = (x: unknown): x is TeamLevel => TEAM_LEVELS.includes(x as TeamLevel);
export const atLeast = (has: TeamLevel, needs: TeamLevel): boolean => TEAM_LEVELS.indexOf(has) >= TEAM_LEVELS.indexOf(needs);

interface Who { id: string; name: string }
export interface TeamRoles {
  /** Everybody who is not named. Never `manage`. */
  all: TeamLevel;
  /** Who looks after the app: they always manage. */
  owner: Who;
  people: Record<string, { can: TeamLevel; name: string }>;
}

export const ROLES = "roles", ROLE = "role-";
const who = (x: unknown): Who | null => (isRecord(x) && typeof x.id === "string" && x.id ? { id: x.id, name: typeof x.name === "string" ? x.name.trim().slice(0, 80) : "" } : null);
const held = (e: unknown): Record<string, unknown> | null => (isRecord(e) && e.tomb !== true && isRecord(e.value) ? e.value : null);

/** What the entries beside the switch say, or null where nobody has said anything. A level that is not known gives a look, as in the Portal. */
export function readRoles(entries: unknown): TeamRoles | null {
  if (!isRecord(entries)) return null;
  const said = held(entries[ROLES]), owner = who(said?.owner);
  if (!said || !owner) return null;
  const people: TeamRoles["people"] = {};
  for (const [k, e] of Object.entries(entries)) {
    const v = k.startsWith(ROLE) ? held(e) : null;
    if (v) people[k.slice(ROLE.length)] = { can: isLevel(v.can) ? v.can : "view", name: typeof v.name === "string" ? v.name.trim().slice(0, 80) : "" };
  }
  return { all: isLevel(said.all) ? (said.all === "manage" ? "edit" : said.all) : "view", owner, people };
}

/** One person's level by what was said here. Who runs the workspace manages all the same, which only the Portal knows of others. */
export const levelOf = (r: TeamRoles | null, id: string): TeamLevel => (!r ? "edit" : r.owner.id === id ? "manage" : (r.people[id]?.can ?? r.all));

/** Whether everybody in the workspace may see the records, by what was said here. */
export const everyoneSees = (r: TeamRoles | null): boolean => !r || (r.all !== "none" && !Object.values(r.people).some((p) => p.can === "none"));

/** Whose a record is, it says itself. One that does not is of whoever wrote it last. */
export const isOwn = (value: Record<string, unknown>, by: string, me: string): boolean => (typeof value.addedById === "string" ? value.addedById : by) === me;
