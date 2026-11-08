// First run (N1): Welcome -> where Mini lives (Just me / Join my organisation / Set up a portal) -> the browser engine
// -> starter apps -> the agent's model (skippable) -> Setting up, done -> the Dashboard when it is installed.
// Progress (path, step, picked apps) is kept in localStorage, so quitting half-way resumes at the same step.
// Picked apps are installed on the last step, so a quit before it leaves the profile untouched (first run shows again).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Breath, Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, ProgressLine, Segmented, Spinner, Tile } from "@mini/kit";
import type { CatalogEntry } from "@mini/types";
import { api, type InstallReview } from "../../api/client";
import { apps as appsSignal, contexts as contextsSignal, refreshApps, refreshContexts, switchContext } from "../../state";
import { onboarded } from "../../state/store";
import { humanError } from "../common/errors";
import { useAction, useLoad } from "../common/hooks";
import { type PageProps, leaveOnboarding } from "../common/shell";
import { AppIcon, Code, ErrorState, Loading, Page } from "../common/ui";
import { ConnectFields, useConnect } from "../settings/Accounts";
import { connectLabel } from "../settings/accountsLogic";
import { asMode, AGENT_MODES, type AgentMode, saveSetting } from "../settings/core";
import { currentEngineId, onboardingCards, pickLabel, pickPlan, platformOf } from "../settings/engineLogic";
import { switchWatcher } from "../settings/engineLive";
import { PROVIDER_KINDS, providerBody, validateProvider, kindLabel, type ProviderForm } from "../settings/modelsLogic";
import { Choice } from "../settings/SettingsUi";
import { PermissionLines } from "../library/InstallFlow";
import { acceptedIds, installSource, reviewLines, type ReviewLine } from "../library/logic";
import { EngineChoice } from "./EngineStep";
import { RecoveryBody, acknowledgeRecovery } from "./Recovery";
import { FLOWS, PROGRESS_KEY, askCount, dashboardId, defaultSelection, localEntries, newAccountId, nextStep, parseProgress, prevStep, sortFirstParty, stepInfo, type Start, type Step } from "./logic";

const readProgress = () => { try { return parseProgress(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null")); } catch { return undefined; } };
const writeProgress = (v: unknown) => { try { if (v === null) localStorage.removeItem(PROGRESS_KEY); else localStorage.setItem(PROGRESS_KEY, JSON.stringify(v)); } catch { /* private mode */ } };
/** Forget first-run progress (finished, or started over). */
export const clearOnboardingProgress = () => writeProgress(null);

export function OnboardingPage(props: PageProps) {
  // Resume where the person left off, unless onboarding was finished before (then this is the tour, from the start).
  const saved = useMemo(() => (onboarded.value ? undefined : readProgress()), []);
  const [start, setStart] = useState<Start>(saved?.start ?? "me");
  const [step, setStep] = useState<Step>(saved?.step ?? "welcome");
  const [picked, setPicked] = useState<string[] | undefined>(saved?.apps);
  const [portalUrl, setPortalUrl] = useState("");
  const dir = useRef<1 | -1>(1);
  useEffect(() => { writeProgress({ v: 1, start, step, apps: picked }); }, [start, step, picked]);
  const go = (s: Step, d: 1 | -1) => { dir.current = d; setStep(s); };
  const next = () => go(nextStep(start, step), 1);
  const back = () => { const p = prevStep(start, step); if (p) go(p, -1); };
  const info = stepInfo(start, step);
  const ctx: Ctx = { start, next, back, toast: props.toast, navigate: props.navigate, info };
  const stepRef = useRef<HTMLDivElement>(null);
  // Each step takes focus (screen readers announce it; Enter continues), except the first paint of a fresh run.
  const firstPaint = useRef(true);
  useEffect(() => {
    if (firstPaint.current) { firstPaint.current = false; if (step === "welcome") return; }
    if (!stepRef.current?.contains(document.activeElement)) stepRef.current?.focus({ preventScroll: true });
  }, [step]);
  /** Enter anywhere outside a field or control (and with no dialog open) runs the step's primary button. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, button, a, [role=dialog], [role=menu]") || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const b = stepRef.current?.querySelector<HTMLButtonElement>(".onb-foot .btn.primary:not(:disabled)");
      if (b) { e.preventDefault(); b.click(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Page>
      <div class="onb-wrap">
        <div class="card onb-card">
          <StepDots start={start} step={step} />
          <div key={step} ref={stepRef} tabIndex={-1} class={`onb-step ${dir.current > 0 ? "fwd" : "back"}`} aria-label={`Setup, ${step === "welcome" ? "welcome" : `step ${info.index - 1} of ${info.total - 1}`}`}>
            {step === "welcome" && <Welcome {...ctx} />}
            {step === "workspace" && <Workspace {...ctx} value={start} onChange={setStart} />}
            {step === "recovery" && <RecoveryStep {...ctx} />}
            {step === "engine" && <BrowserEngine {...ctx} />}
            {step === "apps" && <Apps {...ctx} picked={picked} onPick={setPicked} />}
            {step === "model" && <Model {...ctx} />}
            {step === "account" && <Account {...ctx} initialPortal={portalUrl} />}
            {step === "managed" && <Managed {...ctx} />}
            {step === "portal" && <PortalHelp {...ctx} onConnect={(u) => { setPortalUrl(u); next(); }} />}
            {step === "done" && <Done {...ctx} picked={picked ?? []} />}
          </div>
        </div>
      </div>
    </Page>
  );
}

export interface Ctx { start: Start; next: () => void; back: () => void; toast: PageProps["toast"]; navigate: PageProps["navigate"]; info: { index: number; total: number } }

/** Thin segments across the top of the card: one per step of the chosen path. */
function StepDots({ start, step }: { start: Start; step: Step }) {
  if (step === "welcome") return <div class="onb-dots" aria-hidden="true" />;
  const flow = FLOWS[start].slice(1);
  const at = step === "done" ? flow.length : flow.indexOf(step);
  return (
    <div class="onb-dots" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={flow.length} aria-valuenow={at}>
      {flow.map((_, i) => <span class={i < at ? "on" : i === at ? "cur" : ""} />)}
    </div>
  );
}

function Frame({ title, sub, children, left, right, lead }: { title: string; sub?: string; children?: any; left?: any; right?: any; lead?: any }) {
  return (
    <>
      <div class="onb-head">
        {lead}
        <h1 class="t-head" style={{ margin: lead ? "14px 0 0" : 0 }}>{title}</h1>
        {sub && <div class="muted" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.45 }}>{sub}</div>}
      </div>
      <div class="onb-body">{children}</div>
      <div class="onb-foot">
        <span class="muted num" style={{ fontSize: 12 }}>{left}</span><span style={{ flex: 1 }} />{right}
      </div>
    </>
  );
}
const stepText = (c: Ctx) => `Step ${c.info.index - 1} of ${c.info.total - 1}`;

// ------------------------------------------------------------------ welcome
function Welcome(c: Ctx) {
  const rows: [string, string, string][] = [
    ["globe", "A browser that tidies itself", "Tabs, apps and your files side by side in one calm window."],
    ["agent", "An agent that asks first", "It works with your apps and never sees your passwords."],
    ["grid", "Apps that work together", "Notes, Terminal, Editor and more, all sharing one workspace."],
  ];
  return (
    <Frame title="Welcome to Mini" sub="Set up takes about a minute. You can change everything later in Settings."
      lead={<span class="onb-mark" aria-hidden="true">mi</span>}
      left="Takes about a minute"
      right={<Button kind="primary" onClick={c.next}>Get started<Icon name="right" size={13} /></Button>}>
      <ul class="onb-feats">
        {rows.map(([i, t, s], n) => (
          <li style={{ animationDelay: `${60 + n * 50}ms` }}><Tile icon={i} size={30} radius={9} /><span><b>{t}</b><span class="muted">{s}</span></span></li>
        ))}
      </ul>
    </Frame>
  );
}

// ------------------------------------------------------------------ where Mini lives
function Workspace(c: Ctx & { value: Start; onChange: (s: Start) => void }) {
  const opts: { v: Start; icon: string; title: string; sub: string }[] = [
    { v: "me", icon: "user", title: "Just me", sub: "A personal workspace on this computer. Nothing leaves it." },
    { v: "org", icon: "org", title: "Join my organisation", sub: "Use an invite, a link or your work email." },
    { v: "portal", icon: "server", title: "Set up a portal", sub: "Run Mini for a team, on your own server or hosted." },
  ];
  return (
    <Frame title="Where should Mini live?" sub="Pick how you will use it. You can add an organisation any time." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={c.next}>Continue</Button></>}>
      <div role="radiogroup" aria-label="How will you use Mini" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {opts.map((o) => <Choice name={o.v} selected={c.value === o.v} onClick={() => c.onChange(o.v)} title={o.title} sub={o.sub} lead={<Tile icon={o.icon} size={32} radius={9} />} />)}
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ starter apps (installed on the last step)
function Apps(c: Ctx & { picked?: string[]; onPick: (ids: string[]) => void }) {
  const cat = useLoad(() => api.catalog(), []);
  const entries = sortFirstParty(localEntries(cat.data ?? []));
  useEffect(() => { if (cat.data && !c.picked) c.onPick(defaultSelection(entries)); }, [cat.data]);
  const chosen = (c.picked ?? []).filter((id) => entries.some((e) => e.packageId === id && !e.installed));
  const toggle = (id: string) => c.onPick(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  return (
    <Frame title="Pick your starter apps" sub="The first-party apps are picked for you. You review what they can do once, at the end." left={stepText(c)}
      right={<>
        <Button kind="ghost" onClick={c.back}>Back</Button>
        <Button onClick={() => { c.onPick([]); c.next(); }}>Skip</Button>
        <Button kind="primary" onClick={c.next}>{chosen.length ? `Continue with ${chosen.length}` : "Continue"}</Button>
      </>}>
      {cat.error && !cat.data ? <ErrorState error={cat.error} onRetry={cat.reload} title="Mini cannot load the catalog" />
        : cat.loading && !cat.data ? <Loading rows={4} />
        : entries.length === 0 ? <Empty icon="grid" title="No built-in apps found" sub="This Mini has no local catalog. You can still install apps from the Library later." />
        : (
          <div class="onb-apps" role="group" aria-label="Starter apps">
            {entries.map((e) => {
              const on = e.installed || chosen.includes(e.packageId);
              const dash = dashboardId([e.packageId]) !== undefined;
              return (
                <button type="button" class={`onb-app${on ? " on" : ""}`} role="checkbox" aria-checked={on} aria-disabled={e.installed} data-app={e.packageId}
                  onClick={() => { if (!e.installed) toggle(e.packageId); }}>
                  <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} name={e.name} category={e.category} size={32} />
                  <span class="tx">
                    <span class="nm">{e.name}{dash && <Pill kind="progress">Start here</Pill>}</span>
                    <span class="ds">{e.description}</span>
                  </span>
                  <span class="ck" aria-hidden="true">{e.installed ? <span class="muted" style={{ fontSize: 11 }}>Installed</span> : on && <Icon name="check" size={11} />}</span>
                </button>
              );
            })}
          </div>
        )}
    </Frame>
  );
}

function CombinedReview({ reviews, onClose, onDone }: { reviews: InstallReview[]; onClose: () => void; onDone: (failed: string[]) => void }) {
  const [lines, setLines] = useState<Record<string, ReviewLine[]>>(() => Object.fromEntries(reviews.map((r) => [r.reviewId, reviewLines(r)])));
  const act = useAction();
  const n = askCount(reviews);
  const confirm = () => act.run(async () => {
    const failed: string[] = [];
    for (const r of reviews) {
      try { await api.confirmInstall(r.reviewId, acceptedIds(lines[r.reviewId] ?? [])); }
      catch (e) { failed.push(`${r.app.name}: ${humanError(e)}`); }
    }
    onDone(failed);
  });
  const toggle = (rid: string, id: string, on: boolean) => setLines({ ...lines, [rid]: (lines[rid] ?? []).map((l) => (l.id === id ? { ...l, accepted: on } : l)) });
  return (
    <Dialog title="Review permissions" sub={n ? `${n} permissions across ${reviews.length} ${reviews.length === 1 ? "app" : "apps"}. Nothing is installed until you accept.` : "These apps only use automatic permissions."} width={620} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={act.busy}>Not now</Button><Button kind="primary" onClick={confirm} disabled={act.busy}>{act.busy ? "Installing..." : "Install and allow"}</Button></>}>
      {reviews.map((r) => (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 2 }}>
            <AppIcon icon={r.app.icon} appId={r.app.id} name={r.app.name} size={28} /><b style={{ fontWeight: 650 }}>{r.app.name} {r.app.version}</b><span class="muted" style={{ fontSize: 12 }}>{r.app.publisher}</span>
          </div>
          <PermissionLines lines={lines[r.reviewId] ?? []} onToggle={(id, on) => toggle(r.reviewId, id, on)} />
        </div>
      ))}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ recovery key (D13)
function RecoveryStep(c: Ctx) {
  const [ready, setReady] = useState(false);
  const act = useAction();
  const go = async () => { const ok = await act.run(() => acknowledgeRecovery()); if (ok !== undefined) c.next(); };
  return (
    <Frame title="Save your recovery key" sub="Your chats, terminal text and browsing history are encrypted on this computer. This key opens them if the keychain ever fails." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={() => void go()} disabled={!ready || act.busy}>{act.busy ? "Saving..." : "Continue"}</Button></>}>
      <RecoveryBody toast={(m) => c.toast(m)} onReady={setReady} />
      <ErrorNote error={act.error} />
    </Frame>
  );
}

// ------------------------------------------------------------------ browser engine
export function BrowserEngine(c: Ctx) {
  const list = useLoad(() => api.engines(), []);
  const [picked, setPicked] = useState<string | undefined>();
  const [reviews, setReviews] = useState<InstallReview[] | undefined>();
  const act = useAction();
  const engines = list.data ?? [];
  const cards = onboardingCards(engines, platformOf(typeof navigator !== "undefined" ? navigator.userAgent : ""));
  const current = currentEngineId(engines);
  const chosen = cards.find((x) => x.engine.id === (picked ?? cards[0]?.engine.id) && !x.disabled);

  /** Download in the background and let the watcher switch when it is ready; nothing is open yet, so there is nothing to lose. */
  const download = async (id: string, name: string) => {
    await api.downloadEngine(id);
    switchWatcher.arm(id);
    c.toast(`Downloading ${name} in the background. Mini switches to it when it is ready.`);
    c.next();
  };
  /** The pack is installed now: the host may already have the engine on disk (a local override), so ask again before downloading. */
  const afterInstall = async (id: string, name: string) => {
    const all = await api.engines();
    const fresh = all.find((x) => x.id === id);
    if (fresh && pickPlan(fresh, currentEngineId(all)) === "switch") { await api.switchEngine(id, false); c.next(); return; }
    await download(id, name);
  };
  const go = () => act.run(async () => {
    if (!chosen) { c.next(); return; }
    const e = chosen.engine;
    const name = e.family === "chromium" ? "Chromium" : e.label;
    switch (pickPlan(e, current)) {
      case "stay": c.next(); return;
      case "switch": await api.switchEngine(e.id, false); c.next(); return;
      case "download": await download(e.id, name); return;
      case "install": {
        const entry = (await api.catalog()).find((x) => x.packageId === e.id);
        if (!entry) throw new Error(`Mini cannot find ${name} in its catalog.`);
        const r = await api.install(installSource(entry), { kind: "user" });
        if (r.status === "review") { setReviews([r.review]); return; }
        await afterInstall(e.id, name);
      }
    }
  });

  return (
    <Frame title="How should Mini browse?" sub="Built-in is the lightest and needs nothing. You can change this any time in Settings, Browser engine." left={stepText(c)}
      right={<>
        <Button kind="ghost" onClick={c.back}>Back</Button>
        <Button onClick={c.next} disabled={act.busy}>Skip</Button>
        <Button kind="primary" onClick={() => void go()} disabled={act.busy || (list.loading && !list.data)}>{act.busy ? "Working..." : pickLabel(chosen?.engine, current)}</Button>
      </>}>
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} title="Mini cannot list the engines" />
        : list.loading && !list.data ? <Loading rows={3} />
        : cards.length === 0 ? <Empty icon="globe" title="Built-in only" sub="This version of Mini offers one engine, the one built into your system." />
        : (
          <div role="radiogroup" aria-label="Browser engine" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {cards.map((card) => <EngineChoice key={card.engine.id} card={card} selected={chosen?.engine.id === card.engine.id} onPick={() => setPicked(card.engine.id)} />)}
          </div>
        )}
      <div class="muted" style={{ fontSize: 12, display: "flex", gap: 8, alignItems: "flex-start" }}><span style={{ display: "flex", paddingTop: 2 }}><Icon name="info" size={13} /></span>One profile is shared by every engine. Your tabs, history, bookmarks and passwords stay with Mini.</div>
      <ErrorNote error={act.error} />
      {reviews && <CombinedReview reviews={reviews} onClose={() => setReviews(undefined)} onDone={(failed) => { setReviews(undefined); if (failed.length) act.setError(failed.join(" ")); else void act.run(async () => { const e = chosen!.engine; await afterInstall(e.id, e.family === "chromium" ? "Chromium" : e.label); }); }} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ the agent's model and room (skippable)
function Model(c: Ctx) {
  const prov = useLoad(() => api.providers(), []);
  const [open, setOpen] = useState<ProviderForm | undefined>();
  const [errs, setErrs] = useState<ReturnType<typeof validateProvider>>({});
  const [mode, setMode] = useState<AgentMode>("ask");
  const act = useAction();
  const have = new Set((prov.data ?? []).map((p) => p.kind));
  useEffect(() => { void api.coreSettings().then((s) => { const v = (s as any)?.["agent.mode"] ?? (s as any)?.agent?.mode; if (v) setMode(asMode(v)); }).catch(() => {}); }, []);
  const save = async () => {
    if (!open) return;
    const e = validateProvider(open);
    setErrs(e);
    if (Object.keys(e).length) return;
    const ok = await act.run(() => api.addProvider(providerBody(open)));
    setOpen((o) => (o ? { ...o, apiKey: "" } : o));
    if (ok !== undefined) { setOpen(undefined); c.toast("Connected. The key is in the vault."); void prov.reload(); }
  };
  const finish = async () => { const ok = await act.run(() => saveSetting("agent.mode", mode)); if (ok !== undefined) c.next(); };
  const modeInfo = AGENT_MODES.find((m) => m.value === mode);
  return (
    <Frame title="Give the agent a model" sub="Connect one now or skip; the agent waits until it has one. Routing is in Settings, Models." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button onClick={c.next} disabled={act.busy}>Skip</Button><Button kind="primary" onClick={() => void finish()} disabled={act.busy}>{act.busy && !open ? "Saving..." : "Continue"}</Button></>}>
      <div class="onb-list">
        {PROVIDER_KINDS.filter((p) => p.value !== "openai_compatible").map((p) => (
          <div>
            <div class="onb-prov">
              <Tile icon={p.value === "ollama" ? "cpu" : p.value === "anthropic" ? "key" : "globe"} size={30} radius={9} />
              <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontWeight: 600, fontSize: 13 }}>{p.label}</span><span class="muted" style={{ display: "block", fontSize: 12 }}>{p.value === "ollama" ? "Models on this computer" : "Paste an API key"}</span></span>
              {have.has(p.value) ? <Pill kind="ok" dot>Connected</Pill>
                : open?.kind === p.value ? null
                : <Button size="sm" onClick={() => { setErrs({}); act.setError(undefined); setOpen({ kind: p.value, baseUrl: p.defaultUrl ?? "", apiKey: "", models: p.sample }); }}>{p.value === "ollama" ? "Add local" : "Add key"}</Button>}
            </div>
            {open?.kind === p.value && (
              <div class="onb-provform">
                {p.value === "ollama" && <Field label="Address" value={open.baseUrl} onInput={(v) => setOpen({ ...open, baseUrl: v })} mono error={errs.baseUrl} />}
                {p.keyed && <Field label="API key" type="password" value={open.apiKey} onInput={(v) => setOpen({ ...open, apiKey: v })} mono error={errs.apiKey} autoFocus onEnter={save} />}
                <Field label="Model" value={open.models} onInput={(v) => setOpen({ ...open, models: v })} mono error={errs.models} hint="Change it any time in Settings, Models." />
                <ErrorNote error={act.error} />
                <div style={{ display: "flex", gap: 8 }}><Button kind="primary" size="sm" onClick={save} disabled={act.busy}>{act.busy ? "Connecting..." : "Connect"}</Button><Button size="sm" kind="ghost" onClick={() => setOpen(undefined)}>Cancel</Button></div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div class="onb-mode">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>How much room it gets</div>
          <div class="muted" style={{ fontSize: 12, marginTop: 1 }}>{modeInfo?.sub}</div>
        </div>
        <Segmented<AgentMode> label="Agent mode" value={mode} onChange={setMode} items={AGENT_MODES.map((m) => ({ value: m.value, label: m.value === "ask" ? "Ask first" : m.title }))} />
      </div>
      <div class="onb-note"><Icon name="lock" size={13} />Keys go to the vault. The agent never sees them, and everything it does is in Activity.</div>
      {prov.error && <ErrorNote error={prov.error} />}
      {!open && <ErrorNote error={act.error} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ account (Join / portal)
function Account(c: Ctx & { initialPortal?: string }) {
  const [busyAfter, setBusyAfter] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const before = (contextsSignal.value?.accounts ?? []).map((a) => a.id);
  const conn = useConnect({ portal: c.initialPortal ?? "", mode: c.start === "portal" ? "signin" : "invite" }, async (_msg, res) => {
    setBusyAfter(true);
    try {
      const tree = await api.contexts();
      const rid = (res as any)?.id as string | undefined;
      const id = rid && tree.accounts.some((a) => a.id === rid) ? rid : newAccountId(before, tree.accounts, (res as any)?.portalUrl);
      const acct = tree.accounts.find((a) => a.id === id);
      const org = acct?.orgs[0]; const ws = org?.workspaces[0];
      await refreshContexts();
      // The host applies the organisation's template (required apps) when the context switches.
      if (acct && org && ws) await switchContext({ account: acct.id, org: org.id, workspace: ws.id });
      await refreshApps();
      c.next();
    } catch (e) { setProblem(humanError(e)); } finally { setBusyAfter(false); }
  });
  return (
    <Frame title={conn.f.mode === "invite" ? "Join your organisation" : conn.f.mode === "create" ? "Create your account" : "Sign in to your portal"} sub="Use the invite you were sent, sign in with your work account, or create an account if the portal allows it." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={conn.go} disabled={conn.busy || busyAfter}>{connectLabel(conn.f.mode, conn.busy || busyAfter)}</Button></>}>
      <ConnectFields c={conn} />
      <ErrorNote error={problem} />
    </Frame>
  );
}

// ------------------------------------------------------------------ managed (Join)
function Managed(c: Ctx) {
  const tree = contextsSignal.value;
  const acct = tree?.accounts.find((a) => a.id === tree.active.account) ?? tree?.accounts[tree.accounts.length - 1];
  const org = acct?.orgs.find((o) => o.id === tree?.active.org) ?? acct?.orgs[0];
  const required = appsSignal.value.filter((a) => a.required);
  const rules = useLoad(() => api.rules(), []);
  const orgRules = (rules.data ?? []).filter((r) => r.source !== "local");
  const act = useAction();
  return (
    <Frame title={org ? `${org.name} manages a few things` : "Your organisation"} sub="These are set by your organisation and show a lock wherever they appear." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={c.next}>Continue</Button></>}>
      {!acct ? <Empty icon="org" title="No organisation connected" sub="Go back and connect a portal first." />
        : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}><Pill kind="ok" dot>Connected</Pill><span class="ell" style={{ fontSize: 13 }}>{acct.user.email} · {acct.portalUrl.replace(/^https?:\/\//, "")}</span></div>
            <div class="onb-list">
              {[
                { icon: "shield", title: "Agent rules", sub: orgRules.length ? `${orgRules.length} ${orgRules.length === 1 ? "rule" : "rules"}` : "No organisation rules yet" },
                { icon: "grid", title: "Required apps", sub: required.length ? required.map((a) => a.manifest.name).join(", ") : "None installed yet" },
                { icon: "layers", title: "Workspaces", sub: org ? org.workspaces.map((w) => w.name).join(", ") || "None yet" : "" },
              ].map((r) => (
                <div class="onb-prov">
                  <span style={{ color: "var(--muted)", display: "flex", width: 30, justifyContent: "center" }}><Icon name={r.icon} size={15} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600 }}>{r.title}</div><div class="muted ell" style={{ fontSize: 12 }}>{r.sub}</div></div>
                  <span class="muted" style={{ fontSize: 11.5, display: "inline-flex", gap: 5, alignItems: "center", flex: "none" }}><Icon name="lock" size={12} />Set by {org?.name ?? "your organisation"}</span>
                </div>
              ))}
            </div>
            {required.length === 0 && (
              <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12.5 }}>
                <span class="muted" style={{ flex: 1 }}>Required apps are installed when you open the organisation's workspace.</span>
                <Button size="sm" onClick={() => void act.run(async () => { await refreshApps(); await rules.reload(); })} disabled={act.busy}>Check again</Button>
              </div>
            )}
          </>
        )}
      <ErrorNote error={act.error} />
    </Frame>
  );
}

// ------------------------------------------------------------------ portal help
function PortalHelp(c: Ctx & { onConnect: (portalUrl: string) => void }) {
  return (
    <Frame title="Set up a portal" sub="A portal runs Mini for a team: accounts, workspaces, the app catalog and approvals." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={() => c.onConnect("http://127.0.0.1:7420")}>My portal is running</Button></>}>
      <div style={{ fontSize: 13 }}>For now the portal is a command you run on a server or this computer:</div>
      <Code copy>{"mini portal --data ~/mini-portal --listen 127.0.0.1:7420"}</Code>
      <div class="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>The first person to register becomes the operator. Add <span class="mono">--public-url https://mini.example.com</span> when it is reachable by others, and <span class="mono">--seed-demo</span> to try it with sample data.</div>
      <div style={{ fontSize: 13 }}>When it is running, connect to it from here. Mini fills in the local address; change it if yours differs.</div>
    </Frame>
  );
}

// ------------------------------------------------------------------ setting up, then done
type RowState = "waiting" | "installing" | "installed" | "review" | "skipped" | "failed";

function Done(c: Ctx & { picked: string[] }) {
  const cat = useLoad(() => api.catalog(), []);
  const prov = useLoad(() => api.providers(), []);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [reviews, setReviews] = useState<InstallReview[] | undefined>();
  const [phase, setPhase] = useState<"idle" | "running" | "review" | "done">("idle");
  const started = useRef(false);
  const installedIds = appsSignal.value.map((a) => a.id);
  const todo: CatalogEntry[] = (cat.data ?? []).filter((e) => e.source === "local" && c.picked.includes(e.packageId) && !e.installed && !installedIds.includes(e.packageId));

  useEffect(() => {
    if (!cat.data || started.current) return;
    started.current = true;
    if (!todo.length) { setPhase("done"); return; }
    setPhase("running");
    setRows(Object.fromEntries(todo.map((e) => [e.packageId, "waiting" as RowState])));
    void (async () => {
      const revs: InstallReview[] = [];
      const errs: string[] = [];
      for (const e of todo) {
        setRows((r) => ({ ...r, [e.packageId]: "installing" }));
        try {
          const r = await api.install(installSource(e), { kind: "user" });
          if (r.status === "installed") setRows((x) => ({ ...x, [e.packageId]: "installed" }));
          else { revs.push(r.review); setRows((x) => ({ ...x, [e.packageId]: "review" })); }
        } catch (err) { errs.push(`${e.name}: ${humanError(err)}`); setRows((x) => ({ ...x, [e.packageId]: "failed" })); }
      }
      await refreshApps().catch(() => {});
      setErrors(errs);
      if (revs.length) { setReviews(revs); setPhase("review"); } else setPhase("done");
    })();
  }, [cat.data]);

  const finishReview = (failed: string[], skipped: boolean) => {
    const ids = new Set((reviews ?? []).map((r) => r.app.id));
    setRows((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ids.has(k) && v === "review" ? (skipped ? "skipped" : failed.some((f) => f.startsWith(`${(reviews ?? []).find((r) => r.app.id === k)?.app.name}:`)) ? "failed" : "installed") : v])));
    setErrors((e) => [...e, ...failed]);
    setReviews(undefined);
    setPhase("done");
    void refreshApps();
  };

  const apps = appsSignal.value;
  const dash = dashboardId(apps.filter((a) => a.enabled).map((a) => a.id));
  const tree = contextsSignal.value;
  const total = Object.keys(rows).length;
  const settled = Object.values(rows).filter((v) => v !== "waiting" && v !== "installing").length;
  const busy = phase === "running" || phase === "review" || !cat.data;
  const finish = () => { clearOnboardingProgress(); leaveOnboarding(); };
  return (
    <Frame title={busy ? "Setting up Mini" : "You are set"} sub={busy ? "Installing the apps you picked. This takes a few seconds." : "Mini is ready. Everything here can be changed in Settings."}
      left={busy ? `${settled} of ${total} apps` : `${c.info.total - 1} of ${c.info.total - 1} done`}
      lead={busy ? <span class="onb-mark busy" aria-hidden="true"><Spinner size={18} color="var(--on-accent)" /></span> : <Tile icon="check" size={44} radius={13} color="var(--ok-ink)" bg="var(--ok-wash)" />}
      right={busy ? <Button kind="ghost" onClick={c.back} disabled>Back</Button>
        : <><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={finish}>{dash ? "Open Dashboard" : "Start using Mini"}<Icon name="right" size={13} /></Button></>}>
      {total > 0 && (
        <div class="onb-list">
          {total > 0 && busy && <ProgressLine value={total ? settled / total : undefined} label="Installing apps" color="var(--sys-accent)" style={{ marginBottom: 6 }} />}
          {(cat.data ?? []).filter((e) => rows[e.packageId]).map((e) => {
            const st = rows[e.packageId]!;
            return (
              <div class="onb-prov" data-state={st}>
                <AppIcon icon={e.icon} name={e.name} category={e.category} size={28} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 550 }}>{e.name}</span>
                <span class="onb-st">
                  {st === "installing" ? <><Breath size={6} /><span>Installing</span></>
                    : st === "waiting" ? <span class="faint">Waiting</span>
                    : st === "installed" ? <><span style={{ color: "var(--ok)", display: "flex" }}><Icon name="check" size={13} /></span><span>Installed</span></>
                    : st === "review" ? <span style={{ color: "var(--agent-ink)" }}>Needs your review</span>
                    : st === "skipped" ? <span class="faint">Skipped</span>
                    : <span style={{ color: "var(--danger-ink)" }}>Failed</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {!busy && (
        <div class="onb-sum">
          {[
            { icon: "grid", text: apps.length ? `${apps.length} ${apps.length === 1 ? "app" : "apps"} ready: ${apps.slice(0, 5).map((a) => a.manifest.name).join(", ")}${apps.length > 5 ? "…" : ""}` : "No apps yet. Add some from the Library." },
            { icon: "cpu", text: (prov.data ?? []).length ? `Models: ${(prov.data ?? []).map((p) => kindLabel(p.kind)).join(", ")}` : "No model connected yet. Add one in Settings, Models." },
            ...(tree?.accounts.length ? [{ icon: "org", text: `Connected to ${tree.accounts[0]!.portalUrl.replace(/^https?:\/\//, "")}` }] : []),
          ].map((r) => <div><span class="muted" style={{ display: "flex", paddingTop: 2 }}><Icon name={r.icon} size={14} /></span><span>{r.text}</span></div>)}
        </div>
      )}
      {errors.map((n) => <ErrorNote error={n} />)}
      {reviews && <CombinedReview reviews={reviews} onClose={() => finishReview([], true)} onDone={(failed) => finishReview(failed, false)} />}
    </Frame>
  );
}
