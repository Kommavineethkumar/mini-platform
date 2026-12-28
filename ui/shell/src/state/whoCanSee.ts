// Who can see a workspace or project and what is shared in it (docs/design/collaboration-framework.md, "Who can see this"): the rules.
// Pure. They say what the Portal's own check does (crates/mini-portal/src/perm.rs, `allowed`) in people's words; the Portal decides,
// and nothing here lets anybody do anything. whoCanSeeStore.ts reads the lists and frame/WhoCanSeeDialog.tsx shows them.
//
// What the check says, in short. Someone sees a project when they are in it, are in its workspace, or run the organisation. They can
// change what is in it unless they are a guest, or have the role "viewer" in the workspace or the project; a viewer who runs the
// organisation, the workspace or that project changes things all the same.
import type { CollabScope } from "@mini/types";
import type { Member } from "./newHere";

/** The lists of the place in front, as far as this person may read them. */
export interface Lists {
  /** Owners and admins of the organisation. They reach everything in it. */
  runs: Member[];
  /** Guests of the organisation, by user id. */
  guests: ReadonlySet<string>;
  /** People who are being taken out of it: they reach nothing any more. */
  leaving: ReadonlySet<string>;
  /** Everyone in the workspace, or null when this person may not read that. */
  workspace: Member[] | null;
  /** Everyone added to the project itself; null for a workspace. */
  project: Member[] | null;
}

export type Reach = "change" | "look";
/** What makes someone look and not change. It says who can lift it. */
export type Why = "guest" | "workspace" | "project";
export interface Seer { id: string; name: string; reach: Reach; guest: boolean; /** Why they see it, in a few words. */ how: string; why?: Why }
export interface Seen { people: Seer[]; /** False when this person may not read everybody: then no count is said to be all. */ whole: boolean }

interface Names { org: string; workspace: string; isProject: boolean }
export const namesOf = (scope: CollabScope): Names => ({ org: scope.label.org ?? "the organisation", workspace: scope.sharedFrom ?? scope.label.workspace, isProject: scope.kind === "project" });

/** Everyone who can see the place, those who can change it first, then by name. */
export function whoSees(lists: Lists, names: Names, me: { id: string; name: string } | null, mayWrite: boolean): Seen {
  const runs = new Map(lists.runs.map((m) => [m.userId, m.role])), ws = new Map((lists.workspace ?? []).map((m) => [m.userId, m.role])), own = new Map((lists.project ?? []).map((m) => [m.userId, m.role]));
  const all = new Map<string, string>();
  for (const m of [...lists.runs, ...(lists.workspace ?? []), ...(lists.project ?? [])]) if (m.name.trim() && !lists.leaving.has(m.userId)) all.set(m.userId, m.name.trim());
  if (me) all.set(me.id, all.get(me.id) ?? me.name);
  const people = [...all].map(([id, name]): Seer => {
    const guest = lists.guests.has(id), run = runs.get(id), w = ws.get(id), p = own.get(id);
    const leads = !!run || w === "admin" || (names.isProject && p === "manager");
    const why: Why | undefined = guest ? "guest" : leads ? undefined : w === "viewer" ? "workspace" : p === "viewer" ? "project" : undefined;
    const how = run ? `${run === "owner" ? "Owner" : "Admin"} of ${names.org}`
      : guest ? `Guest${w && names.isProject ? ` in ${names.workspace}` : ""}`
        : w === "admin" ? `Admin of ${names.workspace}`
          : p === "manager" ? "Manages this project"
            : why === "workspace" ? `Viewer in ${names.workspace}`
              : why === "project" ? "Viewer in this project"
                : w ? (names.isProject ? `Member of ${names.workspace}` : "Member")
                  : p ? "Added to this project" : "";
    // What the Portal told this person about themselves is truer than what is worked out here.
    const mine = id === me?.id;
    return { id, name, guest, how, reach: mine ? (mayWrite ? "change" : "look") : why ? "look" : "change", ...(why ? { why } : {}) };
  });
  const first = (s: Seer) => (s.reach === "change" ? 0 : 1);
  return { people: people.sort((a, b) => first(a) - first(b) || a.name.localeCompare(b.name)), whole: lists.workspace !== null };
}

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
/** The answer in a sentence or two. */
export function summary(seen: Seen): string {
  const all = seen.people.length, looks = seen.people.filter((p) => p.reach === "look").length, guests = seen.people.filter((p) => p.guest).length, change = all - looks;
  if (!seen.whole) return `${n(all, "person", "people")} you can see here, and everyone in the workspace.`;
  const parts = [`${n(all, "person", "people")} can see this.`];
  if (looks && change) parts.push(`${change} can change it, and ${looks} can only look.`);
  else if (all > 1) parts.push(looks ? "All of them can only look." : all === 2 ? "Both can change it." : "All of them can change it.");
  if (guests) parts.push(`${n(guests, "is a guest", "are guests")}.`);
  return parts.join(" ");
}

export function findSeers(people: readonly Seer[], q: string): Seer[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return people.filter((p) => { const t = `${p.name} ${p.how}`.toLowerCase(); return words.every((w) => t.includes(w)); });
}

// ------------------------------------------------------------------ why somebody can look and not change

/** Who can let this person change things here, the nearest first. Never themselves, a guest, or somebody who cannot in fact. */
export function whoCanLift(why: Why, lists: Lists, me: string): Member[] {
  const in_ = (list: Member[] | null, role: string) => (list ?? []).filter((m) => m.role === role);
  const near = why === "guest" ? [] : [...(why === "project" ? in_(lists.project, "manager") : []), ...in_(lists.workspace, "admin")];
  const seen = new Set<string>([me, ...lists.leaving, ...lists.guests]);
  return [...near, ...lists.runs].filter((m) => m.name.trim() && !seen.has(m.userId) && !!seen.add(m.userId));
}

/** Why the person can look at a place and not change it, and whose decision that is. */
export function whyLook(why: Why | undefined, names: Names): string {
  if (why === "guest") return `You are a guest of ${names.org}. Guests can look, but not change anything. An owner or admin of ${names.org} decides who is one.`;
  if (why === "workspace") return `You are a viewer in ${names.workspace}, so you can look, but not change anything. An admin of the workspace can change that.`;
  if (why === "project") return "You are a viewer in this project, so you can look, but not change anything. Whoever manages the project can change that.";
  return "You can look at what is here, but not change it.";
}

export const ASK_MAX = 1000;
/** A first draft of the question, for the person to change. `thing`: what they had in front. */
export const askDraft = (place: string, why: Why | undefined, thing?: string): string =>
  `Hi, I can look at ${place} but not change it${why === "guest" ? ", because I am a guest" : ""}. Could you let me? ${thing ? `I would like to work on “${thing}”.` : ""}`.trim();

// ------------------------------------------------------------------ what whoever manages the place can do about it

/** Whether this person may change who is in the place: whoever runs the organisation, an admin of the workspace, or, for a project, whoever manages it. */
export function manages(lists: Lists, me: string, level: "project" | "workspace"): boolean {
  if (lists.guests.has(me) || lists.leaving.has(me)) return false;
  const is = (list: Member[] | null, role?: string) => (list ?? []).some((m) => m.userId === me && (!role || m.role === role));
  return is(lists.runs) || is(lists.workspace, "admin") || (level === "project" && is(lists.project, "manager"));
}

type Level = "project" | "workspace" | "org";
/** One change on one list. `was` and `role` are the person's role there before and after; null is not on it. */
export interface Step { at: Level; was: string; role: string | null }
/** One change to one person's access. `at` is the widest list it touches: somebody who is a viewer twice is lifted in both. */
export interface Deed { kind: "let" | "look" | "join" | "out"; at: Level; user: string; name: string; steps: Step[] }

const after = (lists: Lists, d: Deed): Lists => d.steps.reduce<Lists>((l, { at, role }) => (at === "org"
  ? { ...l, guests: new Set([...l.guests].filter((id) => id !== d.user)) }
  : { ...l, [at]: (l[at] ?? []).flatMap((m) => (m.userId !== d.user ? [m] : role ? [{ ...m, role }] : [])) }), lists);

/** What this person can do about one other. Each is offered only when it really comes to what it says: taking somebody out of a project
 *  they see through its workspace would change nothing, so it is not offered. Admins and managers are left to the Portal. */
export function deedsFor(lists: Lists, names: Names, me: string, id: string): Deed[] {
  if (id === me || lists.leaving.has(id)) return [];
  const own = names.isProject ? "project" : "workspace", now = whoSees(lists, names, null, false).people.find((p) => p.id === id);
  if (!now) return [];
  const comesTo = (d: Deed) => whoSees(after(lists, d), names, null, false).people.find((p) => p.id === id)?.reach ?? null;
  const at = (level: "project" | "workspace"): string | undefined => (manages(lists, me, level) ? lists[level]?.find((m) => m.userId === id)?.role : undefined);
  const deed = (kind: Deed["kind"], where: Level, was: string, role: string | null): Deed => ({ kind, at: where, user: id, name: now.name, steps: [{ at: where, was, role }] });
  const deeds: Deed[] = [], here = at(own), plain = here === "member" || here === "viewer";
  if (now.guest) {
    const join = deed("join", "org", "guest", "member");
    if (lists.runs.some((m) => m.userId === me) && comesTo(join) === "change") deeds.push(join);
  } else if (now.reach === "look") {
    const steps = (["workspace", "project"] as const).filter((l) => at(l) === "viewer").map((l): Step => ({ at: l, was: "viewer", role: "member" }));
    const lets: Deed | null = steps.length ? { ...deed("let", steps[0].at, "viewer", "member"), steps } : null;
    if (lets && comesTo(lets) === "change") deeds.push(lets);
  } else if (here === "member") {
    const look = deed("look", own, here, "viewer");
    if (comesTo(look) === "look") deeds.push(look);
  }
  if (here && plain) { const out = deed("out", own, here, null); if (comesTo(out) === null) deeds.push(out); }
  return deeds;
}

const whereOf = (d: Deed, names: Names, place: string): string => (d.at === "org" ? names.org : d.at === "workspace" ? names.workspace : place);
/** What the menu calls it. A change to the whole workspace, made from one of its projects, says so. */
export function deedWords(d: Deed, names: Names, place: string): string {
  const wide = names.isProject && d.at === "workspace";
  if (d.kind === "let") return wide ? `Let ${d.name} change things in all of ${names.workspace}` : `Let ${d.name} change things here`;
  if (d.kind === "look") return `Let ${d.name} only look`;
  if (d.kind === "join") return `Make ${d.name} a member of ${names.org}…`;
  return `Take ${d.name} out of ${whereOf(d, names, place)}…`;
}
/** The same change where a question for access is answered: the press, how it is now and what the press covers, and a reply that waits to be sent. */
export function grantWords(d: Deed, scope: CollabScope, place: string): { press: string; now: string; reply: string } {
  const names = namesOf(scope), wide = names.isProject && d.at === "workspace";
  return { press: `Let ${d.name} change things`, now: `${d.name} can only look at ${place} now.${wide ? ` This lets them change things in all of ${names.workspace}.` : ""}`, reply: `You can change things in ${whereOf(d, names, place)} now.` };
}
/** What the toast says once the Portal has done it. */
export function deedDone(d: Deed, names: Names, place: string): string {
  const where = whereOf(d, names, place);
  if (d.kind === "let") return `${d.name} can change things in ${where} now`;
  if (d.kind === "look") return `${d.name} can only look at ${where} now`;
  return d.kind === "join" ? `${d.name} is a member of ${where} now` : `${d.name} is out of ${where}`;
}
/** The two that ask first: what it means, in a sentence or two. */
export function deedMeans(d: Deed, names: Names, place: string): { title: string; body: string; confirm: string } | null {
  if (d.kind === "join") return { title: `Make ${d.name} a member of ${names.org}?`, body: `${d.name} can then change what is shared with them, write messages, and see who else is in ${names.org}.`, confirm: "Make member" };
  if (d.kind !== "out") return null;
  return { title: `Take ${d.name} out of ${whereOf(d, names, place)}?`, body: `${d.name} can no longer open it or anything shared in it. What they made stays here.${d.at === "workspace" ? " A project they were added to by name stays open to them." : ""}`, confirm: "Take out" };
}
