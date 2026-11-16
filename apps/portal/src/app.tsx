import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Empty, Icon, MenuItem, Popover, SubNav, Tile } from "@mini/kit";
import type { Context } from "@mini/sdk";
import { mini } from "./host";
import { ConfirmHost, ErrorState, LoadingRows, ToastHost, useWidth } from "./kitx";
import { SessionProvider, useBoot, type Nav, type Session } from "./session";
import { ROLE_LABEL, canOpenSection, isSectionId, sectionsFor, type SectionId } from "./perms";
import { bare, isLocalContext } from "./util";
import { Home } from "./sections/Home";
import { Projects } from "./sections/Projects";
import { Shared } from "./sections/Shared";
import { People } from "./sections/People";
import { Workspaces } from "./sections/Workspaces";
import { MyRequests } from "./sections/MyRequests";
import { Overview } from "./sections/Overview";
import { Members } from "./sections/Members";
import { Offboarding } from "./sections/Offboarding";
import { Groups } from "./sections/Groups";
import { Policies } from "./sections/Policies";
import { AppSettings } from "./sections/AppSettings";
import { Catalog } from "./sections/Catalog";
import { Approvals } from "./sections/Approvals";
import { Devices } from "./sections/Devices";
import { Audit } from "./sections/Audit";
import { Organisation } from "./sections/Organisation";
import { Gateway } from "./sections/Gateway";
import { TeamBots } from "./sections/TeamBots";
import { Server } from "./sections/Server";
import { IslandView } from "./Island";

export function App({ viewId, initialSection }: { viewId: string; initialSection?: string }) {
  const [ctx, setCtx] = useState<Context>(mini.context);
  useEffect(() => mini.on("context", (c) => setCtx(c)), []);
  if (viewId === "island") return <IslandView ctx={ctx} />;
  return (
    <>
      {isLocalContext(ctx) || !ctx.account ? <NoOrganisation /> : <Connected key={ctx.account} account={ctx.account} orgHint={ctx.org} workspaceHint={ctx.workspace} initialSection={initialSection} />}
      <ConfirmHost />
      <ToastHost />
    </>
  );
}

// ---------------------------------------------------------------- no organisation

function NoOrganisation() {
  const [tried, setTried] = useState(false);
  const open = () => { setTried(true); try { mini.ui.openView({ app: "core", view: "settings", params: { section: "accounts" } }); } catch { /* shown below */ } };
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ maxWidth: 460, display: "flex", flexDirection: "column", gap: 16 }}>
        <Tile icon="org" size={44} radius={12} />
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650 }}>You are not in an organisation yet</h1>
          <p class="muted" style={{ fontSize: 13.5, margin: "8px 0 0" }}>
            An organisation is a team on a Mini portal. It gives you shared workspaces and projects, the apps your team needs, and policies set by your admins. Your personal workspaces stay on this computer and are never shared.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button kind="primary" size="lg" onClick={open}>Join an organisation</Button>
          <Button size="lg" onClick={open}>Set up a portal</Button>
        </div>
        <div style={{ fontSize: 12.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 6 }}>
          <div><b style={{ color: "var(--ink)" }}>Join:</b> open the invitation link you were sent, or enter the portal address, in Settings › Accounts › Add account.</div>
          <div><b style={{ color: "var(--ink)" }}>Set up a portal:</b> run <span class="mono">mini portal --data ./portal --listen 127.0.0.1:7420</span> on a server, then add its address under Settings › Accounts.</div>
          {tried && <div style={{ color: "var(--ink)" }}>If Settings did not open, choose the account menu in the sidebar, then Settings, then Accounts.</div>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- connected

function Connected({ account, orgHint, workspaceHint, initialSection }: { account: string; orgHint?: string; workspaceHint?: string; initialSection?: string }) {
  const first: Nav = { section: isSectionId(initialSection) ? initialSection : "home", params: workspaceHint ? { workspace: bare(workspaceHint) } : {} };
  const { boot, reload } = useBoot(account, orgHint, first, () => {});

  // `portal.open.v1` and openView params steer the nav.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => mini.handle("portal.open.v1", (input: { section?: string }) => {
    if (!isSectionId(input?.section)) return { ok: false };
    setPending(input.section);
    return { ok: true };
  }), []);

  if (boot.state === "loading") return <div style={{ padding: 26 }}><LoadingRows rows={5} /></div>;
  if (boot.state === "error") return <div style={{ padding: 26 }}><ErrorState error={boot.message} onRetry={reload} /></div>;
  if (boot.state === "empty") {
    return (
      <div style={{ height: "100%", display: "grid", placeItems: "center" }}>
        <Empty icon="org" title="No organisation on this portal" sub="You are signed in, but you have not been added to an organisation here. Ask an admin for an invitation." />
      </div>
    );
  }
  return <SessionProvider key={boot.session.org.id} session={boot.session}><Shell session={boot.session} pendingSection={pending} clearPending={() => setPending(null)} /></SessionProvider>;
}

function Shell({ session: s, pendingSection, clearPending }: { session: Session; pendingSection: string | null; clearPending: () => void }) {
  const allowed = useMemo(() => sectionsFor(s.role, s.isOperator), [s.role, s.isOperator]);
  useEffect(() => { if (pendingSection && isSectionId(pendingSection) && canOpenSection(pendingSection, s.role, s.isOperator)) s.go(pendingSection); if (pendingSection) clearPending(); }, [pendingSection]);

  const section: SectionId = canOpenSection(s.nav.section, s.role, s.isOperator) ? s.nav.section : "home";
  const def = allowed.find((x) => x.id === section);
  // The shell already shows the Portal's icon and name: the live title is the open section.
  const sectionLabel = def?.label ?? "Home";
  useEffect(() => { try { mini.ui?.setTitle?.(sectionLabel, "Portal"); } catch { /* not ready */ } }, [sectionLabel]);

  const badge = (id: SectionId): string | number | undefined => {
    const n = id === "members" ? s.badges.members : id === "catalog" ? s.badges.catalog : id === "approvals" ? s.badges.approvals : id === "devices" ? s.badges.devices : 0;
    return n > 0 ? n : undefined;
  };
  const items = [
    { group: s.org.name },
    ...allowed.filter((x) => x.group === "org").map((x) => ({ value: x.id, label: x.label, icon: x.icon })),
    ...(allowed.some((x) => x.group === "admin") ? [{ group: "Admin" }, ...allowed.filter((x) => x.group === "admin").map((x) => ({ value: x.id, label: x.label, icon: x.icon, right: badge(x.id) }))] : []),
    ...(allowed.some((x) => x.group === "operator") ? [{ group: "Operator" }, ...allowed.filter((x) => x.group === "operator").map((x) => ({ value: x.id, label: x.label, icon: x.icon }))] : []),
  ];

  // Under 640 px (a narrow pane, a phone, iPad split view) the side nav would take most of the width: a native section
  // picker on top replaces it. Native <select> gives the platform's own picker on touch.
  const [rootRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < NARROW_PX;
  const groups = [
    { label: s.org.name, items: allowed.filter((x) => x.group === "org") },
    { label: "Admin", items: allowed.filter((x) => x.group === "admin") },
    { label: "Operator", items: allowed.filter((x) => x.group === "operator") },
  ].filter((g) => g.items.length);

  return (
    <div ref={rootRef} class="portal-shell" style={{ height: "100%", display: "flex", flexDirection: narrow ? "column" : "row", minWidth: 0 }}>
      {narrow ? (
        <header class="portal-topbar">
          <OrgMark s={s} size={26} />
          <label class="portal-navselect">
            <span class="sr-only" style={SR_ONLY}>Section</span>
            <select class="inp" value={section} onChange={(e) => s.go((e.target as HTMLSelectElement).value as SectionId)} aria-label={`${s.org.name} portal section`}>
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((x) => { const b = badge(x.id); return <option key={x.id} value={x.id}>{b ? `${x.label} (${b})` : x.label}</option>; })}
                </optgroup>
              ))}
            </select>
          </label>
          {s.me.orgs.length > 1 && <OrgHeader s={s} compact />}
        </header>
      ) : (
        <SubNav<SectionId> items={items as any} value={section} onChange={(v) => s.go(v)} header={<OrgHeader s={s} />}
          footer={<div class="muted" style={{ padding: "8px 14px 4px", fontSize: 11.5, display: "flex", alignItems: "center", gap: 6 }}><Icon name="server" size={12} /><span class="ell" style={{ flex: 1, minWidth: 0 }}>{s.portalHost || "Portal"}</span>{s.liveOn && <span title="Changes from your team appear as they happen" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span key={s.liveAt} class="portal-live-dot" aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 3, background: "var(--ok)" }} />Live</span>}</div>} />
      )}
      <main style={{ flex: 1, minWidth: 0, minHeight: 0, position: "relative", overflow: "auto", containerType: "inline-size" }} aria-label={def?.label}>
        <SectionView id={section} />
      </main>
    </div>
  );
}

const NARROW_PX = 640;
const SR_ONLY = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

function SectionView({ id }: { id: SectionId }) {
  switch (id) {
    case "home": return <Home />;
    case "projects": return <Projects />;
    case "shared": return <Shared />;
    case "people": return <People />;
    case "workspaces": return <Workspaces manage={false} />;
    case "teambots": return <TeamBots />;
    case "requests": return <MyRequests />;
    case "overview": return <Overview />;
    case "members": return <Members />;
    case "offboarding": return <Offboarding />;
    case "groups": return <Groups />;
    case "adminws": return <Workspaces manage />;
    case "policies": return <Policies />;
    case "appsettings": return <AppSettings />;
    case "gateway": return <Gateway />;
    case "catalog": return <Catalog />;
    case "approvals": return <Approvals />;
    case "devices": return <Devices />;
    case "audit": return <Audit />;
    case "organisation": return <Organisation />;
    case "server": return <Server />;
  }
}

export function OrgMark({ s, size = 34 }: { s: Session; size?: number }) {
  const logo = s.orgInfo?.logoSvg;
  const color = s.orgInfo?.color || "#1f4fd1";
  if (logo && /^\s*<svg[\s>]/i.test(logo)) {
    return <img alt="" width={size} height={size} src={`data:image/svg+xml;utf8,${encodeURIComponent(logo)}`} style={{ borderRadius: 9, flex: "none", objectFit: "contain", background: "var(--raised)", boxShadow: "var(--pill-shadow)" }} />;
  }
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 9, background: color, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 650, fontSize: Math.round(size * 0.44), flex: "none" }}>{(s.org.name[0] ?? "?").toUpperCase()}</span>;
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
        style={{ display: "flex", alignItems: "center", gap: 10, margin: "10px 8px 2px", padding: "6px 6px", border: 0, borderRadius: 10, background: "transparent", textAlign: "left", cursor: many ? "pointer" : "default" }}>
        <OrgMark s={s} />
        <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>
          <span style={{ display: "block", fontWeight: 650, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.org.name}</span>
          <span class="muted" style={{ display: "block", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}{s.portalHost ? ` · ${s.portalHost}` : ""}</span>
        </span>
        {many && <Icon name="down" size={13} color="var(--muted)" />}
      </button>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label="Organisations">
          {s.me.orgs.map((o) => <MenuItem key={o.id} icon="org" selected={bare(o.id) === bare(s.org.id)} sub={ROLE_LABEL[o.role as keyof typeof ROLE_LABEL] ?? o.role} onClick={() => { setMenu(null); s.switchOrg(o.id); }}>{o.name}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}
