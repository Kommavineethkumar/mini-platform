// Who looks after a shared app, and retiring one (docs/design/builder-share.md, "Who looks after an app"): what the Portal says and
// the calls that change it. The Portal decides who may; this only asks. No DOM here (KeepApp.tsx and KeepRow.tsx draw it).
import { useEffect, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { api, HostError } from "../../api/client";
import { catalogVersion } from "../../state";
import { keepChanged } from "../../state/keepApp";
import type { RichEntry } from "./logic";

export interface Person { id: string; name: string }
export interface Keeping {
  packageId: string; name: string;
  owner: Person & { /** Still in the organisation. */ here: boolean };
  isOwner: boolean;
  can: { handOver: boolean; take: boolean; answer: boolean; retire: boolean; bringBack: boolean };
  /** Why it cannot change hands now, in the Portal's words. */
  blocked?: string;
  retired?: { at: number; by: Person; reason: string; instead?: { packageId: string; name: string } };
  offer?: { to: Person; by: Person; note: string; mine: boolean };
  /** Who could look after it. Only when asked for, and only to whoever may hand it over. */
  people?: (Person & { email: string })[];
  /** The newest version people can get. Only with `people`. */
  newest?: string;
}
/** The app in one organisation of one account. */
export interface KeepPlace { account: string; org: string; packageId: string }
export type KeepStep = "offer" | "take_back" | "accept" | "decline" | "take" | "retire" | "bring_back";

type Row = Record<string, unknown>;
const row = (v: unknown): Row | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : undefined);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const person = (v: unknown): Person => ({ id: text(row(v)?.id), name: text(row(v)?.name) || "Someone" });

/** Reads `GET /packages/{id}/keeping`. Undefined for anything that does not say who looks after the app. */
export function readKeeping(raw: unknown): Keeping | undefined {
  const r = row(raw), owner = row(r?.owner);
  if (!r || !owner || !text(owner.id)) return undefined;
  const can = row(r.can) ?? {}, retired = row(r.retired), instead = row(retired?.instead), offer = row(r.offer);
  return {
    packageId: text(r.packageId), name: text(r.name) || "This app",
    owner: { ...person(owner), here: owner.here === true }, isOwner: r.isOwner === true,
    can: { handOver: can.handOver === true, take: can.take === true, answer: can.answer === true, retire: can.retire === true, bringBack: can.bringBack === true },
    ...(text(r.blocked) ? { blocked: text(r.blocked) } : {}),
    ...(retired ? { retired: { at: Number(retired.at) || 0, by: person(retired.by), reason: text(retired.reason), ...(text(instead?.packageId) ? { instead: { packageId: text(instead?.packageId), name: text(instead?.name) || "another app" } } : {}) } } : {}),
    ...(offer ? { offer: { to: person(offer.to), by: person(offer.by), note: text(offer.note), mine: offer.mine === true } } : {}),
    ...(Array.isArray(r.people) ? { people: r.people.flatMap((p) => (text(row(p)?.id) ? [{ ...person(p), email: text(row(p)?.email) }] : [])).sort((a, b) => a.name.localeCompare(b.name)) } : {}),
  };
}

/** Portals that know who looks after an app. Only a yes is kept: one that is updated says so at the next look. */
const known = new Set<string>();
export async function canKeep(account: string): Promise<boolean> {
  if (known.has(account)) return true;
  const r = await api.portal<{ features?: unknown }>(account, "GET", "health").catch(() => undefined);
  const yes = Array.isArray(r?.features) && r.features.includes("app.keeping");
  if (yes) known.add(account);
  return yes;
}

/** What the Portal says of this app, or undefined where it does not know (an older one, or not for this person to see). */
export async function keepingOf(at: KeepPlace, people = false): Promise<Keeping | undefined> {
  if (!(await canKeep(at.account))) return undefined;
  const path = `packages/${encodeURIComponent(at.packageId)}`;
  try {
    const [keeping, app] = await Promise.all([
      api.portal(at.account, "GET", `${path}/keeping?org=${encodeURIComponent(at.org)}${people ? "&people=1" : ""}`).then(readKeeping),
      // Only for going on with it in Builder, so the window does without when it does not come.
      people ? api.portal<{ latestVersion?: unknown }>(at.account, "GET", path).catch(() => undefined) : undefined,
    ]);
    return keeping && { ...keeping, ...(text(app?.latestVersion) ? { newest: text(app?.latestVersion) } : {}) };
  } catch (e) {
    if (e instanceof HostError && (e.status === 404 || e.code === "not_found")) return undefined;
    throw e;
  }
}
export async function keepStep(at: KeepPlace, step: KeepStep, body: { to?: string; note?: string; instead?: string } = {}): Promise<Keeping | undefined> {
  const r = await api.portal(at.account, "POST", `packages/${encodeURIComponent(at.packageId)}/keeping/${step}`, { org: at.org, ...body });
  keepChanged.value += 1;
  return readKeeping(r);
}

const bare = (id: string) => id.slice(id.lastIndexOf("/") + 1);
/** Where an app in the Library is kept: the account it comes from, and there the organisation of the place it is shared in, else the open one. */
export function keepPlace(tree: ContextsTree | null | undefined, app: { packageId: string; source: string; scopeId?: string | null }): KeepPlace | undefined {
  if (!tree || !(app.source === "file" || app.source.startsWith("portal:"))) return undefined;
  const from = app.source.startsWith("portal:") ? app.source.slice("portal:".length) : tree.active?.account;
  const account = tree.accounts.find((a) => a.id === from);
  if (!account) return undefined;
  const at = app.scopeId ? bare(app.scopeId) : "";
  const org = account.orgs.find((o) => at && (bare(o.id) === at || o.workspaces.some((w) => bare(w.id) === at || w.projects.some((p) => bare(p.id) === at))))
    ?? (account.id === tree.active?.account ? account.orgs.find((o) => bare(o.id) === bare(tree.active?.org ?? "")) : undefined);
  return org ? { account: account.id, org: bare(org.id), packageId: app.packageId } : undefined;
}

/** Read as long as it is on screen: again when the catalogue changes, or something was changed here. Undefined while unknown. */
export function useKeeping(at: KeepPlace | undefined): Keeping | undefined {
  const key = at ? `${at.account} ${at.org} ${at.packageId}` : "";
  const [got, setGot] = useState<{ key: string; keeping?: Keeping }>({ key: "" });
  const news = catalogVersion.value + keepChanged.value;
  useEffect(() => {
    if (!at) return;
    let live = true;
    // Not known is not an error here: the app's page is about more than who looks after it.
    keepingOf(at).then((keeping) => { if (live) setGot({ key, keeping }); }, () => {});
    return () => { live = false; };
  }, [key, news]);
  return got.key === key ? got.keeping : undefined;
}

/** The window has something for this person to do. */
export const mayKeep = (k: Keeping): boolean => k.can.handOver || k.can.take || k.can.answer || k.can.retire || k.can.bringBack || Boolean(k.blocked);
export const keeperWords = (k: Keeping): string => (k.isOwner ? "You" : k.owner.here ? k.owner.name : `${k.owner.name}, who has left`);

/** The apps retired in the open place, as the Library lists them. Empty on a Portal that cannot retire any. */
export async function retiredHere(tree: ContextsTree | null | undefined): Promise<RetiredApp[]> {
  const active = tree?.active, account = active?.account;
  if (!active?.org || !account || !(await canKeep(account))) return [];
  const q = new URLSearchParams({ org: bare(active.org), ...(active.workspace ? { workspace: bare(active.workspace) } : {}), ...(active.project ? { project: bare(active.project) } : {}) });
  const r = await api.portal<{ items?: unknown }>(account, "GET", `retired-apps?${q}`);
  return (Array.isArray(r?.items) ? r.items : []).flatMap((x) => readRetired(x, account) ?? []);
}
export type RetiredApp = RichEntry & { retiredAt: number; retiredBy: string; insteadName?: string };
function readRetired(raw: unknown, account: string): RetiredApp | undefined {
  const r = row(raw), gone = row(r?.retired);
  if (!r || !gone || !text(r.packageId) || !text(r.version)) return undefined;
  return {
    ...(r as unknown as RichEntry), name: text(r.name) || text(r.packageId), description: text(r.description), publisher: text(row(r.publisher)?.name) || text(r.publisher), source: `portal:${account}`, installed: false, updateAvailable: false,
    retiredAt: Number(gone.at) || 0, retiredBy: person(gone.by).name, ...(text(row(gone.instead)?.name) ? { insteadName: text(row(gone.instead)?.name) } : {}),
  };
}

/** Other apps shared in the same organisation, to name as the one to use from now on. */
export async function couldReplace(at: KeepPlace, tree: ContextsTree | null | undefined): Promise<{ id: string; name: string }[]> {
  const active = tree?.active, here = active?.account === at.account && bare(active.org ?? "") === at.org;
  const q = new URLSearchParams({ org: at.org, ...(here && active?.workspace ? { workspace: bare(active.workspace) } : {}), ...(here && active?.project ? { project: bare(active.project) } : {}) });
  const r = await api.portal<{ items?: unknown }>(at.account, "GET", `catalog?${q}`);
  const all = (Array.isArray(r?.items) ? r.items : []).flatMap((x) => {
    const i = row(x);
    return i && text(i.packageId) && i.packageId !== at.packageId && ["org", "workspace", "project"].includes(text(i.scopeKind)) && !i.retired ? [{ id: text(i.packageId), name: text(i.name) || text(i.packageId) }] : [];
  });
  return [...new Map(all.map((a) => [a.id, a])).values()].sort((a, b) => a.name.localeCompare(b.name));
}
