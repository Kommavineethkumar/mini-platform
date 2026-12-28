// One project that two workspaces take part in (docs/PORTAL_API.md § Projects shared between workspaces). The workspace that
// owns it offers it to a person, who takes part with a workspace they look after and chooses who from there may open it.
import { orMissing, portalRequest as req } from "./portal";
import type { Brief, MeWorkspace } from "./types";
import { bare, plural } from "./util";

const enc = encodeURIComponent;

export type ShareLevel = "member" | "viewer";
export interface SharePerson { userId: string; name: string; email: string; role: ShareLevel }
export interface ProjectShare {
  id: string; projectId: string; projectName: string; ownerWorkspaceName: string;
  /** Known once the other side takes part. */ workspaceName: string | null;
  role: ShareLevel; status: "offered" | "active" | "declined"; createdAt: number;
  people: SharePerson[];
  /** The caller looks after the project: they set the level and can stop sharing. */ managesProject: boolean;
  /** The caller looks after the workspace taking part: they choose its people. */ choosesPeople: boolean;
  /** Only for the side that chooses the people. */ workspaceId?: string;
  offeredTo?: string; note?: string;
}
export interface ShareOffer { id: string; projectName: string; ownerWorkspaceName: string; offeredBy: string; role: ShareLevel; note: string; createdAt: number; workspaces: { id: string; name: string }[] }
export interface SharesHere { shares: ProjectShare[]; canOffer: boolean }
export interface MyShares { offers: ShareOffer[]; takingPart: ProjectShare[] }

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const level = (v: unknown): ShareLevel => (v === "member" ? "member" : "viewer");
const who = (v: Partial<Brief> | null | undefined): string => str(v?.name) || str(v?.email) || "Someone";

export function normShare(r: any): ProjectShare {
  return {
    id: str(r?.id), projectId: str(r?.projectId), projectName: str(r?.projectName) || "a project", ownerWorkspaceName: str(r?.ownerWorkspaceName) || "another workspace",
    workspaceName: str(r?.workspaceName) || null, role: level(r?.role), status: r?.status === "active" || r?.status === "declined" ? r.status : "offered", createdAt: Number(r?.createdAt) || 0,
    people: list(r?.people).filter((p) => str(p?.id)).map((p) => ({ userId: str(p.id), name: str(p.name) || str(p.email), email: str(p.email), role: level(p.role) })),
    managesProject: r?.managesProject === true, choosesPeople: r?.choosesPeople === true,
    ...(str(r?.workspaceId) ? { workspaceId: str(r.workspaceId) } : {}), ...(r?.offeredTo ? { offeredTo: who(r.offeredTo) } : {}), ...(str(r?.note) ? { note: str(r.note) } : {}),
  };
}
const shares = (v: unknown) => list(v).filter((r) => str(r?.id)).map(normShare);

/** An older Portal has none of this: nothing is shown there. */
export async function sharesOf(project: string): Promise<SharesHere> {
  const r: any = await orMissing(req("GET", `/projects/${enc(project)}/shares`));
  return { shares: shares(r?.shares), canOffer: r?.canOffer === true };
}
export async function myShares(org: string): Promise<MyShares> {
  const r: any = await orMissing(req("GET", `/orgs/${enc(org)}/project-shares`));
  return {
    offers: list(r?.offers).filter((o) => str(o?.id)).map((o) => ({
      id: str(o.id), projectName: str(o.projectName) || "a project", ownerWorkspaceName: str(o.ownerWorkspaceName) || "another workspace", offeredBy: who(o.offeredBy), role: level(o.role),
      note: str(o.note), createdAt: Number(o.createdAt) || 0, workspaces: list(o.workspaces).filter((w) => str(w?.id)).map((w) => ({ id: str(w.id), name: str(w.name) || "Workspace" })),
    })),
    takingPart: shares(r?.takingPart),
  };
}
/** Who from a workspace may be chosen: its people, without guests. */
export const peopleToChoose = async (workspace: string): Promise<{ userId: string; name: string; email: string }[]> =>
  list((await req<any>("GET", `/workspaces/${enc(bare(workspace))}/project-share-people`))?.people).filter((p) => str(p?.id)).map((p) => ({ userId: str(p.id), name: str(p.name) || str(p.email), email: str(p.email) }));

const one = (id: string) => `/project-shares/${enc(id)}`;
export const offerProject = (project: string, body: { userId: string; role: ShareLevel; note: string }) => req("POST", `/projects/${enc(project)}/shares`, body);
export const takePart = (id: string, workspaceId: string, people: { userId: string; role: ShareLevel }[]) => req("POST", `${one(id)}/accept`, { workspaceId: bare(workspaceId), people });
export const declineOffer = (id: string) => req("POST", `${one(id)}/decline`);
export const setShareLevel = (id: string, role: ShareLevel) => req("PATCH", one(id), { role });
/** Takes back an offer nobody answered, or stops sharing: everybody the other workspace brought in loses the project. */
export const endShare = (id: string) => req("DELETE", one(id));
export const putSharePerson = (id: string, user: string, role: ShareLevel) => req("PUT", `${one(id)}/people/${enc(user)}`, { role });
export const removeSharePerson = (id: string, user: string) => req("DELETE", `${one(id)}/people/${enc(user)}`);

// ---------------------------------------------------------------- words and rules

export const NOTE_MAX = 300;
export const LEVEL_WORDS: Record<ShareLevel, string> = { member: "Can edit", viewer: "Can view" };
export const LEVEL_OPTIONS = (["member", "viewer"] as const).map((value) => ({ value, label: LEVEL_WORDS[value] }));
/** Nobody gets more than the project is shared for. */
export const upTo = (most: ShareLevel) => LEVEL_OPTIONS.filter((o) => most === "member" || o.value === "viewer");

/** "Support, 3 people" or who has not answered yet. */
export const shareTitle = (x: ProjectShare): string => x.status === "active" ? x.workspaceName ?? "Another workspace" : `Offered to ${x.offeredTo ?? "someone"}`;
export const shareLine = (x: ProjectShare): string =>
  x.status === "active" ? `${LEVEL_WORDS[x.role]} · ${plural(x.people.length, "person", "people")}`
    : x.status === "declined" ? "They said no. You can offer it to someone else."
    : `${LEVEL_WORDS[x.role]} · Waiting for an answer`;

/** What a press of Save changes, one request each: who comes in or gets another level, and who goes out. */
export function shareChanges(before: readonly SharePerson[], after: ReadonlyMap<string, ShareLevel>): { put: { userId: string; role: ShareLevel }[]; out: string[] } {
  const was = new Map(before.map((p) => [p.userId, p.role]));
  return { put: [...after].filter(([id, role]) => was.get(id) !== role).map(([userId, role]) => ({ userId, role })), out: before.filter((p) => !after.has(p.userId)).map((p) => p.userId) };
}

/** What takes part with one of this person's workspaces though they cannot open the project themselves, so no card of it shows. */
export const outOfReach = (taking: readonly ProjectShare[], workspaces: readonly MeWorkspace[]): ProjectShare[] => {
  const open = new Set(workspaces.flatMap((w) => w.projects.map((p) => bare(p.id))));
  return taking.filter((x) => !open.has(bare(x.projectId)));
};
