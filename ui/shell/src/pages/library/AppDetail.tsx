// App detail sheet: description, publisher, slots, permissions in plain sentences, versions. With the lab "What it can
// touch" on, the permissions are the same map the install review shows (portal.html#touch: "approvers read the same map
// on a listing"), lit for what this version asks for, with an update's new and wider access marked. It only shows: a
// listing grants nothing, and switching things off stays in the install or update review.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Banner, Button, KV, Pill, Sheet } from "@mini/kit";
import { api } from "../../api/client";
import { capabilityInfo, capabilitySummary } from "../common/capabilities";
import { hereWords } from "../common/hereWords";
import { CapabilityMap } from "../common/CapabilityMap";
import { listingLines, listingSentences, type ListingUpdate } from "../common/touchMap";
import { labLibBlocked, labTouch } from "../../state/labs";
import { apps as appsSignal } from "../../state";
import { activeContext, appById, status as hostStatus } from "../../state/store";
import { appTags, missingFor, missingLine } from "./appTags";
import { openApp as openShellApp } from "../../state/launcher";
import { canCarryOn, canChangeApp, canCustomiseApp, carryOnInBuilder, customiseAppInBuilder } from "../../state/builderHook";
import { useLoad } from "../common/hooks";
import { AppIcon, Cap, Chips, Loading } from "../common/ui";
import { Screenshots } from "./Screenshots";
import { contextKey } from "./savedCatalog";
import { AppWidgets } from "../widgets/Gallery";
import { KeepBanner, KeeperValue } from "./KeepLine";
import { keepPlace, useKeeping } from "./keepModel";
import { helpsWith } from "./findApps";
import { purposeWords } from "./purposes";
import { blockLine } from "./blockLine";
import { BlockWords } from "./BlockWords";
import { addedLabel } from "./installSteps";
import { askedCapabilities, entryByline, homepageOf, entryStatus, insideApp, isShared, kindLabel, kindOf, sourceFrom, sourceText, worksWith, type EnginePackView, type RichEntry } from "./logic";
import { EngineFacts } from "./EngineFacts";
import { AddOnWarningNote } from "./AddOnLoad";
import { AddOnDiagram, hostNamer } from "./AddOnParts";
import { ThemePreview, entryPack } from "./ThemeShelf";
import { AddToCollection } from "./collections/AppCollections";

/** Who a listing is offered to, in words (the catalogue sends the scope's kind). */
const AVAILABLE_TO: Record<string, string> = { public: "Everyone", org: "Your organisation", workspace: "This workspace", project: "This project", user: "Only you" };

interface VersionRow { version: string; createdAt?: number; sha256?: string; blockedAt?: number }
type VersionVisit = { key: string; context: string };
type VersionRead = { visit: VersionVisit; rows: VersionRow[]; headVersion?: string; unavailable?: boolean };

function useVersions(e: RichEntry) {
  const key = JSON.stringify([e.source, e.packageId, e.version]);
  const context = contextKey(activeContext.value);
  const visit = useRef<VersionVisit>({ key, context });
  if (visit.current.key !== key || visit.current.context !== context) visit.current = { key, context };
  const shown = visit.current;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    // A trip away and back is a new visit even when no intermediate sheet repainted.
    const stop = activeContext.subscribe(c => {
      const next = contextKey(c);
      if (next !== visit.current.context) visit.current = { key: visit.current.key, context: next };
    });
    return () => { mounted.current = false; stop(); };
  }, []);
  const read = async (): Promise<VersionRead> => {
    const fallback = [{ version: e.version }];
    if (e.source === "local") return { visit: shown, rows: fallback };
    try {
      const v = await api.portal<any>(sourceFrom(e.source), "GET", `/packages/${encodeURIComponent(e.packageId)}/versions`);
      const arr: any[] = Array.isArray(v) ? v : Array.isArray(v?.versions) ? v.versions : [];
      const rows = arr.map((x) => ({ version: String(x.version), createdAt: x.createdAt ?? x.created_at, sha256: x.sha256, blockedAt: typeof x.blockedAt === "number" ? x.blockedAt : undefined })).filter((x) => x.version);
      // A fallback is still the listing, not evidence of the first version in the returned history.
      const top = rows.at(0);
      const headVersion = top && typeof arr[0]?.version === "string" && top.version === arr[0].version && top.blockedAt === undefined ? top.version : undefined;
      return { visit: shown, rows: rows.length ? rows : fallback, headVersion };
    } catch {
      return { visit: shown, rows: fallback, unavailable: true };
    }
  };
  const versions = useLoad(read, [key]);
  const current = versions.data?.visit.key === key ? versions.data : undefined;
  const reviewed = useRef(current);
  reviewed.current = current;
  const flight = useRef<VersionRead>();
  const [checking, setChecking] = useState<VersionRead>();
  const retrying = !!current && checking === current && current.visit === shown;
  const retry = e.source.startsWith("portal:") && sourceFrom(e.source) && current?.unavailable && current.visit === shown && !versions.loading
    ? async () => {
      const stillHere = () => mounted.current && visit.current === shown && contextKey(activeContext.peek()) === shown.context && reviewed.current === current;
      if (!stillHere() || flight.current?.visit === shown) return;
      flight.current = current;
      setChecking(current);
      try {
        const result = await read();
        if (stillHere()) {
          reviewed.current = result;
          versions.set(result);
        }
      } finally {
        if (flight.current === current) {
          flight.current = undefined;
          if (mounted.current) setChecking(undefined);
        }
      }
    } : undefined;
  const leave = () => { visit.current = { ...visit.current }; };
  return { data: current?.rows, headVersion: current?.visit === shown ? current.headVersion : undefined, unavailable: current?.unavailable === true, loading: !current || versions.loading, retry, retrying, leave };
}

export function AppDetail(props: {
  entry: RichEntry; all?: RichEntry[];
  /** EUX1: an engine pack's plain name, download size and availability; its button opens Settings › Browser engine (`onGet`). */
  engine?: EnginePackView; tree: ContextsTree | undefined; onClose: () => void; onGet: () => void; onUpdate: () => void; onSettings: () => void;
  /** Add-on performance warning (labs.addonperf): open System Monitor on this app's add-ons, and say an add-on was turned off. */
  openApp?: (appId: string, viewId?: string, params?: unknown) => void; onChanged?: () => void; toast?: (t: string) => void;
}) {
  const e = props.entry;
  const status = entryStatus(e, props.tree);
  const versions = useVersions(e);
  // Who looks after an app that people here share, and whether it was retired.
  const keptAt = isShared(e) ? keepPlace(props.tree, e) : undefined, keeping = useKeeping(keptAt);
  // A saved catalogue row has no installed-version metadata. Use the already-read copy only for the same source,
  // not the saved listing's version or another source's copy of the package.
  const installedCopy = e.installed ? appsSignal.value.find((a) => a.id === e.packageId) : undefined;
  const installedVersion = e.installed
    ? e.installedVersion || (installedCopy?.source === e.source ? installedCopy.version : undefined)
    : undefined;
  const ownVersion = e.installed ? installedVersion : e.version;
  const blockedHere = (versions.data ?? []).find((v) => v.version === ownVersion && v.blockedAt !== undefined);
  // LIB-23 (labs.libblocked): the card's words. The operator's block of the installed copy is already said by the notice
  // above (from the versions list); the words fill in only before that list has loaded, or for the other two kinds.
  const block = labLibBlocked.value && installedCopy?.source !== "dev" ? blockLine(e, installedCopy) : undefined;
  const blockWords = block && !(blockedHere && e.blocked) ? block : undefined;
  const rel = worksWith(e, props.all ?? []);
  const nameHost = hostNamer(props.all ?? []);
  const themePack = entryPack(e);
  const manifest = (e as { manifest?: Parameters<typeof insideApp>[0] }).manifest;
  const inside = manifest ? insideApp(manifest) : [];
  // The host's catalogue gives what a listing asks for inside its manifest (an entry of its own `capabilities` is a
  // Portal's); without reading it there, the map would never be drawn for any app in a running Mini.
  const asked = askedCapabilities(e);
  const homepage = homepageOf(e);
  const caps = asked ?? [];
  const lab = labTouch.value && Boolean(asked);
  // The installed copy's own asks, from the shell's app list, so an update can say what it no longer asks for.
  const installedApp = e.installed ? appsSignal.value.find((a) => a.id === e.packageId) : undefined;
  const update: ListingUpdate | undefined = lab && e.installed && e.updateAvailable
    ? { added: e.permissionsAdded, installed: installedApp?.manifest?.capabilities?.map((c) => c.id) }
    : undefined;
  const mapLines = lab ? listingLines(asked ?? [], update) : [];
  const diff = lab ? listingSentences(mapLines, { version: e.version, installedVersion: e.installedVersion ?? installedApp?.version, update }) : [];
  // With the map on, the line above it says what an update adds, so "What is new" does not say it again.
  const asksMore = (e.permissionsAdded?.length ?? 0) > 0 && diff.length === 0;
  const updateNotes = e.updateAvailable && Boolean(e.whatsNew || asksMore);
  // LIB-02: once installed, the primary button opens it (when it is on and has a screen); an update keeps Update first.
  const shellApp = e.installed ? appById.value.get(e.packageId) : undefined;
  const availability = hostStatus.value?.capabilityAvailability;
  const tags = appTags(e, availability);
  const missing = missingFor(e, availability);
  const helps = helpsWith(e).slice(0, 4);
  const versionLine = <>{e.installed ? (installedVersion ? `Installed version ${installedVersion}` : "Installed version not confirmed") : e.version}{e.installed && e.version !== installedVersion && <span class="muted"> · Listed version {e.version}</span>}</>;
  const openable = Boolean(shellApp?.enabled && shellApp.manifest.views?.length) && !e.updateAvailable;
  const canInstall = !e.installed && !blockedHere && !block;
  return (
    <Sheet title={props.engine?.label ?? e.name} sub={entryByline(e, props.tree)} width={440} start="footer" onClose={() => { versions.leave(); props.onClose(); }}
      footer={(e.installed || e.updateAvailable || canInstall) && <>
        {e.installed && <Button onClick={props.onSettings}>Settings</Button>}
        {/* Whoever looks after it goes on with this app. A copy is for everybody else. */}
        {shellApp && canCustomiseApp(shellApp) && !canChangeApp(shellApp) && (keeping?.isOwner && !keeping.retired && canCarryOn(shellApp.id)
          ? <Button onClick={() => { carryOnInBuilder(shellApp.id, keeping.name, keeping.newest ?? ""); props.onClose(); }}>Change in Builder</Button>
          : <Button onClick={() => { customiseAppInBuilder(shellApp); props.onClose(); }}>Make a copy…</Button>
        )}
        {openable && shellApp && <Button kind="primary" onClick={() => { openShellApp(shellApp); props.onClose(); }}>Open</Button>}
        {e.updateAvailable && <Button kind="primary" onClick={props.onUpdate}>Update to {e.version}</Button>}
        {canInstall && <Button kind={missing.length ? undefined : "primary"} onClick={props.onGet}>{props.engine ? "Set up in Settings" : missing.length ? "Install anyway" : "Install"}</Button>}
      </>}>
      {blockedHere && <div role="status" class="lib-block lib-block-sheet">
        Version {blockedHere.version} was blocked by the portal operator{blockedHere.blockedAt ? ` on ${new Date(blockedHere.blockedAt).toLocaleDateString()}` : ""}. {e.installed ? "Your copy keeps working, but it can’t be reinstalled or updated to this version." : "It can’t be installed."} Ask your admin for the reason.
      </div>}
      {blockWords && <BlockWords block={blockWords} sheet />}
      {keptAt && keeping && <KeepBanner at={keptAt} keeping={keeping} installed={e.installed} />}
      <div class="lib-lead">
        <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} packId={e.packageId} name={e.name} category={e.category} size={48} />
        <div class="lib-lead-t">
          <p>{e.summary || e.description || "No description."}</p>
          {helps.length > 0 && <p class="muted" data-testid="helps-with">Helps with {helps.join(", ").replace(/\bai\b/g, "AI")}</p>}
          <div class="lib-tags">
            {block ? <Pill kind={block.kind === "yanked" ? "warn" : "danger"}>{block.pill}</Pill>
              : status && <Pill kind={status.kind} dot={status.kind === "ok"}>{status.text}</Pill>}
            {/* "App" says nothing in a list of apps; a pack, a service or an add-on is worth a word. */}
            {kindOf(e) !== "app" && <Pill>{kindLabel(e)}</Pill>}
            {tags.map((t) => <span key={t.id} data-tag={t.id} title={t.title}><Pill kind={t.kind}>{t.label}</Pill></span>)}
          </div>
        </div>
      </div>
      {e.installed && props.openApp && <AddOnWarningNote hostId={e.packageId} hostName={e.name} openApp={props.openApp} toast={props.toast} onTurnedOff={props.onChanged} />}
      {!props.engine && !themePack && <div><AddToCollection small ids={[e.packageId]} nameOf={() => e.name} /></div>}
      {missing.length > 0 && <Banner tone="warn" role="note" attrs={{ "data-testid": "app-missing" }}>{missingLine(missing)}</Banner>}
      {props.engine && <EngineFacts engine={props.engine} />}
      {e.screenshots && e.screenshots.length > 0 && <Screenshots shots={e.screenshots} />}
      {updateNotes && (
        <div class="lib-sec" data-testid="whats-new">
          <Cap>What is new in {e.version}</Cap>
          {e.whatsNew && <div style={{ fontSize: "var(--fs-sm)", whiteSpace: "pre-wrap" }}>{e.whatsNew}</div>}
          {asksMore && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Asks for more: {(e.permissionsAdded ?? []).map((p) => `${addedLabel(e, p)}${p.change === "wider" ? " (wider)" : ""}`).join(", ")}. You review it before it installs.</div>}
        </div>
      )}
      {/* LIB-16: a theme pack's preview, light and dark, in the pack's own colours. */}
      {themePack && <div class="lib-sec" data-testid="theme-detail"><Cap>Preview</Cap><div class="tp-pair">{(["light", "dark"] as const).map((m) => <ThemePreview pack={themePack} mode={m} />)}</div></div>}
      {/* LIB-14: an add-on's host app, drawn with the parts the add-on fills. */}
      <AddOnDiagram entry={e} all={props.all ?? []} />
      {(rel.needs.length > 0 || rel.addOns.length > 0) && (
        <div class="lib-sec" data-testid="works-with">
          <Cap>Works with</Cap>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
            {rel.needs.map((n) => <li>Needs <b style={{ fontWeight: "var(--fw-semibold)" }}>{nameHost(n.id)?.name ?? n.name}</b><span class="muted"> · {n.point}</span></li>)}
            {rel.addOns.map((a) => <li>Add-on: <b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b><span class="muted"> · {kindLabel(a)}{a.installed ? " · installed" : ""}</span></li>)}
          </ul>
        </div>
      )}
      {lab ? (
        <div data-testid="listing-touch" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
          {diff.length > 0 && <p class="muted" data-testid="listing-diff" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{diff.join(" ")}</p>}
          <CapabilityMap lines={mapLines} appName={e.name} compact brief title={update ? `What ${e.version} can touch` : "What it can touch"} />
          {!blockedHere && (
            <div class="muted" data-testid="listing-touch-note" style={{ fontSize: "var(--fs-sm)" }}>
              {e.installed
                ? `This is what version ${e.version} asks for. Settings, below, shows what it can reach now and what you can take back.${e.availability === "required" ? "" : " Uninstall is there too."}`
                : "Nothing is allowed until you install it. The install review lets you switch off anything not marked Automatic."}
            </div>
          )}
        </div>
      ) : (
        <div class="lib-sec">
          <Cap>What it can do</Cap>
          {caps.length === 0
            ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{asked ? "It asks for no permissions." : "Its permissions are listed before it installs. You choose what to allow."}</div>
            : <>
              <p data-testid="capability-summary" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{capabilitySummary(caps)}</p>
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
                {caps.map((c) => { const i = capabilityInfo(c.id, c); return <li style={{ fontSize: "var(--fs-sm)" }}><span style={{ fontWeight: "var(--fw-semibold)" }}>{i.title}</span><span class="muted"> · {hereWords(i.sentence)}</span></li>; })}
              </ul>
            </>}
        </div>
      )}
      {/* After what it can reach: a preview is as tall as the sheet, and nobody should have to pass it to read the rest. */}
      {(e.widgets?.length ?? 0) > 0 && (
        <div class="lib-sec" data-testid="app-widgets">
          <Cap>Widgets</Cap>
          <AppWidgets appId={e.packageId} tree={props.tree} />
        </div>
      )}
      {e.slots && e.slots.length > 0 && <div class="lib-sec"><Cap>Where it can appear</Cap><Chips items={e.slots} /></div>}
      <div class="lib-sec">
        <Cap>About</Cap>
        <KV keyWidth={110} rows={[
          ["Version", versionLine],
          keptAt && keeping ? ["Looked after by", <KeeperValue at={keptAt} keeping={keeping} />] : ["Publisher", e.publisher],
          ["Category", purposeWords(e)],
          ["From", <span class="lib-cap1">{sourceText(e.source)}</span>],
          ["Available to", e.availability === "required" ? "Required here" : AVAILABLE_TO[e.scopeKind] ?? e.scopeKind],
          ...(homepage ? [["Website", <a data-testid="listing-homepage" href={homepage} target="_blank" rel="noopener noreferrer">{new URL(homepage).host}</a>] satisfies [string, ComponentChildren]] : []),
        ]} />
      </div>
      <div class="lib-sec">
        <Cap>Versions</Cap>
        {versions.loading && !versions.data ? <Loading rows={2} />
          : <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
              {versions.unavailable && <>
                <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>Version history couldn’t be loaded. Showing the listed version only.</p>
                {versions.retrying ? <p role="status">Checking version history…</p> : versions.retry &&
                  <Button size="sm" onClick={() => void versions.retry?.()}>Retry version history</Button>}
              </>}
              {(versions.data ?? []).map((v) => (
                <div>
                  <div style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                    <span class="num" style={{ fontWeight: "var(--fw-semibold)" }}>{v.version}</span>
                    {v.version === e.version && <span class="muted">{e.source === "local" || versions.headVersion === v.version ? "latest" : "listed"}</span>}
                    {v.blockedAt !== undefined && <Pill kind="danger">Blocked</Pill>}
                    {v.createdAt && <span class="muted num" style={{ marginLeft: "auto" }}>{new Date(v.createdAt).toLocaleDateString()}</span>}
                  </div>
                  {/* Only the catalogue's current version carries notes (the portal keeps none per version), and the block above already shows them for an update. */}
                  {v.version === e.version && e.whatsNew && !updateNotes && <div class="muted" data-testid="version-notes" style={{ fontSize: "var(--fs-sm)", whiteSpace: "pre-wrap" }}>{e.whatsNew}</div>}
                </div>
              ))}
            </div>}
      </div>
      {/* What the package is made of, and the exact ID for a bug report or a developer: kept, one press away. */}
      <details class="set-disc lib-tech"><summary>Technical details</summary>
        {inside.length > 0 && (
          <div class="lib-sec" data-testid="inside-app">
            <Cap>Inside this app</Cap>
            <ul style={{ margin: 0, paddingLeft: "var(--sp-4)", fontSize: "var(--fs-sm)" }}>{inside.map((t) => <li>{t}</li>)}</ul>
          </div>
        )}
        <KV keyWidth={110} rows={[["App ID", <CopyId id={e.packageId} toast={props.toast} />]]} />
      </details>
    </Sheet>
  );
}

/** The package's ID, with a press to copy it (for a bug report, a command line or a developer). */
function CopyId({ id, toast }: { id: string; toast?: (t: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const done = () => { setCopied(true); toast?.("App ID copied"); setTimeout(() => setCopied(false), 1600); };
    try { void navigator.clipboard.writeText(id).then(done, () => toast?.("Select the ID and copy it.")); } catch { toast?.("Select the ID and copy it."); }
  };
  return (
    <span class="lib-id">
      <code class="lib-id-t" title={id}>{id}</code>
      <Button size="sm" kind="ghost" label={`Copy the ID ${id}`} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
    </span>
  );
}
