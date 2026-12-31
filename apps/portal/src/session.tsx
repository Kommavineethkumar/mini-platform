// Who is signed in, which organisation is active, and what the nav should badge.
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as api from "./portal";
import { hostStatus, isSessionEnded, mini, toPortalError, type PortalError } from "./host";
import { seesAdminGroup, isAdminRole, canOpenSection, type SectionId } from "./perms";
import { forgetAccount, forgetOthers, keepMe, keptMe } from "./keptHere";
import { keepOnlyOf } from "./keptReads";
import { UnderOfflineLine, notReached, useOffline } from "./reach";
import { LIVE_SCOPES, createCoalescer, publishLive, scopesOf, subscribeLive, touches, type HostPortalEvent, type LiveScope } from "./live";
import type { Me, MeOrg, Member, Org } from "./types";
import { FORMER, bare, hostOf } from "./util";
import { readWaiting, waitingTotal } from "./waitingApprovals";
import { signedInAgain, signInEnded } from "./typedKept";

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
  /** This page was open on an organisation the person is not in any more, so it shows this one. `name`: what that was called, when it is known. */
  left?: { name?: string; seen: () => void };
  /** The portal gives no answer now. What is on show may be older, and a page may show what it kept on this computer. */
  offline?: boolean;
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
    // Asked again by the person: from the portal, not the answer from before the sign-in ended or somebody added them.
    if (attempt) api.clearPortalGetCache(account);
    setBoot({ state: "loading" });
    setMe(null);
    api.me().then((m) => { if (live) { signedInAgain(account); setMe(m); keepMe(account, m); keepOnlyOf(account, m); } }, async (e) => {
      // Without a connection it opens as the person it opened as last; every page still asks the portal for what it shows.
      const kept = notReached(e) ? await keptMe(account) : null;
      if (isSessionEnded(e)) void forgetAccount(account);
      if (!live) return;
      if (kept) setMe((m) => m ?? kept); else setBoot(bootErrorFor(e));
    });
    hostStatus().then((s) => {
      const p = s.portals?.find((x) => x.id === account);
      if (live && p) { setPortalLocation({ account, url: p.url }); void forgetOthers(s.portals!.map((x) => x.id)); }
    }, () => {});
    return () => { live = false; };
  }, [account, attempt]);

  const org: MeOrg | undefined = useMemo(() => me?.orgs.find((o) => bare(o.id) === orgId) ?? me?.orgs[0], [me, orgId]);
  // The organisation this page is on (or was opened for) is not theirs any more: the one shown in its place says so, on its own Home. One
  // that was never in the list may only be new, so it is looked for once more first.
  const known = useRef(new Map<string, string>()), looked = useRef<string>(), last = useRef<{ account: string; id: string }>();
  const [left, setLeft] = useState<{ id: string; name?: string }>();
  useEffect(() => {
    if (!me) return;
    for (const o of me.orgs) known.current.set(`${account}/${bare(o.id)}`, o.name);
    const on = orgId ?? (last.current?.account === account ? last.current.id : undefined);
    if (org) last.current = { account, id: bare(org.id) };
    if (!on || !org || bare(org.id) === on) { setLeft((x) => (x && !me.orgs.some((o) => bare(o.id) === x.id) ? x : undefined)); return; }
    const name = known.current.get(`${account}/${on}`);
    if (name === undefined && looked.current !== `${account}/${on}`) {
      looked.current = `${account}/${on}`;
      api.clearPortalGetCache(account);
      void reloadMe().catch(() => { /* the next change reads it */ });
      return;
    }
    if (left?.id === on) return;
    setLeft({ id: on, ...(name ? { name } : {}) });
    go("home");
  }, [me, orgId, org?.id, account]);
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

  // What is known stays while it cannot be read, and an answer about the organisation that was left meanwhile is not shown.
  const openOrg = useRef(org?.id);
  openOrg.current = org?.id;
  const orgSeq = useRef(0);
  const reloadOrg = useCallback(async () => {
    if (!org) return;
    const mine = ++orgSeq.current;
    const info = await api.org(bare(org.id)).catch(() => undefined);
    if (info && mine === orgSeq.current && openOrg.current === org.id) setOrgInfo(info);
  }, [org?.id]);
  const reloadPeople = useCallback(async () => {
    if (!org || !ROSTER_SECTIONS.has(navRef.current.section) || !canOpenSection(navRef.current.section, role, !!me?.user.isOperator)) return;
    const mine = ++rosterSeq.current;
    const rows = await api.members(bare(org.id)).catch(() => undefined);
    // Names on show stay while they cannot be read again.
    if (rows && rosterScope.current === scope && mine === rosterSeq.current) setRoster({ scope, rows });
  }, [scope, org?.id]);
  /** A background call found the sign-in gone while the app is open: stop showing stale data and say so. */
  const endedCheck = useCallback((e: unknown) => { if (isSessionEnded(e)) { signInEnded(account); void forgetAccount(account); setBoot(bootErrorFor(e)); } }, [account]);
  const meSeq = useRef(0);
  const reloadMe = useCallback(async () => {
    const mine = ++meSeq.current;
    try { const m = await api.me(); if (mine === meSeq.current) { setMe(m); keepMe(account, m); } } catch (e) { endedCheck(e); throw e; }
  }, [endedCheck, account]);

  const badgeSeq = useRef(0);
  const refreshBadges = useCallback(async () => {
    const mine = ++badgeSeq.current;
    if (!org || !seesAdminGroup(role)) { setBadges({ approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }); return; }
    const id = bare(org.id);
    // Approvals holds every kind; Devices and Catalog say their own part of it beside their pages.
    const [w, ov] = await Promise.all([readWaiting(id, account, role), isAdminRole(role) ? api.overview(id).catch((e) => { endedCheck(e); return null; }) : Promise.resolve(null)]);
    if (mine !== badgeSeq.current) return;
    setBadges({ approvals: waitingTotal(w), catalog: w.listings.length, devices: w.devices.length, members: ov?.members ?? 0, invited: ov?.invited ?? 0 });
    // Island: pending approvals for admins.
    try { const n = waitingTotal(w); if (n > 0) mini.ui.island("admin", approvalsText(n)); else mini.ui.island("idle", ""); } catch { /* not ready */ }
  }, [org?.id, role, account, endedCheck]);

  useEffect(() => { setOrgInfo(undefined); if (org) void reloadOrg(); }, [org?.id]);
  useEffect(() => { void reloadPeople(); }, [nav.section, reloadPeople]);

  // Badges and the island: on live org events (coalesced), every 60 s while visible for what the feed does not carry
  // (agent requests), and on focus. Hidden views keep no timer and hold live events until they are shown again.
  useEffect(() => {
    if (!org) return;
    const orgKey = bare(org.id);
    let lastRefresh = 0;
    // The timer and coming back ask the portal itself: the answers still held are the ones already on show.
    const recount = () => api.withFreshPortalReads(refreshBadges);
    const triggerRefreshBadges = () => {
      const now = Date.now();
      if (now - lastRefresh < FOCUS_COOLDOWN_MS) return;
      lastRefresh = now;
      void recount();
    };
    const co = createCoalescer((scopes) => {
      // First of all: what was read before the change must not answer the reads below, or the badges stay one change behind.
      api.clearPortalGetCache(account);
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
    const stopPoll = seesAdminGroup(role) ? mini.activeInterval(() => void recount(), BADGE_POLL_MS, { resume: "never" }) : () => {};
    const offActive = mini.onActive((active) => { co.setVisible(active); if (active) triggerRefreshBadges(); });
    const onFocus = () => { if (mini.visible) triggerRefreshBadges(); };
    window.addEventListener("focus", onFocus);
    const offs: (() => void)[] = [];
    const onEvent = (e: unknown) => { const sc = scopesOf(e as HostPortalEvent, account, orgKey); if (sc) co.add(sc); };
    let live = false;
    for (const t of ["portal.invalidate", "portal.resync"]) {
      try { offs.push(mini.on(t, (e) => onEvent({ ...(e as object), type: t }))); live = true; } catch { /* no host event stream: the timer still runs */ }
    }
    // This computer slept, or Mini itself was started again: what changed meanwhile was never told.
    try { offs.push(mini.onResync?.(() => co.add(LIVE_SCOPES)) ?? (() => {})); } catch { /* as above */ }
    setLiveOn(live);
    return () => { stopPoll(); offActive(); co.dispose(); window.removeEventListener("focus", onFocus); offs.forEach((f) => f()); };
  }, [org?.id, role, account]);

  // Without a connection nothing is read again until it is back; then everything is, as after a gap in the feed.
  const offline = useOffline(account), wasOffline = useRef(false);
  useEffect(() => {
    if (wasOffline.current && !offline && me) {
      api.clearPortalGetCache(account);
      void reloadMe().catch(() => { /* the next change reads it again */ });
      void reloadOrg();
      void refreshBadges();
      publishLive(new Set(LIVE_SCOPES));
      // What a page reads for itself was held or failed meanwhile, and the feed says nothing when nothing changed.
      if (org) window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { account, orgId: bare(org.id), scopes: [...LIVE_SCOPES] } }));
    }
    wasOffline.current = offline;
  }, [offline]);

  const go = useCallback((section: SectionId, params: Record<string, string> = {}) => { const n = { section, params }; setNav(n); onNavRef.current(n); }, []);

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
        } else {
          // Not in the organisation any more: say so, rather than a "Someone" that reads as if the name were still to come.
          cache.values.set(id, member ? member.name || member.email : FORMER);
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
        switchOrg: (id) => { setLeft(undefined); setOrgId(bare(id)); go("home"); },
        reloadMe, reloadOrg, reloadPeople, refreshBadges, liveOn, liveAt, offline,
        ...(left ? { left: { ...(left.name ? { name: left.name } : {}), seen: () => { setLeft(undefined); setOrgId(bare(org.id)); } } } : {}),
      },
    });
  }, [left, me, org, orgInfo, role, portalUrl, people, nameOf, badges, nav, go, account, liveOn, liveAt, offline]);

  return { boot, reload: () => setAttempt((n) => n + 1) };
}

export function SessionProvider({ session, children }: { session: Session; children?: ComponentChildren }) {
  return <Ctx.Provider value={session}><UnderOfflineLine.Provider value={!!session.offline}>{children}</UnderOfflineLine.Provider></Ctx.Provider>;
}
