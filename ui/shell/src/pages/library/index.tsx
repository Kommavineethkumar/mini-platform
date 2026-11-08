// Library (L1): catalog of apps, installed apps, updates; install, review, settings, install from file, publish.
import { useMemo, useState } from "preact/hooks";
import type { InstalledApp } from "@mini/types";
import { Button, Card, Empty, ErrorNote, Field, Icon, PageHead, Pill, Segmented, Select, Table, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useApps, useContexts } from "../common/data";
import { useAction, useLoad } from "../common/hooks";
import { scopeLabel } from "../common/scopes";
import { AppIcon, Body, Chips, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { apps as appsSignal, catalogVersion } from "../../state";
import { dedupeCatalog } from "../../state/appList";
import { dedupedApps } from "../../state/appListStore";
import { UpdateButton } from "../../frame/UpdateButton";
import { offerFromEntry } from "../../state/updatesModel";
import { AppDetail } from "./AppDetail";
import { AppSettings } from "./AppSettings";
import { FileDialog } from "./FileDialog";
import { InstallFlow, type InstallTarget } from "./InstallFlow";
import { PublishDialog } from "./PublishDialog";
import { KIND_CHIPS, kindCounts, catalogKey, entryByline, entryStatus, filterCatalog, installedStatus, installSource, kindLabel, noticesOf, scopeFilterOptions, slotsOf, type KindFilter, type LibTab, type RichEntry } from "./logic";

export function LibraryPage(props: PageProps) {
  const tree = useContexts();
  const apps = useApps();
  const catalog = useLoad(() => api.catalog(), [catalogVersion.value, appsSignal.value]);

  const p = props.params ?? {};
  const sub = typeof p.sub === "string" ? p.sub : "";
  const [tab, setTab] = useState<LibTab>(((p.tab as string) || (["apps", "installed", "updates"].includes(sub) ? sub : "apps")) as LibTab);
  const [scope, setScope] = useState("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const [flow, setFlow] = useState<InstallTarget | undefined>();
  const [fileDlg, setFileDlg] = useState(false);
  const [publishDlg, setPublishDlg] = useState(false);
  const toggle = useAction();

  const appId = typeof p.appId === "string" ? p.appId : sub.startsWith("app/") ? sub.slice(4) : undefined;
  const refresh = () => { void catalog.reload(); void apps.reload(); };

  const entries = useMemo(() => dedupeCatalog((catalog.data ?? []) as RichEntry[]), [catalog.data]);
  const updates = entries.filter((e) => e.updateAvailable);
  const counts = useMemo(() => kindCounts(entries), [entries]);
  const shown = useMemo(() => filterCatalog(entries, { tab: tab === "installed" ? "apps" : tab, scope, query, kind, tree: tree.data }) as RichEntry[], [entries, tab, scope, query, kind, tree.data]);
  const entry = entries.find((e) => catalogKey(e) === selected);

  if (appId) {
    return <AppSettings appId={appId} tree={tree.data} onBack={() => props.navigate("library", { tab: "installed" })} toast={props.toast}
      openApp={(id, view) => props.openApp(id, view)} onGone={() => { refresh(); props.navigate("library", { tab: "installed" }); }} />;
  }

  const get = (e: RichEntry) => setFlow({ source: installSource(e), name: e.name, icon: e.icon, category: e.category, appId: e.installed ? e.packageId : undefined });
  const update = (e: RichEntry) => {
    const cur = apps.data?.find((a) => a.id === e.packageId);
    setFlow({ source: installSource(e), name: e.name, icon: e.icon, category: e.category, appId: e.packageId, updating: cur });
  };
  const openSettings = (id: string) => { setSelected(undefined); props.navigate("library", { appId: id }); };

  const installedAll = dedupedApps(tree.data);
  const installedApps = installedAll.filter(({ app: a }) => !query.trim() || [a.manifest.name, a.manifest.description, a.id].some((x) => x?.toLowerCase().includes(query.trim().toLowerCase())));

  const body = () => {
    if (catalog.error && !catalog.data) return <ErrorState error={catalog.error} onRetry={catalog.reload} title="Mini cannot load the library" />;
    if (catalog.loading && !catalog.data) return <Loading rows={5} />;
    if (tab === "installed") {
      if (apps.loading && !apps.data) return <Loading />;
      return (
        <>
          <ErrorNote error={toggle.error} />
          <Table rows={installedApps}
            empty={<Empty icon="grid" title={query ? "No installed apps match" : "No apps installed yet"} sub="Get an app from the Apps tab, or install one from a file." action={<Button onClick={() => setTab("apps")}>Browse apps</Button>} />}
            onRowClick={(e) => openSettings(e.id)}
            columns={[
              { key: "app", title: "App", render: ({ app: a }) => <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={28} /><span><b style={{ fontWeight: 600 }}>{a.manifest.name}</b><span class="muted" style={{ display: "block", fontSize: 11.5 }}>{a.manifest.publisher.name}</span></span></span> },
              { key: "scope", title: "Installed for", render: (e) => <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>{e.installs.map((i) => <span title={e.installs.length > 1 ? (i.active ? "This one runs here" : "Installed, but another install runs here") : undefined}><Pill kind={i.active ? "ok" : "neutral"}>{i.label} · <span class="num">{i.version}</span></Pill></span>)}</span> },
              { key: "slots", title: "Appears as", render: ({ app: a }) => <span class="muted">{slotsOf(a).join(", ") || "Headless"}</span> },
              { key: "status", title: "Status", render: ({ app: a }) => { const s = installedStatus(a); return <Pill kind={s.kind}>{s.text}</Pill>; } },
              { key: "on", title: "Enabled", width: 70, align: "center", render: ({ app: a }) => <span onClick={(e) => e.stopPropagation()}><Toggle label={`Enable ${a.manifest.name}`} on={a.enabled} disabled={a.required || toggle.busy} onChange={async (on) => { const ok = await toggle.run(() => api.enable(a.id, on)); if (ok !== undefined) refresh(); }} /></span> },
            ]} />
          {installedAll.some((e) => e.installs.length > 1) && <p class="muted" style={{ fontSize: 12, margin: 0 }}>Some apps are installed more than once. The most specific install runs here (project, then workspace, then organisation, then personal); the others stay installed and take over when it is removed. Removing one never removes the others.</p>}
        </>
      );
    }
    if (!shown.length) {
      return tab === "updates"
        ? <Empty icon="check" title="Everything is up to date" sub="When an app has a new version, it shows here with any new permissions." />
        : <Empty icon="search" title={query || scope !== "all" || kind !== "all" ? "Nothing matches" : "The catalog is empty"} sub={query || scope !== "all" || kind !== "all" ? "Try another search, scope or kind." : "No apps are available in this context yet."}
            action={(query || scope !== "all" || kind !== "all") ? <Button onClick={() => { setQuery(""); setScope("all"); setKind("all"); }}>Clear filters</Button> : undefined} />;
    }
    return (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))", gap: 12 }}>
        {shown.map((e) => <CatalogCard entry={e} tree={tree.data} installedApp={apps.data?.find((a) => a.id === e.packageId)} onOpen={() => setSelected(catalogKey(e))} onGet={() => get(e)} onUpdate={() => update(e)} selected={catalogKey(e) === selected} />)}
      </div>
    );
  };

  return (
    <Page>
      <Body max={1180}>
        <PageHead icon="grid" title="Library" sub="Apps you can add to Mini"
          right={<div style={{ display: "flex", gap: 8 }}>
            <Button icon="upload" onClick={() => setFileDlg(true)}>Install from file...</Button>
            <Button icon="send" onClick={() => setPublishDlg(true)}>Publish...</Button>
            <Button icon="code" onClick={() => props.navigate("settings", { section: "developer" })}>Developer</Button>
          </div>} />
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Segmented<LibTab> label="Library sections" value={tab} onChange={setTab} items={[
            { value: "apps", label: "Apps" },
            { value: "installed", label: `Installed${apps.data ? ` · ${installedAll.length}` : ""}` },
            { value: "updates", label: `Updates${updates.length ? ` · ${updates.length}` : ""}` },
          ]} />
          <span style={{ flex: 1 }} />
          {tab !== "installed" && <Select width={190} value={scope} onChange={setScope} options={scopeFilterOptions(tree.data)} />}
          <Field width={240} icon="search" value={query} onInput={setQuery} placeholder="Search library" />
        </div>
        {tab !== "installed" && (
          <div class="kind-chips" role="group" aria-label="Kind">
            {KIND_CHIPS.map((c) => <button type="button" class="kind-chip" aria-pressed={kind === c.value} onClick={() => setKind(c.value)}>{c.label}<span class="num muted"> {counts[c.value]}</span></button>)}
          </div>
        )}
        {installedAll.flatMap(({ app: a }) => noticesOf(a).map((n) => <div role="alert" key={`${a.id}:${n.scope?.kind}:${n.scope?.id ?? ""}`} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", borderRadius: 10, background: "var(--warn-wash)", color: "var(--ink)", fontSize: 13 }}>
          <span style={{ color: "var(--warn-ink)", display: "flex" }}><Icon name="warn" size={15} /></span>
          <span>{n.message}</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={() => openSettings(a.id)}>Open</Button>
        </div>))}
        {tab === "apps" && updates.length > 0 && (
          <div role="status" style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", borderRadius: 10, background: "var(--progress-wash)", color: "var(--ink)", fontSize: 13 }}>
            <span style={{ color: "var(--progress)", display: "flex" }}><Icon name="refresh" size={15} /></span>
            <span><b style={{ fontWeight: 600 }}>{updates.length} {updates.length === 1 ? "update" : "updates"}.</b> <span class="muted">{updates.slice(0, 2).map((u) => u.name).join(" and ")}{updates.length > 2 ? ` and ${updates.length - 2} more` : ""} can be updated. New permissions are shown first.</span></span>
            <span style={{ flex: 1 }} />
            <Button size="sm" onClick={() => setTab("updates")}>Review updates</Button>
          </div>
        )}
        {body()}
      </Body>

      {entry && <AppDetail entry={entry} all={entries} tree={tree.data} onClose={() => setSelected(undefined)} onGet={() => { setSelected(undefined); get(entry); }} onUpdate={() => { setSelected(undefined); update(entry); }} onSettings={() => openSettings(entry.packageId)} />}
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => setFlow(undefined)} onDone={() => { setFlow(undefined); refresh(); }} />}
      {fileDlg && <FileDialog onClose={() => setFileDlg(false)} onInstall={(path) => { setFileDlg(false); setFlow({ source: { kind: "file", path }, name: path.split(/[\\/]/).pop()?.replace(/\.minipkg$/i, "") || "package" }); }} />}
      {publishDlg && <PublishDialog tree={tree.data} onClose={() => setPublishDlg(false)} goAccounts={() => props.navigate("settings", { section: "accounts" })} />}
    </Page>
  );
}

function CatalogCard({ entry: e, tree, installedApp, onOpen, onGet, onUpdate, selected }: {
  entry: RichEntry; tree: ReturnType<typeof useContexts>["data"]; installedApp?: InstalledApp; onOpen: () => void; onGet: () => void; onUpdate: () => void; selected: boolean;
}) {
  const status = entryStatus(e, tree);
  const dev = installedApp?.source === "dev";
  const stop = (fn: () => void) => (ev: MouseEvent) => { ev.stopPropagation(); fn(); };
  return (
    <Card selected={selected} onClick={onOpen} style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 124, cursor: "default" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} name={e.name} category={e.category} size={40} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div class="ell" title={e.name} style={{ fontSize: "var(--fs-title)", fontWeight: 650, letterSpacing: "var(--track-title)" }}>{e.name}</div>
          <div class="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{entryByline(e, tree)}</div>
        </div>
        <UpdateButton appId={e.packageId} offer={offerFromEntry(e)} />
        {dev ? <Pill kind="warn">Dev build</Pill>
          : e.updateAvailable ? <Button size="sm" kind="primary" onClick={stop(onUpdate)}>Update</Button>
          : status ? <Pill kind={status.kind} dot={status.kind === "ok"}>{status.text}</Pill>
          : <Button size="sm" onClick={stop(onGet)}>Get</Button>}
      </div>
      <div class="muted" style={{ fontSize: 12.5, lineHeight: 1.45, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{e.summary || e.description}</div>
      <span style={{ flex: 1 }} />
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <Pill>{kindLabel(e)}</Pill>
        {e.slots && e.slots.length > 0 && <Chips items={e.slots} />}
      </div>
    </Card>
  );
}
