import { IconButton, MenuItem, MenuSep, Spinner } from "@mini/kit";
import { shortName, siteOf, usable } from "../engines/model";
import { currentEngine, engineAction, engineBusy, engineById, engines, saveRule, siteRules } from "../engines/registry";
import { cancelEngineSwitch, dismissEngineProgress, pendingSwitches, requestEngine, type PendingSwitch } from "../engines/switch";
import { engineOfTab, reopenTab } from "../pages";
import { quietToast } from "../live";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "../integrations";
import type { Tab } from "../core/types";
import { tabs } from "../state";

const bytes = (n?: number) => n == null ? "~197 MB" : `${Math.round(n / 1024 / 1024)} MB`;
const report = (e: unknown) => quietToast((e as Error).message);

export function EngineItems({ tab, onDone }: { tab: Pick<Tab, "id" | "url" | "private" | "agent" | "control">; onDone(): void }) {
  const host = siteOf(tab.url);
  const here = engineOfTab(tab.id);
  const driving = tab.agent && tab.control !== "person";
  const canEditSite = () => {
    const current = tabs.peek().tabs.find(item => item.id === tab.id);
    return !!current && !(current.agent && current.control !== "person");
  };
  const switchThisTab = (engine: string) => {
    const current = tabs.peek().tabs.find(item => item.id === tab.id);
    if (!current || current.url !== tab.url || !!current.private !== !!tab.private ||
        (current.agent && current.control !== "person")) {
      quietToast("The page or tab controls changed. Reopen Engine options.");
      return;
    }
    void requestEngine(tab.id, engine).catch(report);
  };
  const setSiteEngine = (engine: string | null) => {
    if (driving || !canEditSite()) return;
    const source = capturePageActionSource(tab.id);
    onDone();
    if (!source || source.url !== tab.url || source.private) { quietToast(pageActionChanged); return; }
    void saveRule(host, engine).then(() => {
      if (isCurrentPageActionSource(source) && canEditSite()) return reopenTab(tab.id, { engine: null });
    }).catch(error => { if (isCurrentPageActionSource(source)) report(error); });
  };
  return <>
    <div class="sec-title">This tab · {shortName(engineById(here))}</div>
    {engines.value.map((engine) => <MenuItem key={engine.id} icon="cpu" disabled={!engine.available || driving || engine.id === here}
      onClick={() => switchThisTab(engine.id)}>
      {engineBusy(engine) ? `${shortName(engine)} · ${engine.download?.phase}` : usable(engine) ? `Switch to ${shortName(engine)}` : `Download & Switch to ${shortName(engine)} (${bytes(engine.downloadBytes)})`}
    </MenuItem>)}
    <EngineProgress tabId={tab.id} inline />
    {engines.value.filter(engineBusy).filter((e) => !pendingSwitches.value[tab.id] || pendingSwitches.value[tab.id].engineId !== e.id).map((e) => <div class="engine-progress" key={e.id}>
      <span>{shortName(e)} · {e.download?.phase} {bytes(e.download?.received ?? 0)}{e.download?.total ? ` / ${bytes(e.download.total)}` : ""}</span>
      <progress max={e.download?.total || 1} value={e.download?.total ? e.download.received : undefined} />
      <button onClick={() => void engineAction({ action: "cancel", engineId: e.id }).catch(report)}>Cancel</button>
    </div>)}
    {host && !tab.private && <>
      <MenuSep />
      {engines.value.filter(usable).map((engine) => <MenuItem key={`site:${engine.id}`} icon="pin" disabled={driving} onClick={() => setSiteEngine(engine.id)}>Always open {host} in {shortName(engine)}</MenuItem>)}
      {siteRules.value[host] && <MenuItem disabled={driving} onClick={() => setSiteEngine(null)}>Clear site rule</MenuItem>}
    </>}
    <MenuSep />
    {engines.value.filter(usable).map((engine) => <MenuItem key={`default:${engine.id}`} disabled={currentEngine.value === engine.id} onClick={() => {
      onDone(); void engineAction({ action: "switch", engineId: engine.id, copyCookies: true }).catch(report);
    }}>Use {shortName(engine)} for all new tabs</MenuItem>)}
    {engines.value.filter((e) => e.startError).map((engine) => <MenuItem key={`repair:${engine.id}`} onClick={() => void engineAction({ action: "repair", engineId: engine.id }).catch(report)}>Repair {shortName(engine)}</MenuItem>)}
  </>;
}

// Registry download errors can outlive that phase. They do not describe a pending preparation, warm, or switch.
const progressError = (request: PendingSwitch, downloadError?: string) =>
  request.error || (request.phase === "download" || request.phase === "error" ? downloadError : undefined);

export function EngineProgress({ tabId, inline = false }: { tabId: string; inline?: boolean }) {
  const request = pendingSwitches.value[tabId];
  if (!request || (request.dismissed && !inline)) return null;
  const engine = engineById(request.engineId), download = engine?.download;
  const total = download?.total, received = download?.received ?? 0;
  const error = progressError(request, download?.error);
  const downloading = request.phase === "download";
  const current = () => {
    const latest = pendingSwitches.peek()[tabId];
    return latest?.token === request.token ? latest : undefined;
  };
  const retry = () => {
    const latest = current();
    if (!latest || latest.phase === "warming" || latest.phase === "switching") return;
    if (progressError(latest, engineById(latest.engineId)?.download?.error)) void requestEngine(tabId, latest.engineId).catch(report);
  };
  const cancel = () => {
    const latest = current();
    if (latest && latest.phase !== "switching") void cancelEngineSwitch(tabId).catch(report);
  };
  return <div class={`engine-progress ${inline ? "inline" : "banner"}`}>
    {!error && <Spinner />}
    <div class="engine-progress-detail">
      <span role="status">{error || `${shortName(engine)} · ${downloading ? download?.phase ?? "Preparing download" : request.phase}`}</span>
      {!error && downloading && <>
        <progress aria-label="Engine download progress" max={total || 1} value={total ? Math.min(received, total) : undefined} />
        <small>{`${bytes(received)}${total ? ` / ${bytes(total)} · ${Math.min(100, Math.round(received / total * 100))}%` : ""}`}</small>
      </>}
      {!error && !downloading && <small>Your page will switch when ready</small>}
    </div>
    {error ? <button onClick={retry}>Retry</button> : <button disabled={request.phase === "switching"} onClick={cancel}>Cancel</button>}
    {!inline && <IconButton icon="x" label="Dismiss engine progress" onClick={() => { if (current()) dismissEngineProgress(tabId); }} />}
  </div>;
}
