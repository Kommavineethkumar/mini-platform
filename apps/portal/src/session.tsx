// Who is signed in, which organisation is active, and what the nav should badge.
import { createContext, ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as api from "./portal";
import { hostStatus, mini, toPortalError } from "./host";
import { seesAdminGroup, isAdminRole, type SectionId } from "./perms";
import type { Me, MeOrg, Member, Org } from "./types";
import { bare, hostOf } from "./util";
import { createPortalRefresh } from "./live-refresh";

export interface Badges { approvals: number; catalog: number; devices: number; members: number; invited: number }
export interface Nav { section: SectionId; params: Record<string, string> }

export interface Session {
  account: string;
  me: Me;
  org: MeOrg;
  orgInfo?: Org;
  role: string;
  isAdmin: boolean;
  seesAdmin: boolean;
  isOperator: boolean;
  portalHost: string;
  people: Member[];
  nameOf: (userId?: string | null) => string;
  badges: Badges;
  nav: Nav;
  go: (section: SectionId, params?: Record<string, string>) => void;
  switchOrg: (orgId: string) => void;
  reloadMe: () => Promise<void>;
  reloadOrg: () => Promise<void>;
  reloadPeople: () => Promise<void>;
  refreshBadges: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);
export const useSession = (): Session => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
};

export type Boot =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "empty" } // signed in, no organisation on this portal
  | { state: "ready"; session: Session };

/** Count of things waiting on this person: catalog reviews plus agent requests. */
export async function pendingCount(org: string): Promise<{ listings: number; agent: number }> {
  const [l, a] = await Promise.all([
    api.pendingListings(org).then((x) => x.length, () => 0),
    api.agentRequests(org, "pending").then((x) => x.length, () => 0),
  ]);
  return { listings: l, agent: a };
}

export function approvalsText(n: number): string { return `${n} approval${n === 1 ? "" : "s"}`; }

export function useBoot(account: string, orgHint: string | undefined, initialNav: Nav, onNav: (n: Nav) => void): { boot: Boot; reload: () => void } {
  const [boot, setBoot] = useState<Boot>({ state: "loading" });
  const [orgId, setOrgId] = useState<string | undefined>(bare(orgHint) || undefined);
  const [nav, setNav] = useState<Nav>(initialNav);
  const [me, setMe] = useState<Me | null>(null);
  const [orgInfo, setOrgInfo] = useState<Org | undefined>();
  const [people, setPeople] = useState<Member[]>([]);
  const [portalUrl, setPortalUrl] = useState("");
  const [badges, setBadges] = useState<Badges>({ approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 });
  const [attempt, setAttempt] = useState(0);
  const navRef = useRef(nav);
  navRef.current = nav;

  useEffect(() => { setOrgId(bare(orgHint) || undefined); }, [orgHint]);

  // account -> me
  useEffect(() => {
    let live = true;
    api.setAccount(account);
    setBoot({ state: "loading" });
    setMe(null);
    api.me().then((m) => { if (live) setMe(m); }, (e) => { if (live) setBoot({ state: "error", message: toPortalError(e).message }); });
    hostStatus().then((s) => { const p = s.portals?.find((x) => x.id === account); if (live && p) setPortalUrl(p.url); }, () => {});
    return () => { live = false; };
  }, [account, attempt]);

  const org: MeOrg | undefined = useMemo(() => me?.orgs.find((o) => bare(o.id) === orgId) ?? me?.orgs[0], [me, orgId]);
  const role = String(org?.role ?? "member");

  const reloadOrg = useCallback(async () => { if (org) setOrgInfo(await api.org(bare(org.id)).catch(() => undefined)); }, [org?.id]);
  const reloadPeople = useCallback(async () => { if (org) setPeople(await api.members(bare(org.id)).catch(() => [])); }, [org?.id]);
  const reloadMe = useCallback(async () => { setMe(await api.me()); }, []);

  const refreshBadges = useCallback(async () => {
    if (!org || !seesAdminGroup(role)) { setBadges({ approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }); return; }
    const id = bare(org.id);
    const [p, ov] = await Promise.all([pendingCount(id), isAdminRole(role) ? api.overview(id).catch(() => null) : Promise.resolve(null)]);
    setBadges({ approvals: p.agent, catalog: p.listings, devices: ov?.devicesWaiting ?? 0, members: ov?.members ?? 0, invited: ov?.invited ?? 0 });
    // Island: pending approvals for admins.
    try { const n = p.agent + p.listings; if (n > 0) mini.ui.island("admin", approvalsText(n)); else mini.ui.island("idle", ""); } catch { /* not ready */ }
  }, [org?.id, role]);

  useEffect(() => { setOrgInfo(undefined); setPeople([]); if (org) { void reloadOrg(); void reloadPeople(); } }, [org?.id]);

  // Portal state and the island follow host events, with a slow disconnected fallback.
  useEffect(() => {
    if (!org) return;
    const id = bare(org.id);
    const live = createPortalRefresh((event) => {
      const scopes = event?.type === "portal.invalidate" && Array.isArray(event.scopes) ? event.scopes.map(String) : ["tasks", "snapshots", "members", "catalog", "tree", "policy"];
      window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { account, orgId: id, scopes } }));
      if (scopes.includes("tree")) void reloadMe().catch(() => {});
      if (scopes.includes("tree") || scopes.includes("policy")) void reloadOrg();
      if (scopes.includes("members") || scopes.includes("tree")) void reloadPeople();
      void refreshBadges();
    }, account, id);
    void refreshBadges();
    return live.subscribe(mini);
  }, [org?.id, role, account, reloadMe, reloadOrg, reloadPeople, refreshBadges]);

  const go = useCallback((section: SectionId, params: Record<string, string> = {}) => { const n = { section, params }; setNav(n); onNav(n); }, [onNav]);

  const nameOf = useCallback((id?: string | null) => {
    if (!id) return "System";
    if (me && id === me.user.id) return me.user.name || me.user.email;
    const p = people.find((m) => m.userId === id);
    return p ? p.name || p.email : "Someone";
  }, [people, me]);

  useEffect(() => {
    if (!me) return;
    if (!org) { setBoot({ state: "empty" }); return; }
    setBoot({
      state: "ready",
      session: {
        account, me, org, orgInfo, role, isAdmin: isAdminRole(role), seesAdmin: seesAdminGroup(role), isOperator: !!me.user.isOperator,
        portalHost: hostOf(portalUrl), people, nameOf, badges, nav, go,
        switchOrg: (id) => { setOrgId(bare(id)); go("home"); },
        reloadMe, reloadOrg, reloadPeople, refreshBadges,
      },
    });
  }, [me, org, orgInfo, role, portalUrl, people, nameOf, badges, nav, go, account]);

  return { boot, reload: () => setAttempt((n) => n + 1) };
}

export function SessionProvider({ session, children }: { session: Session; children?: ComponentChildren }) {
  return <Ctx.Provider value={session}>{children}</Ctx.Provider>;
}
