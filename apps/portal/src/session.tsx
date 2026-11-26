// Who is signed in, which organisation is active, and what the nav should badge.
import { createContext, ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as api from "./portal";
import { hostStatus, isSessionEnded, mini, toPortalError } from "./host";
import { seesAdminGroup, isAdminRole, type SectionId } from "./perms";
import { createCoalescer, publishLive, scopesOf, subscribeLive, touches, type HostPortalEvent, type LiveScope } from "./live";
import type { Me, MeOrg, Member, Org } from "./types";
import { bare, hostOf } from "./util";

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
  /** True when the host's live org event stream is subscribed; false means only timers and focus refresh. */
  liveOn: boolean;
  /** When the last live change arrived (unix ms), or 0. */
  liveAt: number;
}

const BADGE_POLL_MS = 60_000;

/** Re-run `fn` when a live org change touches any of `scopes` (coalesced, and held while the view is hidden). */
export function useLive(scopes: readonly LiveScope[], fn: () => unknown) {
  const ref = useRef(fn);
  ref.current = fn;
  const key = scopes.join(",");
  useEffect(() => subscribeLive((got) => { if (touches(got, scopes)) void ref.current(); }), [key]);
}

const Ctx = createContext<Session | null>(null);
export const useSession = (): Session => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
};

export type Boot =
  | { state: "loading" }
  | { state: "error"; message: string; /** The sign-in itself is gone: show how to sign in again, not just a retry. */ signedOut?: boolean }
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

/** The boot state for a failed call: a signed-out screen when the sign-in is gone, a plain error otherwise. */
export function bootErrorFor(e: unknown): Extract<Boot, { state: "error" }> {
  return { state: "error", message: toPortalError(e).message, ...(isSessionEnded(e) ? { signedOut: true } : {}) };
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
  const [liveOn, setLiveOn] = useState(false);
  const [liveAt, setLiveAt] = useState(0);
  const navRef = useRef(nav);
  navRef.current = nav;

  useEffect(() => { setOrgId(bare(orgHint) || undefined); }, [orgHint]);

  // account -> me
  useEffect(() => {
    let live = true;
    api.setAccount(account);
    setBoot({ state: "loading" });
    setMe(null);
    api.me().then((m) => { if (live) setMe(m); }, (e) => { if (live) setBoot(bootErrorFor(e)); });
    hostStatus().then((s) => { const p = s.portals?.find((x) => x.id === account); if (live && p) setPortalUrl(p.url); }, () => {});
    return () => { live = false; };
  }, [account, attempt]);

  const org: MeOrg | undefined = useMemo(() => me?.orgs.find((o) => bare(o.id) === orgId) ?? me?.orgs[0], [me, orgId]);
  const role = String(org?.role ?? "member");

  const reloadOrg = useCallback(async () => { if (org) setOrgInfo(await api.org(bare(org.id)).catch(() => undefined)); }, [org?.id]);
  const reloadPeople = useCallback(async () => { if (org) setPeople(await api.members(bare(org.id)).catch(() => [])); }, [org?.id]);
  /** A background call found the sign-in gone while the app is open: stop showing stale data and say so. */
  const endedCheck = useCallback((e: unknown) => { if (isSessionEnded(e)) setBoot(bootErrorFor(e)); }, []);
  const reloadMe = useCallback(async () => { try { setMe(await api.me()); } catch (e) { endedCheck(e); throw e; } }, [endedCheck]);

  const refreshBadges = useCallback(async () => {
    if (!org || !seesAdminGroup(role)) { setBadges({ approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }); return; }
    const id = bare(org.id);
    const [p, ov] = await Promise.all([pendingCount(id), isAdminRole(role) ? api.overview(id).catch((e) => { endedCheck(e); return null; }) : Promise.resolve(null)]);
    setBadges({ approvals: p.agent, catalog: p.listings, devices: ov?.devicesWaiting ?? 0, members: ov?.members ?? 0, invited: ov?.invited ?? 0 });
    // Island: pending approvals for admins.
    try { const n = p.agent + p.listings; if (n > 0) mini.ui.island("admin", approvalsText(n)); else mini.ui.island("idle", ""); } catch { /* not ready */ }
  }, [org?.id, role, endedCheck]);

  useEffect(() => { setOrgInfo(undefined); setPeople([]); if (org) { void reloadOrg(); void reloadPeople(); } }, [org?.id]);

  // Badges and the island: on live org events (coalesced), every 60 s while visible for what the feed does not carry
  // (agent requests), and on focus. Hidden views keep no timer and hold live events until they are shown again.
  useEffect(() => {
    if (!org) return;
    const orgKey = bare(org.id);
    let visible = document.visibilityState !== "hidden";
    let timer: ReturnType<typeof setInterval> | null = null;
    const startTimer = () => { if (!timer && visible && seesAdminGroup(role)) timer = setInterval(() => void refreshBadges(), BADGE_POLL_MS); };
    const stopTimer = () => { if (timer) clearInterval(timer); timer = null; };
    const co = createCoalescer((scopes) => {
      if (scopes.has("tree")) void reloadMe().catch(() => { /* the tree stays as it was */ });
      if (scopes.has("tree") || scopes.has("policy")) void reloadOrg();
      if (scopes.has("members") || scopes.has("tree")) void reloadPeople();
      if (scopes.has("catalog") || scopes.has("members") || scopes.has("tree") || scopes.has("policy")) void refreshBadges();
      setLiveAt(Date.now());
      publishLive(scopes);
      window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { account, orgId: orgKey, scopes: [...scopes] } }));
    });
    const setVisible = (v: boolean) => {
      const was = visible;
      visible = v;
      co.setVisible(v);
      if (v) { startTimer(); if (!was) void refreshBadges(); } else stopTimer();
    };
    void refreshBadges();
    co.setVisible(visible);
    startTimer();
    const onFocus = () => { setVisible(true); void refreshBadges(); };
    const onVis = () => setVisible(document.visibilityState !== "hidden");
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const offs: (() => void)[] = [];
    try { offs.push(mini.on("visibility", (v) => setVisible(!!v))); } catch { /* not ready */ }
    const onEvent = (e: unknown) => { const sc = scopesOf(e as HostPortalEvent, account, orgKey); if (sc) co.add(sc); };
    let live = false;
    for (const t of ["portal.invalidate", "portal.resync"]) {
      try { offs.push(mini.on(t, (e) => onEvent({ ...(e as object), type: t }))); live = true; } catch { /* no host event stream: the timer still runs */ }
    }
    setLiveOn(live);
    return () => { stopTimer(); co.dispose(); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVis); offs.forEach((f) => f()); };
  }, [org?.id, role, account]);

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
    // A signed-out screen stays until Try again: a late badge refresh must not put the stale app back.
    setBoot((b) => b.state === "error" && b.signedOut ? b : {
      state: "ready",
      session: {
        account, me, org, orgInfo, role, isAdmin: isAdminRole(role), seesAdmin: seesAdminGroup(role), isOperator: !!me.user.isOperator,
        portalHost: hostOf(portalUrl), people, nameOf, badges, nav, go,
        switchOrg: (id) => { setOrgId(bare(id)); go("home"); },
        reloadMe, reloadOrg, reloadPeople, refreshBadges, liveOn, liveAt,
      },
    });
  }, [me, org, orgInfo, role, portalUrl, people, nameOf, badges, nav, go, account, liveOn, liveAt]);

  return { boot, reload: () => setAttempt((n) => n + 1) };
}

export function SessionProvider({ session, children }: { session: Session; children?: ComponentChildren }) {
  return <Ctx.Provider value={session}>{children}</Ctx.Provider>;
}
