import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Spinner } from "@mini/kit";
import { shortName, siteOf, usable } from "../engines/model";
import { currentEngine, engineAction, engineBusy, engineById, engines, saveRule, siteRules } from "../engines/registry";
import { cancelEngineSwitch, dismissEngineProgress, pendingSwitches, requestEngine, type PendingSwitch } from "../engines/switch";
import { engineOfTab, reopenTab } from "../pages";
import { quietToast } from "../live";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "../integrations";
import { tabs } from "../state";
import { currentEngineTab, profileIssue, type EngineTabContext } from "./engineTabPresentation";

const bytes = (n?: number) => n == null ? "~197 MB" : `${Math.round(n / 1024 / 1024)} MB`;
const report = (e: unknown) => quietToast((e as Error).message);

export function EngineItems({ tab, onDone }: { tab: EngineTabContext; onDone(): void }) {
  const host = siteOf(tab.url);
  const here = engineOfTab(tab.id);
  const driving = tab.agent && tab.control !== "person";
  const currentTab = currentEngineTab(tab);
  const canEditSite = () => {
    const current = tabs.peek().tabs.find(item => item.id === tab.id);
    return !!current && !(current.agent && current.control !== "person");
  };
  const switchThisTab = (engine: string) => {
    const current = currentEngineTab(tab);
    if (!current || (current.agent && current.control !== "person")) {
      quietToast("The page or tab controls changed. Open How Mini browses again.");
      return;
    }
    const choice = engines.peek().find(item => item.id === engine);
    if (choice && profileIssue(choice, current)) return;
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
  // At rest only the switch rows, progress and repair show. "More…" reveals the site rule and new-tab default families; it starts
  // open when this site already has a rule, so the person sees that rule without asking.
  const ruled = host && !tab.private ? siteRules.value[host] : undefined;
  const [more, setMore] = useState(!!ruled);
  const revealed = useRef<HTMLSpanElement>(null);
  const focusRevealed = useRef(false);
  useLayoutEffect(() => {
    if (!more || !focusRevealed.current) return;
    focusRevealed.current = false;
    let el = revealed.current?.nextElementSibling;
    while (el && el.getAttribute("role") !== "menuitem") el = el.nextElementSibling;
    (el as HTMLElement | null)?.focus();
  }, [more]);
  const usableEngines = engines.value.filter(usable);
  return <>
    <div class="sec-title">This tab · {shortName(engineById(here))}</div>
    {engines.value.map((engine) => {
      const issue = engine.id === here ? undefined : profileIssue(engine, currentTab);
      return <MenuItem key={engine.id} icon="cpu" check={engine.id === here} disabled={!engine.available || driving || !!issue}
        sub={issue}
        onClick={() => { if (engine.id === here) onDone(); else if (!issue) switchThisTab(engine.id); }}>
        {issue || engine.id === here ? shortName(engine) : engineBusy(engine) ? `${shortName(engine)} · ${phaseWords(engine.download?.phase ?? "")}`
          : usable(engine) ? `Switch to ${shortName(engine)}` : `Download ${shortName(engine)} (${bytes(engine.downloadBytes)}) and switch`}
      </MenuItem>;
    })}
    <EngineProgress tabId={tab.id} inline />
    {engines.value.filter(engineBusy).filter((e) => !pendingSwitches.value[tab.id] || pendingSwitches.value[tab.id].engineId !== e.id).map((e) => <div class="engine-progress" key={e.id}>
      <span>{shortName(e)} · {phaseWords(e.download?.phase ?? "")} {bytes(e.download?.received ?? 0)}{e.download?.total ? ` / ${bytes(e.download.total)}` : ""}</span>
      <progress max={e.download?.total || 1} value={e.download?.total ? e.download.received : undefined} />
      <button type="button" onClick={() => void engineAction({ action: "cancel", engineId: e.id }).catch(report)}>Cancel</button>
    </div>)}
    {engines.value.filter((e) => e.startError).map((engine) => <MenuItem key={`repair:${engine.id}`} icon="refresh" onClick={() => void engineAction({ action: "repair", engineId: engine.id }).catch(report)}>Repair {shortName(engine)}</MenuItem>)}
    {usableEngines.length > 0 && (more ? <>
      <span ref={revealed} hidden />
      {host && !tab.private && <>
        <MenuSep />
        {usableEngines.map((engine) => <MenuItem key={`site:${engine.id}`} icon="pin" disabled={driving} onClick={() => setSiteEngine(engine.id)}>Always open {host} in {shortName(engine)}</MenuItem>)}
        {ruled && <MenuItem icon="x" disabled={driving} onClick={() => setSiteEngine(null)}>Stop opening {host} in {shortName(engineById(ruled))}</MenuItem>}
      </>}
      <MenuSep />
      {usableEngines.map((engine) => <MenuItem key={`default:${engine.id}`} icon="plus" check={currentEngine.value === engine.id} onClick={() => {
        onDone();
        if (currentEngine.value !== engine.id) void engineAction({ action: "switch", engineId: engine.id, copyCookies: true }).catch(report);
      }}>Use {shortName(engine)} for {engine.features?.profiles === false ? "new Personal tabs" : "all new tabs"}</MenuItem>)}
    </> : <MenuItem icon="more" onClick={() => { focusRevealed.current = true; setMore(true); }}>More…</MenuItem>)}
  </>;
}

// Registry download errors can outlive that phase. They do not describe a pending preparation, warm, or switch.
const progressError = (request: PendingSwitch, downloadError?: string) =>
  request.error || (request.phase === "download" || request.phase === "error" ? downloadError : undefined);

/** A step of getting an engine ready, in everyday words; one Mini doesn't know yet shows as the host said it. */
const PHASE_WORDS: Record<string, string> = {
  queued: "Waiting to download", downloading: "Downloading", verifying: "Checking the download", unpacking: "Unpacking", extracting: "Unpacking", installing: "Installing",
  preparing: "Getting ready", warming: "Starting", starting: "Starting", switching: "Switching this tab",
};
export const phaseWords = (phase: string): string => PHASE_WORDS[phase] ?? phase;

export function EngineProgress({ tabId, inline = false }: { tabId: string; inline?: boolean }) {
  const cancelNote = useId();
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
      <span role="status">{error || `${shortName(engine)} · ${downloading ? (download?.phase ? phaseWords(download.phase) : "Preparing download") : phaseWords(request.phase)}`}</span>
      {!error && downloading && <>
        <progress aria-label="Engine download progress" max={total || 1} value={total ? Math.min(received, total) : undefined} />
        <small>{`${bytes(received)}${total ? ` / ${bytes(total)} · ${Math.min(100, Math.round(received / total * 100))}%` : ""}`}</small>
      </>}
      {!error && !downloading && <small>Your page will switch when ready</small>}
      {!error && request.phase !== "switching" && <small id={cancelNote}>Applies to all tabs waiting for this engine.</small>}
    </div>
    {error ? <button type="button" onClick={retry}>Retry</button> : <button type="button" disabled={request.phase === "switching"}
      aria-describedby={request.phase === "switching" ? undefined : cancelNote} onClick={cancel}>Cancel setup</button>}
    {!inline && <IconButton icon="x" label="Dismiss engine progress" onClick={() => { if (current()) dismissEngineProgress(tabId); }} />}
  </div>;
}
