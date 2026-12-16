// Who is signed in, which organisation is active, and what the nav should badge.
import { createContext, ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as api from "./portal";
import { hostStatus, isSessionEnded, mini, toPortalError, type PortalError } from "./host";
import { seesAdminGroup, isAdminRole, canOpenSection, type SectionId } from "./perms";
import { createCoalescer, publishLive, scopesOf, subscribeLive, touches, type HostPortalEvent, type LiveScope } from "./live";
import type { Me, MeOrg, Member, Org } from "./types";
import { currentProjectHome, retireProjectHome, verifyProjectHome, type ProjectHomeResume } from "./projectScope";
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
  portalOrigin?: string;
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

function httpOrigin(address: string): string | undefined {
  try {
    const url = new URL(address);
    if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
  } catch { /* No verified address for this account yet. */ }
  return undefined;
}

const BADGE_POLL_MS = 60_000;
const FOCUS_COOLDOWN_MS = 250;
// These views have full-roster pickers. Load their complete options when
// opened, not as a prerequisite for sign-in, Home, or the paged Members view.
const ROSTER_SECTIONS = new Set<SectionId>(["messages", "projects", "people", "workspaces", "offboarding", "groups", "adminws", "policies", "audit"]);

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
  | { state: "error"; message: string; /** The sign-in itself is gone: show how to sign in again, not just a retry. */ signedOut?: boolean; /** The failure itself, so Pre-mended's card can say what happened and what is safe. */ error?: PortalError }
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
  const error = toPortalError(e);
  return { state: "error", message: error.message, error, ...(isSessionEnded(e) ? { signedOut: true } : {}) };
}

export function approvalsText(n: number): string { return `${n} approval${n === 1 ? "" : "s"}`; }

export function useBoot(account: string, orgHint: string | undefined, initialNav: Nav, onNav: (n: Nav) => void): { boot: Boot; reload: () => void } {
  const [boot, setBoot] = useState<Boot>({ state: "loading" });
  const [orgId, setOrgId] = useState<string | undefined>(bare(orgHint) || undefined);
  const [nav, setNav] = useState<Nav>(initialNav);
  const [me, setMe] = useState<Me | null>(null);
  const [orgInfo, setOrgInfo] = useState<Org | undefined>();
  const [roster, setRoster] = useState<{ scope: object; rows: Member[] }>();
  const [portalLocation, setPortalLocation] = useState<{ account: string; url: string }>();
  const portalUrl = portalLocation?.account === account ? portalLocation.url : "";
  const [badges, setBadges] = useState<Badges>({ approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 });
  const [attempt, setAttempt] = useState(0);
  const returningHome = useRef<{ params: Nav["params"]; resume: ProjectHomeResume }>();
  const [liveOn, setLiveOn] = useState(false);
  const [liveAt, setLiveAt] = useState(0);
  const navRef = useRef(nav);
  navRef.current = nav;
  const onNavRef = useRef(onNav);
  onNavRef.current = onNav;

  useEffect(() => { setOrgId(bare(orgHint) || undefined); }, [orgHint]);

  // account -> me
  useEffect(() => {
    let live = true;
    api.setAccount(account);
    setBoot({ state: "loading" });
    setMe(null);
    const returning = returningHome.current;
    returningHome.current = undefined;
    const resume = returning?.resume;
    const reply = resume ? api.me(account, true) : api.me();
    reply.then((m) => {
      if (!live) return;
      if (returning && resume && (!m?.user || !Array.isArray(m.orgs))) {
        retireProjectHome(returning.params);
        setBoot(bootErrorFor(new Error("Portal did not confirm the current sign-in.")));
        return;
      }
      if (returning && resume && navRef.current.params === returning.params && currentProjectHome(returning.params, account) === resume) {
        if (verifyProjectHome(resume, m)) resume.checked = true;
        else retireProjectHome(returning.params);
      }
      setMe(m);
    }, (e) => { if (live) setBoot(bootErrorFor(e)); });
    const offContext = mini.on("context", () => currentProjectHome(navRef.current.params, account));
    hostStatus().then((s) => { const p = s.portals?.find((x) => x.id === account); if (live && p) setPortalLocation({ account, url: p.url }); }, () => {});
    return () => { live = false; offContext(); };
  }, [account, attempt]);

  const org: MeOrg | undefined = useMemo(() => me?.orgs.find((o) => bare(o.id) === orgId) ?? me?.orgs[0], [me, orgId]);
  const role = String(org?.role ?? "member");
  const key = JSON.stringify([account, org?.id, role]);
  const rosterScope = useRef({ key });
  if (rosterScope.current.key !== key) rosterScope.current = { key };
  const scope = rosterScope.current;
  const rosterSeq = useRef(0);
  const people = useMemo(() => roster?.scope === scope ? roster.rows : [], [roster, scope]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.userId, p])), [people]);
  const makeLabels = () => ({ scope, values: new Map<string, string>(), legacy: undefined as Promise<Member[]> | undefined });
  const labels = useRef(makeLabels());
  if (labels.current.scope !== scope) labels.current = makeLabels();
  const [updatedLabels, setUpdatedLabels] = useState(0);

  const reloadOrg = useCallback(async () => { if (org) setOrgInfo(await api.org(bare(org.id)).catch(() => undefined)); }, [org?.id]);
  const reloadPeople = useCallback(async () => {
    if (!org || !ROSTER_SECTIONS.has(navRef.current.section) || !canOpenSection(navRef.current.section, role, !!me?.user.isOperator)) return;
    const mine = ++rosterSeq.current;
    const rows = await api.members(bare(org.id)).catch(() => []);
    if (rosterScope.current === scope && mine === rosterSeq.current) setRoster({ scope, rows });
  }, [scope, org?.id]);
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

  useEffect(() => { setOrgInfo(undefined); if (org) void reloadOrg(); }, [org?.id]);
  useEffect(() => { void reloadPeople(); }, [nav.section, reloadPeople]);

  // Badges and the island: on live org events (coalesced), every 60 s while visible for what the feed does not carry
  // (agent requests), and on focus. Hidden views keep no timer and hold live events until they are shown again.
  useEffect(() => {
    if (!org) return;
    const orgKey = bare(org.id);
    let lastRefresh = 0;
    const triggerRefreshBadges = () => {
      const now = Date.now();
      if (now - lastRefresh < FOCUS_COOLDOWN_MS) return;
      lastRefresh = now;
      void refreshBadges();
    };
    const co = createCoalescer((scopes) => {
      if (scopes.has("tree")) void reloadMe().catch(() => { /* the tree stays as it was */ });
      if (scopes.has("tree") || scopes.has("policy")) void reloadOrg();
      if (rosterScope.current === scope && (scopes.has("members") || scopes.has("tree"))) {
        labels.current = makeLabels();
        if (!ROSTER_SECTIONS.has(navRef.current.section)) setRoster(undefined);
        setUpdatedLabels((n) => n + 1);
        void reloadPeople();
      }
      if (scopes.has("catalog") || scopes.has("members") || scopes.has("tree") || scopes.has("policy")) {
        lastRefresh = Date.now();
        void refreshBadges();
      }
      setLiveAt(Date.now());
      publishLive(scopes);
      window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { account, orgId: orgKey, scopes: [...scopes] } }));
    });
    triggerRefreshBadges();
    // The poll runs only while the shell shows this frame and the document is visible (agent requests are not in the feed);
    // only admins have badges to poll. Becoming active again reads once at once and holds the live events until then.
    const stopPoll = seesAdminGroup(role) ? mini.activeInterval(() => void refreshBadges(), BADGE_POLL_MS, { resume: "never" }) : () => {};
    const offActive = mini.onActive((active) => { co.setVisible(active); if (active) triggerRefreshBadges(); });
    const onFocus = () => { if (mini.visible) triggerRefreshBadges(); };
    window.addEventListener("focus", onFocus);
    const offs: (() => void)[] = [];
    const onEvent = (e: unknown) => { const sc = scopesOf(e as HostPortalEvent, account, orgKey); if (sc) co.add(sc); };
    let live = false;
    for (const t of ["portal.invalidate", "portal.resync"]) {
      try { offs.push(mini.on(t, (e) => onEvent({ ...(e as object), type: t }))); live = true; } catch { /* no host event stream: the timer still runs */ }
    }
    setLiveOn(live);
    return () => { stopPoll(); offActive(); co.dispose(); window.removeEventListener("focus", onFocus); offs.forEach((f) => f()); };
  }, [org?.id, role, account]);

  const go = useCallback((section: SectionId, params: Record<string, string> = {}) => {
    retireProjectHome(navRef.current.params);
    const n = { section, params };
    setNav(n);
    onNavRef.current(n);
  }, []);

  const nameOf = useCallback((id?: string | null) => {
    if (!id) return "System";
    if (me && id === me.user.id) return me.user.name || me.user.email;
    const p = peopleById.get(id);
    if (p) return p.name || p.email;
    const cache = labels.current;
    if (cache.scope !== scope || !org || ROSTER_SECTIONS.has(navRef.current.section)) return "Someone";
    const name = cache.values.get(id);
    if (name !== undefined) return name;
    cache.values.set(id, "Someone");
    // Some older endpoints return IDs without names. Resolve those individually
    // without obtaining the entire roster just to render a label.
    queueMicrotask(() => {
      if (labels.current !== cache || rosterScope.current !== scope) return;
      void Promise.resolve().then(() => api.memberById(bare(org.id), id)).then(async (member) => {
        if (labels.current !== cache || rosterScope.current !== scope) return;
        if (member === undefined) {
          // Old Portal: fetch only after the first label that needs this route.
          cache.legacy ??= api.members(bare(org.id));
          const rows = await cache.legacy;
          if (labels.current === cache && rosterScope.current === scope) setRoster({ scope, rows });
        } else if (member) {
          cache.values.set(id, member.name || member.email);
          setUpdatedLabels((n) => n + 1);
        }
      }).catch(() => { /* keep the neutral label until the next directory invalidation */ });
    });
    return "Someone";
  }, [peopleById, me, scope, org, updatedLabels]);

  useEffect(() => {
    if (!me) return;
    if (!org) { setBoot({ state: "empty" }); return; }
    // A signed-out screen stays until Try again: a late badge refresh must not put the stale app back.
    setBoot((b) => b.state === "error" && b.signedOut ? b : {
      state: "ready",
      session: {
        account, me, org, orgInfo, role, isAdmin: isAdminRole(role), seesAdmin: seesAdminGroup(role), isOperator: !!me.user.isOperator,
        portalHost: hostOf(portalUrl), portalOrigin: httpOrigin(portalUrl), people, nameOf, badges, nav, go,
        switchOrg: (id) => { setOrgId(bare(id)); go("home"); },
        reloadMe, reloadOrg, reloadPeople, refreshBadges, liveOn, liveAt,
      },
    });
  }, [me, org, orgInfo, role, portalUrl, people, nameOf, badges, nav, go, account, liveOn, liveAt]);

  return { boot, reload: () => {
    const active = navRef.current;
    if (boot.state === "error" && boot.signedOut && active.section === "projects") {
      const resume = currentProjectHome(active.params, account);
      if (resume) returningHome.current = { params: active.params, resume };
    }
    setAttempt((n) => n + 1);
  } };
}

export function SessionProvider({ session, children }: { session: Session; children?: ComponentChildren }) {
  return <Ctx.Provider value={session}>{children}</Ctx.Provider>;
}
