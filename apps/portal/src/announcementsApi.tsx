// The portal's announcement endpoints (docs/PORTAL_API.md § Announcements), and one reader of what waits for this person: Home
// draws it, the nav counts it, and both always say the same. What a screen may show is decided by the portal, never here.
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { MiniEvent } from "@mini/types";
import { NOWHERE, announcementOf, homeOf, pageOf, readersOf, type Announcement, type AnnouncementsHome, type AnnouncementsPage, type Change, type NewAnnouncement, type Readers } from "./announcements";
import { mini, toPortalError, type PortalError } from "./host";
import { onMissed } from "./missed";
import { isMissingRoute, portalRequest, withFreshPortalReads } from "./portal";
import { useSession } from "./session";
import { bare } from "./util";
import { useReturn } from "./waiting";

const at = (org: string, rest = "") => `/orgs/${encodeURIComponent(bare(org))}/announcements${rest}`;
const one = (org: string, id: string, rest = "") => at(org, `/${encodeURIComponent(id)}${rest}`);
const answer = (raw: unknown): Announcement => {
  const a = announcementOf((raw as { announcement?: unknown } | null)?.announcement);
  if (!a) throw toPortalError({ code: "upstream_error", message: "The portal gave an answer that Mini could not read." });
  return a;
};

export type ListState = "live" | "planned" | "down";
export async function announcementsHome(account: string, org: string): Promise<AnnouncementsHome> { return homeOf(await portalRequest("GET", at(org, "/home"), undefined, account)); }
export async function announcementsList(account: string, org: string, o: { state?: ListState; q?: string; before?: string } = {}): Promise<AnnouncementsPage> {
  const p = new URLSearchParams();
  if (o.state && o.state !== "live") p.set("state", o.state);
  if (o.q?.trim()) p.set("q", o.q.trim());
  if (o.before) p.set("before", o.before);
  const query = p.toString();
  return pageOf(await portalRequest("GET", at(org, query ? `?${query}` : ""), undefined, account));
}
export const announcement = async (account: string, org: string, id: string): Promise<Announcement> => answer(await portalRequest("GET", one(org, id), undefined, account));
export async function audienceOf(account: string, org: string, workspace: string, guests: boolean): Promise<{ people: number; guests: number }> {
  const p = new URLSearchParams();
  if (workspace) p.set("workspace", bare(workspace));
  if (guests) p.set("guests", "1");
  const r = await portalRequest<{ people?: unknown; guests?: unknown }>("GET", at(org, `/audience?${p.toString()}`), undefined, account);
  return { people: Number(r?.people) || 0, guests: Number(r?.guests) || 0 };
}
export const createAnnouncement = async (account: string, org: string, body: NewAnnouncement): Promise<Announcement> => answer(await portalRequest("POST", at(org), body, account));
export const changeAnnouncement = async (account: string, org: string, id: string, body: Change): Promise<Announcement> => answer(await portalRequest("PATCH", one(org, id), body, account));
export const deleteAnnouncement = async (account: string, org: string, id: string): Promise<void> => { await portalRequest("DELETE", one(org, id), undefined, account); };
export const markAnnouncementSeen = async (account: string, org: string, id: string): Promise<Announcement> => answer(await portalRequest("POST", one(org, id, "/seen"), {}, account));
export const confirmAnnouncement = async (account: string, org: string, a: Pick<Announcement, "id" | "revision">): Promise<Announcement> => answer(await portalRequest("POST", one(org, a.id, "/confirm"), { revision: a.revision }, account));
export const announcementDown = async (account: string, org: string, id: string, down: boolean): Promise<Announcement> => answer(await portalRequest("POST", one(org, id, down ? "/take-down" : "/put-back"), {}, account));
export const remindReaders = async (account: string, org: string, id: string): Promise<number> => Number((await portalRequest<{ reminded?: unknown }>("POST", one(org, id, "/remind"), {}, account))?.reminded) || 0;
export const announcementReaders = async (account: string, org: string, id: string): Promise<Readers> => readersOf(await portalRequest("GET", one(org, id, "/readers"), undefined, account));

/** It was changed while somebody had it open: the portal refused, and the newest words are to be read first. */
export const changedMeanwhile = (e: unknown): boolean => (toPortalError(e).detail as { code?: unknown } | undefined)?.code === "announcement_changed";

// ---------------------------------------------------------------- news

type News = "changed" | "confirmed";
const heard = new Set<(what: News) => void>();
/** Something about the announcements changed here: every screen that shows them reads again. */
export function tellAnnouncements(what: News = "changed"): void { for (const f of [...heard]) f(what); }
export function useAnnouncementNews(fn: (what: News) => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => { const f = (w: News) => ref.current(w); heard.add(f); return () => { heard.delete(f); }; }, []);
}

/** `ready`: read at least once. `error`: the last read failed; what was read before stays. An older portal has none, and says nothing. */
export interface HomeNews extends AnnouncementsHome { ready: boolean; error: PortalError | null; reload: () => Promise<void> }
const NONE: HomeNews = { list: [], waiting: 0, mayPost: NOWHERE, ready: false, error: null, reload: async () => {} };
const Ctx = createContext<HomeNews>(NONE);
export const useAnnouncements = (): HomeNews => useContext(Ctx);

const SETTLE_MS = 300;

export function AnnouncementsProvider({ children }: { children?: ComponentChildren }) {
  const s = useSession(), org = bare(s.org.id);
  const [state, set] = useState<Omit<HomeNews, "reload">>(NONE);
  const turn = useRef(0), read = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    read.current = Date.now();
    try {
      const got = await withFreshPortalReads(() => announcementsHome(s.account, org));
      if (mine === turn.current) set({ ...got, ready: true, error: null });
    } catch (e) {
      if (mine !== turn.current) return;
      set((was) => (isMissingRoute(e) ? { ...NONE, ready: true } : { ...was, error: toPortalError(e) }));
    }
  }, [s.account, org]);
  useEffect(() => { void load(); return () => { turn.current++; }; }, [load]);
  // Coming back is said twice, by the window and by the shell. A pin that ended while it was away goes too.
  useReturn(() => { if (Date.now() - read.current > 5000) void load(); });
  useAnnouncementNews(() => void load());
  const offline = useRef(!!s.offline);
  useEffect(() => { if (offline.current && !s.offline) void load(); offline.current = !!s.offline; }, [s.offline]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, what: News = "confirmed";
    const soon = (w: News) => { if (w === "changed") what = w; timer ??= setTimeout(() => { timer = undefined; const say = what; what = "confirmed"; tellAnnouncements(say); }, SETTLE_MS); };
    const ours = (e: MiniEvent) => e?.account === s.account && typeof e.orgId === "string" && bare(e.orgId) === org;
    const offs: (() => void)[] = [];
    try {
      // The event says only that there is something to read again; which one, the portal tells those who may read it.
      offs.push(mini.on("portal.event", (e) => { if (ours(e) && e.action === "announcement.changed") soon("changed"); else if (ours(e) && e.action === "announcement.confirmed") soon("confirmed"); }));
      offs.push(onMissed(s.account, org, () => soon("changed")));
    } catch { /* no host events: coming back still reads */ }
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [s.account, org]);
  const value = useMemo(() => ({ ...state, reload: load }), [state, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
