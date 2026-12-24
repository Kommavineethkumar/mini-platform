// Adding several people to a workspace or a project in one go: who can be ticked, whose list is taken over from another place, and
// what is added and what is not. The dialog is sections/AddPeople.tsx. No UI in here (addPeople.test.ts).
import type { MemberScopeKind } from "./portal";
import type { MeWorkspace, Member, ScopeMember } from "./types";
import { bare } from "./util";

/** A place whose people can be taken over. */
export interface Source { key: string; kind: MemberScopeKind; id: string; label: string }
/** Who is ticked, with the role each will have here. */
export type Picks = ReadonlyMap<string, string>;

/** The workspaces and projects the person can see, but not the one the people are for. */
export function sourcesOf(workspaces: readonly MeWorkspace[], here: { kind: MemberScopeKind; id: string }): Source[] {
  const inOne = workspaces.length < 2;
  return workspaces.flatMap((w) => [
    { kind: "workspace" as const, id: bare(w.id), label: `${w.name} (workspace)` },
    ...(w.projects ?? []).map((p) => ({ kind: "project" as const, id: bare(p.id), label: inOne ? p.name : `${p.name}, ${w.name}` })),
  ]).filter((s) => s.kind !== here.kind || s.id !== bare(here.id)).map((s) => ({ ...s, key: `${s.kind}:${s.id}` }));
}

/**
 * The role somebody from another place gets here. Between two of a kind it is the one they have there; from a workspace to a project, or
 * back, someone who runs one is a member of the other, and someone who may only look still may only look.
 */
export const roleHere = (role: string, from: MemberScopeKind, to: MemberScopeKind): string => (from === to || role === "viewer" ? role : "member");

/** The ticks after another place was chosen: its people are ticked, those of the place chosen before are not, and ticks made by hand stay. */
export function takeOver(picks: Picks, before: readonly string[], list: readonly ScopeMember[], free: readonly Member[], from: MemberScopeKind, to: MemberScopeKind): { picks: Map<string, string>; from: string[]; here: number } {
  const next = new Map([...picks].filter(([id]) => !before.includes(id))), can = new Set(free.map((p) => p.userId)), took: string[] = [];
  for (const m of list) if (can.has(m.userId) && !next.has(m.userId)) { next.set(m.userId, roleHere(m.role, from, to)); took.push(m.userId); }
  return { picks: next, from: took, here: list.filter((m) => m.userId && !can.has(m.userId)).length };
}

export const nameOf = (p: Pick<Member, "name" | "email">): string => p.name || p.email || "Somebody";
export const peopleWords = (n: number): string => (n === 1 ? "1 person" : `${n} people`);

/** What the line under the choice says once a place's people were read. */
export function tookWords(label: string, ticked: number, here: number): string {
  if (!ticked) return here ? `Everyone in ${label} is here already.` : `Nobody is in ${label}.`;
  return `Ticked ${peopleWords(ticked)} from ${label}.${here ? ` ${here === 1 ? "1 is" : `${here} are`} here already.` : ""}`;
}

/** Those to show: the ones a place brought first, so that they are seen, then everybody by name; `find` looks in the name, title and email. */
export function rowsOf(free: readonly Member[], first: readonly string[], find: string): Member[] {
  const q = find.trim().toLowerCase(), top = new Set(first);
  return free.filter((p) => !q || [p.name, p.title, p.email].some((x) => x?.toLowerCase().includes(q)))
    .sort((a, b) => Number(top.has(b.userId)) - Number(top.has(a.userId)) || nameOf(a).localeCompare(nameOf(b)));
}

export interface AddPorts {
  add: (user: string, role: string) => Promise<ScopeMember[] | null>;
  /** For a portal that cannot add one person: the list as it is now, and the whole list again. */
  read: () => Promise<ScopeMember[]>;
  put: (list: { userId: string; role: string }[]) => Promise<unknown>;
}
/** One after the other, so that somebody who cannot be added does not keep the others out. The first refusal is kept in its own words. */
export async function addAll(picks: Picks, ports: AddPorts, step: () => void = () => {}): Promise<{ added: string[]; left: string[]; why: unknown }> {
  const added: string[] = [], left: string[] = [];
  let why: unknown = null;
  for (const [user, role] of picks) {
    try {
      if ((await ports.add(user, role)) === null) {
        const now = await ports.read(), rest = [...picks].filter(([id]) => !added.includes(id) && !left.includes(id));
        await ports.put([...now.map((m) => ({ userId: m.userId, role: m.role })), ...rest.filter(([id]) => !now.some((m) => m.userId === id)).map(([userId, r]) => ({ userId, role: r }))]);
        return { added: [...added, ...rest.map(([id]) => id)], left, why };
      }
      added.push(user); step();
    } catch (e) { left.push(user); why ??= e; }
  }
  return { added, left, why };
}

/** "Cal and Dee", "Cal, Dee and 2 more". */
export function namesWords(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
