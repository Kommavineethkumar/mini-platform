// Who can do what with the records an app made in Builder shares (docs/design/builder-team-data.md, "Who can do what"): the rules for
// Mini's own window. Pure. The Portal holds everybody to it (crates/mini-portal/src/service/collab_roles.rs); this says what it holds
// in people's words. appRolesStore.ts reads and writes it, and frame/AppRolesDialog.tsx shows it.
import { TEAM_LEVELS, atLeast, isLevel, readRoles, ROLE, ROLES, type TeamLevel, type TeamRoles } from "@mini/sdk/team-roles";
import { whoSees, type Lists, type namesOf } from "./whoCanSee";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

/** What the Portal says of one app's shared records. */
export interface AppRoles {
  /** How far this person goes. Null: this Portal knows no levels yet. */
  can: TeamLevel | null;
  /** The records are shared now. */
  shared: boolean;
  /** Who looks after the app: they always manage. Null while nobody shared it. */
  keeper: { id: string; name: string } | null;
  roles: TeamRoles | null;
  /** Which change each entry is from, so that nobody's is written over unseen. */
  seqs: Readonly<Record<string, number>>;
  /** This person may write in the workspace at all. */
  writes: boolean;
}

/** The answer to a read of `<key>.sharing`. */
export function readAppRoles(answer: unknown): AppRoles {
  const r = isObj(answer) ? answer : {}, doc = isObj(r.doc) ? r.doc : r, entries = isObj(doc.entries) ? doc.entries : {};
  const made = isObj(r.made) ? r.made : isObj(doc.made) ? doc.made : null, caps = isObj(r.capabilities) ? r.capabilities : isObj(doc.capabilities) ? doc.capabilities : {};
  const live = (k: string) => { const e = entries[k]; return isObj(e) && e.tomb !== true && isObj(e.value) ? e.value : null; };
  const roles = readRoles(entries), sharing = live("sharing"), by = isObj(sharing?.by) ? sharing.by : null;
  const seqs: Record<string, number> = {};
  for (const [k, e] of Object.entries(entries)) if (isObj(e) && e.tomb !== true && typeof e.seq === "number" && (k === ROLES || k.startsWith(ROLE))) seqs[k] = e.seq;
  return {
    can: made ? (isLevel(made.can) ? made.can : "view") : null, shared: sharing?.on === true, roles, seqs, writes: caps.canWrite === true,
    keeper: roles?.owner ?? (typeof by?.id === "string" && by.id && sharing?.on === true ? { id: by.id, name: typeof by.name === "string" ? by.name : "" } : null),
  };
}

/** Whether this person may say who can do what: who manages, or whoever is about to share the records first. */
export const maySay = (a: AppRoles): boolean => a.writes && (a.can === "manage" || (a.can === "edit" && !a.shared && !a.roles));

/** One level in a list: what it is called, and what it comes to. */
export const LEVEL: Record<TeamLevel, { label: string; sub: string }> = {
  manage: { label: "Can manage", sub: "Also says who can do what, and can stop sharing" },
  edit: { label: "Can change everything", sub: "Adds, changes and removes any record" },
  add: { label: "Can add", sub: "Adds records, and changes what they added" },
  view: { label: "Can look", sub: "Sees the records, and changes nothing" },
  none: { label: "Cannot see it", sub: "The shared records are not shown to them" },
};
/** The most first. `manage` is given to one person at a time, never to everybody. */
export const LEVELS_FOR_ALL: readonly TeamLevel[] = [...TEAM_LEVELS].reverse().filter((l) => l !== "manage");
export const LEVELS_FOR_ONE: readonly TeamLevel[] = [...TEAM_LEVELS].reverse();
/** What a guest or a viewer of the workspace can be given: they never change anything there. */
export const LEVELS_TO_LOOK: readonly TeamLevel[] = ["view", "none"];

export interface PersonRow {
  id: string; name: string;
  /** What they are in the workspace. */
  how: string;
  /** What they can do in this app. */
  can: TeamLevel;
  /** Said for this person alone. Missing: they go with everybody. */
  own?: TeamLevel;
  /** Why that cannot be changed here. */
  fixed?: string;
  /** They can only look in the whole workspace. */
  looks: boolean;
}

/** Everybody in the workspace with what they can do: who manages first, then by name. */
export function personRows(lists: Lists, names: ReturnType<typeof namesOf>, me: { id: string; name: string } | null, a: AppRoles): PersonRow[] {
  const all = a.roles?.all ?? "edit", runs = new Map(lists.runs.map((m) => [m.userId, m.role])), ws = new Map((lists.workspace ?? []).map((m) => [m.userId, m.role]));
  // Who says it before the records are shared is about to share them, and looks after the app from then on.
  const keeper = a.keeper ?? (me && maySay(a) ? me : null);
  return whoSees(lists, names, me, a.writes).people.map((p): PersonRow => {
    const looks = p.reach === "look", own = a.roles?.people[p.id]?.can, runsIt = !p.guest && (runs.has(p.id) || ws.get(p.id) === "admin"), keeps = !looks && keeper?.id === p.id;
    const row = { id: p.id, name: p.name, how: p.how, looks };
    if (keeps || runsIt) return { ...row, can: "manage", fixed: keeps ? "Looks after this app" : p.how };
    const said = own ?? all;
    // Nobody shuts themselves out by a slip: somebody else who manages can change what is theirs.
    return { ...row, can: looks && atLeast(said, "view") ? "view" : said, ...(own ? { own } : {}), ...(p.id === me?.id ? { fixed: p.how } : {}) };
  }).sort((x, y) => Number(y.can === "manage") - Number(x.can === "manage") || Number(!!y.fixed) - Number(!!x.fixed) || x.name.localeCompare(y.name));
}

/** What is written to say it. `can` null: they go with everybody again. `a` is what was on screen: a change made since is not written over. */
export function roleOps(a: AppRoles, me: { id: string; name: string }, can: TeamLevel | null, person: { id: string; name: string } | null, now = Date.now()): Obj[] {
  const stamp = { by: me, at: now }, ops: Obj[] = [], at = (k: string) => ({ ifSeq: a.seqs[k] ?? 0 });
  // What is said of one person counts only beside what holds for everybody, so that is written down first.
  if (!person || !a.roles) ops.push({ op: "set", id: ROLES, value: { all: person ? "edit" : (can ?? "edit"), owner: a.keeper ?? me, ...stamp }, ...at(ROLES) });
  if (person) { const k = ROLE + person.id; ops.push(can ? { op: "set", id: k, value: { can, name: person.name.slice(0, 80), ...stamp }, ...at(k) } : { op: "del", id: k, ...at(k) }); }
  return ops;
}

/** What is said of several at once, with what holds for everybody. `can` null: the person goes with everybody. */
export function levelOps(a: AppRoles, me: { id: string; name: string }, all: TeamLevel, people: readonly { id: string; name: string; can: TeamLevel | null }[], now = Date.now()): Obj[] {
  const first: AppRoles = { ...a, roles: a.roles ?? { all, owner: a.keeper ?? me, people: {} } };
  return [...roleOps(a, me, all, null, now), ...people.flatMap((p) => roleOps(first, me, p.can, p, now))];
}

export interface ForProject {
  /** Who of the project cannot see the records, once they are kept to chosen people. Empty while everybody sees them. */
  without: string[];
  /** Everyone of the project who is here, by name. */
  names: string[];
  all: TeamLevel;
  people: { id: string; name: string; can: TeamLevel | null; was: TeamLevel | null }[];
}
/** What it takes to keep the records to the people of the project the app is open in, or to let in who came to it since. Null where
 *  that changes nothing. Nobody of the project gets more than they have; whoever runs the workspace sees the records all the same. */
export function forProject(rows: readonly PersonRow[], inside: ReadonlyMap<string, string>, all: TeamLevel): ForProject | null {
  const here = rows.filter((p) => inside.has(p.id)), kept = all === "none";
  if (here.length < 2 || !rows.some((p) => !inside.has(p.id) && !p.fixed)) return null;
  const people = rows.filter((p) => !p.fixed).flatMap((p): ForProject["people"] => {
    const row = { id: p.id, name: p.name, was: p.own ?? null };
    if (!inside.has(p.id)) return !kept && p.own ? [{ ...row, can: null }] : [];
    // What was said of somebody stays, also that they are left out.
    return p.own ? [] : [{ ...row, can: p.looks ? "view" as const : kept ? "edit" as const : all }];
  });
  if (kept && !people.length) return null;
  return { without: kept ? people.map((p) => p.name) : [], names: here.map((p) => p.name), all: "none", people };
}

/** Who is in the project and not in the workspace, so that these records are not shown to them whatever is chosen: a guest of the
 *  project alone, or somebody of another workspace that shares it. */
export const outOfReach = (rows: readonly PersonRow[], inside: ReadonlyMap<string, string>): string[] =>
  [...inside].filter(([id, name]) => name && !rows.some((p) => p.id === id)).map(([, name]) => name).sort((a, b) => a.localeCompare(b));

/** What the toast says once it holds: "Ben can add records in CRM now". */
export function roleDone(app: string, workspace: string, can: TeamLevel, person: { name: string } | null): string {
  const who = person?.name ?? `Everyone in ${workspace}`;
  return can === "none" ? `${who} cannot see the records in ${app} now`
    : `${who} can ${{ view: "look at the records", add: "add records", edit: "change everything", manage: "manage who can do what" }[can]} in ${app} now`;
}
/** The answer in a sentence, for somebody who only reads it. */
export const mineSays = (can: TeamLevel): string => ({
  none: "The shared records are not shared with you.", view: "You can look at the records, but not change them.",
  add: "You can add records, and change the ones you added.", edit: "You can add, change and remove any record.", manage: "You can change everything, and say who can do what.",
}[can]);
