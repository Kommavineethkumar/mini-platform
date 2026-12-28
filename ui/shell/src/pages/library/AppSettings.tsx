// App settings page (L3): grants with revoke, settings form from the manifest, exported actions, data, uninstall.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree, Manifest, SettingDef, TrustLine as HostTrustLine } from "@mini/types";
import { Banner, Button, ErrorNote, Field, Icon, localKeys, Locked, Pill, Radio, reducedMotion, Section, SettingRow, Select, Table, TextArea, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { capabilityInfo, capabilitySummary } from "../common/capabilities";
import { hereWords } from "../common/hereWords";
import "../common/techDetails.css";
import { CapabilityMap, useMapRevoke } from "../common/CapabilityMap";
import { FEW_ACTIONS, REVOKED_RESTORABLE, actionWords, actionsByApp, agentUse, andList, endedWords, heldLines, heldSince, lastUsedByAgent, namedActions, notAllowedLines, revokeOneGrant, touchAreas } from "../common/touchMap";
import { labTouch } from "../../state/labs";
import { labLibRollBack, labPremended, labTypedFields } from "../../state/labSignals";
import { probation } from "../../state/probation";
import { appSettingError, planFix } from "../common/fixPlanners";
import { bytes } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import { apps as appsSignal, toast as notify } from "../../state";
import { scopeLabel, scopeParam } from "../common/scopes";
import { shellNavigate } from "../common/shell";
import { AppIcon, BackLink, Body, Chips, ConfirmDialog, ErrorState, Loading, Page, useStagedFix } from "../common/ui";
import { Screenshots } from "./Screenshots";
import { AppWidgets } from "../widgets/Gallery";
import { SurfacePicker } from "../common/SurfacePicker";
import { POLICY_OPTIONS, historyText, policyText, policyValue, type HistoryRow } from "../../state/updatesModel";
import { refreshUpdates } from "../../state/updates";
import { insideApp, kindLabel, type Screenshot } from "./logic";
import { TurnOnBackground } from "./TurnOnBackground";
import { KeepBanner, KeeperValue } from "./KeepLine";
import { keepPlace, useKeeping } from "./keepModel";
import { HostAddOns } from "./AddOnLoad";
import { asksLabel, canAskAbout, openAppAsks } from "../../state/appAsksOpen";
import { hasTour, showAround, TOUR_LABEL } from "../../state/appTour";
import { canCarryOn, canChangeApp, canCustomiseApp, carryOnInBuilder, changeAppInBuilder, customiseAppInBuilder, hasLocalHome, nameAppInBuilder } from "../../state/builderHook";
import { AppAgentTouch } from "./AppAgentTouch";
import { Pairs, usePairs } from "../shared/between";
import { agentsFor, type AppAgentYes } from "./appAgentYeses";
import { FourCells } from "./InstallFlow";
import { AllowAccess, accessLabel } from "./AllowAccess";
import { howLongAsked } from "./accessUse";
import { UsedLately, UsedCell } from "./UsedLately";
import { accessRows, type AccessRow } from "./appAccess";
import { installedCells } from "./reviewCells";
import { DontAllowAll, useDontAllow } from "./DontAllowAll";
import { recentUpdate, updateNote, withUpdateMarks } from "./trialTouch";
import { UpdateTrialNote } from "./UpdateTrialNote";
import { UNDRAWN_RESTORE_BUTTON, restorableUndrawn, restoreStopStays, undrawnAreas, undrawnLedgerText, undrawnRestoreStopped, undrawnRestoredText, undrawnText } from "./areasNote";
import type { RestoreStop } from "./areasNote";
import { AgentUseSection } from "../settings/AgentApps";
import { restoreRefusal, type LedgerAreas } from "../settings/trustLogic";
import { humanError } from "../common/errors";
import { tellAccess, withTold } from "../../frame/touchTold";
import { agentAccess, buildSettings, grantUntil, initialValues, settingsChanged, sideEffectText, sourceText, uninstallSub } from "./logic";
import { isJsonDef, jsonError, rangeHint, typedBuildSettings, typedInitialValues } from "./typedFields";
import { appPartCount, appPartDefs, appPartMarksStatus, appPartSays, type AppPartFilter } from "./appPartFilter";
import { partMarksSay } from "../settings/partMarks";
import { MoreOptions } from "../settings/SettingsUi";
import { OWN_FOCUS, focusIsLost } from "../common/keepPlace";
import { labCountFor } from "../settings/labsGroups";
import { isAppLabKey, isFoldedKey, libraryFormDefs } from "./labKeys";
import "../settings/partFilter.css";

export function AppSettings(props: {
  appId: string; tree: ContextsTree | undefined; onBack: () => void; openApp: (id: string, view?: string, params?: unknown) => void; toast: (t: string) => void; onGone: () => void;
  /**
   * Open at this section and light this row (a manifest `settings` key): "Change it by pointing" at a part inside the app. `at` makes a repeat open light it again.
   * `areas` (round one hundred and forty-five, Open in Library on a stopped widget): light those areas on the map in place of the section.
   */
  focus?: { section: string; row?: string; at?: unknown; areas?: readonly string[] };
  /** Opened from a part that names rows of these settings: show only those rows until the person shows all (appPartFilter.ts). */
  part?: AppPartFilter;
  /** Open the usual Uninstall confirmation once the removal review has loaded (Apps that grow's "Uninstall…"). A new value asks again. */
  askUninstall?: unknown;
  /** Open one line in the Trust ledger (Settings): an agent's yes this page can't revoke with Undo. */
  openLedgerLine?: (lineId: string) => void;
  /**
   * Round one hundred and sixty-nine: open the Trust ledger in Settings, from the line about an area the map does not draw.
   * Round one hundred and seventy-two: with the app and those areas, so the ledger can show their lines.
   */
  openLedger?: (at: LedgerAreas) => void;
  /** Open this app's group in Settings › Labs. */
  openLabs?: (appId: string) => void;
}) {
  const app = useLoad(() => api.app(props.appId), [props.appId, appsSignal.value]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [saved, setSaved] = useState<Record<string, string | boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reviewedInstall, setReviewedInstall] = useState<string | null>(null);
  const uninstalling = useRef(false);
  const uninstallCheckRequired = useRef(false);
  const [uninstallNeedsCheck, paintUninstallNeedsCheck] = useState(false);
  const setUninstallNeedsCheck = (required: boolean) => {
    uninstallCheckRequired.current = required;
    paintUninstallNeedsCheck(required);
  };
  const [purge, setPurge] = useState(false);
  const save = useAction();
  const toggle = useAction();
  const revoke = useAction();
  const uninstall = useAction();
  const updatePolicy = useAction();
  // What it can touch, agents in this app: which exported actions an agent may run without asking, from the Trust ledger.
  const [agentYeses, setAgentYeses] = useState<AppAgentYes[]>([]);
  // Bumped when "Don't allow any of it" struck or put back agent yeses, so Agents in this app reads the ledger again.
  const [agentsRead, setAgentsRead] = useState(0);

  const a = app.data;
  // An app that people here share has somebody who looks after it.
  const keptAt = a ? keepPlace(props.tree, { packageId: a.id, source: a.source }) : undefined, keeping = useKeeping(keptAt);
  // Handed to them, and not in one of their Builders yet: they go on with this very app.
  const mine = Boolean(a && keeping?.isOwner && !keeping.retired && !canChangeApp(a) && canCarryOn(a.id));
  // What it really used, and yeses for one call that wait (access.rs). An older host has no answer: the page is as it was.
  // An app that asks for nothing has used nothing: nothing is read for it.
  const asksAny = !!a?.manifest.capabilities?.length;
  const lately = useLoad(async () => (asksAny ? api.appAccess(props.appId).catch(() => undefined) : undefined), [asksAny, props.appId, appsSignal.value, a?.grants]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) { void lately.reload(); if (a?.grants.some((g) => g.expiresAt && g.expiresAt <= Date.now() && g.grantedBy !== "request")) void app.reload(); } }, 15_000); return () => clearInterval(t); }, [props.appId, a?.grants]);
  const onceFor = (id: string) => lately.data?.once.find((o) => o.capability === id);
  // Round two hundred and sixty-two: the Granted table's Revoke. With What it can touch on, a grant given on a request (a Trust
  // line, `grant:<id>`) is struck through the ledger as the map strikes it (`revokeOneGrant`), so it can be restored from the
  // Trust ledger for 30 days; an install grant, a host without the ledger, and every grant with the lab off are deleted as before.
  // A row is one access: Revoke takes back every yes the app holds for it, so the row then says what is true, Not allowed.
  const revokeRow = async (r: AccessRow) => {
    const done = await revoke.run(async () => {
      if (onceFor(r.id)) await api.forgetOnce(props.appId, r.id);
      let kept = r.held.length > 0;
      let ended: string | undefined;
      const heard = (answer: unknown) => { ended = endedWords(r.id, answer) ?? ended; };
      for (const g of r.held) {
        if (labTouch.peek()) kept = Boolean(await revokeOneGrant(api, g, heard)) && kept;
        else { heard(await api.revokeGrant(g.id)); kept = false; }
      }
      return { kept, ended };
    });
    void app.reload();
    void lately.reload();
    if (done === undefined) return;
    // The app's open views hear it at once, as they do when an area is revoked on the map.
    const told = tellAccess(props.appId, [r.id]);
    props.toast(withTold(done.kept ? REVOKED_RESTORABLE : done.ended ? `Permission revoked. ${done.ended}` : "Permission revoked", a?.manifest.name ?? "The app", told ? await told : false));
  };
  // An access the person declined in a review, or revoked: Allow asks once, with the review's own words (AllowAccess.tsx).
  const [allowing, setAllowing] = useState<string>();
  // From an app's ask ("Choose for how long…", frame/Overlays.tsx): Allow is up at once.
  const wanted = howLongAsked.value;
  useEffect(() => {
    if (!wanted || wanted.appId !== props.appId) return;
    howLongAsked.value = null;
    setAllowing(wanted.id);
  }, [wanted, props.appId]);
  // What it can touch: press a lit tile to revoke, with Undo where the host can put that very grant back.
  const mapRevoke = useMapRevoke({ api, grants: a?.grants ?? [], appId: props.appId, appName: a?.manifest.name ?? props.appId, notify, reload: () => { void app.reload(); }, again: "You can allow it again any time" });
  // "Don't allow any of it": one press takes back every permission given on a request and every agent yes that reaches only
  // this app, with one Undo for 10 minutes.
  // Each area it took is also that tile's own put-back for 10 minutes ("tick an area again"), keyed as the map's revokes are.
  const dontAllow = useDontAllow({ api, appId: props.appId, grants: a?.grants ?? [], appName: a?.manifest.name ?? props.appId, notify, reload: () => { void app.reload(); }, reloadAgents: () => setAgentsRead((n) => n + 1) });
  // "Last used" on lit tiles: the host logs capability calls made by an agent only (kind capability.call), so that is
  // what the line says. A host or app without such rows shows no line.
  // The same rows also give "Used versus allowed": how often agents used each capability in the last 30 days.
  const lastUse = useLoad(() => (labTouch.value ? api.activity({ app: props.appId, q: "capability.call", limit: 1000 })
    .then((rows) => ({ last: lastUsedByAgent(rows), use: agentUse(rows, Date.now(), 1000) })).catch(() => undefined) : Promise.resolve(undefined)),
    [props.appId, labTouch.value, a?.grants.length]);
  const active = props.tree?.active;
  const removalReview = a?.uninstallReview;
  const installKey = a?.id === props.appId && !a.required && !app.error && removalReview?.keep && removalReview.purge
    ? JSON.stringify([a.id, scopeParam(a.scope), removalReview.keep, removalReview.purge, active?.account, active?.org, active?.workspace, active?.project])
    : null;
  const liveInstall = useRef(installKey);
  liveInstall.current = installKey;
  useEffect(() => () => { liveInstall.current = null; }, []);
  useEffect(() => {
    if (reviewedInstall && reviewedInstall !== installKey) setReviewedInstall(null);
  }, [reviewedInstall, installKey]);
  // "Uninstall…" on a wilted tile: the same confirmation the Uninstall button opens, never an uninstall by itself.
  const asked = useRef<unknown>(undefined);
  useEffect(() => {
    const ask = props.askUninstall;
    if (ask === undefined || asked.current === ask || !installKey || a?.required || uninstalling.current) return;
    asked.current = ask;
    setPurge(false); setUninstallNeedsCheck(false); uninstall.setError(undefined); setReviewedInstall(installKey);
  }, [props.askUninstall, installKey]);
  const defs: SettingDef[] = a?.manifest.settings ?? [];
  // Pointing opened this page for a part: once it has loaded, bring that section (and row) into view and light it.
  const loaded = !!a;
  useEffect(() => {
    const f = props.focus;
    if (!loaded || !f || typeof document === "undefined") return;
    // Round one hundred and forty-five: the areas a stopped widget names, when the page shows any of them; else as before.
    const t = setTimeout(() => { if (lightAppAreas(document, f.areas ?? []).length === 0) lightAppSetting(document, f.section, f.row); }, 0);
    return () => clearTimeout(t);
  }, [loaded, props.focus?.section, props.focus?.row, props.focus?.at, props.focus?.areas?.join("\n")]);
  // Round one hundred and seventy-five: after Restore access on the line about areas the map does not draw, each area is held
  // again and drawn under Other; once the page has read the grants again, those tiles are lit (never focused: a press revokes).
  const [restored, setRestored] = useState<{ areas: string[] } | null>(null);
  useEffect(() => {
    if (!restored || typeof document === "undefined") return;
    const held = new Set((a?.grants ?? []).filter((g) => g.decision !== "deny").map((g) => g.capability));
    if (!restored.areas.some((id) => held.has(id))) return;
    // Round one hundred and seventy-eight: the line and its Restore access went, so the keyboard is put on the area that came back.
    const t = setTimeout(() => { lightAppAreas(document, restored.areas); landAfterRestore(document, restored.areas); setRestored(null); }, 0);
    return () => clearTimeout(t);
  }, [restored, a?.grants]);
  // Opened from a part (Change it by pointing): only the rows it names show until the person shows all settings. A new open of the
  // page (another part, the same part again, another app) starts from what that open asks for.
  const [partF, setPartF] = useState<AppPartFilter | null>(props.part ?? null);
  // After Show all settings, the part's rows stay marked on the whole page (a dot, and a line naming them above the rows) until the
  // person hides the marks, shows only the part again, or the page is opened anew. It only marks.
  const [marks, setMarks] = useState<AppPartFilter | null>(null);
  useEffect(() => { setPartF(props.part ?? null); setMarks(null); }, [props.appId, props.part?.at, props.focus?.at]);
  const partDefs = partF && a ? appPartDefs(partF, defs) : [];
  const partOnly = !!partF && partDefs.length > 0;
  const markDefs = !partF && marks && a ? appPartDefs(marks, defs) : [];
  // Rows another page of Settings owns stay out of the list, unless pointing at a part has marked them.
  const listed = a ? new Set([...libraryFormDefs(a.id, defs), ...markDefs.filter((d) => !isAppLabKey(a.id, d.key))].map((d) => d.key)) : null;
  const formDefs = listed ? defs.filter((d) => listed.has(d.key)) : defs;
  const partStatus = useRef<HTMLSpanElement>(null);
  // Said once each time a part opens the page, not on every change of a row.
  useEffect(() => {
    const el = partStatus.current;
    if (!el || !partOnly || !partF || !a) return;
    el.textContent = "";
    const t = setTimeout(() => { el.textContent = appPartSays(partF.name, partDefs.length, a.manifest.name); }, 50);
    return () => clearTimeout(t);
  }, [partOnly, partF?.at, partF?.name, a?.id]);
  // Show all settings keeps the person's place: the row the keyboard was on (else the part's first) is lit on the whole page, and
  // the part's rows stay marked there. Show only these goes back the other way, onto the marked row the keyboard was on.
  const relight = useRef<string | null>(null);
  const keyboardRow = () => typeof document !== "undefined" ? document.activeElement?.closest<HTMLElement>("[data-app-setting]")?.dataset.appSetting : undefined;
  const showAllSettings = () => {
    relight.current = keyboardRow() ?? partDefs[0]?.key ?? null;
    setMarks(partF);
    setPartF(null);
  };
  const showOnlyMarked = () => {
    if (!marks) return;
    const on = keyboardRow();
    relight.current = on && markDefs.some((d) => d.key === on) ? on : markDefs[0]?.key ?? null;
    setPartF(marks);
    setMarks(null);
  };
  // Hide marks keeps the keyboard on the page: on the first row that was marked, without lighting it.
  const refocus = useRef<string | null>(null);
  const hideMarks = () => { refocus.current = markDefs[0]?.key ?? null; setMarks(null); };
  useEffect(() => {
    const row = relight.current;
    if (!row || typeof document === "undefined") return;
    relight.current = null;
    lightAppSetting(document, "settings", row);
  }, [partF]);
  useEffect(() => {
    const row = refocus.current;
    if (marks || !row || typeof document === "undefined") return;
    refocus.current = null;
    document.querySelector<HTMLElement>(`[data-app-setting="${row.replace(/["\\]/g, "")}"]`)
      ?.querySelector<HTMLElement>("select, input, button, [role='switch'], [tabindex]")?.focus({ preventScroll: true });
  }, [marks]);
  // Said once when the marks appear, so a screen reader hears which rows are marked as the whole page comes back.
  useEffect(() => {
    const el = partStatus.current;
    if (!el || !marks || partF || !markDefs.length) return;
    el.textContent = "";
    const t = setTimeout(() => { el.textContent = appPartMarksStatus(marks.name, markDefs.map((d) => d.title)); }, 50);
    return () => clearTimeout(t);
  }, [marks, partF, markDefs.length]);
  // Typed fields (labs.typedfields, flow SET-34): JSON settings as JSON text, numbers held to their range.
  const typed = labTypedFields.value;
  const settingsScope = a?.id === props.appId ? JSON.stringify([a.id, a.version, a.scope.kind, a.scope.id, typed,
    active?.account, active?.org, active?.workspace, active?.project]) : null;
  const loadedSettingsScope = useRef<string | null>(null);
  useEffect(() => {
    if (!a || !settingsScope) return;
    const v = (typed ? typedInitialValues : initialValues)(defs, a.settings);
    const sameScope = loadedSettingsScope.current === settingsScope;
    loadedSettingsScope.current = settingsScope;
    // Refresh the saved baseline, keeping text entered after the save started.
    setValues(current => {
      if (!sameScope) return v;
      const next = { ...v };
      for (const key of Object.keys(v)) {
        if (current[key] !== undefined && current[key] !== saved[key]) next[key] = current[key];
      }
      return next;
    });
    setSaved(v); setErrors({});
  }, [settingsScope, JSON.stringify(a?.settings)]);
  // Pre-mended: a saved choice that is no longer one of its options blocks Save; putting that one choice back to its
  // default in the form is staged (fixPlanners.ts). Nothing is saved until Save.
  const choiceErr = labPremended.value && a ? appSettingError(defs, values) : undefined;
  const choiceFix = useStagedFix(a && choiceErr ? planFix(choiceErr, {
    app: a.id, defs, values,
    setValue: (key, v) => { setValues((cur) => ({ ...cur, [key]: v })); setErrors((cur) => { const { [key]: _gone, ...rest } = cur; return rest; }); },
  }) : undefined, choiceErr ? choiceErr.message : undefined);

  if (app.error && !a) return <Page><Body><BackLink label="Library" onClick={props.onBack} /><ErrorState error={app.error} cause={app.cause} onRetry={app.reload} title="Mini cannot load this app’s settings" safe="Nothing about this app was changed. Mini was only reading its settings." /></Body></Page>;
  if (!a) return <Page><Body><BackLink label="Library" onClick={props.onBack} /><Loading /></Body></Page>;

  const m = a.manifest;
  const labCount = labCountFor(a.id);
  const rich = a as typeof a & { kind?: string; listing?: { summary?: string; screenshots?: Screenshot[] } | null; updatePolicy?: { value: string; source: "org" | "person" | "default"; locked: boolean }; updateHistory?: HistoryRow[]; updateError?: { message: string } | null };
  const shots = rich.listing?.screenshots ?? [];
  const inside = insideApp(m);
  const policy = rich.updatePolicy ? { ...rich.updatePolicy, value: policyValue(rich.updatePolicy.value) } : { value: "click" as const, source: "default" as const, locked: false };
  const history = rich.updateHistory ?? [];
  // What it can touch, round sixty-one: what the update to this version added, marked on the map while it is recent.
  const held = labTouch.value ? heldLines(m.capabilities, a.grants) : [];
  const now = Date.now();
  const recent = labTouch.value ? recentUpdate(history, a, probation.value, now) : undefined;
  const trialNote = recent ? updateNote(recent, m.name, held, now, labLibRollBack.value) : undefined;
  const access = accessRows(a as typeof a & { firstParty?: boolean }, now);
  const mapLines = labTouch.value ? withUpdateMarks([...held, ...notAllowedLines(m.capabilities, held, access.filter((r) => r.asked && !r.allowed).map((r) => r.id))], recent) : [];
  // Round one hundred and sixty-nine: an area a stopped widget names that the map does not draw (no fixed tile, and no longer
  // held, so no "Other" tile either) gets one plain line in Granted in place of nothing lit.
  const undrawn = labTouch.value ? undrawnAreas(props.focus?.areas, m.capabilities, new Set(touchAreas(mapLines).flatMap((x) => x.tiles.map((t) => t.id)))) : [];
  const undrawnSays = undrawnText(undrawn, m.name);
  const defaultView = m.views.find((v) => v.default) ?? m.views[0];

  const doSave = async () => {
    const { payload, errors: errs } = (typed ? typedBuildSettings : buildSettings)(defs, values);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const ok = await save.run(() => api.saveSettings(a.id, payload));
    if (ok !== undefined) { setSaved(values); props.toast("Settings saved"); void app.reload(); }
  };

  // The app's own settings, every row or only a part's (Save still saves every row, so nothing hidden is lost). On the whole page,
  // the rows of the part it was opened from are marked, with a line naming them.
  const marked = new Set(markDefs.map((d) => d.key));
  const markWords = marks ? partMarksSay(marks.name, markDefs.map((d) => d.title)) : "";
  const appKey = a?.id ?? "";
  const settingsSection = (shown: SettingDef[]) => (
    <div data-app-section="settings"><Section title="Settings" right={<Button kind="primary" size="sm" disabled={save.busy || !settingsChanged(defs, saved, values) && !defs.some((d) => d.type === "secret" && values[d.key])} onClick={doSave}>{save.busy ? "Saving…" : "Save"}</Button>}>
      {labPremended.value && choiceFix && <ErrorState title="A setting is no longer one of its options" error={choiceFix.message} fix={choiceFix} />}
      {markWords && (
        <div class="app-part-marks" data-part-note="">
          <p class="set-part-note"><span class="set-part-dot" aria-hidden="true" />{markWords}</p>
          <button type="button" class="btn ghost sm" onClick={showOnlyMarked}>Show only these</button>
          <button type="button" class="btn ghost sm" onClick={hideMarks}>Hide marks</button>
        </div>
      )}
      <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
        {shown.filter((d) => !isFoldedKey(appKey, d.key)).map((d, i) => <div data-app-setting={d.key} data-part-mark={marked.has(d.key) ? "" : undefined}><SettingField def={d} first={i === 0} typed={typed} marked={marked.has(d.key)} value={values[d.key] ?? ""} error={errors[d.key]} onChange={(v) => setValues((current) => ({ ...current, [d.key]: v }))} /></div>)}
        {(() => {
          const folded = shown.filter((d) => isFoldedKey(appKey, d.key));
          return folded.length > 0 && (
            <MoreOptions name="app-settings" open={folded.some((d) => marked.has(d.key) || props.focus?.row === d.key)}>
            {folded.map((d) => <div data-app-setting={d.key} data-part-mark={marked.has(d.key) ? "" : undefined}><SettingField def={d} first={false} typed={typed} marked={marked.has(d.key)} value={values[d.key] ?? ""} error={errors[d.key]} onChange={(v) => setValues((current) => ({ ...current, [d.key]: v }))} /></div>)}
            </MoreOptions>
          );
        })()}
      </div>
      <ErrorNote error={save.error} />
    </Section></div>
  );

  const doUninstall = async () => {
    const proof = purge ? removalReview?.purge : removalReview?.keep;
    if (!proof || !reviewedInstall || reviewedInstall !== liveInstall.current || uninstalling.current || uninstallCheckRequired.current) return;
    uninstalling.current = true;
    try {
      const receipt = await uninstall.run(() => api.uninstallReviewed(a.id, scopeParam(a.scope), proof, purge)) as {
        removed?: unknown; scope?: typeof a.scope; purged?: unknown;
      } | null | undefined;
      if (liveInstall.current !== reviewedInstall) return;
      if (receipt?.removed !== a.id || receipt.scope?.kind !== a.scope.kind || receipt.scope?.id !== a.scope.id || receipt.purged !== purge) {
        if (receipt !== undefined) uninstall.setError("Mini could not confirm this removal. Check installation before trying again.");
        setUninstallNeedsCheck(true);
        return;
      }
      setReviewedInstall(null);
      props.toast(purge ? `${m.name} and its data were removed` : `${m.name} uninstalled. Its data is kept for 30 days.`);
      props.onGone();
    } finally { uninstalling.current = false; }
  };

  return (
    <Page>
      <Body max={900}>
        <BackLink label="Library" onClick={props.onBack} />
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-35)" }}>
          <AppIcon appId={a.id} name={m.name} category={m.category} size={48} />
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <h1 class="t-head" style={{ margin: 0 }}>{m.name}</h1>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{kindLabel(rich as never)} · {/^made /i.test(m.publisher.name) ? m.publisher.name : `Made by ${m.publisher.name}`} · Version {a.version}</div>
          </div>
          {a.source === "dev" && <Pill kind="progress">Dev</Pill>}
          {!a.enabled && <Pill>Off</Pill>}
          {canChangeApp(a) && <Button onClick={() => { changeAppInBuilder(a.id); }}>Change in Builder</Button>}
          {mine && keeping && <Button onClick={() => { carryOnInBuilder(a.id, keeping.name, keeping.newest ?? ""); }}>Change in Builder</Button>}
          {canChangeApp(a) && <Button onClick={() => { nameAppInBuilder(a.id); }}>Name and icon</Button>}
          {canCustomiseApp(a) && (!canChangeApp(a) || !hasLocalHome(a.id)) && (
            <Button onClick={() => { customiseAppInBuilder(a); }}>
              {canChangeApp(a) || mine ? "Customise a copy" : "Customise in Builder"}
            </Button>
          )}
          {hasTour(a) && a.enabled && <Button onClick={() => { showAround(a.id); }}>{TOUR_LABEL}</Button>}
          {canAskAbout(a) && <Button onClick={() => { openAppAsks(a.id); }}>{asksLabel(a.id)}</Button>}
          <Button disabled={!defaultView || !a.enabled} onClick={() => defaultView && props.openApp(a.id, defaultView.id)}>Open</Button>
          {a.required ? <Locked text="Required by your organisation" /> : <Button kind="danger" disabled={!installKey || app.loading || uninstall.busy} onClick={() => {
            if (!installKey || uninstalling.current) return;
            setPurge(false); setUninstallNeedsCheck(false); uninstall.setError(undefined); setReviewedInstall(installKey);
          }}>Uninstall</Button>}
        </div>
        {!a.required && !app.loading && !installKey && <div class="muted">This Host did not provide a removal review. Refresh app settings or update Mini before uninstalling.</div>}
        <span ref={partStatus} class="sr-only" role="status" aria-live="polite" aria-atomic="true" />
        {partOnly && partF ? (
          // biome-ignore lint/a11y/useSemanticElements: a part's rows of the page, not a form of its own; the tests find it by role="group"
          <div class="app-part" role="group" aria-labelledby={`app-part-h-${a.id.replace(/[^\w-]/g, "_")}`} data-testid="app-part"
            onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); showAllSettings(); } }}>
            <div class="app-part-h">
              <span id={`app-part-h-${a.id.replace(/[^\w-]/g, "_")}`} class="app-part-n">{partF.name}</span>
              <span class="app-part-c">{appPartCount(partDefs.length)}</span>
            </div>
            {settingsSection(partDefs)}
            <button type="button" class="btn ghost sm app-part-all" onClick={showAllSettings}><Icon name="list" size={13} />Show all settings</button>
          </div>
        ) : <>
        {m.description && <div class="muted" style={{ fontSize: "var(--fs-body)", marginTop: -6 }}>{m.description}</div>}
        {keptAt && keeping && <KeepBanner at={keptAt} keeping={keeping} installed />}
        {m.background && a.enabled && <TurnOnBackground appId={a.id} />}

        {/* First what a person comes here to change, then what the app can reach. What it looks like and is made of comes last. */}
        {formDefs.length > 0 && settingsSection(formDefs)}

        <div data-app-section="granted"><Section title="Access" sub="What it asks to use. A change counts at once.">
          {labTouch.value && (
            <div class="card lib-touch" style={{ padding: "var(--sp-3) var(--sp-35)" }}>
              {trialNote && <UpdateTrialNote note={trialNote} />}
              {undrawnSays && (
                <div {...OWN_FOCUS} class="app-areas-note" data-areas-note="" data-testid="areas-note">
                  <p>{undrawnSays}</p>
                  {props.openLedger && <UndrawnLedger appId={a.id} appName={m.name} areas={undrawn} opened={props.focus?.at} open={props.openLedger} toast={props.toast} onRestored={(back) => { setRestored({ areas: back }); void app.reload(); }} />}
                </div>
              )}
              <CapabilityMap brief keep={props.focus?.areas} lines={mapLines} appName={m.name} busy={revoke.busy || mapRevoke.busy || dontAllow.busy} onRevoke={(id) => { void mapRevoke.revoke(id); }} onAllow={setAllowing}
                recent={mapRevoke.recent} taken={mapRevoke.taken} lastUsed={lastUse.data?.last} use={lastUse.data?.use} heldSince={heldSince(a.grants)} />
              {/* The Installed view's four cells (portal.html#touch): what a press here does, and what Mini can put back. Only says. */}
              <FourCells testid="installed-cells" label="Revoking here, in four cells" cells={installedCells({
                lines: held, grants: a.grants, where: scopeLabel(a.scope, props.tree), scopeKind: a.scope.kind,
                pending: mapRevoke.recent.filter((r) => r.onUndo && !r.undoing).map((r) => r.id), held: dontAllow.held, heldAgents: dontAllow.heldAgents,
              })} />
              <DontAllowAll appName={m.name} grants={a.grants} agents={agentYeses} state={dontAllow} busy={revoke.busy || mapRevoke.busy} />
            </div>
          )}
          {labTouch.value && <ErrorNote error={mapRevoke.error} />}
          {labTouch.value && <ErrorNote error={dontAllow.error} />}
          <ErrorNote error={revoke.error} />
          <UsedLately appName={m.name} report={lately.data} asks={access.map((r) => r.id)} />
          <div class="lib-access"><Table
            empty={<div class="muted" style={{ padding: "var(--sp-25) var(--sp-05)", fontSize: "var(--fs-sm)" }}>It asks for nothing you need to allow.</div>}
            rows={access}
            columns={[
              // The plain name leads, with what it is for under it; the exact id is the name's tip, for whoever needs it. The cell
              // wraps, so in a narrow pane the decision and its button stay in sight.
              { key: "cap", title: "Permission", render: (r) => {
                const c = m.capabilities.find((x) => x.id === r.id);
                const i = capabilityInfo(r.id, c);
                // Which actions of other apps: the map's own sentence, and past a few, every one of them listed by app under it.
                const only = namedActions({ id: r.id, constraints: c });
                return <span class="lib-cap"><b title={r.id}>{i.title}</b><span class="muted" title={only.length ? only.join(", ") : undefined}>{hereWords(only.length ? actionWords(only) : i.sentence)}</span>
                  {only.length > FEW_ACTIONS && <EachAction ids={only} />}</span>;
              } },
              { key: "dec", title: "Decision", render: (r) => onceFor(r.id) && !r.allowed ? <Pill kind="ok">Next time only</Pill> : <Pill kind={!r.allowed ? "neutral" : r.grant?.decision === "allow" ? "ok" : "warn"}>{!r.allowed ? "Not allowed" : r.grant?.decision === "allow" ? "Allowed" : "Asks"}</Pill> },
              ...(lately.data ? [{ key: "used", title: "Used", render: (r: AccessRow) => <UsedCell use={lately.data?.uses.find((u) => u.capability === r.id)} /> }] : []),
              // A yes for a while says when it ends.
              ...(access.some((r) => r.allowed && r.grant?.expiresAt) ? [{ key: "until", title: "Until", render: (r: AccessRow) => (r.allowed ? grantUntil(r.grant?.expiresAt) : "") }] : []),
              { key: "rev", title: "", align: "right", width: 80, render: (r) => (r.allowed || onceFor(r.id)
                ? <Button size="sm" kind="ghost" label={accessLabel("Revoke", r.id)} disabled={revoke.busy} onClick={() => { void revokeRow(r); }}>Revoke</Button>
                : r.asked && <Button size="sm" label={accessLabel("Allow", r.id)} disabled={revoke.busy} onClick={() => setAllowing(r.id)}>Allow</Button>) },
            ]} /></div>
          {allowing && <AllowAccess appId={a.id} appName={m.name} id={allowing} asked={m.capabilities.find((c) => c.id === allowing)} toast={props.toast}
            onAllowed={() => { void app.reload(); void lately.reload(); }} onClose={() => setAllowing(undefined)} />}
        </Section></div>

        <WithMadeApps appId={a.id} toast={props.toast} />

        <div data-app-section="updates"><Section title="Updates" sub={policyText(policy)}>
          <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
            <SettingRow first title="How this app updates" sub={policy.locked ? "Your organisation decides this." : undefined}
              control={policy.locked ? <Locked text={POLICY_OPTIONS.find((o) => o.value === policy.value)?.label ?? policy.value} />
                : <div class="app-row-ctl"><Select ariaLabel="How this app updates" width={230} value={policy.value} onChange={async (v) => { const ok = await updatePolicy.run(() => api.setUpdatePolicy(a.id, v as never)); if (ok !== undefined) { void app.reload(); void refreshUpdates(); } }} options={POLICY_OPTIONS} /></div>} />
          </div>
          <ErrorNote error={updatePolicy.error} />
          {/* A past failure that stands until the next update: page content (a note), not news read out on every visit. */}
          {rich.updateError && <Banner tone="danger" role="note">The last update did not work: {rich.updateError.message}</Banner>}
          <div data-testid="update-history">
            <div class="cap" style={{ margin: "var(--sp-15) 0" }}>Update history</div>
            {history.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No updates yet.</div>
              : history.map((h, i) => <div style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", padding: "var(--sp-1) 0", borderTop: i ? "1px solid var(--hair)" : undefined }}><span style={{ flex: 1 }}>{historyText(h)}</span>{h.at && <span class="muted num">{new Date(h.at).toLocaleDateString()}</span>}</div>)}
          </div>
        </Section></div>

        <div data-app-section="surfaces"><SurfacePicker appId={a.id} toast={props.toast} /></div>
        {/* Add-on performance warning (labs.addonperf): this app's add-ons, their open frames and switches, and the warning at three. */}
        <HostAddOns hostId={a.id} hostName={m.name} openApp={props.openApp} toast={props.toast} onChanged={() => { void app.reload(); }} />
        {(m.widgets?.length ?? 0) > 0 && <div data-app-section="widgets"><Section title="Widgets" sub="Small live views of this app. Add them to the top bar, the sidebar or the Dashboard."><AppWidgets appId={a.id} tree={props.tree} /></Section></div>}
        {shots.length > 0 && <Section title="Screenshots"><Screenshots shots={shots} /></Section>}
        {inside.length > 0 && <Section title="Inside this app"><ul data-testid="inside-app" style={{ margin: 0, paddingLeft: "var(--sp-4)", fontSize: "var(--fs-sm)" }}>{inside.map((t) => <li>{t}</li>)}</ul></Section>}

        {/* Action ids are technical: the list sits behind one press, each action's title first and its id under it. */}
        <MoreOptions summary="Technical details" name="actions"><Section title="Actions it exports" sub="What people, agents and the CLI can call.">
          {m.actions.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>It exports no actions.</div> : (
            <div>
              {m.actions.map((act) => {
                const acc = agentAccess(act.sideEffect);
                // A standing yes makes "Asks" not the whole truth: say who may run it without asking (lab only).
                const free = labTouch.value ? agentsFor(act.id, agentYeses) : [];
                return (
                  <div class="lib-act">
                    <div class="lib-act-t">
                      <b>{act.title}</b>
                      {act.description && <span class="muted">{act.description}</span>}
                      <span class="mono muted">{act.id}</span>
                      {free.length > 0 && <span data-testid="action-agent-free" class="lib-act-free">{andList(free)} {free.length === 1 ? "runs" : "run"} it without asking, from your yes.</span>}
                    </div>
                    <div class="lib-act-r"><Pill kind={acc.kind}>{acc.text}</Pill><span class="muted">{sideEffectText(act.sideEffect)}</span></div>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
          {!app.loading && !app.error && a.id === props.appId && m.id === a.id && m.version === a.version && <AppConnections manifest={m} />}
          {m.capabilities.length > 0 && <Section title="Permission names" sub="As the app's manifest writes them."><Chips items={m.capabilities.map((c) => c.id)} /></Section>}
        </MoreOptions>

        {props.openLabs && labCount > 0 && (
          <div data-app-section="labs"><Section title="Experiments" sub={`New ideas for ${m.name}, each with its own switch.`}>
            <div class="card app-labs" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
              <SettingRow first title={labCount === 1 ? "1 experiment in Labs" : `${labCount} experiments in Labs`} control={<Button onClick={() => props.openLabs?.(a.id)}>See experiments</Button>} />
            </div>
          </Section></div>
        )}

        {/* What agents may do here, and under it what they may do without asking: one place for both. */}
        <AgentUseSection app={{ id: a.id, name: m.name, actions: m.actions }} />
        {labTouch.value && <AppAgentTouch appId={a.id} appName={m.name} actions={m.actions} onYeses={setAgentYeses} onOpenLine={props.openLedgerLine} readAgain={agentsRead} />}

        <div data-app-section="data"><Section title="Data">
          <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
            <SettingRow first title="Stored on this computer" sub={a.storageBytes === undefined ? "Size not reported" : `${bytes(a.storageBytes)} in its own space`} />
            <SettingRow title="Installed for" sub={scopeLabel(a.scope, props.tree)} />
            <SettingRow title="Comes from" sub={<span class="lib-cap1">{sourceText(a.source)}</span>} />
            {keptAt && keeping && <SettingRow title="Looked after by" sub={<KeeperValue at={keptAt} keeping={keeping} />} />}
            <SettingRow title="Turned on" sub={a.enabled ? "Its views and actions are available." : "Turned off. Its data stays."}
              control={a.required ? <Locked text="Managed" /> : <Toggle label={`Turn on ${m.name}`} on={a.enabled} disabled={toggle.busy} onChange={async (on) => { const ok = await toggle.run(() => api.enable(a.id, on)); if (ok !== undefined) void app.reload(); }} />} />
          </div>
          <ErrorNote error={toggle.error} />
        </Section></div>
        {/* The map under Access says this and more. */}
        {!labTouch.value && m.capabilities.length > 0 && <Section title="What it asks to use"><p data-testid="capability-summary" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{capabilitySummary(m.capabilities)}</p></Section>}
        </>}
      </Body>

      {reviewedInstall && reviewedInstall === installKey && (
        <ConfirmDialog title={`Uninstall ${m.name}?`} sub={uninstallSub(a, props.tree)} confirm={purge ? "Uninstall and delete data" : "Uninstall"} danger busy={uninstall.busy} disabled={uninstallNeedsCheck} error={uninstall.error}
          onConfirm={doUninstall} onClose={() => { if (!uninstalling.current) setReviewedInstall(null); }}>
          <fieldset disabled={uninstall.busy || uninstallNeedsCheck} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)", margin: 0, padding: 0, border: 0 }}>
            <Radio name="purge" checked={!purge} onChange={() => { if (!uninstalling.current) setPurge(false); }} label={<b style={{ fontWeight: "var(--fw-semibold)" }}>Keep my data</b>} sub="It stays on this computer for 30 days, so reinstalling brings it back." />
            <Radio name="purge" checked={purge} onChange={() => { if (!uninstalling.current) setPurge(true); }} label={<b style={{ fontWeight: "var(--fw-semibold)" }}>Delete my data now</b>} sub={`Everything ${m.name} saved here${a.storageBytes ? ` (${bytes(a.storageBytes)})` : ""} is erased, its settings too. This cannot be undone.`} />
          </fieldset>
          {uninstallNeedsCheck && <Button size="sm" onClick={() => {
            setReviewedInstall(null);
            void app.reload();
          }}>Check installation</Button>}
        </ConfirmDialog>
      )}
    </Page>
  );
}

type LinkDeclaration = { id: string; spec: string; optional: boolean };

/** Read manifest data only. A malformed list is not proof that the app declares nothing. */
function declaredLinks(raw: unknown, value: "version" | "range"): LinkDeclaration[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const links: LinkDeclaration[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    const { id, optional } = row;
    const spec = row[value];
    if (typeof id !== "string" || !id.trim() || typeof spec !== "string" || !spec.trim() || seen.has(id) ||
        (value === "range" && optional !== undefined && typeof optional !== "boolean")) return null;
    seen.add(id);
    // LinkConsume declares an optional link unless it explicitly sets optional: false.
    links.push({ id, spec, optional: optional !== false });
  }
  return links;
}

/** An installed manifest declares interfaces, not whether this device can use them. */
function AppConnections({ manifest }: { manifest: Pick<Manifest, "schema" | "provides" | "consumes"> }) {
  if (manifest.provides === undefined && manifest.consumes === undefined) return null;
  const offers = declaredLinks(manifest.provides, "version");
  const uses = declaredLinks(manifest.consumes, "range");
  if (manifest.schema !== "mini.app/v1" || !offers || !uses) return (
    <Section title="App connections">
      <p class="muted" style={{ margin: 0 }}>Connection declarations could not be read for this installed version.</p>
    </Section>
  );
  if (offers.length === 0 && uses.length === 0) return null;
  const list = { margin: 0, paddingInlineStart: "var(--sp-4)", overflowWrap: "anywhere" } as const;
  return (
    <div data-testid="app-connections" style={{ marginTop: "var(--sp-3)" }}>
      <Section title="App connections">
        <p class="muted" style={{ margin: 0 }}>Declared by this installed version. Availability and permissions aren’t checked here.</p>
        {offers.length > 0 && <div>
          <h4 class="cap" style={{ margin: 0 }}>Offers to other apps</h4>
          <ul style={list}>{offers.map((link) => <li key={link.id}><code>{link.id}</code> · Version {link.spec}</li>)}</ul>
        </div>}
        {uses.length > 0 && <div>
          <h4 class="cap" style={{ margin: 0 }}>Looks for in other apps</h4>
          <ul style={list}>{uses.map((link) => <li key={link.id}><code>{link.id}</code> · Version range {link.spec} · {link.optional ? "Optional" : "Required"}</li>)}</ul>
        </div>}
      </Section>
    </div>
  );
}

/** A choice as a person reads it: a plain lower-case word from the manifest ("recent", "most-used") as "Recent", "Most used". Anything else (a name, a code, a model) is shown as written. */
export const optionLabel = (o: string): string => (/^[a-z]{2,}(?:[-_ ][a-z]+)*$/.test(o) ? `${o.charAt(0).toUpperCase()}${o.slice(1).replace(/[-_]/g, " ")}` : o);

/** One generated settings field (L3). */
export function SettingField({ def, value, error, first, typed, marked, onChange }: { def: SettingDef; value: string | boolean; error?: string; first?: boolean; typed?: boolean;
  /** One of the rows of the part this page was opened from (Change it by pointing): a small dot before its title. Only a mark. */
  marked?: boolean; onChange: (v: string | boolean) => void }) {
  const title = marked ? <><span class="set-part-dot app-part-mark" aria-hidden="true" />{def.title}</> : def.title;
  // An app writes its keys for every computer ("⇧⌘Space by default"): show the ones this computer has.
  const about = def.description === undefined ? undefined : localKeys(def.description);
  if (typed && isJsonDef(def)) {
    // Save checks this same parse error; the warning always follows the current draft.
    const shown = jsonError(String(value));
    return (
      <div>
        <SettingRow first={first} title={title} sub={about ?? "JSON"} control={
          <div class="app-row-ctl"><div style={{ width: 260, maxWidth: "100%" }}><TextArea ariaLabel={def.title} mono rows={4} value={String(value)} onInput={onChange} invalid={!!shown} /></div></div>} />
        {shown && <div role="alert" data-testid="json-error" class="hint" style={{ color: "var(--danger-ink)", marginTop: "calc(-1 * var(--sp-2))", paddingBottom: "var(--sp-2)" }}>{shown}</div>}
      </div>
    );
  }
  if (isJsonDef(def)) {
    // The lab is off: the setting is named, so nothing seems to be missing, but there is no box that could save text over it.
    return <SettingRow first={first} title={title} sub={def.description} control={
      <span class="muted" data-testid="json-lab-off">To change this, turn on “JSON and number ranges in app settings” in Settings › Advanced › Labs.</span>} />;
  }
  const range = typed ? rangeHint(def) : undefined;
  if (def.type === "boolean") {
    return <SettingRow first={first} title={title} sub={about} control={<Toggle label={def.title} on={Boolean(value)} onChange={onChange} />} />;
  }
  const control = <div class="app-row-ctl">{def.type === "enum"
    ? <Select ariaLabel={def.title} width={220} value={String(value)} onChange={onChange} options={(def.options ?? []).map((o) => ({ value: o, label: optionLabel(o) }))} />
    : <Field ariaLabel={def.title} width={def.type === "number" ? 96 : 220} type={def.type === "secret" ? "password" : "text"} value={String(value)} onInput={onChange} error={error}
        placeholder={def.type === "secret" ? "Stored in the vault" : undefined} />}</div>;
  return (
    <div>
      <SettingRow first={first} title={title} sub={range ? [about, range].filter(Boolean).join(" · ") : about ?? (def.type === "secret" ? "Stored in the vault. Leave empty to keep the current value." : undefined)} control={control} />
      {error && def.type === "enum" && <div class="hint" role="alert" style={{ color: "var(--danger-ink)", marginTop: -8, paddingBottom: "var(--sp-2)" }}>{error}</div>}
    </div>
  );
}

/**
 * Bring a section of the app's settings page into view and light it; with `row` (a manifest `settings` key) light that row and put
 * the keyboard on its control. A section the page does not show (an app with no settings) lights nothing. Returns what was lit.
 */
export function lightAppSetting(root: ParentNode, section: string, row?: string, ms = 1800): HTMLElement | null {
  const clean = (s: string) => s.replace(/["\\]/g, "");
  const sec = root.querySelector<HTMLElement>(`[data-app-section="${clean(section)}"]`);
  const rowEl = row && section === "settings" ? sec?.querySelector<HTMLElement>(`[data-app-setting="${clean(row)}"]`) ?? null : null;
  const el = rowEl ?? sec;
  if (!el) return null;
  el.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  el.classList.remove("app-set-flash");
  void el.offsetWidth; // restart the animation when the same row is lit twice
  el.classList.add("app-set-flash");
  setTimeout(() => el.classList.remove("app-set-flash"), ms);
  rowEl?.querySelector<HTMLElement>("select, input, button, [role='switch'], [tabindex]")?.focus({ preventScroll: true });
  return el;
}

/** Every action of other apps an app may use, by app and in words; the exact id is each one's tip. */
export function EachAction({ ids }: { ids: readonly string[] }) {
  return (
    <details class="tech-disc lib-each" data-testid="each-action">
      <summary>{`Show all ${ids.length}`}</summary>
      <dl>{actionsByApp(ids).map(({ app, actions }) => (
        <div key={app}><dt>{app.charAt(0).toUpperCase() + app.slice(1)}</dt><dd>{actions.map((x, n) => <span key={x.id} title={x.id}>{n > 0 ? ", " : ""}{x.words}</span>)}</dd></div>
      ))}</dl>
    </details>
  );
}

/** Round one hundred and forty-five: the area ids an open of this page names (`areas` in its params): strings only, each once. */
export function focusAreas(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = [...new Set(raw.filter((a): a is string => typeof a === "string" && a.length > 0 && a.length <= 200))].slice(0, 16);
  return ids.length ? ids : undefined;
}

/**
 * Round one hundred and forty-five: Open in Library on a widget that stopped lands on the areas it stopped for. On the map in
 * Granted, bring the first of those areas the page shows into view, light each of them as a row is lit, and put the keyboard on
 * the first one's put-back when its tile is one ("tick it again"); a tile that would revoke never takes the keyboard. Areas the
 * page does not show are passed by; with none shown it lights nothing and returns an empty list, so the page opens as before.
 * Round one hundred and sixty-nine: the page's line about named areas the map does not draw is lit too, and scrolled to when no
 * tile was found; it never takes the keyboard.
 */
export function lightAppAreas(root: ParentNode, areas: readonly string[], ms = 1800): HTMLElement[] {
  if (!areas.length) return [];
  const clean = (s: string) => s.replace(/["\\]/g, "");
  const sec = root.querySelector<HTMLElement>('[data-app-section="granted"]');
  if (!sec) return [];
  const lit: HTMLElement[] = [];
  for (const id of areas) {
    const el = sec.querySelector<HTMLElement>(`[data-cap="${clean(id)}"]`);
    if (el && !lit.includes(el)) lit.push(el);
  }
  // Round one hundred and sixty-nine: the line about areas the map does not draw is lit with them, and is what comes into view
  // when none of them has a tile.
  const note = sec.querySelector<HTMLElement>("[data-areas-note]");
  if (note) lit.push(note);
  const first = lit[0];
  if (!first) return [];
  first.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  for (const el of lit) {
    el.classList.remove("app-set-flash");
    void el.offsetWidth; // restart the animation when the same area is lit twice
    el.classList.add("app-set-flash");
    setTimeout(() => el.classList.remove("app-set-flash"), ms);
  }
  if (first.matches("button[data-revoked]")) first.focus({ preventScroll: true });
  return lit;
}

/**
 * Round one hundred and seventy-eight: where the keyboard goes after Restore access, once the button it was on has gone (a full
 * restore takes the whole line away; a part-way one can take the button). Only when nothing holds the keyboard any more, so a
 * person who has moved on is never pulled back. While the line is still shown, it lands on the line's first button that can be
 * pressed (Restore access when it is still offered, else Open the Trust ledger). Once the line has gone, it lands on the map's
 * group that holds the first area that came back (Other), never on its tile, since a press on a lit tile takes the access back;
 * Tab then reaches the map's tiles as usual. Returns where it landed, or null when it left the keyboard alone.
 */
export function landAfterRestore(doc: Document, areas: readonly string[]): HTMLElement | null {
  const active = doc.activeElement;
  if (active && !focusIsLost(doc)) return null;
  const sec = doc.querySelector<HTMLElement>('[data-app-section="granted"]');
  if (!sec) return null;
  const clean = (s: string) => s.replace(/["\\]/g, "");
  let to = sec.querySelector<HTMLElement>("[data-areas-note] button:not([disabled])");
  if (!to) {
    for (const id of areas) {
      to = sec.querySelector<HTMLElement>(`[data-cap="${clean(id)}"]`)?.closest<HTMLElement>(".cmap-area") ?? null;
      if (to) break;
    }
    // A group is not a Tab stop; it takes the keyboard from here only, so Tab and the map's arrows work as before.
    if (to && !to.hasAttribute("tabindex")) to.tabIndex = -1;
  }
  to?.focus({ preventScroll: true });
  return to;
}

/**
 * Round one hundred and seventy-two: the words and the button beside the line about an area the map does not draw. The ledger's
 * lines are read once, the way the Trust page reads them (read-only), so the words say plainly when a struck line for that area
 * can be restored; until they are read, or when they can't be, they say "may" as before. The button carries the app and the
 * areas to the ledger, in memory, with the press's time (round one hundred and eighty-one), so a second press lights them again.
 */
function UndrawnLedger(props: { appId: string; appName: string; areas: readonly string[]; opened?: unknown; open: (at: LedgerAreas) => void; toast: (t: string) => void; onRestored: (areas: string[]) => void }) {
  const key = props.areas.join("\n");
  const [lines, setLines] = useState<readonly HostTrustLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  // Round one hundred and eighty-four: a stop part-way keeps the areas it named and the ones that came back, so its words stay
  // when the page reads the app again and those that came back leave the line.
  const [stopped, setStopped] = useState<RestoreStop | null>(null);
  const pressed = useRef(false);
  // Round one hundred and seventy-eight: counts finished presses, so the keyboard is put back once the line shows what came of one.
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (!done || typeof document === "undefined") return;
    const t = setTimeout(() => { landAfterRestore(document, props.areas); }, 0);
    return () => clearTimeout(t);
  }, [done]);
  const read = (live: () => boolean) => api.trust().then((t) => { if (live()) setLines(t?.lines ?? null); }).catch(() => { /* unread: "may" stays */ });
  useEffect(() => {
    let live = true;
    setLines(null);
    setStopped((s) => (restoreStopStays(s, props.areas) ? s : null));
    void read(() => live);
    return () => { live = false; };
  }, [props.appId, key]);
  // A new open of the page starts from what it asks for: the words belong to the press made on the open before.
  const opened = useRef(props.opened);
  useEffect(() => {
    if (opened.current === props.opened) return;
    opened.current = props.opened;
    setStopped(null);
  }, [props.opened]);
  const now = Date.now();
  const said = undrawnLedgerText(lines, props.appId, props.areas, now);
  // Round one hundred and seventy-five: Restore access, on the person's press only, puts back the struck lines the ledger itself
  // would restore (one per area, the last struck), one at a time; a refusal keeps what came back and says why in plain words.
  const restorable = restorableUndrawn(lines, props.appId, props.areas, now);
  const restore = async () => {
    if (pressed.current || !restorable.length) return;
    pressed.current = true;
    setBusy(true); setStopped(null);
    const back: string[] = [];
    let why = "";
    try {
      for (const l of restorable) {
        try { await api.restoreTrust(l.id); back.push(l.action.slice(4)); } catch (e) { why = restoreRefusal(e) ?? humanError(e); break; }
      }
      // Said before the page reads the app again, so the areas that came back leaving the line keep these words.
      if (why) setStopped({ text: undrawnRestoreStopped(props.appName, back, why), named: [...props.areas], back });
      if (back.length) {
        // Round sixty-nine: the app's open views hear that it can reach those areas again (frame/touchTold.ts).
        const tell = tellAccess(props.appId, [], back);
        props.toast(withTold(undrawnRestoredText(props.appName, back), props.appName, tell ? await tell : false));
        props.onRestored(back);
      }
      await read(() => true);
    } finally { pressed.current = false; setBusy(false); setDone((n) => n + 1); }
  };
  return <>
    <p class="muted">{said}</p>
    {restorable.length > 0 && <Button size="sm" disabled={busy} onClick={() => { void restore(); }}>{busy ? "Restoring…" : UNDRAWN_RESTORE_BUTTON}</Button>}
    <Button size="sm" kind={restorable.length ? "ghost" : undefined} onClick={() => props.open({ app: props.appId, areas: [...props.areas], at: Date.now() })}>See what you've allowed</Button>
    {stopped && <div class="app-areas-stopped"><ErrorNote error={stopped.text} /></div>}
  </>;
}

/** What this app may use in apps made in Builder, and what they may use in it: shown only when there is any. */
function WithMadeApps({ appId, toast }: { appId: string; toast: (t: string) => void }) {
  const pairs = usePairs(appId);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void pairs.reload(); }, 15_000); return () => clearInterval(t); }, [pairs.reload]);
  if (!pairs.data?.pairs.length) return null;
  return (
    <div data-app-section="between"><Section title="With other apps" sub="What it may look at or change in other apps, and what they may in it.">
      <Pairs pairs={pairs.data.pairs} props={{ toast, navigate: (page, params) => shellNavigate(page, params) }} reload={pairs.reload} />
    </Section></div>
  );
}
