// Settings › Browser engine: which engine the Browser uses, downloads, and a seamless switch (CONTRACT § 3.6).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote, Icon, Pill, Tile, Toggle } from "@mini/kit";
import { LeadTile } from "../../frame/LeadTile";
import { api, type EngineInfo, type EngineProgress } from "../../api/client";
import { bytes } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { labEngineSites } from "../../state/labSignals";
import { appById } from "../../state/store";
import { offerFor, recentUpdates, refreshUpdatesIfStale, startUpdate, updateFailureFor, updateOffers, updatingApps } from "../../state/updates";
import { UPDATED_FOR_MS, parseOffers, type UpdateOffer } from "../../state/updatesModel";
import { useCoreSettings } from "./core";
import { engineBus, switchWatcher } from "./engineLive";
import {
  ASK_KEY, BROWSER_APP, CEF_ENGINE, SYSTEM, applyProgress, currentEngineId, engineOffer, engineStatus, engineUpdateState, engineTitle, featureRows, googleNotice, platformOf, previewNote, progressFraction, progressText, ramNote, runningTabsText, shortName,
  sizeText, staleAdvice, stalePill, stalenessOf, startProblem, switchCopy, switchOutcome, switchToast, type EngineStatus, type EngineUpdateState, type ProgressMap, type StaleHow,
} from "./engineLogic";
import { EMPTY_SITE_RULES, browserRulesIo, loadSiteRules, removeSiteRule, siteRuleRows, siteRuleText, type SiteRules, type SiteRulesIo } from "./engineSites";
import { AppMissing } from "./AppMissing";
import { MoreOptions, RowMenu, SectionHead, Setting, SettingGroup, useWanted } from "./SettingsUi";
import "./settingsPages.css";

const platform = () => platformOf(typeof navigator !== "undefined" ? navigator.userAgent : "");

export function Engine(props: PageProps & { siteRulesIo?: SiteRulesIo }) {
  const list = useLoad(() => api.engines(), []);
  const cs = useCoreSettings();
  // Installed apps keep their settings while disabled, but only enabled apps can get a token for site rules.
  const browserApp = appById.value.get(BROWSER_APP);
  const installed = !!browserApp;
  const browser = useLoad(() => installed ? api.settings(BROWSER_APP) : Promise.resolve(undefined), [installed]);
  const [progress, setProgress] = useState<ProgressMap>({});
  const [confirm, setConfirm] = useState<EngineInfo | undefined>();
  const [remove, setRemove] = useState<EngineInfo | undefined>();
  /** ENG-03: what the last switch on this page moved and skipped, from the host's counts. */
  const [result, setResult] = useState<string | undefined>();
  const act = useAction();
  const askWanted = useWanted("engine-ask");
  const sw = useAction();
  const cancel = useAction();

  useEffect(() => engineBus.subscribe((ev) => {
    if (ev.type === "engine.progress") {
      setProgress((p) => applyProgress(p, ev));
      if (ev.phase === "ready" || ev.phase === "error" || ev.phase === "cancelled") void list.reload();
      return;
    }
    // A removed download stops any download of it still running here, so its progress row goes too.
    if (ev.type === "engines.changed" && ev.id) { const id = ev.id; setProgress((p) => applyProgress(p, { id, phase: "cancelled" })); }
    void list.reload(); void cs.reload();
  }), []);
  useEffect(() => { void switchWatcher.resume(); }, []);

  const engines = list.data ?? [];
  const current = currentEngineId(engines, cs.get<string | undefined>("browser.engine", undefined));
  const now = engines.find((e) => e.id === current);
  const offered = useRef<unknown>();
  useEffect(() => {
    if (props.params?.switchEngine !== SYSTEM || offered.current === props.params || !engines.length) return;
    const builtIn = engines.find((e) => e.id === SYSTEM && e.builtIn);
    if (builtIn) { offered.current = props.params; setConfirm(builtIn); }
  }, [props.params, list.data]);
  const ordered = useMemo(() => [...engines].sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || Number(b.available) - Number(a.available)), [engines]);
  const ask = browser.data?.[ASK_KEY] !== false;
  // Once on the page the row stays, so turning its switch back on does not take it away.
  const askShown = useRef(false);
  askShown.current ||= askWanted || !ask || engines.some((e) => !e.builtIn && e.downloaded);
  const nowStale = now ? stalenessOf(now) : undefined;
  const rulesIo = useMemo(() => props.siteRulesIo ?? browserRulesIo(api), [props.siteRulesIo]);

  // Updating a pack: install the offered version, then download it (the host answers "not downloaded" until it is). `updating`
  // spans both steps; `notes` holds the answer to the last check and `checking` the one in flight, each by pack id.
  const [updating, setUpdating] = useState<string | undefined>();
  const [checking, setChecking] = useState<string | undefined>();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const setNote = (id: string, text: string | undefined) => setNotes((n) => { const { [id]: _gone, ...rest } = n; return text ? { ...rest, [id]: text } : rest; });
  useEffect(() => { void refreshUpdatesIfStale(); }, []);

  const download = (e: EngineInfo) => act.run(async () => {
    setProgress((p) => ({ ...p, [e.id]: { id: e.id, phase: "downloading", received: 0, total: e.downloadBytes } }));
    try { await api.downloadEngine(e.id); } catch (err) { setProgress((p) => applyProgress(p, { id: e.id, phase: "ready" })); throw err; }
  });
  const stop = (e: EngineInfo) => cancel.run(async () => {
    await api.cancelEngineDownload(e.id);
    switchWatcher.cancel();
    setProgress((p) => applyProgress(p, { id: e.id, phase: "ready" }));
    await list.reload();
  });
  const updateEngine = async (e: EngineInfo, offer: UpdateOffer) => {
    setNote(e.id, undefined);
    act.setError(undefined);
    setUpdating(e.id);
    try {
      if (await startUpdate(e.id, offer) !== "updated") return;
      await list.reload();
      await download(e);
    } finally { setUpdating(undefined); }
  };
  // Asks the host now, and says "offline" apart from "nothing new" (the background refresh keeps quiet about both).
  const checkUpdates = async (e: EngineInfo) => {
    setNote(e.id, undefined);
    setChecking(e.id);
    try {
      const offers = parseOffers(await api.updates());
      updateOffers.value = offers;
      if (!offers[e.id]) setNote(e.id, "No newer version is out yet. Mini will keep looking.");
    } catch { setNote(e.id, "Could not check. Try again when you’re online."); } finally { setChecking(undefined); }
  };
  /** What the row and the card say and do about updating `e`. */
  const updateView = (e: EngineInfo): EngineUpdateView => {
    const listed = engineOffer(e, updateOffers.value);
    const offer = listed && offerFor(e.id, listed);
    const working = updating === e.id || updatingApps.value.has(e.id);
    const recent = recentUpdates.value[e.id];
    // A check's answer ("nothing yet", "offline") is about the moment it was made: an offer that has arrived since replaces it.
    const note = (offer ? undefined : notes[e.id]) ?? (!e.downloaded && recent && Date.now() - recent.at < UPDATED_FOR_MS ? "Updated. Download the new version to use it." : undefined);
    return {
      state: engineUpdateState(offer, working), checking: checking === e.id, fallback: working && e.id === current,
      ...(offer ? { onUpdate: () => void updateEngine(e, offer) } : {}), onCheck: () => void checkUpdates(e),
      ...(updateFailureFor(e.id, offer) ? { failure: updateFailureFor(e.id, offer) } : {}), ...(note ? { note } : {}),
    };
  };
  const doSwitch = async (to: EngineInfo) => {
    const r = await sw.run(() => api.switchEngine(to.id, true));
    if (!r) return;
    setConfirm(undefined);
    setResult(switchOutcome(r, to, true, now)); // the host's warnings stay on the page with the result, each once
    props.toast(switchToast(now, to));
    switchWatcher.cancel();
    await Promise.all([list.reload(), cs.reload()]);
  };
  // "Try again" on an engine that would not start: start it now. The host keeps the reason of the last failure, so the row shows
  // the real one either way.
  const check = async (e: EngineInfo) => {
    const r = await act.run(() => api.checkEngine(e.id));
    await list.reload();
    if (r) props.toast(`${shortName(e)} started`);
  };
  // "Use Built-in": back to the engine that always works. No cookies are carried (the engine that failed cannot hand them over).
  const useBuiltIn = async () => {
    const r = await act.run(() => api.switchEngine(SYSTEM, false));
    if (!r) return;
    setResult(switchOutcome(r, engines.find((e) => e.id === SYSTEM) ?? { builtIn: true, family: "webkit", label: "Built-in" }, false, now));
    props.toast("Using Built-in");
    switchWatcher.cancel();
    await Promise.all([list.reload(), cs.reload()]);
  };
  const saveAsk = (on: boolean) => act.run(async () => {
    const cur = await api.settings(BROWSER_APP);
    await api.saveSettings(BROWSER_APP, { ...cur, [ASK_KEY]: on });
    await browser.reload();
  });

  return (
    <>
      <SectionHead title="Browser engine" sub="Which engine new tabs use. Running tabs keep theirs." />
      {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot list the engines" safe="Your engines and the one in use were not changed." />
        : list.loading && !list.data ? <Loading rows={3} />
        : (
          <>
            <SettingGroup id="engine-default" data-testid="engine-current">
              <Setting id="default-engine" title="Default engine for new tabs" sub={now ? engineTitle(now, platform()) : "Built-in"}
                help="One profile is shared by every engine: tabs, history, bookmarks and passwords stay in Mini, and cookies are carried across when you switch."
                control={now && startProblem(now) ? <Pill kind="warn">Cannot start</Pill> : nowStale?.level === "refused" ? <Pill kind="warn">Refused</Pill> : now && !now.available ? <Pill kind="neutral">Not available</Pill> : nowStale ? <Pill kind="warn">Update soon</Pill> : <Pill kind="ok" dot>Active</Pill>} />
              {result && <div role="status" data-testid="engine-switch-result" class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>{result}</div>}
            </SettingGroup>
            {now && startProblem(now) && (
              <div class="card" role="alert" data-testid="engine-current-problem" style={{ padding: "var(--sp-3) var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-2)", borderColor: "var(--warn-ink)" }}>
                <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", fontSize: "var(--fs-body)" }}><Icon name="warn" size={14} /><span>{shortName(now)} is selected, but it cannot start. {startProblem(now)}</span></div>
                <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                  <Button size="sm" onClick={() => void check(now)} disabled={act.busy || sw.busy}>Try again</Button>
                  <Button size="sm" kind="primary" onClick={() => void useBuiltIn()} disabled={act.busy || sw.busy}>Use Built-in</Button>
                </div>
              </div>
            )}

            {now && nowStale?.level === "refused" && !startProblem(now) && (
              <div class="card" role="alert" data-testid="engine-current-stale" style={{ padding: "var(--sp-3) var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-2)", borderColor: "var(--warn-ink)" }}>
                <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", fontSize: "var(--fs-body)" }}><Icon name="warn" size={14} /><span>{shortName(now)} is the default, but Mini will not start it. {nowStale.text}</span></div>
                <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{staleAdvice(nowStale, shortName(now), true, howFor(updateView(now).state))}</div>
                <UpdateNotes u={updateView(now)} />
                <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                  <UpdateButton u={updateView(now)} busy={act.busy || sw.busy} />
                  <Button size="sm" kind="primary" onClick={() => void useBuiltIn()} disabled={act.busy || sw.busy}>Use Built-in</Button>
                </div>
              </div>
            )}

            <SettingGroup id="engines-list" title="Ways Mini can browse on this computer" sub="Only the browser engines this computer can run are listed.">
              <div class="eng-list">
                {ordered.map((e) => {
                  const pr = progress[e.id] ?? (e.download?.phase ? ({ id: e.id, ...e.download } as EngineProgress) : undefined);
                  return (
                  <EngineRow key={e.id} e={e} status={engineStatus(e, current, pr)} progress={pr} busy={act.busy || sw.busy || cancel.busy} cancelBusy={cancel.busy}
                    onDownload={() => void download(e)} onStop={() => void stop(e)} onSwitch={() => { sw.setError(undefined); setConfirm(e); }}
                    onRemove={() => { act.setError(undefined); setRemove(e); }} onGet={() => props.navigate("library", { appId: e.id })}
                    onCheck={() => void check(e)} onBuiltIn={() => void useBuiltIn()} update={e.builtIn ? undefined : updateView(e)} inUse={e.id === current} />
                  );
                })}
                {ordered.length === 0 && <div class="muted" style={{ fontSize: "var(--fs-body)" }}>This version of Mini did not list any engines.</div>}
              </div>
            </SettingGroup>

            {labEngineSites.value && (browserApp?.enabled
              ? <SiteRulesGroup io={rulesIo} engines={engines} toast={props.toast} />
              : <SettingGroup id="engine-sites" title="Engine per site" data-testid="engine-sites"
                  sub="Sites you chose to always open in one engine.">
                  <AppMissing id="engine-sites-missing" appId={BROWSER_APP} name="The Browser" to="see and change them here" navigate={props.navigate} />
                </SettingGroup>)}

            {/* With only Built-in on this computer there is no other engine to ask about. */}
            {askShown.current && <SettingGroup id="engine-ask-group">
              <Setting id="engine-ask" title="Ask before opening a tab in another engine"
                sub={!installed ? "Works once the Browser is installed." : browser.error ?? "For sites you set to always open in another engine."}
                help="When a site you set to always open in another engine is visited, the Browser asks first: open it there once, always open that site there without asking again, or stay here."
                control={<Toggle on={ask} label="Ask before opening a tab in another engine" disabled={!installed || !browser.data || act.busy} onChange={(v) => void saveAsk(v)} />} />
            </SettingGroup>}
          </>
        )}
      <ErrorNote error={act.error ?? cancel.error} />

      {confirm && <SwitchDialog from={now} to={confirm} busy={sw.busy} error={sw.error} onClose={() => setConfirm(undefined)} onConfirm={() => void doSwitch(confirm)} />}
      {remove && (
        <ConfirmDialog title={`Remove ${shortName(remove)}?`} sub="Tabs using this engine may stop working." confirm="Remove download" danger busy={act.busy} error={act.error} onClose={() => setRemove(undefined)}
          onConfirm={async () => { const ok = await act.run(() => api.dropEngineDownload(remove.id)); if (ok !== undefined) { setRemove(undefined); props.toast(`${shortName(remove)} removed`); void list.reload(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{remove.id === CEF_ENGINE
            ? "This also removes this engine’s saved site data, so you may need to sign in again. You can download the engine again from Settings."
            : "Your browser profile stays on this computer. The engine stays in your Library, so you can download it again."}</div>
        </ConfirmDialog>
      )}
    </>
  );
}

const PILL: Partial<Record<EngineStatus, { kind: "ok" | "neutral" | "warn"; text: string }>> = {
  current: { kind: "ok", text: "Default" },
  unavailable: { kind: "neutral", text: "Not available" },
  error: { kind: "warn", text: "Download stopped" },
};

export function EngineRow(p: {
  e: EngineInfo; status: EngineStatus; progress?: import("../../api/client").EngineProgress; busy: boolean;
  cancelBusy?: boolean;
  onDownload: () => void; onStop: () => void; onSwitch: () => void; onRemove: () => void; onGet: () => void;
  /** Start the engine now / go back to Built-in (shown with the reason when the engine's last start failed). */
  onCheck?: () => void; onBuiltIn?: () => void; inUse?: boolean;
  /** Updating the pack from here: a button when a newer version is on offer, a check when the pack is behind and nothing is (ENG-08). */
  update?: EngineUpdateView;
}) {
  const { e, status } = p;
  const grey = status === "unavailable";
  const frac = progressFraction(p.progress);
  const stale = stalenessOf(e);
  const pill = stale?.level === "refused" && status === "unavailable" ? undefined : PILL[status];
  const facts = [e.version ? `Version ${e.version}` : undefined, e.builtIn ? "Nothing to download" : e.diskBytes ? `${bytes(e.diskBytes)} on disk` : `Download ${sizeText(e)}`].filter(Boolean).join(" · ");
  return (
    <div class="eng-row" data-engine={e.id} data-status={status}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
        <span style={{ display: "inline-flex", opacity: grey ? 0.62 : 1 }}><LeadTile><Tile icon={e.builtIn ? "globe" : e.family === "chromium" ? "puzzle" : "cpu"} size={34} radius={10} /></LeadTile></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <span style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{engineTitle(e, platform())}</span>
            {pill && <Pill kind={pill.kind} dot={status === "current"}>{pill.text}</Pill>}
            {stale && <span data-testid="engine-stale-pill"><Pill kind="warn">{stalePill(stale)}</Pill></span>}
          </div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{facts}</div>
        </div>
        <RowActions {...p} />
      </div>

      {runningTabsText(e) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{runningTabsText(e)}</div>}
      {previewNote(e) && <div style={{ fontSize: "var(--fs-sm)" }}>{previewNote(e)}</div>}
      {googleNotice(e) && <div class="muted" data-testid="engine-google-notice" style={{ fontSize: "var(--fs-sm)" }}>{googleNotice(e)}</div>}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{ramNote(e)}</div>
      <MoreOptions name={`engine-facts-${e.id}`} summary="What it supports">
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1) 18px", fontSize: "var(--fs-sm)" }}>
          {featureRows(e).map((f) => (
            <span key={f.label} style={{ display: "inline-flex", gap: 5, alignItems: "center", color: f.on ? "var(--ink)" : "var(--muted)" }}>
              <Icon name={f.on ? "check" : "minus"} size={12} />{f.label}: {f.value}
            </span>
          ))}
        </div>
      </MoreOptions>

      {stale && (
        <Banner tone="warn" role={stale.level === "refused" ? "alert" : "note"} attrs={{ "data-testid": "engine-stale", "data-stale": stale.level }}>
          {stale.text} {staleAdvice(stale, shortName(e), !!p.inUse, p.update && howFor(p.update.state))}
          {/* The banner text is a live region; the buttons sit inside it now, so they opt out and "Checking…" does not re-read the whole warning. */}
          {(p.update || (stale.level === "refused" && p.inUse && p.onBuiltIn)) && (
            <div data-testid="engine-stale-actions" aria-live="off" style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)", marginTop: "var(--sp-2)" }}>
              {p.update && <UpdateButton u={p.update} busy={p.busy} />}
              {stale.level === "refused" && p.inUse && p.onBuiltIn && <Button size="sm" kind="primary" onClick={p.onBuiltIn} disabled={p.busy}>Use Built-in</Button>}
            </div>
          )}
        </Banner>
      )}
      {p.update && <UpdateNotes u={p.update} />}
      {p.update && !stale && p.update.state === "available" && <div><UpdateButton u={p.update} busy={p.busy} /></div>}
      {grey && p.e.reason && !stale && <div role="note" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", fontSize: "var(--fs-sm)" }}><Icon name="info" size={13} />{p.e.reason}</div>}
      {status === "downloading" && (
        <div>
          <div role="progressbar" aria-label={`Downloading ${shortName(e)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={frac === undefined ? undefined : Math.round(frac * 100)}
            style={{ height: 6, borderRadius: 3, background: "var(--hair2)", overflow: "hidden" }}>
            <div style={{ height: "100%", width: frac === undefined ? "35%" : `${Math.round(frac * 100)}%`, background: "var(--accent)", borderRadius: 3, transition: "width var(--t-quick) linear" }} />
          </div>
          <div class="muted num" style={{ fontSize: "var(--fs-sm)", marginTop: 5 }} aria-live="polite">{progressText(p.progress)}</div>
        </div>
      )}
      {status === "error" && <div role="alert" class="muted" style={{ fontSize: "var(--fs-sm)" }}>{progressText(p.progress)}</div>}
      {startProblem(e) && (
        <Banner tone="warn" role="alert" attrs={{ "data-testid": "engine-start-problem" }}
          action={p.onCheck || (p.inUse && p.onBuiltIn) ? <>
            {p.onCheck && <Button size="sm" onClick={p.onCheck} disabled={p.busy}>Try again</Button>}
            {p.inUse && p.onBuiltIn && <Button size="sm" kind="primary" onClick={p.onBuiltIn} disabled={p.busy}>Use Built-in</Button>}
          </> : undefined}>
          {shortName(e)} could not start. {startProblem(e)}
        </Banner>
      )}
    </div>
  );
}

function RowActions({ e, status, busy, cancelBusy, onDownload, onStop, onSwitch, onRemove, onGet }: Parameters<typeof EngineRow>[0]) {
  switch (status) {
    case "current":
      return null;
    case "ready":
      return (
        <>
          <Button kind="primary" size="sm" onClick={onSwitch} disabled={busy}>Switch to {shortName(e)}</Button>
          {!e.builtIn && <RowMenu label={`${shortName(e)} options`} items={[{ text: "Remove download", icon: "trash", danger: true, run: onRemove }]} />}
        </>
      );
    case "downloading":
      return <Button size="sm" onClick={onStop} disabled={cancelBusy}>Cancel</Button>;
    case "error":
      return <Button size="sm" onClick={onDownload} disabled={busy}>Try again</Button>;
    case "not-downloaded":
      return <Button size="sm" icon="download" onClick={onDownload} disabled={busy}>Download {sizeText(e)}</Button>;
    case "not-installed":
      return <Button size="sm" onClick={onGet}>Get from Library</Button>;
    default:
      return null;
  }
}

/** The confirm step of a switch: what carries over, what may not, and the sign-out warning. */
export function SwitchDialog({ from, to, busy, error, onClose, onConfirm }: { from?: EngineInfo; to: EngineInfo; busy: boolean; error?: string; onClose: () => void; onConfirm: () => void }) {
  const c = switchCopy(from, to);
  const stale = stalenessOf(to);
  return (
    <Dialog title={c.title} sub={c.lead} width={500} onClose={onClose} label={c.label}
      footer={<><Button onClick={onClose} disabled={busy}>{c.keep}</Button><Button kind="primary" onClick={onConfirm} disabled={busy}>{busy ? "Switching…" : c.confirm}</Button></>}>
      <div>
        <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Comes with you</div>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-15) var(--sp-3)", fontSize: "var(--fs-body)" }}>
          {c.carries.map((t) => <li key={t} style={{ display: "flex", gap: 7, alignItems: "center" }}><span style={{ color: "var(--ok-ink)", display: "flex" }}><Icon name="check" size={13} /></span>{t}</li>)}
        </ul>
      </div>
      <div>
        <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>May not come with you</div>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-15)", fontSize: "var(--fs-body)" }}>
          {c.mayNot.map((t) => <li key={t} style={{ display: "flex", gap: 7, alignItems: "flex-start" }}><span style={{ color: "var(--warn-ink)", display: "flex", paddingTop: "var(--sp-05)" }}><Icon name="warn" size={13} /></span>{t}</li>)}
        </ul>
      </div>
      {stale && <Banner tone="warn" role="note" attrs={{ "data-testid": "switch-stale" }}>{stale.text} {staleAdvice(stale, shortName(to), false)}</Banner>}
      {c.warning && <Banner tone="warn" role="note">{c.warning}</Banner>}
      {c.notes.map((t) => <Banner key={t} tone="info" role="note" attrs={{ "data-testid": "switch-note" }}>{t}</Banner>)}
      <ErrorNote error={error} />
    </Dialog>
  );
}


/**
 * Engine per site (ENG-07): every rule the Browser's site menu saved, with Remove. Reads and edits the Browser's own store, so a
 * removal is the same as "Stop opening … in …" there; the Browser re-reads its rules when the store changes.
 */
export function SiteRulesGroup({ io, engines, toast }: { io: SiteRulesIo; engines: EngineInfo[]; toast: (t: string) => void }) {
  const rules = useLoad<SiteRules>(() => loadSiteRules(io), [io]);
  const [shown, setShown] = useState<SiteRules | undefined>();
  const remove = useAction();
  useEffect(() => { if (rules.data) setShown(rules.data); }, [rules.data]);
  const rows = siteRuleRows(shown ?? rules.data ?? {}, engines);
  const drop = async (host: string) => {
    const next = await remove.run(() => removeSiteRule(io, host));
    if (!next) return;
    setShown(next);
    toast(`${host} opens in the default engine again`);
  };
  return (
    <SettingGroup id="engine-sites" title="Engine per site" sub="Sites you chose to always open in one engine, from the site menu in the Browser" data-testid="engine-sites">
      {rules.error && !rules.data ? (
        <div role="note" class="muted" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", fontSize: "var(--fs-sm)", padding: "var(--sp-2) 0" }}>
          <span style={{ flex: 1 }}>The Browser's site rules could not be read. {rules.error}</span>
          <Button size="sm" onClick={() => void rules.reload()}>Try again</Button>
        </div>
      ) : rules.loading && !rules.data ? (
        <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-2) 0" }}>Reading site rules…</div>
      ) : rows.length === 0 ? (
        <div class="muted" data-testid="engine-sites-empty" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-2) 0" }}>{EMPTY_SITE_RULES}</div>
      ) : (
        <ul aria-label="Engine per site" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {rows.map((r) => (
            <li key={r.host} data-site-rule={r.host}>
              <Setting title={r.host} sub={siteRuleText(r)}
                control={<Button onClick={() => void drop(r.host)} disabled={remove.busy} label={`Remove the rule for ${r.host}`}>Remove</Button>} />
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={remove.error} />
    </SettingGroup>
  );
}

/** What a row or card needs to show and do about updating one engine pack. */
export interface EngineUpdateView {
  state: EngineUpdateState;
  checking: boolean;
  /** The engine is the default: Mini uses Built-in until the new version has downloaded. */
  fallback: boolean;
  /** Install the version on offer, then download it. */
  onUpdate?: () => void;
  onCheck: () => void;
  /** Why the last try failed, in words. */
  failure?: string;
  /** The answer to the last check, or what to do next. */
  note?: string;
}

const howFor = (state: EngineUpdateState): StaleHow | undefined => (state === "available" || state === "working" ? "update" : state === "none" ? "check" : undefined);

/** The one button that moves the pack forward: update it, try again after a failure, or ask whether there is something to update to. */
function UpdateButton({ u, busy }: { u: EngineUpdateView; busy: boolean }) {
  if (u.state === "working") return <Button size="sm" disabled>Updating…</Button>;
  if (u.state === "available" && u.onUpdate) return <Button size="sm" onClick={u.onUpdate} disabled={busy}>{u.failure ? "Try again" : "Update engine"}</Button>;
  // While it checks the button stays enabled (busy, and a press does nothing): a disabled button drops keyboard focus to the page.
  if (u.state === "none") return <Button size="sm" onClick={u.checking ? undefined : u.onCheck} disabled={busy} busy={u.checking}>{u.checking ? "Checking…" : "Check for updates"}</Button>;
  return null;
}

/** The words around the button: that a newer version is out, why the last try failed, what a check found, what the organisation decided. */
function UpdateNotes({ u }: { u: EngineUpdateView }) {
  const line = (text: string, testid: string, live = false) => <div class="muted" data-testid={testid} {...(live ? { role: "status" } : {})} style={{ fontSize: "var(--fs-sm)" }}>{text}</div>;
  return (
    <>
      {(u.state === "available" || u.state === "working") && line("A newer version is available.", "engine-update-available")}
      {u.state === "working" && u.fallback && line("Mini uses Built-in until the new version has downloaded.", "engine-update-fallback")}
      {u.state === "locked" && line("Your organisation has turned off updates for this engine.", "engine-update-locked")}
      {u.note && line(u.note, "engine-update-note", true)}
      {u.failure && <ErrorNote error={u.failure} />}
    </>
  );
}
