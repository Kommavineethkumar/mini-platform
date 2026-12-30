import type { ComponentType } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, Icon, MenuItem, Popover, SubNav, Tabs, Tile, useSettle } from "@mini/kit";
import type { Context } from "@mini/sdk";
import "./portal.css";
import "./stage.css";
import { mini, plainText, type PortalError } from "./host";
import { answerLaunch, type AnswerLaunch } from "./answerLaunch";
import { messagesParam } from "./messagesParam";
import { thanksParam } from "./thanks";
import { pageParam } from "./orgPages";
import { spotParams } from "./widgets";
import { placeOf } from "./place";
import { reviewOfKey } from "./docTasks";
import { messageOfKey } from "./fromMessage";
import { boardOf, launcherPlace } from "./launcherOpen";
import { projectOfKey } from "./sharedProject";
import { SessionEnded } from "./SessionEnded";
import { LiveUpdated } from "./LiveUpdated";
import { ConfirmHost, CopyButton, ErrorState, LoadingRows, ToastHost, toast, useWidth } from "./kitx";
import { usePremended } from "./premended";
import { PremendedSectionFailed } from "./premendedCard";
import { AdminFold, FindPage, NarrowSectionBar, NarrowSectionList, useDrillFocus } from "./NarrowNav";
import { useFold } from "./fold";
import { useSlashKey } from "./pageSearch";
import { SessionProvider, useBoot, type Nav, type Session } from "./session";
import { ROLE_LABEL, canOpenSection, isSectionId, sectionsFor, type SectionId } from "./perms";
import { ADMIN_FOLD, groupLabel, hasTabs, isAdminItem, navFrom, type NavId, type NavItem } from "./nav";
import { bare, isLocalContext } from "./util";
import { entryParam } from "./kept";
import { Count } from "./moves";
import { WaitingProvider, useWaiting } from "./waiting";
import { AnnouncementsProvider, useAnnouncements } from "./announcementsApi";

/** The `main` view. The topbar island is its own entry (`Island.tsx`), loaded by `main.tsx` instead of this module. */
export function App({ initialSection, initialParams }: { initialSection?: string; initialParams?: unknown }) {
  const [ctx, setCtx] = useState<Context>(mini.context);
  const [acceptedAnswer, setAcceptedAnswer] = useState(() => answerLaunch(initialParams, ctx));
  useEffect(() => mini.on("context", (c) => {
    if (!answerLaunch(initialParams, c)) setAcceptedAnswer(undefined);
    setCtx(c);
  }), [initialParams]);
  const answer = acceptedAnswer && answerLaunch(initialParams, ctx);
  const place = useMemo(() => launcherPlace(initialParams) ?? placeOf(initialParams), [initialParams]);
  return (
    <>
      {isLocalContext(ctx) || !ctx.account ? <NoOrganisation /> : <Connected key={JSON.stringify([ctx.account, answer?.id])} account={ctx.account} orgHint={ctx.org} workspaceHint={ctx.workspace} initialSection={place?.section ?? initialSection} initialEntry={entryParam(initialParams)} initialPage={pageParam(initialParams)} initialSpot={place?.params ?? spotParams(initialParams)} initialMessages={thanksParam(initialParams) ?? messagesParam(initialParams)} answer={answer} />}
      <ConfirmHost />
      <ToastHost />
    </>
  );
}

// ---------------------------------------------------------------- no organisation

const SERVER_COMMAND = "mini portal --data ./portal --listen 127.0.0.1:7420";

export function NoOrganisation() {
  const [tried, setTried] = useState(false);
  const [making, setMaking] = useState(false);
  // With no portal account there is no section to show. Answer at once, so a caller (the agent) learns why instead of
  // waiting out the host's view timeout.
  useEffect(() => mini.handle("portal.open.v1", () => {
    throw Object.assign(new Error("No portal account is connected. Join an organisation in Settings › Accounts first."), { code: "conflict" });
  }), []);
  const open = () => { setTried(true); try { mini.ui.openView({ app: "core", view: "settings", params: { section: "accounts", join: "invite", n: Date.now() } }); } catch { /* shown below */ } };
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--sp-6)" }}>
      <div style={{ maxWidth: 460, display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
        <Tile icon="org" size={44} radius={12} />
        <div>
          <h1 class="t-head" style={{ margin: 0 }}>You are not in an organisation yet</h1>
          <p class="muted" style={{ fontSize: "var(--pt-fs-body)", margin: "var(--sp-2) 0 0" }}>
            An organisation is where a team shares its workspaces, projects, messages and apps. Your personal workspaces stay on this computer and are never shared.
          </p>
        </div>
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button kind="primary" size="lg" onClick={open}>Join with a link</Button>
          <Button size="lg" expanded={making} onClick={() => setMaking(!making)}>Make one for your team</Button>
        </div>
        {tried && <p role="status" style={{ fontSize: "var(--pt-fs-sm)", margin: 0 }}>If Settings did not open, choose the account menu in the sidebar, then Settings › Accounts, and paste your link there.</p>}
        {making && (
          <div role="group" aria-label="Make one for your team" style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
            <div>Run this in a terminal, on a computer that stays on. It prints a link: open it to name your team and invite people.</div>
            <div class="pt-cmd">
              <code class="mono">{SERVER_COMMAND}</code>
              <CopyButton text={SERVER_COMMAND} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- connected

function Connected({ account, orgHint, workspaceHint, initialSection, initialEntry, initialPage, initialSpot, initialMessages, answer }: { account: string; orgHint?: string; workspaceHint?: string; initialSection?: string; initialEntry?: string; initialPage?: string; initialSpot?: Record<string, string>; initialMessages?: Record<string, string>; answer?: AnswerLaunch }) {
  // A row from Notes (`kept.items`, kept.ts) opens Knowledge on one entry: `{ section: "knowledge", entry }`, checked by `entryParam`.
  const first: Nav = { section: isSectionId(initialSection) ? initialSection : "home", params: { ...(workspaceHint ? { workspace: bare(workspaceHint) } : {}), ...(initialEntry ? { entry: initialEntry } : {}), ...(initialPage ? { tab: "snapshots", snapshot: initialPage } : {}), ...initialSpot, ...initialMessages } };
  const { boot, reload } = useBoot(account, orgHint, first, () => {});
  // Fetch the first section's code while `me` loads, when everyone may open it (a gated one waits for the role).
  useEffect(() => { if (canOpenSection(first.section, "member")) void loadSection(first.section); }, []);

  // `portal.open.v1` and openView params steer the nav.
  const [pending, setPending] = useState<string | null>(null);
  const [pendingParams, setPendingParams] = useState<Record<string, string>>({});
  useEffect(() => mini.handle("portal.open.v1", (input: { section?: string }) => {
    if (!isSectionId(input?.section)) return { ok: false };
    setPendingParams({});
    setPending(input.section);
    return { ok: true };
  }), []);
  // A second open of this view with a Knowledge entry (Notes' row while the Portal is already open) goes to that entry.
  useEffect(() => mini.on("command", (cmd: { name?: string; args?: unknown }) => {
    if (cmd?.name !== "view.params") return;
    const args = cmd.args as { params?: unknown } | undefined;
    const page = pageParam(args?.params ?? args);
    if (page) { setPendingParams({ tab: "snapshots", snapshot: page }); setPending("shared"); return; }
    // A row or the foot of the widget while the Portal is already open.
    const at = (args?.params ?? args) as { section?: unknown } | undefined;
    // A row of the launcher's search, a mention in the inbox, or a link to a conversation or a project. `at` opens it again after the person went elsewhere.
    const place = launcherPlace(at) ?? placeOf(at);
    if (place) { setPendingParams({ ...place.params, at: String(Date.now()) }); setPending(place.section); return; }
    if (at?.section === "approvals" || at?.section === "requests") { setPendingParams(spotParams(at) ?? {}); setPending(at.section); return; }
    // What somebody was thanked for, from the shell's inbox.
    const thanks = thanksParam(at);
    if (thanks) { setPendingParams({ ...thanks, at: String(Date.now()) }); setPending("thanks"); return; }
    const messages = messagesParam(args?.params ?? args);
    if (messages) { setPendingParams(messages); setPending("messages"); return; }
    const entry = entryParam(args?.params ?? args);
    if (!entry) return;
    setPendingParams({ entry });
    setPending("knowledge");
  }), []);

  // A project a teammate has open, wrote about or handed over, the message a task was made from, or the note of a document. `at` opens it again after the person closed it.
  useEffect(() => mini.shared?.onOpen((key) => {
    const said = messageOfKey(key);
    if (said) { setPendingParams({ ...said, at: String(Date.now()) }); setPending("messages"); return; }
    const doc = reviewOfKey(key), project = doc?.project ?? projectOfKey(key);
    if (!project) { toast("Portal cannot find that item. It may have been removed.", "error"); return; }
    setPendingParams({ project, ...(doc ? { review: doc.review } : {}), at: String(Date.now()) });
    setPending("projects");
  }), []);

  if (boot.state === "loading") return <div style={{ padding: 26 }}><LoadingRows rows={5} /></div>;
  if (boot.state === "error" && boot.signedOut) return <SessionEnded onRetry={reload} />;
  if (boot.state === "error") return <NotOpened error={boot.error ?? boot.message} onRetry={reload} />;
  if (boot.state === "empty") {
    return (
      <div style={{ height: "100%", display: "grid", placeItems: "center" }}>
        <Empty icon="org" title="No organisation on this portal" sub="You are signed in, but you have not been added to an organisation here. Ask an admin for an invitation." action={<Button onClick={reload}>Check again</Button>} />
      </div>
    );
  }
  return <SessionProvider key={boot.session.org.id} session={boot.session}><WaitingProvider><AnnouncementsProvider><Shell session={boot.session} pendingSection={pending} pendingParams={pendingParams} clearPending={() => setPending(null)} answer={answer} /></AnnouncementsProvider></WaitingProvider></SessionProvider>;
}

export function Shell({ session: s, pendingSection, pendingParams, clearPending, answer }: { session: Session; pendingSection: string | null; pendingParams?: Record<string, string>; clearPending: () => void; answer?: AnswerLaunch }) {
  const allowed = useMemo(() => sectionsFor(s.role, s.isOperator), [s.role, s.isOperator]);
  useSlashKey();
  useEffect(() => { if (pendingSection && isSectionId(pendingSection) && canOpenSection(pendingSection, s.role, s.isOperator)) s.go(pendingSection, pendingParams ?? {}); if (pendingSection) clearPending(); }, [pendingSection]);

  // "Open board" on a project in the launcher: on to Board, once, with the project left open here.
  useEffect(() => {
    const { board, ...rest } = s.nav.params;
    if (s.nav.section !== "projects" || !board) return;
    s.go("projects", rest);
    const at = boardOf(rest.project ?? "", s.org.workspaces);
    // The section is loading here anyway; its module comes with it.
    if (at) loadSection("projects").promise.then(() => import("./sections/Projects")).then((m) => m.openBoard(s, at), () => toast("Board could not be opened. Try again.", "error"));
  }, [s.nav]);

  const [openedAnswer, setOpenedAnswer] = useState(false);
  useEffect(() => {
    if (!answer || openedAnswer) return;
    setOpenedAnswer(true);
    if (answer.org === bare(s.org.id) && canOpenSection("shared", s.role, s.isOperator))
      s.go("shared", { tab: "snapshots", snapshot: answer.id });
  }, [answer?.id, answer?.org, s.org.id, s.role, s.isOperator, openedAnswer]);

  const section: SectionId = canOpenSection(s.nav.section, s.role, s.isOperator) ? s.nav.section : "home";
  const def = allowed.find((x) => x.id === section);
  // The shell already shows the Portal's icon and name: the live title is the open section.
  const sectionLabel = def?.label ?? "Home";
  // Another section opened: its page settles into place (the main area stays, so the nav and its scroll do not move).
  const page = useRef<HTMLElement>(null);
  useSettle(page, section);
  useEffect(() => { try { mini.ui?.setTitle?.(sectionLabel, "Portal"); } catch { /* not ready */ } }, [sectionLabel]);

  const { unread, offers } = useWaiting(), toConfirm = useAnnouncements().waiting;
  // Only what waits for someone: how many people there are is on Members itself, and as a count here it kept Admin open for everyone.
  const badge = (id: SectionId): number => (id === "catalog" ? s.badges.catalog : id === "approvals" ? s.badges.approvals : id === "devices" ? s.badges.devices
    : id === "announcements" ? toConfirm : id === "messages" ? unread : id === "requests" ? offers.waiting.length : 0) || 0;
  // The side nav lists nav items; each owns one or more of the allowed sections (`nav.ts`). The open section picks its item.
  const nav = useMemo(() => navFrom(allowed), [allowed]);
  const item = nav.find((n) => n.sections.some((x) => x.id === section)) ?? nav[0];
  /** What waits under a nav item: the counts of its sections, added up. */
  const itemBadge = (n: NavItem): number | undefined => n.sections.reduce((sum, x) => sum + badge(x.id), 0) || undefined;
  const row = (n: NavItem) => ({ value: n.id, label: n.label, icon: n.icon, right: itemBadge(n) === undefined ? undefined : <Count n={itemBadge(n)} /> });
  const inGroup = (g: NavItem["group"]) => nav.filter((n) => n.group === g);
  const items = [{ group: s.org.name }, ...inGroup("org").map(row)];
  /** Opening a nav item shows its first section; choosing the open item again leaves the open tab as it is. */
  const openItem = (id: NavId) => { const n = nav.find((x) => x.id === id); if (n && n.id !== item?.id) s.go(n.sections[0].id); };
  // Admin and operator items sit behind one Admin row, closed until opened (remembered) or until something there needs
  // the person: a count waits on one of them, or the open page is one of them.
  const inAdmin = !!item && isAdminItem(item);
  // Approvals already counts the devices and catalog requests that Devices and Apps say again, so they are not added twice.
  const elsewhere = nav.filter((n) => isAdminItem(n) && n.id !== "approvals").reduce((sum, n) => sum + (itemBadge(n) ?? 0), 0);
  const adminCount = Math.max(badge("approvals"), elsewhere);
  const [adminOpen, toggleAdmin] = useFold(ADMIN_FOLD, inAdmin || adminCount > 0, s.nav.section);
  const hasAdmin = nav.some(isAdminItem);
  const whereLabel = useCallback((g: NavItem["group"]) => groupLabel(g, s.org.name), [s.org.name]);

  // Under 640 px (a narrow pane, a phone, iPad split view) the side nav would take most of the width. It becomes a
  // drill-down instead (PTL-46): the open section fills the pane under a bar whose Back button shows the section list.
  const [rootRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < NARROW_PX;
  const [picking, setPicking] = useState(false);
  // On the narrow list, Admin is one row that drills into its own list.
  const [drillAdmin, setDrillAdmin] = useState(false);
  // Opening a section by any route (the list, a link inside a section, `portal.open.v1`) leaves the list.
  useEffect(() => setPicking(false), [s.nav.section, JSON.stringify(s.nav.params)]);
  const groups = drillAdmin
    ? [{ label: "Admin", items: inGroup("admin") }, { label: "Operator", items: inGroup("operator") }].filter((g) => g.items.length)
    : [{ label: s.org.name, items: inGroup("org") }];
  useDrillFocus(!narrow ? null : !picking ? "page" : drillAdmin ? "admin" : "list");
  const openFromList = (id: NavId) => { setPicking(false); openItem(id); };
  /** Back from a page shows the list it is on: the Admin list for an admin page. */
  const showList = () => { setDrillAdmin(inAdmin); setPicking(true); };
  const openFound = (id: SectionId) => { setPicking(false); if (id !== section) s.go(id); };
  const find = <FindPage items={nav} groupLabel={whereLabel} onOpen={openFound} />;
  const tabs = item && hasTabs(item) ? item.sections.map((x) => ({ value: x.id, label: badge(x.id) > 0 ? <>{x.label}<span class="num portal-navtabs-count" aria-hidden="true"><Count n={badge(x.id)} /></span><span class="sr-only">, {badge(x.id)} waiting</span></> : x.label })) : undefined;

  return (
    <div ref={rootRef} class="portal-shell" style={{ height: "100%", display: "flex", flexDirection: narrow ? "column" : "row", minWidth: 0 }}>
      {narrow && picking && drillAdmin ? (
        <NarrowSectionBar title="Admin" onBack={() => setDrillAdmin(false)} />
      ) : narrow && picking ? (
        <header class="portal-topbar">
          <OrgMark s={s} size={26} />
          <h1 class="portal-drill-title ell">{s.org.name}</h1>
          {s.me.orgs.length > 1 && <OrgHeader s={s} compact />}
        </header>
      ) : narrow ? (
        <NarrowSectionBar title={item?.label ?? sectionLabel} onBack={showList}>
          {s.me.orgs.length > 1 && <OrgHeader s={s} compact />}
        </NarrowSectionBar>
      ) : (
        <SubNav<NavId> items={items} value={item?.id ?? "home"} onChange={openItem} header={<><OrgHeader s={s} />{find}</>}
          tail={hasAdmin ? (
            <AdminFold open={adminOpen} onToggle={toggleAdmin} admin={inGroup("admin")} operator={inGroup("operator")} current={item?.id}
              badge={itemBadge} total={adminCount} onOpen={openItem} />
          ) : undefined}
          footer={s.offline ? (
            <div class="muted portal-navfoot" title={s.portalHost ? `${s.portalHost} does not answer` : undefined}>
              <span class="portal-navfoot-live"><Icon name="cloudoff" size={12} />Offline</span>
            </div>
          ) : s.liveOn ? (
            <div class="muted portal-navfoot" title={s.portalHost ? `Connected to ${s.portalHost}` : undefined}>
              <span title="Changes from your team appear as they happen" class="portal-navfoot-live"><span key={s.liveAt} class="portal-live-dot" aria-hidden="true" />Up to date</span>
              <LiveUpdated at={s.liveAt} />
            </div>
          ) : undefined} />
      )}
      {narrow && picking && (
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto" }}>
          <NarrowSectionList groups={groups} current={item?.id ?? "home"} badge={(id) => { const n = nav.find((x) => x.id === id); return n && itemBadge(n); }}
            onOpen={openFromList} top={drillAdmin ? undefined : find}
            admin={!drillAdmin && hasAdmin ? { badge: adminCount || undefined, current: inAdmin, onOpen: () => setDrillAdmin(true) } : undefined} />
        </div>
      )}
      <div class="portal-pane" hidden={narrow && picking}>
        {s.offline ? <OfflineLine section={section} /> : s.left && (
          <div class="portal-offline">
            <Banner icon="org" title={s.left.name ? `You are not in ${s.left.name} any more` : "You are not in the organisation this was opened for"} role="status" onDismiss={s.left.seen}>This is {s.org.name}.</Banner>
          </div>
        )}
        {/* A nav item with more than one section: its sections are the page's tabs. */}
        {tabs && item && (
          <div class="portal-navtabs">
            <Tabs<SectionId> label={item.label} value={section} onChange={(v) => s.go(v)} items={tabs} />
          </div>
        )}
        {/* The open section stays mounted behind the list, so Back and reopening it keeps its place. */}
        <main ref={page} hidden={narrow && picking} style={{ flex: 1, minWidth: 0, minHeight: 0, position: "relative", overflow: "auto", scrollPaddingBlock: "var(--sp-2)", containerType: "inline-size" }} aria-label={sectionLabel}>
          <SectionView key={section} id={section} />
        </main>
      </div>
    </div>
  );
}

/** Over the page while the portal gives no answer: what is on show, and what becomes of what is written. */
function OfflineLine({ section }: { section: SectionId }) {
  return (
    <div class="portal-offline">
      <Banner icon="cloudoff" title="You are offline" role="status">{section === "messages"
        ? "You can read the conversations kept on this computer. What you write is sent when the connection is back."
        : "Some of this page may be missing or older. It is read again when the connection is back."}</Banner>
    </div>
  );
}

const NARROW_PX = 640;

// ---------------------------------------------------------------- sections load on demand

/** One loader per section, so each one is its own chunk and nothing but the open section is fetched. The `Record` keeps it exhaustive. */
const SECTION_VIEWS: Record<SectionId, () => Promise<ComponentType>> = {
  home: () => import("./sections/Home").then((m) => m.Home),
  messages: () => import("./sections/Messages").then((m) => m.Messages),
  projects: () => import("./sections/Projects").then((m) => m.Projects),
  announcements: () => import("./sections/Announcements").then((m) => m.Announcements),
  shared: () => import("./sections/Shared").then((m) => m.Shared),
  knowledge: () => import("./sections/Knowledge").then((m) => m.Knowledge),
  releases: () => import("./sections/Releases").then((m) => m.Releases),
  rollouts: () => import("./sections/Rollouts").then((m) => m.Rollouts),
  people: () => import("./sections/People").then((m) => m.People),
  workspaces: () => import("./sections/WorkspacesHome").then((m) => m.WorkspacesHome),
  thanks: () => import("./sections/Thanks").then((m) => m.Thanks),
  teambots: () => import("./sections/TeamBots").then((m) => m.TeamBots),
  controlroom: () => import("./sections/ControlRoom").then((m) => m.ControlRoom),
  requests: () => import("./sections/MyRequests").then((m) => m.MyRequests),
  jointruns: () => import("./sections/JointRuns").then((m) => m.JointRuns),
  overview: () => import("./sections/Overview").then((m) => m.Overview),
  members: () => import("./sections/Members").then((m) => m.Members),
  offboarding: () => import("./sections/Offboarding").then((m) => m.Offboarding),
  groups: () => import("./sections/Groups").then((m) => m.Groups),
  adminws: () => import("./sections/Workspaces").then((m) => () => <m.Workspaces manage />),
  policies: () => import("./sections/Policies").then((m) => m.Policies),
  appsettings: () => import("./sections/AppSettings").then((m) => m.AppSettings),
  compute: () => import("./sections/Compute").then((m) => m.Compute),
  gateway: () => import("./sections/Gateway").then((m) => m.Gateway),
  catalog: () => import("./sections/Catalog").then((m) => m.Catalog),
  approvals: () => import("./sections/Approvals").then((m) => m.Approvals),
  devices: () => import("./sections/Devices").then((m) => m.Devices),
  audit: () => import("./sections/Audit").then((m) => m.Audit),
  organisation: () => import("./sections/Organisation").then((m) => m.Organisation),
  server: () => import("./sections/Server").then((m) => m.Server),
};

interface SectionLoad { promise: Promise<ComponentType>; view?: ComponentType }
const sectionLoads = new Map<SectionId, SectionLoad>();

/** Fetch a section once. A failed fetch is forgotten, so the next call (retry, or opening it again) tries the network again. */
function loadSection(id: SectionId): SectionLoad {
  let load = sectionLoads.get(id);
  if (!load) {
    const made: SectionLoad = { promise: SECTION_VIEWS[id]().then((view) => (made.view = view)) };
    made.promise.catch(() => { if (sectionLoads.get(id) === made) sectionLoads.delete(id); });
    sectionLoads.set(id, (load = made));
  }
  return load;
}

type SectionState = { state: "loading" } | { state: "error" } | { state: "ready"; View: ComponentType };

/**
 * Mount with `key={id}`: a new section starts from its own load state. It sits inside the SessionProvider, so a section
 * reads the session as before. One already fetched renders on the first pass, with no skeleton flash.
 */
function SectionView({ id }: { id: SectionId }) {
  const [attempt, setAttempt] = useState(0);
  const [fails, setFails] = useState(0);
  const mended = usePremended();
  const cached = sectionLoads.get(id)?.view;
  const [section, setSection] = useState<SectionState>(cached ? { state: "ready", View: cached } : { state: "loading" });
  useEffect(() => {
    let live = true;
    loadSection(id).promise.then((View) => { if (live) setSection({ state: "ready", View }); }, () => { if (live) { setSection({ state: "error" }); setFails((n) => n + 1); } });
    return () => { live = false; };
  }, [id, attempt]);
  const retry = () => { setSection({ state: "loading" }); setAttempt((n) => n + 1); };
  if (section.state === "ready") return <section.View />;
  return (
    <div style={{ padding: 26 }}>
      {section.state === "loading" ? <LoadingRows rows={5} />
        : mended ? <PremendedSectionFailed fails={fails} onRetry={retry} />
        : <ErrorState error="This section could not be loaded. Check your connection and try again." onRetry={retry} />}
    </div>
  );
}

export function OrgMark({ s, size = 34 }: { s: Session; size?: number }) {
  const logo = s.orgInfo?.logoSvg;
  const color = s.orgInfo?.color || "#1f4fd1";
  if (logo && /^\s*<svg[\s>]/i.test(logo)) {
    return <img alt="" width={size} height={size} src={`data:image/svg+xml;utf8,${encodeURIComponent(logo)}`} style={{ borderRadius: 9, flex: "none", objectFit: "contain", background: "var(--raised)", boxShadow: "var(--pill-shadow)" }} />;
  }
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 9, background: color, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: "var(--fw-semibold)", fontSize: Math.round(size * 0.44), flex: "none" }}>{(s.org.name[0] ?? "?").toUpperCase()}</span>;
}

/**
 * Nothing of the Portal could be loaded: said in the middle of the empty page, what happened and then what to do. With
 * Pre-mended on, the failure itself (not only its words) gives the three-part card; loading who you are is a read.
 */
function NotOpened({ error, onRetry }: { error: PortalError | string; onRetry: () => void }) {
  if (usePremended()) return <div style={{ padding: 26 }}><ErrorState error={error} onRetry={onRetry} read /></div>;
  const words = plainText(typeof error === "string" ? error : error.message);
  const end = words.indexOf(". ");
  return (
    <div role="alert" style={{ height: "100%", display: "grid", placeItems: "center" }}>
      <Empty icon="cloudoff" title={end < 0 ? words : words.slice(0, end)} sub={end < 0 ? undefined : words.slice(end + 2)}
        action={<Button size="lg" onClick={onRetry}>Try again</Button>} />
    </div>
  );
}

function OrgHeader({ s, compact = false }: { s: Session; compact?: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const many = s.me.orgs.length > 1;
  const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(6, r.right - 220), y: r.bottom + 4 }); };
  const list = menu && (
    <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label="Organisations">
      {s.me.orgs.map((o) => <MenuItem key={o.id} icon="org" selected={bare(o.id) === bare(s.org.id)} sub={ROLE_LABEL[o.role as keyof typeof ROLE_LABEL] ?? o.role} onClick={() => { setMenu(null); s.switchOrg(o.id); }}>{o.name}</MenuItem>)}
    </Popover>
  );
  if (compact) return <><Button size="sm" icon="org" onClick={open}>Switch</Button>{list}</>;
  return (
    <>
      <button type="button" disabled={!many} aria-haspopup={many ? "menu" : undefined} aria-label={many ? `Organisation ${s.org.name}. Switch organisation` : `Organisation ${s.org.name}`}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left + 6, y: r.bottom + 4 }); }}
        style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", margin: "var(--sp-25) var(--sp-2) var(--sp-05)", padding: "var(--sp-15) var(--sp-15)", border: 0, borderRadius: "var(--r-lg)", background: "transparent", textAlign: "left", cursor: many ? "pointer" : "default" }}>
        <OrgMark s={s} />
        <span style={{ flex: 1, minWidth: 0, lineHeight: "var(--lh-tight)" }}>
          <span style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--pt-fs-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.org.name}</span>
          <span class="muted" style={{ display: "block", fontSize: "var(--pt-fs-sm)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}{s.portalHost ? ` · ${s.portalHost}` : ""}</span>
        </span>
        {many && <Icon name="down" size={14} color="var(--muted)" />}
      </button>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label="Organisations">
          {s.me.orgs.map((o) => <MenuItem key={o.id} icon="org" selected={bare(o.id) === bare(s.org.id)} sub={ROLE_LABEL[o.role as keyof typeof ROLE_LABEL] ?? o.role} onClick={() => { setMenu(null); s.switchOrg(o.id); }}>{o.name}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}
