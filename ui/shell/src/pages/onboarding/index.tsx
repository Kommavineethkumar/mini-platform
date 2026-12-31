// First run (N1). Welcome picks the path with three cards:
//   Just me    -> Quick start (name, a model if one is found, the full starter pack, done in seconds)
//              -> or Customize setup: workspace name, browser engine, starter apps, the agent's model, done
//   My org     -> account, what the organisation manages, engine, apps, model, done
//   A portal   -> start one on this computer in 1 click (or the command for a server), account, managed, engine, apps, model, done
// The recovery key is a non-blocking pill on the last screen (and in Settings, Privacy and data), never a wall.
// Progress (path, step, quick start, picked apps, name) is kept in localStorage, so quitting half-way resumes at the same
// step. Picked apps are installed on the last step, so a quit before it leaves the profile untouched (first run shows again).
import "./onboarding.css";
import "./stage.css";
import { LeadTile } from "../../frame/LeadTile";
import { type ComponentChildren, type ComponentType, createContext, Fragment, isValidElement, toChildArray } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import { Breath, Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, ProgressLine, Segmented, Spinner, StatePanel, Stepper, Tile, useMakesRoom, useScrollEdges } from "@mini/kit";
import { goalMissing, type AccountNode, type CatalogEntry, type StartGoal } from "@mini/types";
import { api, type DataProtectionStatus, type DetectedState, type DetectedView, type EnvProvider, type InstallReview, type MissingApp, type ProviderDiscovery } from "../../api/client";
import { apps as appsSignal, clearSetupDraft, contexts as contextsSignal, patchSetupDraft, refreshApps, refreshContexts, switchContext } from "../../state";
import { setupIsIn } from "../../state/setupDraft";
import { loadContext, onboarded, relaySessionId } from "../../state/store";
import { openBringIn } from "../../frame/bringIn/store";
import { arrivedInvite, takeInvite } from "../../state/joinLink";
import { visibleInterval } from "../../state/visibleInterval";
import { labDoor, labFifteen, labMoving } from "../../state/labSignals";
import { applyFifteen, clearPending, planContext, readPending, savePending } from "../../state/fifteenStore";
import { keptChoices, planFifteen, type ChoiceId, type FifteenAnswers } from "../../state/fifteen";
import { FifteenSentence } from "./Fifteen";
import { humanError } from "../common/errors";
import { agentLimits } from "../common/agentLimits";
import { useAction, useLoad } from "../common/hooks";
import { teamGaps } from "../common/teamLogic";
import { TeamWorkspace } from "../common/TeamWorkspace";
import { JoinResult } from "../common/JoinApps";
import { findActive } from "../common/scopes";
import { type PageProps, leaveOnboarding, leaveOnboardingInPlace, shellNavigate } from "../common/shell";
import { noteBundledApps } from "../../state/bundledApps";
import { goalsNow } from "../../state/startGoals";
import { FirstGoals } from "./FirstGoals";
import { installQueue, type InstallQueue } from "./installQueue";
import { leaveToGoal } from "./leaveToGoal";
import { fallbackIcon, iconSource } from "../common/svg";
import { AppIcon, Code, ErrorState, Loading, Page } from "../common/ui";
import { CombinedReview } from "../common/CombinedReview";
import { ConnectFields, ConnectProgress, useConnect } from "../settings/Accounts";
import { DOOR_CONTINUE, DoorButtons, DoorPanel, doorApplies, useDoorGate } from "../settings/Door";
import { connectDoneText, connectLabel, inviteFields, isLoopbackIp, parseInvite, type ConnectForm } from "../settings/accountsLogic";
import { asMode, AGENT_MODES, type AgentMode, saveSetting } from "../settings/core";
import { currentEngineId, onboardingCards, pickLabel, pickPlan, platformOf } from "../settings/engineLogic";
import { switchWatcher } from "../settings/engineLive";
import { PROVIDER_KINDS, detectedChip, detectedSub, providerBody, validateProvider, kindLabel, type ProviderForm } from "../settings/modelsLogic";
import { installSource } from "../library/logic";
import { ChoiceGroup } from "../settings/SettingsUi";
import { EngineChoice } from "./EngineStep";
import { RecoveryBody, acknowledgeRecovery } from "./Recovery";
import { keyKeeper, needsRecovery } from "./recoveryModel";
import { labBackdrop } from "../../state/labSignals";
import { RequiredAppsReadiness } from "./RequiredAppsReadiness";
import { TeamReady, inTeam } from "./TeamReady";
import { useJoinInvite } from "./JoinInvite";
import { Preview, type PreviewApp, previewView } from "./Preview";
import { LookPicker, OnboardingBackdrop } from "./Backdrop";
import {
  DEFAULT_LISTEN, DEFAULT_WORKSPACE, NO_MODEL_APPS, PROGRESS_KEY, ROW_TEXT, appLine, autoConnectName, dashboardId, defaultSelection, envKeySub, envKeyState, flowOf,
  agentSummary, destinationKey, foundSummary, notReadySummary, groupAgents, groupSummary, hasModel, isConnected, listenProblem, pendingEnvKeys, shownEnvKeys, usableEnvKeys, localEntries, nameProblem, newAccountId, nextStep, parseProgress, pendingApps, pendingAgents, pickAutoConnect, portalCommand, portalUrlOf, prevStep, runtimeLabel, usableAgents,
  settledCount, sortFirstParty, stepInfo, workspacePlan, WELCOME_PATHS, moveChoice, teamDestinations, type JoinedDestination, type AgentGroup, type AutoConnect, type RowState, type Start, type Step,
} from "./logic";

const readProgress = () => { try { return parseProgress(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null")); } catch { return undefined; } };
const writeProgress = (v: unknown) => { try { if (v === null) localStorage.removeItem(PROGRESS_KEY); else localStorage.setItem(PROGRESS_KEY, JSON.stringify(v)); } catch { /* private mode */ } };
/** Forget first-run progress (finished, or started over). */
export const clearOnboardingProgress = () => writeProgress(null);

/** Resolve with `fallback` if `p` takes longer than `ms`, so Quick start never waits on a slow probe. */
const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/** Name the local workspace: rename the active one, or create one when there is none. Failures are left to the caller. */
export async function applyWorkspaceName(name: string) {
  const t = name.trim();
  const tree = await api.contexts();
  const plan = workspacePlan(t, tree.local, tree.active.workspace);
  const current = tree.local.find((w) => w.id === tree.active.workspace) ?? tree.local[0];
  if (plan.kind === "rename") await api.updateLocalWorkspace(plan.id, { name: t });
  const ws = plan.kind === "create" ? await api.createLocalWorkspace(t) : current;
  if (ws && !ws.folder) await api.seedWorkspace?.(ws.id).catch(() => undefined);
  await refreshContexts().catch(() => {});
}

/** How long Quick start waits for detected agents that are still being checked. */
const AGENT_WAIT_MS = 8000;
const AGENT_POLL_MS = 500;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Quick start's silent model setup. A detected agent that is ready counts first (Settings, Models shows the same list);
 * while one is still being checked this waits a bounded time, reporting through `onProgress`. Only when no agent is
 * ready does it connect the best provider Mini found, if none is configured. Returns what is connected (for a toast),
 * or `undefined`. Never throws.
 */
export async function autoConnectModel(onProgress?: (line: string | undefined) => void): Promise<string | undefined> {
  try {
    const have = await within(api.providers(), 3000, []);
    let view = await within(api.detected(), 3000, undefined as DetectedView | undefined);
    const deadline = Date.now() + AGENT_WAIT_MS;
    const usable = () => usableAgents(view).length > 0 || usableEnvKeys(view).length > 0;
    const waiting = () => pendingAgents(view).length > 0 || pendingEnvKeys(view).length > 0;
    while (!have.length && !usable() && waiting() && Date.now() < deadline) {
      onProgress?.(pendingAgents(view).length ? `Checking ${agentSummary(pendingAgents(view))}…` : "Checking the API keys in your environment…");
      await sleep(AGENT_POLL_MS);
      view = await within(api.detected(), 3000, view);
    }
    onProgress?.(undefined);
    const ready = usableAgents(view);
    if (ready.length) return agentSummary(ready);
    // A key in the environment is already usable where it is set; nothing is connected or copied for it.
    const keys = usableEnvKeys(view);
    if (keys.length) return agentSummary(keys);
    if (have.length) return undefined;
    const d = await within(api.discoverProviders(), 4000, { runtimes: [] } as ProviderDiscovery);
    const pick = pickAutoConnect(d, have);
    if (!pick) return undefined;
    await api.autoConnectProvider(pick);
    return autoConnectName(d, pick);
  } catch { onProgress?.(undefined); return undefined; }
}

export function OnboardingPage(props: PageProps) {
  // Resume where the person left off, unless onboarding was finished before (then this is the tour, from the start).
  const saved = useMemo(() => (onboarded.value ? undefined : readProgress()), []);
  const [start, setStart] = useState<Start>(saved?.start ?? "me");
  // Recheck the portal on resume. Its one-time operator code only lives in memory.
  const [step, setStep] = useState<Step>(saved?.start === "portal" && saved.step === "account" ? "portal" : saved?.step ?? "welcome");
  const [express, setExpress] = useState<boolean>(saved?.express ?? false);
  const [picked, setPicked] = useState<string[] | undefined>(saved?.apps);
  const [name, setName] = useState<string>(saved?.name ?? DEFAULT_WORKSPACE);
  const [connectedAccount, setConnectedAccount] = useState(saved?.connectedAccount);
  const [joinedDestination, setJoinedDestination] = useState(saved?.joinedDestination);
  const [quickNote, setQuickNote] = useState<string | undefined>();
  const [modelsLooked, setModelsLooked] = useState(0);
  /** The goal in hand on the last step: the picture shows the apps it opens. */
  const [goal, setGoal] = useState<StartGoal | undefined>();
  const [portal, setPortal] = useState<{ initialPortal: string; setupCode?: string; email?: string; password?: string }>();
  const dir = useRef<1 | -1>(1);
  const [cheer, setCheer] = useState(false);
  useEffect(() => { writeProgress({ v: 1, start, step, apps: picked, ...(express ? { express: true } : {}), name, ...(start !== "me" && connectedAccount ? { connectedAccount, joinedDestination } : {}) }); }, [start, step, picked, express, name, connectedAccount, joinedDestination]);
  const go = (s: Step, d: 1 | -1) => { dir.current = d; setStep(s); };
  // With one way to browse there is nothing to pick, so that step is left out; Settings, Browser engine still says why.
  const engines = useLoad(() => api.engines(), []).data;
  const oneWay = !!engines && onboardingCards(engines, platformOf(typeof navigator !== "undefined" ? navigator.userAgent : "")).filter((c) => !c.disabled).length <= 1;
  const without: Step | undefined = oneWay && step !== "engine" ? "engine" : undefined;
  const next = () => go(nextStep(start, step, express, without), 1);
  const back = () => { const p = prevStep(start, step, express, without); if (p) go(p, -1); };
  const info = stepInfo(start, step, express, without);
  const ctx: Ctx = { start, short: express, next, back, toast: props.toast, navigate: props.navigate, info };
  const stepRef = useRef<HTMLFieldSetElement>(null);

  // The locked sidebar beside this page shows each choice before it is applied (state/setupDraft.ts).
  const cat = useLoad(() => api.catalog(), []);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const tree = contextsSignal.value;
  const installedIds = appsSignal.value.map((a) => a.id);
  // The typed name is a preview only until the workspace step saves it, and only for the personal workspace.
  const naming = (step === "welcome" || step === "workspace") && (!tree || tree.local.some((w) => w.id === tree.active.workspace));
  // Quick start never visits the apps step: the last screen installs the full starter pack.
  const wanted = picked ?? (step === "done" ? defaultSelection(localEntries(cat.data ?? [])) : undefined);
  const pending = pendingApps(cat.data ?? [], wanted, installedIds, rows);
  useEffect(() => {
    patchSetupDraft({
      workspaceName: naming ? name : "",
      apps: pending.map((p) => ({ id: p.entry.packageId, name: p.entry.name, icon: iconSource(p.entry.icon)?.url, glyph: fallbackIcon(p.entry.name, p.entry.category), state: p.state })),
    });
  }, [naming, name, pending.map((p) => `${p.entry.packageId}:${p.state}`).join(" ")]);
  useEffect(() => clearSetupDraft, []);

  /** Quick start: straight to the last screen, which installs the starter pack. A model is looked for meanwhile. Personal only. */
  const quickStart = async () => {
    clearPending(); // a sentence kept earlier (then Back) is not what this path asked for
    try { await applyWorkspaceName(name); } catch { /* keeps the default name; Settings can rename it */ }
    setStart("me"); setExpress(true); setPicked(undefined); go("done", 1);
    // Looking for a model can take seconds and nothing on the last screen waits for it, so the person is not made to.
    const connected = await autoConnectModel(setQuickNote);
    if (connected) props.toast(`Connected ${connected}. The agent is ready.`);
    setModelsLooked((n) => n + 1);
  };
  /** A Welcome card's Continue (or For me's Get started): the guided steps of that path, starting with the workspace name. */
  const begin = (s: Start = start) => {
    clearPending(); setExpress(false);
    if (s !== start) { setConnectedAccount(undefined); setJoinedDestination(undefined); setStart(s); }
    go(nextStep(s, "welcome", false, without), 1);
  };
  /** "I have an invite": read it, join, and into the team's workspace. The personal one keeps its usual name and is left alone. */
  const invited = () => {
    clearPending();
    void applyWorkspaceName(name).catch(() => { /* keeps the default name; Settings can rename it */ });
    setConnectedAccount(undefined); setJoinedDestination(undefined);
    setStart("org"); setExpress(true); setPicked(undefined); go("account", 1);
  };
  // Mini was opened by the invite itself (state/joinLink.ts): straight to it, wherever setup is, unless they have joined already.
  const [arrived, setArrived] = useState<string>();
  const waiting = arrivedInvite.value;
  useEffect(() => {
    if (!waiting) return;
    setArrived(takeInvite());
    if (step !== "done" && !connectedAccount) invited();
  }, [waiting]);
  const lookForModel = () => void autoConnectModel(setQuickNote).then(() => setModelsLooked((n) => n + 1));
  /** Fifteen seconds: That's it keeps the sentence for the last step, which installs the starter pack and then applies it. */
  const keepFifteen = (answers: FifteenAnswers, undone: ChoiceId[], startedAt: number) => {
    savePending(answers, undone, startedAt);
    setStart("me"); setExpress(true); setPicked(undefined); go("done", 1);
  };

  // Each step takes focus, except the first paint of a fresh run: the first field when the step has one, else the selected
  // choice (or the first when none is selected) so the arrow keys work at once, else the step itself. Focus is never taken
  // from a field that is showing an error. The heading is announced through a polite live region, since focus on a field
  // or a choice no longer reads it.
  const firstPaint = useRef(true);
  const wide = useWide();
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    const root = stepRef.current;
    const heading = root?.querySelector("h1")?.textContent?.trim();
    setAnnounce(heading && !(firstPaint.current && step === "welcome") ? heading : "");
    if (firstPaint.current) { firstPaint.current = false; if (step === "welcome") return; }
    if (!root || root.contains(document.activeElement) || root.querySelector('[aria-invalid="true"]')) return;
    // Nothing in a closed "More options" can take focus, a field or a choice.
    const open = (q: string) => [...root.querySelectorAll<HTMLElement>(q)].find((f) => !f.closest("details:not([open])"));
    const first =
      open('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not(:disabled), textarea:not(:disabled)') ??
      open('[role="radio"][aria-checked="true"]:not(:disabled)') ??
      open('[role="radio"]:not(:disabled)');
    (first ?? root).focus({ preventScroll: true });
  }, [step]);
  /** Enter anywhere outside a field or control (and with no dialog open) runs the step's primary action. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      // Enter on a focused choice picks it and continues, the same as the step's primary button.
      if (t?.getAttribute?.("role") === "radio" && stepRef.current?.contains(t) && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        e.preventDefault();
        t.click();
        setTimeout(() => stepRef.current?.querySelector<HTMLButtonElement>("[data-onb-primary]:not(:disabled), .onb-foot .btn.primary:not(:disabled)")?.click(), 0);
        return;
      }
      if (t?.closest?.("input, textarea, select, button, a, summary, [role=dialog], [role=menu]") || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const b = stepRef.current?.querySelector<HTMLButtonElement>("[data-onb-primary]:not(:disabled), .onb-foot .btn.primary:not(:disabled)");
      if (b) { e.preventDefault(); b.click(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The window drawn beside the step: the starter pack before anything is picked, then what is picked, then what is in.
  const [looking, setLooking] = useState<Start>(start);
  const installing = step === "done" && !cheer;
  const offered = sortFirstParty(localEntries(cat.data ?? []));
  const pack = picked ?? offered.filter((e) => e.installed || installedIds.includes(e.packageId) || defaultSelection(offered).includes(e.packageId)).map((e) => e.packageId);
  const drawn: PreviewApp[] = offered.filter((e) => e.installed || installedIds.includes(e.packageId) || pack.includes(e.packageId)).map((e) => {
    const has = e.installed || installedIds.includes(e.packageId) || rows[e.packageId] === "installed";
    return { id: e.packageId, name: e.name, state: installing && !has ? "busy" : "on", art: <AppIcon icon={e.icon} packId={e.packageId} name={e.name} category={e.category} size={64} /> };
  });

  const inHand = step === "done" && goal ? { id: goal.id, panes: goal.open.flatMap((o) => { const e = offered.find((x) => x.packageId === o.app); return e ? [{ id: o.app, name: e.name, art: <AppIcon icon={e.icon} packId={e.packageId} name={e.name} category={e.category} size={64} /> }] : []; }) } : undefined;

  const label = step === "welcome" ? "Setup, welcome" : step === "done" ? "Setup, finishing" : `Setup, step ${info.index - 1} of ${info.total - 1}`;
  return (
    <Page ownFocus>
      {labBackdrop.value && <OnboardingBackdrop />}
      <div class={`onb-wrap onb-stage${labBackdrop.value ? " has-backdrop" : ""}`} data-step={step} data-onb-page>
        {labBackdrop.value && step !== "welcome" && <div class="onb-progress" aria-hidden="true"><i style={{ transform: `scaleX(${step === "done" ? 1 : Math.min(1, Math.max(0.04, (info.index - 1) / Math.max(1, info.total - 1)))})` }} /></div>}
        <div class={`card onb-card${wide && stepsOf(start, step, express, without) ? " has-rail" : ""}`}>
          <OnboardingStepper start={start} step={step} express={express} wide={wide} without={without} />
          <SayHeading.Provider value={setAnnounce}>
          <fieldset key={step} ref={stepRef} tabIndex={-1} class={`onb-step ${dir.current > 0 ? "fwd" : "back"}`} aria-label={label}>
            {step === "welcome" && <Welcome {...ctx} next={() => begin()} onPath={begin} onQuick={quickStart} onInvited={invited} onLook={setLooking} catalog={cat.data} installed={installedIds} onFifteen={keepFifteen} />}
            {step === "workspace" && <Workspace {...ctx} name={name} onName={setName} />}
            {step === "engine" && <BrowserEngine {...ctx} />}
            {step === "apps" && <Apps {...ctx} picked={picked} onPick={setPicked} />}
            {step === "model" && <ModelStep {...ctx} />}
            {step === "account" && <Account key={arrived ?? ""} {...ctx} arrived={express ? arrived : undefined} {...(start === "portal" ? portal : undefined)} onConnected={(id, destination) => { setConnectedAccount(id); setJoinedDestination(destination); if (express) lookForModel(); }} />}
            {step === "managed" && <Managed {...ctx} accountId={connectedAccount} joinedDestination={joinedDestination}
              onChoose={(id, dest) => { setConnectedAccount(id); setJoinedDestination(dest); }} />}
            {step === "portal" && <PortalHelp {...ctx} initialLocation={portal?.initialPortal === "" ? "server" : "local"} onConnect={(initialPortal, setupCode, login) => { setPortal((prev) => ({ initialPortal, setupCode, ...(login ?? (prev && prev.initialPortal === initialPortal ? { email: prev.email, password: prev.password } : undefined)) })); next(); }} />}
            {step === "done" && <Done {...ctx} team={start === "org" && express} picked={picked} express={express} onRows={setRows} onCheer={setCheer} onGoal={setGoal} modelNote={quickNote} modelsLooked={modelsLooked} />}
          </fieldset>
          </SayHeading.Provider>
          <div class="sr-only" role="status" data-onb-announce>{announce}</div>
        </div>
        {!labBackdrop.value && <Preview view={inHand ? "goal" : previewView(step, step === "welcome" ? looking : start, installing)} goal={inHand} name={naming ? name : tree?.local.find((w) => w.id === tree.active.workspace)?.name ?? (express && inTeam() ? findActive(tree ?? undefined)?.wsName : undefined) ?? name} apps={drawn} />}
      </div>
    </Page>
  );
}

export interface Ctx { start: Start; /** The short way in, which counts no steps. */ short?: boolean; next: () => void; back: () => void; toast: PageProps["toast"]; navigate: PageProps["navigate"]; info: { index: number; total: number } }

/** Names of the steps, by path: the same step reads differently when you are joining a portal or setting one up. */
const STEP_NAMES: Record<Start, Partial<Record<Step, string>>> = {
  me: { workspace: "Workspace", engine: "Browser", apps: "Apps", model: "Model" },
  org: { workspace: "Workspace", account: "Join", managed: "Your organisation", engine: "Browser", apps: "Apps", model: "Model" },
  portal: { workspace: "Workspace", portal: "Set up portal", account: "Your account", managed: "Your organisation", engine: "Browser", apps: "Apps", model: "Model" },
};

/** The named steps of the chosen path, after Welcome (none for Quick start). Progress is still `mini.onboarding.progress`. */
function stepsOf(start: Start, step: Step, express: boolean, without?: Step): Step[] | undefined {
  const flow = flowOf(start, express, without).slice(1);
  return step === "welcome" || !flow.length || express ? undefined : flow;
}

/** Wide enough for the card to keep its steps in a column beside the content (the card collapses to one column at 720 px). */
const WIDE = "(min-width: 721px)";
function useWide(): boolean {
  const read = () => typeof matchMedia === "function" && matchMedia(WIDE).matches;
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

function OnboardingStepper({ start, step, express, wide, without }: { start: Start; step: Step; express: boolean; wide: boolean; without?: Step }) {
  const flow = stepsOf(start, step, express, without);
  if (!flow) return <div class="onb-dots" aria-hidden="true" />;
  const at = step === "done" ? flow.length : flow.indexOf(step);
  return (
    <div class={wide ? "onb-dots onb-rail" : "onb-dots"}>
      <Stepper label="Setup progress" current={at} orientation={wide ? "vertical" : "horizontal"} steps={flow.map((s) => ({ id: s, label: STEP_NAMES[start][s] ?? s }))} />
    </div>
  );
}

/** A step's buttons in the order they are seen and reached: the one that goes on first, then the ways round it, Back last. */
function inReadingOrder(right: ComponentChildren): ComponentChildren {
  if (!isValidElement(right) || right.type !== Fragment) return right;
  return toChildArray((right.props as { children?: ComponentChildren }).children).reverse();
}

/** Reads a step's heading out. A step can change its heading while it shows (the last one, once it knows the goals). */
const SayHeading = createContext<(title: string) => void>(() => {});

function Frame({ title, sub, children, left, right }: { title: string; sub?: string; children?: any; left?: any; right?: any }) {
  // A step taller than the window scrolls inside it: the cut edge fades (kit .mini-scroll-fade), and the buttons stay in view.
  const body = useRef<HTMLDivElement>(null);
  useScrollEdges(body);
  const say = useContext(SayHeading);
  useEffect(() => say(title), [title]);
  return (
    <>
      <div class="onb-head">
        {left && <div class="onb-where num">{left}</div>}
        <h1 class="t-head">{title}</h1>
        {sub && <p class="muted onb-desc onb-lede">{sub}</p>}
      </div>
      <div ref={body} class="onb-body mini-scroll-fade">{children}</div>
      <div class="onb-foot">{inReadingOrder(right)}</div>
    </>
  );
}
const stepText = (c: Ctx) => c.short ? undefined : `Step ${c.info.index - 1} of ${c.info.total - 1}`;

/** An icon that settles in (scale and blur, no bounce) every time `k` changes: Copy -> Check, Installing -> Ready. */
export const SwapIcon = ({ k, name, size = 13 }: { k: string; name: string; size?: number }) => <span key={k} class="onb-swap" aria-hidden="true"><Icon name={name} size={size} /></span>;

// ------------------------------------------------------------------ welcome: three paths as cards (flow ONB-02)
// For me is the large lead card and starts chosen and open, so Quick start stays one press away. The cards are one radio
// group: the arrow keys (and Home, End), Space or a click choose a card. The chosen one opens in place with its short detail and
// its buttons, so Tab goes from the choice to what it does, and Enter on it runs its first button.
function Welcome(c: Ctx & { onPath: (s: Start) => void; onInvited?: () => void; onLook?: (s: Start) => void; onQuick: () => Promise<void>; catalog?: CatalogEntry[]; installed?: string[]; onFifteen?: (answers: FifteenAnswers, undone: ChoiceId[], startedAt: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Start>(c.start);
  const [restored, setRestored] = useState<Restored>();
  useEffect(() => { c.onLook?.(sel); }, [sel]); // the picture beside the choices follows the one in hand
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // The chosen way opens below its own line: the other ways slide to where it leaves them.
  const paths = useRef<HTMLDivElement>(null);
  useMakesRoom(paths, sel, ".onb-path-more");
  const quick = async () => { if (busy) return; setBusy(true); try { await c.onQuick(); } finally { setBusy(false); } };
  const primary = (v: Start) => { if (busy) return; if (v === "me") void quick(); else if (v === "org" && c.onInvited) c.onInvited(); else c.onPath(v); };
  const onKey = (e: KeyboardEvent, i: number, v: Start) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (sel === v && e.key === "Enter") primary(v); else setSel(v);
      return;
    }
    const n = moveChoice(e.key, i, WELCOME_PATHS.length);
    const to = n === undefined ? undefined : WELCOME_PATHS[n];
    if (n === undefined || !to) return;
    e.preventDefault();
    setSel(to.v);
    refs.current[n]?.focus();
  };
  if (restored) return <RestoredHere restored={restored} />;
  return (
    <div class="onb-hello">
      <h1 class="t-head onb-hero-title">Welcome to Mini</h1>
      <p class="muted onb-desc onb-lede">A calm browser, an agent that asks first, and apps that work together. <span class="onb-ask">How do you want to use it?</span></p>
      <div ref={paths} class="onb-bento" role="radiogroup" aria-label="How do you want to use Mini" data-onb-paths>
        {WELCOME_PATHS.map((p, i) => {
          const on = sel === p.v;
          return (
            <div class={`onb-mode-card onb-path${on ? " on" : ""}${p.lead ? " lead" : ""}${on ? " open" : ""}`} data-path={p.v}>
              {/* biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radio card whose detail opens in place below it, per the ARIA radio group pattern */}
              <button type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} class="onb-mode-hit onb-press" ref={(el) => { refs.current[i] = el; }}
                aria-describedby={on ? `onb-path-${p.v}` : undefined} onClick={() => setSel(p.v)} onKeyDown={(e) => onKey(e as unknown as KeyboardEvent, i, p.v)}>
                <span class="onb-tile" aria-hidden="true"><Icon name={p.icon} size={p.lead ? 18 : 16} /></span>
                <span class="onb-mode-tx"><b>{p.title}{p.lead && <span class="onb-lead-tag">Recommended</span>}</b><span class="muted onb-desc">{p.sub}</span></span>
                <span class="onb-pick" aria-hidden="true"><Icon name="check" size={12} stroke={2} /></span>
              </button>
              {on && (
                <div class="onb-path-more" id={`onb-path-${p.v}`} data-onb-path-open={p.v}>
                  {p.v !== "me" && <p class="muted onb-desc onb-fine">{p.detail}</p>}
                  {p.v === "me" ? (
                    <div class="onb-hello-acts">
                      <button type="button" class="btn primary onb-act onb-press" data-onb-primary data-onb-quick aria-describedby="onb-quick-what" onClick={() => void quick()} disabled={busy}>
                        {busy ? <><Spinner size={12} />Setting up…</> : <>Quick start<Icon name="right" size={13} /></>}
                      </button>
                      <button type="button" class="btn ghost onb-act onb-press" data-onb-guided onClick={() => c.onPath("me")} disabled={busy} aria-describedby="onb-guided-what">Choose each step</button>
                    </div>
                  ) : p.v === "org" && c.onInvited ? (
                    <div class="onb-hello-acts">
                      <button type="button" class="btn primary onb-act onb-press" data-onb-primary data-onb-invited onClick={c.onInvited} disabled={busy}>I have an invite<Icon name="right" size={13} /></button>
                      <button type="button" class="btn ghost onb-act onb-press" data-onb-continue={p.v} onClick={() => c.onPath(p.v)} disabled={busy}>Choose each step</button>
                    </div>
                  ) : (
                    <div class="onb-hello-acts">
                      <button type="button" class="btn primary onb-act onb-press" data-onb-primary data-onb-continue={p.v} onClick={() => c.onPath(p.v)} disabled={busy}>Continue<Icon name="right" size={13} /></button>
                    </div>
                  )}
                  {p.v === "me" && <p class="muted onb-desc onb-fine"><span id="onb-quick-what">{p.detail}</span> <span id="onb-guided-what" class="sr-only">Pick the workspace name, how Mini browses, the starter apps and the model yourself.</span></p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <HaveBackup disabled={busy} onDone={setRestored} />
      {labBackdrop.value && <LookPicker />}
      {labFifteen.value && c.onFifteen && <FifteenSentence entries={c.catalog ?? []} installed={c.installed ?? []} onKeep={c.onFifteen} busy={busy} />}
    </div>
  );
}

/** What came back, in words, and the apps that are not here. */
interface Restored { text: string; missing: MissingApp[] }

/** For someone who comes from another computer: a restore takes the place of the steps. */
function HaveBackup({ disabled, onDone }: { disabled: boolean; onDone: (r: Restored) => void }) {
  const [Restore, setRestore] = useState<ComponentType<{ onClose: () => void; onDone: (text: string, workspaces?: { id: string; name: string }[], missing?: MissingApp[]) => void }>>();
  const act = useAction();
  const open = async () => { const m = await act.run(() => import("../settings/RestoreDialog")); if (m) setRestore(() => m.RestoreDialog); };
  return (
    <div class="onb-backup">
      <button type="button" class="btn ghost sm" data-onb-backup disabled={disabled || act.busy} onClick={() => void open()}>I have a Mini backup</button>
      <ErrorNote error={act.error} />
      {Restore && <Restore onClose={() => setRestore(undefined)} onDone={(text, _workspaces, missing = []) => { setRestore(undefined); onDone({ text, missing }); }} />}
    </div>
  );
}

/** The one screen after it: what came back, the apps to add, and the way in. */
function RestoredHere({ restored }: { restored: Restored }) {
  const Missing = useLoad(async () => (await import("../settings/MissingApps")).MissingApps, []).data;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div class="onb-hello onb-restored">
      <h1 class="t-head onb-hero-title" ref={heading} tabIndex={-1}>Your backup is here</h1>
      <p class="muted onb-desc onb-lede" role="status">{restored.text} You can undo this in Settings, under Privacy and security.</p>
      {restored.missing.length > 0 && Missing && <div class="onb-desc"><Missing missing={restored.missing} /></div>}
      <div class="onb-hello-acts">
        <button type="button" class="btn primary onb-act onb-press" data-onb-primary onClick={() => { clearOnboardingProgress(); leaveOnboarding(); }}>Open Mini<Icon name="right" size={13} /></button>
      </div>
    </div>
  );
}

/** Where each step shows up in the locked sidebar. */
const SidebarNote = ({ children }: { children: any }) => <div class="onb-note onb-watch"><Icon name="sidebar" size={13} />{children}</div>;

// ------------------------------------------------------------------ workspace name (previewed in the sidebar as it is typed)
function Workspace(c: Ctx & { name: string; onName: (v: string) => void }) {
  const act = useAction();
  const problem = nameProblem(c.name);
  // The name comes filled in: it is selected, so typing replaces it and Enter keeps it.
  useEffect(() => {
    const t = setTimeout(() => { const el = document.querySelector<HTMLInputElement>('.onb-step input[name="workspace-name"]'); if (el && document.activeElement === el) el.select(); }, 0);
    return () => clearTimeout(t);
  }, []);
  const go = async () => { if (problem) return; const ok = await act.run(() => applyWorkspaceName(c.name)); if (ok !== undefined) c.next(); };
  return (
    <Frame title="Name your workspace" sub="It keeps its own tabs, apps and layout, and you can add more any time." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={() => void go()} disabled={act.busy || !!problem}>{act.busy ? "Saving…" : "Continue"}</Button></>}>
      <Field label="Workspace name" name="workspace-name" value={c.name} onInput={c.onName} onEnter={() => void go()} error={c.name ? problem : undefined} autoFocus />
      <SidebarNote>The name appears at the top of the sidebar as you type.</SidebarNote>
      <div class="onb-note"><Icon name="lock" size={13} />What you keep in a personal workspace stays on this computer.</div>
      <ErrorNote error={act.error} />
    </Frame>
  );
}

// ------------------------------------------------------------------ starter apps (installed on the last step)
function Apps(c: Ctx & { picked?: string[]; onPick: Dispatch<StateUpdater<string[] | undefined>> }) {
  const cat = useLoad(() => api.catalog(), []);
  const entries = sortFirstParty(localEntries(cat.data ?? []));
  const leaving = useRef(false);
  const defaults = () => defaultSelection(entries);
  const selectable = (ids: string[]) => ids.filter(id => entries.some(e => e.packageId === id && !e.installed));
  useEffect(() => { if (cat.data && !leaving.current) c.onPick(previous => previous ?? defaults()); }, [cat.data]);
  const chosen = selectable(c.picked ?? defaults());
  // The starter pack is in sight; every other built-in app is one press away, and in sight at once when one of them is picked.
  const starter = new Set(defaults());
  const rest = entries.filter((e) => !starter.has(e.packageId) && !e.installed);
  const [opened, setAll] = useState<boolean>();
  const all = opened ?? rest.some((e) => chosen.includes(e.packageId));
  const shown = all ? entries : entries.filter((e) => !rest.includes(e));
  const toggle = (id: string) => {
    if (leaving.current) return;
    c.onPick(previous => {
      const current = selectable(previous ?? defaults());
      return current.includes(id) ? current.filter(x => x !== id) : [...current, id];
    });
  };
  const leave = (direction: "back" | "next" | "skip") => {
    if (leaving.current) return;
    leaving.current = true;
    if (direction === "skip") c.onPick([]);
    if (direction === "back") c.back(); else c.next();
  };
  return (
    <Frame title="Pick your starter apps" sub="The starter apps are picked for you. Untick any you do not want." left={stepText(c)}
      right={<>
        <Button kind="ghost" onClick={() => leave("back")}>Back</Button>
        <Button kind="ghost" onClick={() => leave("skip")}>Continue without apps</Button>
        <Button kind="primary" onClick={() => leave("next")}>{chosen.length ? `Continue with ${chosen.length}` : "Continue"}</Button>
      </>}>
      {cat.error && !cat.data ? <ErrorState error={cat.error} cause={cat.cause} onRetry={cat.reload} title="Mini cannot load the catalog" safe="Nothing was installed." />
        : cat.loading && !cat.data ? <Loading rows={4} />
        : entries.length === 0 ? <Empty icon="grid" title="No built-in apps found" sub="This Mini has no local catalog. You can still install apps from the Library later." />
        : (
          <>
            <div class="onb-apps" role="group" aria-label="Starter apps">
              {shown.map((e) => {
                const on = e.installed || chosen.includes(e.packageId);
                return (
                  <button key={e.packageId} type="button" class={`onb-app${on ? " on" : ""}`} role="checkbox" aria-checked={on} aria-disabled={e.installed} data-app={e.packageId}
                    onClick={() => { if (!e.installed) toggle(e.packageId); }}>
                    <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} packId={e.packageId} name={e.name} category={e.category} size={26} />
                    <span class="tx"><span class="nm">{e.name}</span><span class="ds">{appLine(e)}</span></span>
                    <span class="ck" aria-hidden="true">{e.installed ? <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>Installed</span> : on && <SwapIcon k="on" name="check" size={12} />}</span>
                  </button>
                );
              })}
            </div>
            {rest.length > 0 && <Button kind="ghost" size="sm" icon={all ? "up" : "down"} expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer apps" : `Show ${rest.length} more ${rest.length === 1 ? "app" : "apps"}`}</Button>}
          </>
        )}
      {entries.length > 0 && <SidebarNote>Picked apps wait in the sidebar with a download mark. Mini adds them at the last step.</SidebarNote>}
    </Frame>
  );
}

// ------------------------------------------------------------------ browser engine
export function BrowserEngine(c: Ctx) {
  const list = useLoad(() => api.engines(), []);
  const [picked, setPicked] = useState<string | undefined>();
  const pickedNow = useRef<string>();
  const [review, setReview] = useState<{ review: InstallReview; id: string; name: string }>();
  const reviewNow = useRef<typeof review>();
  const running = useRef(false);
  const leaving = useRef(false);
  useLayoutEffect(() => () => { leaving.current = true; reviewNow.current = undefined; }, []);
  const act = useAction();
  const engines = list.data ?? [];
  const cards = onboardingCards(engines, platformOf(typeof navigator !== "undefined" ? navigator.userAgent : ""));
  const current = currentEngineId(engines);
  const choice = (id: string | undefined) => cards.find(x => x.engine.id === (id ?? cards[0]?.engine.id) && !x.disabled);
  const chosen = choice(picked);
  const advance = () => { if (!leaving.current) { leaving.current = true; c.next(); } };
  const perform = (fn: () => Promise<void>) => {
    if (running.current || leaving.current) return;
    running.current = true;
    void act.run(fn).finally(() => { running.current = false; });
  };

  /** Download in the background and let the watcher switch when it is ready; nothing is open yet, so there is nothing to lose. */
  const download = async (id: string, name: string) => {
    await api.downloadEngine(id);
    if (leaving.current) return;
    switchWatcher.arm(id);
    c.toast(`Downloading ${name} in the background. Mini switches to it when it is ready.`);
    advance();
  };
  /** The pack is installed now: the host may already have the engine on disk (a local override), so ask again before downloading. */
  const afterInstall = async (id: string, name: string) => {
    const all = await api.engines();
    if (leaving.current) return;
    const fresh = all.find((x) => x.id === id);
    if (fresh && pickPlan(fresh, currentEngineId(all)) === "switch") { await api.switchEngine(id, false); advance(); return; }
    await download(id, name);
  };
  const go = () => perform(async () => {
    if (reviewNow.current) return;
    const selected = choice(pickedNow.current);
    if (!selected) { advance(); return; }
    const e = selected.engine;
    const name = e.family === "chromium" ? "Chromium" : e.label;
    switch (pickPlan(e, current)) {
      case "stay": advance(); return;
      case "switch": await api.switchEngine(e.id, false); advance(); return;
      case "download": await download(e.id, name); return;
      case "install": {
        const entry = (await api.catalog()).find(x => x.packageId === e.id);
        if (leaving.current) return;
        if (!entry) throw new Error(`Mini cannot find ${name} in its catalog.`);
        const r = await api.install(installSource(entry), { kind: "user" });
        if (leaving.current) return;
        if (r.status === "review") {
          const pending = { review: r.review, id: e.id, name };
          reviewNow.current = pending;
          setReview(pending);
          return;
        }
        await afterInstall(e.id, name);
      }
    }
  });

  return (
    <Frame title="How should Mini browse?" sub="Built-in is the lightest and needs nothing. You can change this any time." left={stepText(c)}
      right={<>
        <Button kind="ghost" disabled={act.busy || !!review} onClick={() => {
          if (!running.current && !reviewNow.current && !leaving.current) { leaving.current = true; c.back(); }
        }}>Back</Button>
        <Button kind="ghost" onClick={() => { if (!running.current && !reviewNow.current) advance(); }} disabled={act.busy || !!review}>Skip</Button>
        <Button kind="primary" onClick={() => void go()} disabled={act.busy || (list.loading && !list.data)}>{act.busy ? "Switching browser…" : pickLabel(chosen?.engine, current)}</Button>
      </>}>
      {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot list the ways to browse" safe="Nothing was changed." />
        : list.loading && !list.data ? <Loading rows={3} />
        : cards.length === 0 ? <Empty icon="globe" title="Built-in only" sub="Mini opens web pages with the browser that is built into your system." />
        : (
          <ChoiceGroup class="onb-choices" label="Browser engine">
            {cards.map((card) => <EngineChoice key={card.engine.id} card={card} selected={chosen?.engine.id === card.engine.id} onPick={() => {
              if (running.current || reviewNow.current || leaving.current) return;
              pickedNow.current = card.engine.id; setPicked(card.engine.id);
            }} />)}
          </ChoiceGroup>
        )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", gap: "var(--sp-2)", alignItems: "flex-start" }}><span style={{ display: "flex", paddingTop: "var(--sp-05)" }}><Icon name="info" size={13} /></span>Your tabs, history, bookmarks and passwords stay the same whichever you pick.</div>
      <ErrorNote error={act.error} />
      {review && <CombinedReview reviews={[review.review]} onClose={() => {
        if (reviewNow.current !== review) return;
        reviewNow.current = undefined;
        setReview(undefined);
      }} onDone={failed => {
        if (reviewNow.current !== review || leaving.current) return;
        reviewNow.current = undefined;
        setReview(undefined);
        if (failed.length) act.setError(failed.join(" "));
        else perform(() => afterInstall(review.id, review.name));
      }} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ the agent's model: found for you first, manual below (skippable)
/** Detected tools worth showing on the model step: ready, still checking, signed out or failed. */
const SHOWN_AGENT_STATES: readonly DetectedState[] = ["ready", "checking", "needsSignIn", "unreachable"];
const detectKey = (a: AutoConnect) => `rt:${a.kind}`;

/** One detected tool: a row with its combined state; with several accounts the count and a way to list them. */
function DetectedGroup({ group: g }: { group: AgentGroup }) {
  const [open, setOpen] = useState(false);
  const chip = detectedChip({ state: g.state });
  const many = g.agents.length > 1;
  return (
    <div class="onb-group" data-detect-group={g.key}>
      <div class="onb-detect" data-detect={many ? `tool:${g.key}` : `agent:${g.agents[0].id}`}>
        <span class="onb-tile" aria-hidden="true"><Icon name="cpu" size={15} /></span>
        <span class="onb-detect-tx"><b>{g.tool}</b><span class="muted onb-desc">{many ? groupSummary(g) : detectedSub(g.agents[0])}</span></span>
        {many && (
          <Button kind="ghost" size="sm" expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide accounts" : "Show accounts"}
          </Button>
        )}
        <Pill kind={chip.kind} dot>{chip.label}</Pill>
      </div>
      {many && open && (
        <ul class="onb-accounts" aria-label={`${g.tool} accounts`}>
          {g.agents.map((a) => {
            const c = detectedChip(a);
            return (
              <li class="onb-account" key={a.id} data-detect={`agent:${a.id}`}>
                <span class="onb-detect-tx"><b>{a.name}</b><span class="muted onb-desc">{detectedSub(a)}</span></span>
                <Pill kind={c.kind} dot>{c.label}</Pill>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A key found in the environment: usable as it is, read from the variable each time, nothing stored. */
function EnvKeyRow({ envKey: k }: { envKey: EnvProvider }) {
  const chip = detectedChip({ state: envKeyState(k) });
  return (
    <div class="onb-detect" data-detect={`env:${k.envVar}`}>
      <span class="onb-tile" aria-hidden="true"><Icon name="key" size={15} /></span>
      <span class="onb-detect-tx"><b>{k.name}</b><span class="muted onb-desc">{envKeySub(k)}</span></span>
      <Pill kind={chip.kind} dot>{chip.label}</Pill>
    </div>
  );
}

export function ModelStep(c: Ctx) {
  const prov = useLoad(() => api.providers(), []);
  const found = useLoad(() => api.discoverProviders(), []);
  const det = useLoad(() => api.detected(), []);
  // Tools still being checked settle within seconds: look again for a bounded time instead of showing a stale row.
  const polls = useRef(0);
  useEffect(() => {
    if (!(pendingAgents(det.data).length || pendingEnvKeys(det.data).length) || polls.current >= AGENT_WAIT_MS / AGENT_POLL_MS) return;
    const t = setTimeout(() => { polls.current += 1; void det.reload(); }, AGENT_POLL_MS);
    return () => clearTimeout(t);
  }, [det.data]);
  const [open, setOpen] = useState<ProviderForm | undefined>();
  const [errs, setErrs] = useState<ReturnType<typeof validateProvider>>({});
  const [mode, setMode] = useState<AgentMode>("ask");
  const [linking, setLinking] = useState<string | undefined>();
  const [linked, setLinked] = useState<string[]>([]);
  const act = useAction();
  const have = prov.data ?? [];
  const kinds = new Set(have.map((p) => p.kind));
  useEffect(() => { void api.coreSettings().then((s) => { const v = (s as any)?.["agent.mode"] ?? (s as any)?.agent?.mode; if (v) setMode(asMode(v)); }).catch(() => {}); }, []);
  const d = found.data;
  const runtimes = (d?.runtimes ?? []).filter((r) => r.reachable);
  const keys = shownEnvKeys(det.data);
  const agents = (det.data?.agents ?? []).filter((a) => SHOWN_AGENT_STATES.includes(a.state));
  const count = runtimes.length + usableEnvKeys(det.data).length + usableAgents(det.data).length;
  const foundNames = [...groupAgents(usableAgents(det.data)).map((g) => g.tool), ...runtimes.map((r) => r.label), ...usableEnvKeys(det.data).map((k) => k.name)];

  // Connect is off while it works and then gives way to "Connected": the keyboard goes to the next Connect, else to Continue, and
  // back to the same Connect when it did not work.
  const foundBox = useRef<HTMLElement>(null);
  const tried = useRef<string>();
  useEffect(() => {
    const k = tried.current, box = foundBox.current, a = document.activeElement;
    if (linking || !k || !box) return;
    tried.current = undefined;
    if (a && a !== document.body && !a.matches(":disabled")) return;
    (box.querySelector<HTMLElement>(`[data-detect="${CSS.escape(k)}"] button`) ?? box.querySelector<HTMLElement>("[data-detect] button.onb-act:not(:disabled)")
      ?? box.closest("[data-onb-page]")?.querySelector<HTMLElement>(".onb-foot .btn.primary"))?.focus({ preventScroll: true });
  }, [linking, linked]);
  // The button that opens the form of a model goes, and the form goes with its own buttons: into its first field, back to the button
  // that opened it, or on to Continue once it is connected.
  const byHand = useRef<HTMLDivElement>(null);
  const formOf = useRef<{ kind?: string; saved?: boolean }>({});
  useLayoutEffect(() => {
    const { kind, saved } = formOf.current, a = document.activeElement;
    formOf.current = { kind: open?.kind };
    if (a && a !== document.body) return;
    if (open) byHand.current?.querySelector<HTMLElement>(`[data-kind="${CSS.escape(open.kind)}"] input`)?.focus();
    else if (kind) ((saved ? byHand.current?.closest("[data-onb-page]")?.querySelector<HTMLElement>(".onb-foot .btn.primary") : undefined)
      ?? byHand.current?.querySelector<HTMLElement>(`[data-kind="${CSS.escape(kind)}"] button`))?.focus({ preventScroll: true });
  }, [open?.kind]);
  const connect = async (a: AutoConnect) => {
    const k = detectKey(a);
    if (foundBox.current?.contains(document.activeElement)) tried.current = k;
    setLinking(k);
    const ok = await act.run(() => api.autoConnectProvider(a));
    setLinking(undefined);
    if (ok !== undefined) { setLinked((x) => [...x, k]); c.toast(`Connected ${d ? autoConnectName(d, a) : "the model"}.`); void prov.reload(); }
  };
  /** Answers whether it is connected. */
  const save = async (): Promise<boolean> => {
    if (!open) return false;
    const e = validateProvider(open);
    setErrs(e);
    if (Object.keys(e).length) return false;
    // One that failed keeps what was pasted, so it can be tried again; one that worked takes the form away with it.
    const ok = await act.run(() => api.addProvider(providerBody(open)));
    if (ok !== undefined) { formOf.current.saved = true; setOpen(undefined); c.toast("Connected. The key is in the vault."); void prov.reload(); }
    return ok !== undefined;
  };
  // A key that was pasted and not connected yet is connected on the way: Continue is the button people press, and the key was lost with it.
  const finish = async () => { if (open?.apiKey.trim() && !(await save())) return; const ok = await act.run(() => saveSetting("agent.mode", mode)); if (ok !== undefined) c.next(); };
  const modeInfo = AGENT_MODES.find((m) => m.value === mode);
  const checkIncomplete = found.error !== undefined || det.error !== undefined;
  const status = (found.loading && !d) || (det.loading && !det.data) ? "Looking for models on this computer…"
    : pendingAgents(det.data).length ? `Checking ${agentSummary(pendingAgents(det.data))}…`
    : pendingEnvKeys(det.data).length && !count ? "Checking the API keys in your environment…"
    : checkIncomplete ? (count ? "Some checks couldn’t finish. Showing what Mini found so far." : "Mini couldn’t finish checking for models. Add one below, or do it later.")
    : count ? foundSummary(foundNames)
    : agents.length ? notReadySummary(agents)
    : "Nothing found on this computer. Add a key below, or do it later.";
  // Setting a model up by hand and the agent's room wait under More options. The fold opens itself (it never closes itself)
  // when the search settled with nothing usable, a form is open, or the saved mode is not the default.
  const [more, setMore] = useState(false);
  const foundNone = !count && !(found.loading && !d) && !(det.loading && !det.data) && !pendingAgents(det.data).length && !pendingEnvKeys(det.data).length;
  const moreNeeded = foundNone || !!open || mode !== "ask";
  useEffect(() => { if (moreNeeded) setMore(true); }, [moreNeeded]);
  const row = (k: string, icon: string, title: string, sub: string, a: AutoConnect, done: boolean) => (
    <div class="onb-detect" data-detect={k}>
      <span class="onb-tile" aria-hidden="true"><Icon name={icon} size={15} /></span>
      <span class="onb-detect-tx"><b>{title}</b><span class="muted onb-desc">{sub}</span></span>
      {done ? <span class="onb-ready"><SwapIcon k="ok" name="check" /><span>Connected</span></span>
        : <button type="button" class="btn primary sm onb-act onb-press" onClick={() => void connect(a)} disabled={!!linking} aria-label={linking === k ? `Connecting ${title}…` : `Connect ${title}`}>{linking === k ? <><Spinner size={11} color="var(--on-accent)" />Connecting…</> : "Connect"}</button>}
    </div>
  );
  return (
    <Frame title="Connect a model" sub="The agent needs an AI model to answer you. Use one Mini found, add a key from an AI service, or do it later." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="ghost" onClick={c.next} disabled={act.busy}>Do it later</Button><Button kind="primary" onClick={() => void finish()} disabled={act.busy}>{act.busy && !open && !linking ? "Saving…" : "Continue"}</Button></>}>
      <section ref={foundBox} class="onb-found" aria-labelledby="onb-found-h">
        <div class="onb-found-head">
          <span id="onb-found-h" class="onb-eyebrow">Found on this computer</span>
          <span class="muted onb-fine" role="status" aria-live="polite">{found.loading && !d && <Spinner size={10} />} {status}</span>
        </div>
        {groupAgents(agents).map((g) => <DetectedGroup key={g.key} group={g} />)}
        {runtimes.map((r) => row(`rt:${r.kind}`, "cpu", r.label, runtimeLabel(r), { kind: r.kind }, linked.includes(`rt:${r.kind}`) || isConnected(r.kind, have)))}
        {keys.map((k) => <EnvKeyRow key={k.id} envKey={k} />)}
      </section>
      <details class="onb-more" data-onb-more="model" open={more} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="onb-more-body">
          <div class="onb-eyebrow">Or set one up yourself</div>
          <div class="onb-list" ref={byHand}>
            {PROVIDER_KINDS.filter((p) => p.value !== "openai_compatible").map((p) => (
              <div data-kind={p.value}>
                <div class="onb-prov">
                  <LeadTile><Tile icon={p.value === "ollama" ? "cpu" : p.value === "anthropic" ? "key" : "globe"} size={30} radius={8} /></LeadTile>
                  <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{p.label}</span><span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{p.value === "ollama" ? "Models on this computer" : "With a key from your account there"}</span></span>
                  {kinds.has(p.value) ? <Pill kind="ok" dot>Connected</Pill>
                    : open?.kind === p.value ? null
                    : <Button size="sm" label={`${p.value === "ollama" ? "Add local" : "Add key"} for ${p.label}`} onClick={() => { setErrs({}); act.setError(undefined); setOpen({ kind: p.value, baseUrl: p.defaultUrl ?? "", apiKey: "", models: p.sample }); }}>{p.value === "ollama" ? "Add local" : "Add key"}</Button>}
                </div>
                {open?.kind === p.value && (
                  <div class="onb-provform">
                    {p.value === "ollama" && <Field label="Address" value={open.baseUrl} onInput={(v) => setOpen({ ...open, baseUrl: v })} mono error={errs.baseUrl} />}
                    {p.keyed && <Field label="API key" type="password" value={open.apiKey} onInput={(v) => setOpen({ ...open, apiKey: v })} mono error={errs.apiKey} autoFocus onEnter={() => void save()} />}
                    <Field label="Model" value={open.models} onInput={(v) => setOpen({ ...open, models: v })} mono error={errs.models} hint="Change it any time in Settings › Agent › Models." />
                    <ErrorNote error={act.error} />
                    <div style={{ display: "flex", gap: "var(--sp-2)" }}><Button kind="primary" size="sm" onClick={() => void save()} disabled={act.busy}>{act.busy ? "Connecting…" : "Connect"}</Button><Button size="sm" kind="ghost" onClick={() => setOpen(undefined)}>Cancel</Button></div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div class="onb-mode">
            <div>
              <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>What it may do on its own</div>
              <div class="muted onb-desc" style={{ fontSize: "var(--fs-sm)", marginTop: 1 }}>{modeInfo?.sub}</div>
            </div>
            <Segmented<AgentMode> kind="choice" label="What it may do on its own" value={mode} onChange={setMode} items={AGENT_MODES.map((m) => ({ value: m.value, label: m.value === "ask" ? "Ask first" : m.title }))} />
          </div>
          <div class="onb-note"><Icon name="lock" size={13} />Keys go to the vault. The agent never sees them. What you ask an online service goes to that service.</div>
        </div>
      </details>
      <div class="onb-note onb-desc"><Icon name="info" size={13} />No model yet? {NO_MODEL_APPS.slice(0, -1).join(", ")} and {NO_MODEL_APPS[NO_MODEL_APPS.length - 1]} work right away without one.</div>
      {prov.error && <ErrorNote error={prov.error} />}
      {!open && <ErrorNote error={act.error} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ account (Join / portal)
/** A user-triggered paste: the clipboard is read only on this click, never on its own. */
function PasteInvite({ version, onPaste }: { version: () => number; onPaste: (text: string) => boolean }) {
  const [note, setNote] = useState<string | undefined>();
  const request = useRef(0);
  useLayoutEffect(() => () => { request.current++; }, []);
  if (typeof navigator === "undefined" || !navigator.clipboard?.readText) return null;
  const click = async () => {
    const read = ++request.current;
    const edit = version();
    const current = () => read === request.current && version() === edit;
    setNote(undefined);
    try {
      const text = await navigator.clipboard.readText();
      if (current()) setNote(onPaste(text) ? undefined : "The clipboard does not hold an invite link.");
    } catch {
      if (current()) setNote("Mini could not read the clipboard. Paste the link into the field instead.");
    }
  };
  return <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}><Button kind="" icon="copy" onClick={() => void click()}>Paste invite link</Button>{note && <span role="status" class="muted">{note}</span>}</div>;
}

/** What each way of connecting asks for, said in the step's heading. */
const ACCOUNT_SUB: Record<ConnectForm["mode"], string> = {
  signin: "Use your work email and the address of your team’s portal.",
  invite: "Paste the invite you were sent, then choose a name and password.",
  create: "Some portals let you create an account without an invite.",
  recover: "Use the one-time code your portal’s operator gave you.",
};

function Account(c: Ctx & { /** The invite link that opened Mini. */ arrived?: string; initialPortal?: string; setupCode?: string; email?: string; password?: string; onConnected(id: string, destination?: JoinedDestination): void }) {
  const [busyAfter, setBusyAfter] = useState(false);
  const [opening, setOpening] = useState(false);
  const live = useRef(true);
  const activationSent = useRef(false);
  const confirmedInvite = useRef<string>();
  const [workspaceCheck, setWorkspaceCheck] = useState(false);
  const checkingWorkspace = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [problem, setProblem] = useState<string | undefined>();
  const [offline, setOffline] = useState(typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const on = () => { setOffline(false); setProblem(undefined); }, off = () => setOffline(true);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  const before = (contextsSignal.value?.accounts ?? []).map((a) => a.id);
  const conn = useConnect({ portal: c.initialPortal ?? "", setupCode: c.setupCode, email: c.email ?? "", password: c.password ?? "", ...(c.arrived ? { invite: c.arrived, portal: parseInvite(c.arrived)?.portalUrl ?? "" } : {}), mode: c.setupCode ? "create" : c.start === "portal" ? "signin" : "invite" }, async (message, res) => {
    if (!live.current) return;
    const rid = (res as { id?: string } | null | undefined)?.id;
    if (message === connectDoneText("invite") && typeof rid === "string" && rid) confirmedInvite.current = rid;
    setBusyAfter(true);
    try {
      const tree = await api.contexts();
      if (!live.current) return;
      const id = rid ?? newAccountId(before, tree.accounts, (res as { portalUrl?: string } | null | undefined)?.portalUrl);
      const acct = tree.accounts.find((a) => a.id === id && a.status !== "signed_out");
      if (!acct) throw new Error("Mini could not identify the connected account. Verify the Portal account before continuing.");
      const destinations = teamDestinations(acct);
      const only = !portalUnavailable(acct) && destinations.length === 1 ? destinations[0] : undefined;
      await refreshContexts();
      if (!live.current) return;
      // Once the account is in the workspace directory, keep the ordinary activation path.
      confirmedInvite.current = undefined;
      // A context switch can apply required apps. Recheck the account and the same sole destination at that boundary.
      let opened: JoinedDestination | undefined;
      if (only) {
        let requested = false;
        await switchContext((latest) => {
          if (!live.current) return undefined;
          const current = latest.accounts.find((a) => a.id === acct.id && a.user.id === acct.user.id && a.status !== "signed_out");
          if (!current || portalUnavailable(current)) return undefined;
          const available = teamDestinations(current);
          if (available.length !== 1 || !available[0] || destinationKey(available[0]) !== destinationKey(only)) return undefined;
          requested = true;
          activationSent.current = true;
          setOpening(true);
          return { account: acct.id, org: only.org, workspace: only.workspace };
        });
        if (!live.current) return;
        if (requested && inDestination(acct.id, only)) { await refreshApps(); opened = only; }
      }
      if (!live.current) return;
      c.onConnected(acct.id, opened);
      c.next();
    } catch (e) {
      if (live.current) {
        if (confirmedInvite.current) setWorkspaceCheck(true);
        setProblem(humanError(e));
      }
    } finally {
      activationSent.current = false;
      if (live.current) { setBusyAfter(false); setOpening(false); }
    }
  });
  // The door (Labs, `labs.door`): an invite shows the organisation's door first; Accept runs `conn.go`, as the button below did.
  const go = async () => { if (live.current && !confirmedInvite.current) await conn.go(); };
  const gate = useDoorGate({ ...conn, go });
  const checkWorkspace = async () => {
    const id = confirmedInvite.current;
    if (!id || !live.current || checkingWorkspace.current) return;
    checkingWorkspace.current = true;
    setBusyAfter(true);
    setProblem(undefined);
    try {
      const loaded = await loadContext(true);
      if (!live.current) return;
      if (!loaded || !contextsSignal.peek()?.accounts.some(account => account.id === id && account.status !== "signed_out")) {
        throw new Error("Mini could not confirm workspaces for the account that just joined.");
      }
      // Resume in the existing workspace picker. Checking a confirmed invite never activates a workspace.
      c.onConnected(id);
      c.next();
    } catch (e) {
      if (live.current) setProblem(humanError(e));
    } finally {
      checkingWorkspace.current = false;
      if (live.current) setBusyAfter(false);
    }
  };
  const back = () => {
    // Leaving abandons setup, not any connection the Portal already accepted.
    if (activationSent.current) return;
    live.current = false;
    if (conn.busy) conn.cancel();
    c.back();
  };
  const [byHand, setByHand] = useState(false);
  // "I have an invite": the invite is read first, and the full form is one press away.
  const short = c.short === true && !byHand && !labDoor.value;
  const pasteInvite = <PasteInvite version={() => conn.editVersion.current} onPaste={(text) => { const found = !!parseInvite(text); if (found) conn.set(inviteFields(text)); return found; }} />;
  const working = busyAfter && <p role="status">{opening ? "Opening your team workspace…" : "Checking your team workspace…"}</p>;
  const join = useJoinInvite({
    conn, busy: busyAfter, arrived: c.arrived, onBack: back, paste: pasteInvite, progress: <>{working}<ErrorNote error={problem} /></>,
    onJoin: () => { setProblem(undefined); if (live.current && !busyAfter && !confirmedInvite.current) void go(); },
    onByHand: (mode) => { conn.set({ mode }); setByHand(true); },
  });
  if (workspaceCheck) return (
    <Frame title="Invitation accepted" sub="Mini couldn’t check your team workspace. You don’t need to join again." left={stepText(c)}
      right={<><Button kind="ghost" onClick={back}>Back</Button><Button kind="primary" disabled={busyAfter}
        onClick={() => void checkWorkspace()}>{busyAfter ? "Checking…" : "Check workspace"}</Button></>}>
      <ErrorNote error={problem} />
    </Frame>
  );
  if (short) return <Frame title={join.title} sub={join.sub} right={join.right}>{join.body}</Frame>;
  return (
    <Frame title={conn.f.mode === "invite" ? "Join your organisation" : conn.f.mode === "create" ? "Create your account" : conn.f.mode === "recover" ? "Recover your account" : "Sign in to your portal"}
      sub={conn.f.mode === "create" && conn.f.setupCode ? "Your portal is running. The first account you create becomes its operator." : ACCOUNT_SUB[conn.f.mode]} left={stepText(c)}
      right={gate.showing ? <DoorButtons gate={gate} c={conn} busy={busyAfter} /> : <><Button kind="ghost" disabled={opening} onClick={back}>Back</Button><Button kind="primary" onClick={() => { setProblem(undefined); if (live.current && !confirmedInvite.current) void (doorApplies(conn.f) ? gate.ask() : go()); }} disabled={conn.busy || busyAfter}>{doorApplies(conn.f) && !conn.busy && !busyAfter ? DOOR_CONTINUE : connectLabel(conn.f.mode, conn.busy || busyAfter)}</Button></>}>
      {gate.stage === "door" && <DoorPanel m={gate.model} />}
      {gate.stage === "reading" && <p role="status" class="muted">Reading the invite…</p>}
      {gate.showing && conn.busy && <ConnectProgress onCancel={conn.cancel} />}
      {!gate.showing && conn.f.mode === "invite" && !conn.busy && !busyAfter && pasteInvite}
      {offline && <StatePanel kind="offline" title="You are offline" message="Connect to the internet, then try again. What you typed is kept." action={{ label: "Try again", onClick: () => setOffline(!navigator.onLine) }} />}
      {!gate.showing && <fieldset disabled={busyAfter} style={{ display: "contents" }}><ConnectFields c={conn} onSubmit={() => {
        if (!live.current || confirmedInvite.current) return;
        if (doorApplies(conn.f)) { setProblem(undefined); void gate.ask(); } else void go();
      }} /></fieldset>}
      {working}
      <ErrorNote error={problem} />
    </Frame>
  );
}

// ------------------------------------------------------------------ managed (Join)
function inDestination(account: string, dest: JoinedDestination): boolean {
  const now = contextsSignal.value?.active;
  return now?.account === account && now.org === dest.org && now.workspace === dest.workspace;
}

function portalUnavailable(account: AccountNode): "offline" | "pending_approval" | undefined {
  return account.status === "offline" || account.status === "pending_approval" ? account.status : undefined;
}

function ManagedConnection({ c, account, status }: { c: Ctx; account: AccountNode; status: "offline" | "pending_approval" }) {
  const act = useAction();
  const pending = status === "pending_approval";
  const retry = () => act.run(async () => {
    try { await api.refreshAccount(account.id); } finally { await refreshContexts(); }
  });
  // On the short way somebody is waiting for this very thing: Mini looks by itself, and their own workspace is there meanwhile.
  useEffect(() => (c.short ? visibleInterval(() => { void api.refreshAccount(account.id).then(refreshContexts, () => {}); }, 15_000) : undefined), [c.short, account.id]);
  if (c.short) return <Frame title={pending ? "Your team has to let this computer in" : "Your team’s server does not answer"}
    sub={pending ? "You have joined. Ask an admin there to approve this computer: in the Portal app, under Devices. This page goes on by itself once they do." : "You have joined, but Mini cannot open the team’s workspace right now. This page goes on by itself once it can."}
    right={<><Button kind="ghost" disabled={act.busy} onClick={c.next}>Use Mini on your own meanwhile</Button>
      <Button kind="primary" disabled={act.busy} onClick={() => void retry()}>{act.busy ? "Checking…" : "Check again"}</Button></>}>
    <p class="join-as"><b>{account.user.email}</b> at {account.portalUrl.replace(/^https?:\/\//, "")}</p>
    <ErrorNote error={act.error} />
  </Frame>;
  return <Frame title={pending ? "Waiting for device approval" : "Your Portal is offline"}
    sub={pending ? "Ask an organisation administrator to approve this device in Portal → Devices → Waiting for approval. Then choose Check Portal again."
      : "Mini can’t confirm this Portal’s workspaces right now. Your current workspace stays open."}
    left={stepText(c)} right={<><Button kind="ghost" disabled={act.busy} onClick={c.back}>Back</Button>
      <Button kind="primary" disabled={act.busy} onClick={() => void retry()}>{act.busy ? "Checking…" : "Check Portal again"}</Button></>}>
    <p>{account.user.email} · {account.portalUrl.replace(/^https?:\/\//, "")}</p>
    <ErrorNote error={act.error} />
  </Frame>;
}

function Managed(c: Ctx & {
  accountId?: string; joinedDestination?: JoinedDestination;
  onChoose(account: string, dest: JoinedDestination): void;
}) {
  const tree = contextsSignal.value;
  // Older progress did not save an account. Only resume it when there is exactly one possible account.
  const eligible = tree?.accounts.filter((a) => a.status !== "signed_out") ?? [];
  const acct = c.accountId ? eligible.find((a) => a.id === c.accountId) : eligible.length === 1 ? eligible[0] : undefined;
  const status = acct && portalUnavailable(acct);
  if (acct && status) return <ManagedConnection key={acct.id} c={c} account={acct} status={status} />;
  const destinations = acct ? teamDestinations(acct) : [];
  // A sole remaining workspace is not consent to replace a saved workspace or to leave the active context.
  const destination = c.joinedDestination ?? (destinations.length === 1 ? destinations[0] : undefined);
  const known = destination && destinations.some((d) => destinationKey(d) === destinationKey(destination));
  if (acct && destinations.length > 0 && (!destination || !known || !inDestination(acct.id, destination))) {
    return <WorkspaceDestination key={acct.id} {...c} account={acct} destinations={destinations} />;
  }
  if (c.short && acct && destination) return <Onward go={c.next} />;
  return <ManagedSummary {...c} acct={acct} key={JSON.stringify([acct?.id, acct?.user.id, tree?.active.account, tree?.active.org, tree?.active.workspace, tree?.active.project])} />;
}

/** The team's workspace is open and there is nothing to choose: go on without a stop. */
function Onward({ go }: { go: () => void }) { useLayoutEffect(go, []); return null; }

function WorkspaceDestination(c: Ctx & {
  account: AccountNode; destinations: ReturnType<typeof teamDestinations>;
  onChoose(account: string, dest: JoinedDestination): void;
}) {
  // They pressed Join for the one place an invite was for (an approval came in between, or a server that did not answer): it opens by itself.
  const only = c.short && c.destinations.length === 1 && c.destinations[0] ? destinationKey(c.destinations[0]) : "";
  const [picked, setPicked] = useState(only);
  const pickedNow = useRef(only);
  const act = useAction();
  const closing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pickedDestination = c.destinations.find((d) => destinationKey(d) === picked);
  const open = async () => {
    const key = pickedNow.current;
    const destination = c.destinations.find(d => destinationKey(d) === key);
    if (!destination || closing.current) return;
    const { id: account, user: { id: person } } = c.account;
    const lookedAt = (row: AccountNode | undefined) => row?.id === account && row.user.id === person
      && row.status !== "signed_out" && !portalUnavailable(row)
      ? teamDestinations(row).find(dest => destinationKey(dest) === key) : undefined;
    closing.current = true;
    try {
      await act.run(async () => {
        // The picker can outlive a Portal membership change. Reading the cached tree alone cannot verify access.
        const fresh = await api.refreshAccount(account).catch(async error => {
          await refreshContexts();
          throw error;
        });
        if (!mounted.current) return;
        if (!lookedAt(fresh)) {
          await refreshContexts();
          throw new Error("That workspace did not open. Portal access changed; choose an available workspace.");
        }
        let requested = false;
        await switchContext((tree) => {
          if (!mounted.current) return undefined;
          const dest = lookedAt(tree.accounts.find(x => x.id === account));
          if (!dest) return undefined;
          requested = true;
          return { account, org: dest.org, workspace: dest.workspace };
        });
        if (!requested || !inDestination(account, destination)) throw new Error("That workspace did not open. Check your access and try again.");
        c.onChoose(account, { org: destination.org, workspace: destination.workspace });
      });
    } finally { closing.current = false; }
  };
  useEffect(() => { if (only) void open(); }, []);
  if (only && !act.error) return <Frame title="Opening your team’s workspace" right={null}><p role="status" class="muted">This takes a moment.</p></Frame>;
  return <Frame title="Choose your team workspace" sub="Select where to start. Mini will only apply that workspace’s apps and settings." left={stepText(c)}
    right={<><Button kind="ghost" disabled={act.busy} onClick={() => { if (!closing.current) c.back(); }}>Back</Button>
      <Button kind="primary" disabled={!pickedDestination || act.busy} onClick={() => void open()}>{act.busy ? "Opening…" : "Open workspace"}</Button></>}>
    <div class="onb-conn"><Pill kind="ok" dot>Connected</Pill><span class="ell">{c.account.user.email} · {c.account.portalUrl.replace(/^https?:\/\//, "")}</span></div>
    <label class="onb-dest"><span class="lbl">Team workspace</span>
      <select class="inp" value={pickedDestination ? picked : ""} disabled={act.busy} onChange={(e) => {
        if (!closing.current) {
          pickedNow.current = e.currentTarget.value;
          setPicked(pickedNow.current);
        }
      }}>
        <option value="">Choose a workspace</option>
        {c.destinations.map((d) => <option key={destinationKey(d)} value={destinationKey(d)}>{d.label}</option>)}
      </select>
    </label>
    <ErrorNote error={act.error} />
  </Frame>;
}

function ManagedSummary(c: Ctx & { acct?: AccountNode }) {
  const tree = contextsSignal.value;
  const acct = c.acct;
  const active = tree?.active;
  const activeAccount = !!acct && active?.account === acct.id;
  const org = (activeAccount ? acct.orgs.find((o) => o.id === active?.org) : undefined) ?? acct?.orgs[0];
  const openedWorkspace = acct && activeAccount && active?.workspace && !active.workspace.startsWith(`${acct.id}/`)
    ? `${acct.id}/${active.workspace}` : active?.workspace;
  const openedDestination = acct && activeAccount ? teamDestinations(acct).find(d =>
    d.org === active?.org && d.workspace === openedWorkspace) : undefined;
  const activeWorkspace = !!openedDestination;
  const requiredWorkspace = acct && openedDestination?.workspace.startsWith(`${acct.id}/`)
    ? openedDestination.workspace.slice(acct.id.length + 1) : undefined;
  // The organisation's rules, and what its policy holds every agent to: with no rules the policy can still limit the agent.
  const rules = useLoad(async () => {
    if (!activeWorkspace || !openedDestination) return { list: [], limits: [] };
    const [list, policy] = await Promise.all([api.rules(), api.policyIn({ account: acct?.id, org: openedDestination.org, workspace: openedDestination.workspace })]);
    return { list, limits: agentLimits(policy) };
  }, [acct?.id, acct?.user.id, openedDestination?.org, openedDestination?.workspace]);
  const orgRules = (rules.data?.list ?? []).filter((r) => r.source !== "local");
  const limits = rules.data?.limits ?? [];
  const ruleSummary = rules.loading ? "Checking organisation rules…" : rules.error ? "Could not check organisation rules."
    : [...limits, ...(orgRules.length ? [`${orgRules.length} ${orgRules.length === 1 ? "rule" : "rules"}`] : [])].join(" ") || "No organisation rules yet";
  const act = useAction();
  // Signed in with nowhere to work: a new portal's operator has no team yet, and an invite may have named no workspace.
  const gap = teamGaps(tree).find((g) => g.account.id === acct?.id && (g.kind === "no-org" || g.org.id === org?.id));
  const noTeam = gap?.kind === "no-org";
  return (
    <Frame title={noTeam ? "Set up your team" : org ? activeWorkspace ? `${org.name} manages a few things` : `Connected to ${org.name}` : "Your organisation"}
      sub={noTeam ? "Your portal is ready. Create the team and its first workspace so there is somewhere to work together." : activeWorkspace ? "These are set by your organisation and show a lock wherever they appear." : "Your personal workspace and any other connected team stay as they are."} left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" disabled={!acct} onClick={c.next}>Continue</Button></>}>
      {!acct ? <Empty icon="org" title="No organisation connected" sub="Go back and connect a portal first." />
        : (
          <>
            {/* The team form carries its own connected line; the member's "ask an owner" card does not. */}
            {(!gap || (gap.kind === "no-workspace" && !gap.canCreate)) && <div class="onb-conn"><Pill kind="ok" dot>Connected</Pill><span class="ell">{acct.user.email} · {acct.portalUrl.replace(/^https?:\/\//, "")}</span></div>}
            {gap && <TeamWorkspace gap={gap} />}
            {openedDestination && <p>Workspace in use: <strong>{openedDestination.label}</strong></p>}
            {!activeWorkspace && !!org?.workspaces.length && <p>Available workspaces: {org.workspaces.map((w) => w.name).join(", ")}</p>}
            {activeWorkspace && <div class="onb-list">
              {[
                { icon: "shield", title: "Agent rules", sub: ruleSummary },
              ].map((r) => (
                <div class="onb-prov">
                  <span style={{ color: "var(--muted)", display: "flex", width: 30, justifyContent: "center" }}><Icon name={r.icon} size={15} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{r.title}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.sub}</div></div>
                  <span class="muted" style={{ fontSize: "var(--fs-sm)", display: "inline-flex", gap: 5, alignItems: "center", flex: "none" }}><Icon name="lock" size={12} />Set by {org?.name ?? "your organisation"}</span>
                </div>
              ))}
            </div>}
            {acct && openedDestination && requiredWorkspace && <RequiredAppsReadiness
              account={acct.id} memberId={acct.user.id} orgId={openedDestination.org} workspaceId={requiredWorkspace} remote={!!relaySessionId.value} />}
            {openedDestination && <JoinResult workspace={openedDestination.workspace} />}
            {activeWorkspace && rules.error && (
              <div style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center", fontSize: "var(--fs-sm)" }}>
                <span class="muted" style={{ flex: 1 }}>Try checking the workspace again.</span>
                <Button size="sm" onClick={() => void act.run(async () => {
                  await rules.reload();
                })} disabled={act.busy || rules.loading}>Check again</Button>
              </div>
            )}
          </>
        )}
      <ErrorNote error={act.error} />
    </Frame>
  );
}

// ------------------------------------------------------------------ team portal: 1 click on this computer, or the command for a server
export function PortalHelp(c: Ctx & { initialLocation?: "local" | "server"; onConnect: (portalUrl: string, setupCode?: string, login?: { email: string; password?: string }) => void }) {
  const [location, setLocation] = useState(c.initialLocation ?? "local");
  const [listen, setListen] = useState(DEFAULT_LISTEN);
  const [more, setMore] = useState(false);
  const local = useLoad(() => api.localPortal(), []);
  const act = useAction();
  const running = local.data?.running;
  const listenIp = listen.trim().replace(/:\d+$/, "");
  const problem = listenProblem(listen) ?? (isLoopbackIp(listenIp) ? undefined : "Use a loopback IP address, such as 127.0.0.1 or [::1].");
  const connect = async (seedDemo = false) => {
    // The account form collects the server address. A local listener is never its default.
    if (location === "server") { c.onConnect(""); return; }
    const st = running ? local.data : await act.run(() => api.localPortalStart({ listen: listen.trim(), seedDemo }));
    if (!st) return;
    if (st.running) {
      // A demo start has no setup code: sign in as the seeded operator, whose password is shown only once.
      const op = seedDemo ? st.demoAccounts?.find((a) => a.role === "operator") : undefined;
      if (op && !op.password) c.toast(`The demo account ${op.email} already exists, and its password is not shown again. Remove the demo portal data to start fresh.`);
      c.onConnect(portalUrlOf(st, listen), st.setupCode ?? undefined, op ? { email: op.email, password: op.password ?? undefined } : undefined);
    }
    else act.setError(st.lastError || "The portal did not start. Check the address and try again.");
  };
  const localBusy = location === "local" && (local.loading || act.busy);
  return (
    <Frame title="Set up a team portal" sub="Choose where to keep your team’s accounts, shared workspaces and app catalog." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back} disabled={act.busy}>Back</Button>
        {location === "local" && !running && <Button kind="ghost" onClick={() => void connect(true)} disabled={localBusy || !!problem}>Try with demo data</Button>}
        <Button kind="primary" onClick={() => void connect()} disabled={localBusy || (location === "local" && !running && !!problem)}>
          {location === "server" ? "Enter portal address" : act.busy ? "Starting…" : running ? "Connect to portal" : "Start local portal"}
          <Icon name="right" size={13} />
        </Button></>}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={act.busy}>
        <Segmented<"local" | "server"> kind="choice" label="Where the portal runs" value={location} onChange={setLocation}
          items={[{ value: "local", label: "This computer" }, { value: "server", label: "Team server" }]} />
      </fieldset>
      {location === "local" ? (
        <div class="onb-portal" data-running={running ? "1" : undefined}>
          <div class="onb-portal-head">
            <span class="onb-tile" aria-hidden="true"><SwapIcon k="local" name="laptop" size={16} /></span>
            <span class="onb-mode-tx"><b>Local portal</b><span class="muted onb-desc">Only this computer can connect. Mini keeps the portal data in {local.data?.dataDir || "your Mini folder"}.</span></span>
            {running && <Pill kind="ok" dot>Running</Pill>}
          </div>
          {running ? <div class="mono">{local.data?.listenUrl}</div> : (
            <details class="onb-more" open={more || !!problem} onToggle={(e) => setMore(e.currentTarget.open)}>
              <summary>More options</summary>
              <div class="onb-more-body">
                <Field label="Listen address" name="portal-listen" value={listen} onInput={setListen} mono error={problem} disabled={localBusy}
                  onEnter={() => { if (!localBusy && !problem) void connect(); }} hint="Use a loopback IP address and port, such as 127.0.0.1:7420." />
              </div>
            </details>
          )}
          {localBusy && <div class="muted onb-fine" role="status"><Spinner size={10} />{act.busy ? "Waiting for the portal to start…" : "Checking for a running portal…"}</div>}
          {!localBusy && local.error && !act.error && <div class="muted onb-fine" role="status">Couldn’t check whether a local portal is already running.</div>}
          <ErrorNote error={act.error ?? local.data?.lastError ?? undefined} />
        </div>
      ) : (
        <div class="onb-portal">
          <div class="onb-portal-head">
            <span class="onb-tile" aria-hidden="true"><SwapIcon k="server" name="server" size={16} /></span>
            <span class="onb-mode-tx"><b>Connect to a team server</b><span class="muted onb-desc">Have a portal already? Continue with the address your team uses.</span></span>
          </div>
          <details class="onb-more">
            <summary>Start a new portal on a server</summary>
            <div class="onb-more-body">
              <div>Run this on the server and point its HTTPS reverse proxy at {DEFAULT_LISTEN}.</div>
              <Code copy>{portalCommand(DEFAULT_LISTEN, false)}</Code>
              <div class="muted onb-desc">It prints a link. Open the link in a browser, with your portal’s address in front, to create your account, name your team and invite people. Then come back here and sign in.</div>
              <div class="muted onb-desc">For a Linux service, the Mini source includes a systemd unit and environment file in <span class="mono">packaging/systemd</span>.</div>
            </div>
          </details>
          <details class="onb-more">
            <summary>Run the portal with Docker</summary>
            <div class="onb-more-body">
              <div>From the Mini source directory on your server, run these commands. Point your HTTPS reverse proxy at {DEFAULT_LISTEN}.</div>
              <Code copy>{[
                "docker build -f packaging/docker/Dockerfile -t mini-portal .",
                "docker run -d --name mini-portal --restart unless-stopped -p 127.0.0.1:7420:7420 -v mini-portal:/data mini-portal",
                "docker logs mini-portal",
              ].join("\n")}</Code>
              <div class="muted onb-desc">The volume keeps your portal data across restarts. Open the link from the logs in a browser, with your portal’s address in front, to set the portal up. Then come back here and sign in.</div>
            </div>
          </details>
        </div>
      )}
    </Frame>
  );
}

// ------------------------------------------------------------------ setting up, then done
function RecoveryPill({ toast }: { toast: Ctx["toast"] }) {
  const [st, setSt] = useState<DataProtectionStatus | undefined>();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const act = useAction();
  // Until the answer is in, its place is held: arriving a moment later, it would push what stands beside it on to another line.
  const [read, setRead] = useState(false);
  useEffect(() => { void api.dpStatus().then(setSt).catch(() => {}).finally(() => setRead(true)); }, []);
  if (read && !saved && !needsRecovery(st)) return null;
  const confirm = async () => { const ok = await act.run(() => acknowledgeRecovery()); if (ok !== undefined) { setOpen(false); setSaved(true); toast("Recovery key saved."); } };
  return (
    <>
      <button type="button" class={`onb-pill onb-press${saved ? " ok" : ""}`} onClick={() => { if (!saved) setOpen(true); }} aria-disabled={saved} data-recovery={saved ? "saved" : read ? "pending" : "reading"} style={read ? undefined : { visibility: "hidden" }}>
        <SwapIcon k={saved ? "ok" : "key"} name={saved ? "check" : "key"} />
        <span>{saved ? "Recovery key saved" : "Save recovery key"}</span>
        {!saved && <span class="muted">· recommended</span>}
      </button>
      {open && (
        <Dialog title="Save your recovery key" sub={`Your chats, terminal text and browsing history are encrypted on this computer. This key opens them if ${keyKeeper().the} ever fails.`} width={560} onClose={() => setOpen(false)}
          footer={<><Button onClick={() => setOpen(false)} disabled={act.busy}>Later</Button><Button kind="primary" onClick={() => void confirm()} disabled={!ready || act.busy}>{act.busy ? "Saving…" : "Done"}</Button></>}>
          <RecoveryBody toast={(m) => toast(m)} onReady={setReady} />
          <ErrorNote error={act.error} />
        </Dialog>
      )}
    </>
  );
}

export function Done(c: Ctx & { /** They came with an invite: the team's workspace is what comes next, not a choice of goals. */ team?: boolean; picked?: string[]; express?: boolean; onRows?: (rows: Record<string, RowState>) => void; onCheer?: (on: boolean) => void; onGoal?: (g: StartGoal | undefined) => void; modelNote?: string; modelsLooked?: number }) {
  const cat = useLoad(() => api.catalog(), []);
  const prov = useLoad(() => api.providers(), [c.modelsLooked]);
  const det = useLoad(() => api.detected(), [c.modelsLooked]);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  // The locked sidebar turns each download mark into a spinner as its app installs.
  useEffect(() => { c.onRows?.(rows); }, [rows]);
  const [errors, setErrors] = useState<string[]>([]);
  const [reviews, setReviews] = useState<InstallReview[] | undefined>();
  const [phase, setPhase] = useState<"idle" | "running" | "review" | "done">("idle");
  const started = useRef(false);
  // Quick start picks nothing by hand: the full starter pack.
  const wanted = c.picked ?? defaultSelection(localEntries(cat.data ?? []));
  const todoOf = (all: CatalogEntry[], ids: string[]): CatalogEntry[] => sortFirstParty(all.filter((e) => e.source === "local" && ids.includes(e.packageId) && !e.installed && !appsSignal.peek().some((a) => a.id === e.packageId)));

  // A goal can be picked while the apps go in, and the person may be gone before the last one is: the queue goes on by itself.
  const queue = useRef<InstallQueue>();
  const here = useRef(true);
  useLayoutEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const begin = (all: CatalogEntry[], ids: string[]) => {
    if (started.current) return;
    started.current = true;
    noteBundledApps(all);
    queue.current = installQueue({
      explain: humanError,
      // Bundled apps are trusted first-party installs.
      install: async (e) => {
        const r = await api.install(installSource(e), { kind: "user", ...(e.source === "local" ? { trustFirstParty: true } : {}) });
        return r.status === "installed" ? null : r.review;
      },
      onState: (id, s) => setRows((x) => ({ ...x, [id]: s })),
      onIdle: ({ reviews: revs, failed }) => {
        void (async () => {
          await refreshApps().catch(() => {});
          if (!here.current) {
            const missed = [...failed.map((f) => f.name), ...revs.map((r) => r.app.name)];
            if (missed.length) c.toast(`${agentSummary(missed.map((name) => ({ name })))} could not be added. Add ${missed.length === 1 ? "it" : "them"} from the Library.`, { label: "Open the Library", run: () => shellNavigate("library") }, "error");
            return;
          }
          setErrors((x) => [...x, ...failed.map((f) => `${f.name}: ${f.error}`)]);
          if (revs.length) { setReviews(revs); setPhase("review"); } else setPhase("done");
        })();
      },
    });
    const todo = todoOf(all, ids);
    if (!todo.length) { setPhase("done"); return; }
    setPhase("running");
    queue.current.add(todo);
  };
  useEffect(() => { if (cat.data) begin(cat.data, wanted); }, [cat.data]);
  // Somebody who opens their team's page before the list of apps is in would otherwise start there with no app at all.
  const beginWithoutMe = () => {
    if (started.current) return;
    void api.catalog().then((all) => begin(all, c.picked ?? defaultSelection(localEntries(all))), () => c.toast("Your apps could not be added. Add them from the Library.", { label: "Open the Library", run: () => shellNavigate("library") }, "error"));
  };

  // No catalog, nothing to install: finish anyway and say why, instead of turning for ever.
  useEffect(() => { if (cat.error && !cat.data && !started.current) setPhase("done"); }, [cat.error, cat.data]);

  const [inventory, setInventory] = useState<"ready" | "checking" | "failed">("ready");
  const inventoryFlight = useRef(false);
  const inventoryView = useRef(true);
  useLayoutEffect(() => () => { inventoryView.current = false; }, []);
  const checkInventory = async () => {
    if (inventoryFlight.current || !inventoryView.current) return;
    inventoryFlight.current = true;
    setInventory("checking");
    try {
      await refreshApps();
      if (inventoryView.current) setInventory("ready");
    } catch {
      if (inventoryView.current) setInventory("failed");
    } finally { inventoryFlight.current = false; }
  };

  const finishReview = (failed: string[], skipped: boolean) => {
    const ids = new Set((reviews ?? []).map((r) => r.app.id));
    setRows((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ids.has(k) && v === "review" ? (skipped ? "skipped" : failed.some((f) => f.startsWith(`${(reviews ?? []).find((r) => r.app.id === k)?.app.name}:`)) ? "failed" : "installed") : v])));
    setErrors((e) => [...e, ...failed]);
    setReviews(undefined);
    setPhase("done");
    void checkInventory();
  };

  const apps = appsSignal.value;
  const dash = dashboardId(apps.filter((a) => a.enabled).map((a) => a.id));
  const tree = contextsSignal.value;
  const total = Object.keys(rows).length;
  const settled = settledCount(rows);
  const ready = Object.values(rows).filter((v) => v === "installed").length;
  // "All set" is only ever said once the work is over: before it starts there is a moment with a catalog and no work yet.
  const busy = phase !== "done";
  // Fifteen seconds: the sentence kept on the first screen is applied here, once the starter apps are in.
  const fifteen = useMemo(() => (labFifteen.value ? readPending() : null), []);
  const fifteenPlan = useLoad(async () => {
    if (!fifteen || busy) return null;
    const kept = keptChoices(planFifteen(fifteen.answers, await planContext()), new Set(fifteen.undone));
    return kept;
  }, [busy]);
  const fifteenRoom = fifteenPlan.data?.find((x) => x.id === "room");
  const finishing = useAction();
  const finish = () => {
    clearOnboardingProgress();
    if (!fifteen) { clearPending(); leaveOnboarding(); return; }
    void finishing.run(async () => {
      const r = await applyFifteen(fifteen);
      if (r?.entered) leaveOnboardingInPlace(); else leaveOnboarding();
    });
  };
  // "What do you want to do first?" With a sentence from the first screen that is answered already, so it keeps its own finish.
  const goals = fifteen ? [] : goalsNow();
  const [chosen, setChosen] = useState<StartGoal | "look" | undefined>();
  const [stopped, setStopped] = useState<string | undefined>();
  const leaving = useRef(false);
  const nameOf = (id: string) => cat.data?.find((e) => e.packageId === id)?.name ?? "The app";
  const enabledIds = apps.filter((a) => a.enabled).map((a) => a.id);
  // Looking around starts on the Dashboard: as soon as that one is in, or on whatever there is once the work is over.
  const waitsFor = !chosen || (chosen === "look" && (dash || !busy)) ? [] : chosen === "look" ? Object.keys(rows).filter((id) => dashboardId([id])) : goalMissing(chosen, enabledIds);
  const lookWaits = chosen === "look" && !dash && busy;
  const pick = (g: StartGoal | "look") => {
    if (leaving.current) return;
    setStopped(undefined);
    setChosen(g);
    if (g !== "look") c.onGoal?.(g);
    if (g === "look") return;
    queue.current?.add(goalMissing(g, enabledIds).flatMap((id) => (cat.data ?? []).filter((e) => e.source === "local" && e.packageId === id)), true);
  };
  // Open what was picked as soon as its own apps are in, whatever else is still installing.
  useEffect(() => {
    if (!chosen || leaving.current) return;
    if (!waitsFor.length && !lookWaits) {
      leaving.current = true;
      if (chosen === "look") { finish(); return; }
      clearOnboardingProgress();
      if (leaveToGoal(chosen)) return;
      leaving.current = false;
      setStopped(`Mini could not open “${chosen.title}”. Pick something else, or look around.`);
      setChosen(undefined);
      return;
    }
    const failed = waitsFor.filter((id) => rows[id] === "failed" || rows[id] === "skipped");
    if (failed.length && chosen !== "look") { setStopped(`${agentSummary(failed.map((id) => ({ name: nameOf(id) })))} could not be added, so “${chosen.title}” cannot open yet. Pick it again to retry, or pick something else.`); setChosen(undefined); return; }
    // In, but not in the app list yet: read the list now instead of when the last starter app is done.
    if (waitsFor.length && waitsFor.every((id) => rows[id] === "installed")) void checkInventory();
  }, [chosen, rows, apps, busy]);
  const steps = c.info.total - 1;
  useEffect(() => { c.onCheer?.(!busy); return () => c.onCheer?.(false); }, [busy]);
  // Its apps are in: the sidebar beside this screen can be used (frame/Frame.tsx `Gate` leaves setup when something opens there).
  const isIn = !busy && apps.length > 0;
  useEffect(() => { setupIsIn.value = isIn; return () => { setupIsIn.value = false; }; }, [isIn]);
  const progressLine = <ProgressLine value={total ? settled / total : undefined} label="Installing apps" color="var(--sys-accent)" style={{ marginBottom: "var(--sp-15)" }} />;
  const installs = total > 0 && (
    <fieldset class="onb-list" aria-label="Starter apps">
      {busy && goals.length === 0 && progressLine}
      <div class="sr-only" role="status" aria-live="polite">{busy ? "Adding your starter apps" : ready === total ? `${total} apps set up` : `${ready} of ${total} apps set up`}</div>
      <div class="onb-rows">
        {sortFirstParty((cat.data ?? []).filter((e) => rows[e.packageId])).map((e) => {
          const st = rows[e.packageId];
          return (
            <div class="onb-row" data-state={st} data-app={e.packageId}>
              <AppIcon icon={e.icon} packId={e.packageId} name={e.name} category={e.category} size={44} />
              <span class="onb-row-nm" title={e.name}>{e.name}</span>
              <span class="onb-st">
                {st === "installing" ? <Breath size={6} />
                  : st === "installed" ? <span style={{ color: "var(--ok)", display: "flex" }}><SwapIcon k="ok" name="check" size={12} /></span>
                  : null}
                {/* Once every app is in, twelve "Ready" words say nothing the check marks do not, and they cut long names short: the word stays for screen readers. */}
                <span class={st === "waiting" || st === "skipped" ? "faint" : st === "review" ? "onb-st-review" : st === "failed" ? "onb-st-fail" : st === "installed" && !busy ? "sr-only" : undefined}>{ROW_TEXT[st]}</span>
              </span>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
  const refreshFailed = inventory === "failed" && (
    <div class="onb-note" role="status">
      <span>Could not refresh the app list. Your setup choices have not changed.</span>
      <Button size="sm" onClick={() => void checkInventory()}>Retry app list</Button>
    </div>
  );
  const summary = (
    <div class="onb-sum">
      {[
        { icon: "grid", text: inventory !== "ready" ? (inventory === "checking" ? "Refreshing the app list…" : "App list not current.") : apps.length ? `${apps.length} ${apps.length === 1 ? "app" : "apps"} ready${busy ? " so far" : ""}: ${apps.slice(0, 5).map((a) => a.manifest.name).join(", ")}${apps.length > 5 ? "…" : ""}` : "No apps yet. Add some from the Library." },
        { icon: "cpu", text: c.modelNote ?? (hasModel(prov.data ?? [], det.data) ? `Models: ${[...usableAgents(det.data).map((a) => a.name), ...usableEnvKeys(det.data).map((k) => k.name), ...(prov.data ?? []).map((p) => kindLabel(p.kind))].join(", ")}` : `No model connected yet. ${NO_MODEL_APPS.slice(0, 3).join(", ")} and more work without one; add a model in Settings › Agent › Models.`) },
        ...(tree?.accounts.length ? [{ icon: "org", text: `Connected to ${tree.accounts[0].portalUrl.replace(/^https?:\/\//, "")}` }] : []),
        ...(fifteenPlan.data ?? []).map((x) => ({ icon: x.id === "room" ? "columns" : x.id === "quiet" ? "bell" : x.id === "leash" ? "shield" : "window", text: `From your sentence: ${x.sentence}` })),
      ].map((r) => <div><span class="muted" style={{ display: "flex", paddingTop: "var(--sp-05)" }}><Icon name={r.icon} size={14} /></span><span class="onb-desc">{r.text}</span></div>)}
    </div>
  );
  const pills = (
    <div class="onb-pills">
      <RecoveryPill toast={c.toast} />
      {/* With no app there is nothing for "Start using Mini" to open, so the one place to get an app is a click away. */}
      {!busy && apps.length === 0 && <Button size="sm" icon="grid" onClick={() => { finish(); c.navigate("library"); }}>Open Library</Button>}
      {(!busy || goals.length > 0) && !relaySessionId.value && <Button size="sm" icon="link" onClick={() => { finish(); c.navigate("relay"); }}>Set up remote access</Button>}
      {/* There from the start beside the goals: coming in once the apps are in, it took a line of its own and pushed the goals up from under the pointer. */}
      {(busy ? goals.length > 0 : apps.length > 0) && <Button size="sm" icon="upload" onClick={() => { finish(); openBringIn(); }}>Bring things from other apps</Button>}
      {!busy && labMoving.value && apps.some((a) => a.id === "dev.mini.browser") && <Button size="sm" icon="box" onClick={() => { finish(); c.navigate("moving"); }}>Move in from another browser</Button>}
    </div>
  );
  const problems = (
    <>
      {!cat.data && cat.error && <ErrorNote error={cat.error} />}
      {errors.map((n) => <ErrorNote error={n} />)}
      {reviews && <CombinedReview reviews={reviews} onClose={() => finishReview([], true)} onDone={(failed) => finishReview(failed, false)} />}
    </>
  );
  if (c.team && inTeam()) {
    return <TeamReady frame={Frame} busy={busy} total={total} settled={settled} progress={progressLine} onLeave={beginWithoutMe} problems={<>{refreshFailed}{problems}</>} keep={<RecoveryPill toast={c.toast} />} />;
  }
  if (goals.length > 0) {
    const art = (id: string) => { const e = cat.data?.find((x) => x.packageId === id); return <AppIcon icon={e?.icon} packId={id} name={e?.name ?? id} category={e?.category} size={32} />; };
    return (
      <Frame title="What do you want to do first?" sub="Pick one and Mini opens it, ready to work."
        left={<span class="onb-count">{busy ? (total ? `Adding your starter apps, ${settled} of ${total}` : "Adding your starter apps") : "You’re all set"}</span>}
        right={<><Button kind="ghost" onClick={c.back} disabled={busy || !!chosen}>Back</Button><Button onClick={() => pick("look")} disabled={chosen === "look"}>{chosen === "look" ? <><Spinner size={12} />Opening…</> : "Just look around"}</Button></>}>
        <div class="onb-goals-progress" data-done={busy ? undefined : ""}>{progressLine}</div>
        <FirstGoals goals={goals} art={art} chosen={chosen === "look" ? undefined : chosen?.id} waitingFor={agentSummary(waitsFor.map((id) => ({ name: nameOf(id) })))} onPick={pick} onLook={(g) => c.onGoal?.(g)} />
        {stopped && <ErrorNote error={stopped} />}
        {refreshFailed}
        {problems}
        <div class="onb-later">
          {pills}
          <details class="onb-setup"><summary>What was set up<Icon name="down" size={12} /></summary>{summary}</details>
        </div>
        {installs}
      </Frame>
    );
  }
  return (
    <Frame title={busy ? "Setting up Mini" : "You’re all set"} sub={busy ? "Installing your starter apps." : "Mini is ready. Change anything in Settings."}
      left={busy ? <span class="onb-count">{total ? `${settled} of ${total} apps` : ""}</span> : <span class="onb-count">{c.express || steps <= 0 ? "Quick start done" : `${steps} of ${steps} done`}</span>}
      right={busy ? <Button kind="ghost" onClick={c.back} disabled>Back</Button>
        : <><Button kind="ghost" onClick={c.back} disabled={finishing.busy}>Back</Button><Button kind="primary" onClick={finish} disabled={finishing.busy}>{fifteenRoom && fifteenRoom.id === "room" ? `Open ${fifteenRoom.name}` : dash ? "Open Dashboard" : "Start using Mini"}<Icon name="right" size={13} /></Button></>}>
      {installs}
      {refreshFailed}
      {!busy && summary}
      {pills}
      {problems}
    </Frame>
  );
}
