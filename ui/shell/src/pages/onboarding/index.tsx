// First run (N1): Welcome -> Just me / Join my organisation / Set up a portal -> apps, models, agent mode, done.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, Icon, Pill, Tile } from "@mini/kit";
import { api, type InstallReview } from "../../api/client";
import { apps as appsSignal, contexts as contextsSignal, refreshApps, refreshContexts, switchContext } from "../../state";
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
import { FLOWS, askCount, defaultSelection, localEntries, newAccountId, nextStep, prevStep, sortFirstParty, stepInfo, type InstallOutcome, type Start, type Step } from "./logic";

export function OnboardingPage(props: PageProps) {
  const [start, setStart] = useState<Start>("me");
  const [step, setStep] = useState<Step>("welcome");
  const [portalUrl, setPortalUrl] = useState("");
  const next = () => setStep(nextStep(start, step));
  const back = () => { const p = prevStep(start, step); if (p) setStep(p); };
  const info = stepInfo(start, step);
  const ctx = { start, next, back, toast: props.toast, navigate: props.navigate, info };

  return (
    <Page>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "36px 16px" }}>
        <div class="card" style={{ width: 560, maxWidth: "100%", display: "flex", flexDirection: "column", boxShadow: "var(--win-shadow)" }}>
          {step === "welcome" && <Welcome {...ctx} value={start} onChange={setStart} />}
          {step === "apps" && <Apps {...ctx} />}
          {step === "engine" && <BrowserEngine {...ctx} />}
          {step === "models" && <Models {...ctx} />}
          {step === "agent" && <AgentMode {...ctx} last />}
          {step === "account" && <Account {...ctx} initialPortal={portalUrl} />}
          {step === "managed" && <Managed {...ctx} />}
          {step === "portal" && <PortalHelp {...ctx} onConnect={(u) => { setPortalUrl(u); next(); }} />}
          {step === "done" && <Done {...ctx} />}
        </div>
      </div>
    </Page>
  );
}

export interface Ctx { start: Start; next: () => void; back: () => void; toast: PageProps["toast"]; navigate: PageProps["navigate"]; info: { index: number; total: number } }

function Frame({ title, sub, children, left, right, lead }: { title: string; sub?: string; children?: any; left?: any; right?: any; lead?: any }) {
  return (
    <>
      <div style={{ padding: "24px 24px 8px" }}>
        {lead}
        <h1 style={{ margin: lead ? "14px 0 0" : 0, fontSize: 20, fontWeight: 650, letterSpacing: "-.01em" }}>{title}</h1>
        {sub && <div class="muted" style={{ fontSize: 13, marginTop: 4 }}>{sub}</div>}
      </div>
      <div style={{ padding: "12px 24px 20px", display: "flex", flexDirection: "column", gap: 12, minHeight: 200 }}>{children}</div>
      <div style={{ borderTop: "1px solid var(--hair)", padding: "14px 24px", display: "flex", alignItems: "center", gap: 8 }}>
        <span class="muted" style={{ fontSize: 12 }}>{left}</span><span style={{ flex: 1 }} />{right}
      </div>
    </>
  );
}
const stepText = (c: Ctx) => `Step ${c.info.index} of ${c.info.total}`;

// ------------------------------------------------------------------ 1 welcome
function Welcome(c: Ctx & { value: Start; onChange: (s: Start) => void }) {
  const opts: { v: Start; icon: string; title: string; sub: string }[] = [
    { v: "me", icon: "user", title: "Just me", sub: "A personal workspace on this Mac." },
    { v: "org", icon: "org", title: "Join my organisation", sub: "Use an invite, link or your work email." },
    { v: "portal", icon: "server", title: "Set up a portal", sub: "Run Mini for a team, on-prem or hosted." },
  ];
  return (
    <Frame title="Welcome to Mini" sub="A browser, an agent and your tools in one calm workspace." left={stepText(c)}
      lead={<span aria-hidden="true" style={{ width: 52, height: 52, borderRadius: 14, background: "var(--accent)", color: "var(--on-accent)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 24, fontWeight: 700, letterSpacing: "-.04em" }}>mi</span>}
      right={<Button kind="primary" onClick={c.next}>Continue</Button>}>
      <div role="radiogroup" aria-label="How will you use Mini" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {opts.map((o) => <Choice selected={c.value === o.v} onClick={() => c.onChange(o.v)} title={o.title} sub={o.sub} lead={<Tile icon={o.icon} size={32} radius={9} />} />)}
      </div>
    </Frame>
  );
}

// ------------------------------------------------------------------ 2 apps (Just me)
function Apps(c: Ctx) {
  const cat = useLoad(() => api.catalog(), []);
  const entries = sortFirstParty(localEntries(cat.data ?? []));
  const [sel, setSel] = useState<string[] | undefined>();
  const [reviews, setReviews] = useState<InstallReview[] | undefined>();
  const [notes, setNotes] = useState<string[]>([]);
  const act = useAction();
  useEffect(() => { if (cat.data && !sel) setSel(defaultSelection(entries)); }, [cat.data]);
  const chosen = sel ?? [];

  const install = () => act.run(async () => {
    const out: InstallOutcome = { installed: [], reviews: [], failed: [] };
    for (const id of chosen) {
      const e = entries.find((x) => x.packageId === id);
      if (!e) continue;
      try {
        const r = await api.install(installSource(e), { kind: "user" });
        if (r.status === "installed") out.installed.push(e.name); else out.reviews.push(r.review);
      } catch (err) { out.failed.push({ name: e.name, error: humanError(err) }); }
    }
    await refreshApps().catch(() => {});
    setNotes(out.failed.map((f) => `${f.name}: ${f.error}`));
    if (out.reviews.length) setReviews(out.reviews);
    else if (!out.failed.length) c.next();
  });

  return (
    <Frame title="Add your apps" sub="The first-party apps are selected. You review what they can do once, together." left={stepText(c)}
      right={<>
        <Button kind="ghost" onClick={c.back}>Back</Button>
        <Button onClick={c.next} disabled={act.busy}>Skip</Button>
        <Button kind="primary" onClick={() => (chosen.length ? install() : c.next())} disabled={act.busy}>{act.busy ? "Installing..." : chosen.length ? `Install ${chosen.length}` : "Continue"}</Button>
      </>}>
      {cat.error && !cat.data ? <ErrorState error={cat.error} onRetry={cat.reload} title="Mini cannot load the catalog" />
        : cat.loading && !cat.data ? <Loading rows={4} />
        : entries.length === 0 ? <Empty icon="grid" title="No built-in apps found" sub="This Mini has no local catalog. You can still install apps from the Library later." />
        : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {entries.map((e, i) => (
              <label style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 2px", borderTop: i ? "1px solid var(--hair)" : "1px solid var(--hair)", opacity: e.installed ? 0.7 : 1 }}>
                <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} name={e.name} category={e.category} size={34} />
                <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontWeight: 600, fontSize: 13 }}>{e.name}</span><span class="muted" style={{ display: "block", fontSize: 12 }}>{e.description}</span></span>
                {e.installed ? <Pill kind="ok" dot>Installed</Pill>
                  : <Checkbox checked={chosen.includes(e.packageId)} onChange={(on) => setSel(on ? [...chosen, e.packageId] : chosen.filter((x) => x !== e.packageId))} label={<span class="muted" style={{ fontSize: 12 }}>Add</span>} />}
              </label>
            ))}
          </div>
        )}
      {notes.map((n) => <ErrorNote error={n} />)}
      <ErrorNote error={act.error} />
      {reviews && <CombinedReview reviews={reviews} onClose={() => setReviews(undefined)} onDone={(failed) => { setReviews(undefined); void refreshApps(); if (failed.length) setNotes(failed); else c.next(); }} />}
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
    <Dialog title="Review permissions" sub={n ? `${n} permissions across ${reviews.length} apps. Nothing is installed until you accept.` : "These apps only use automatic permissions."} width={620} onClose={onClose}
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

// ------------------------------------------------------------------ 2b browser engine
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
          <div role="radiogroup" aria-label="Browser engine" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {cards.map((card) => <EngineChoice key={card.engine.id} card={card} selected={chosen?.engine.id === card.engine.id} onPick={() => setPicked(card.engine.id)} />)}
          </div>
        )}
      <div class="muted" style={{ fontSize: 12 }}>One profile is shared by every engine. Your tabs, history, bookmarks and passwords stay with Mini.</div>
      <ErrorNote error={act.error} />
      {reviews && <CombinedReview reviews={reviews} onClose={() => setReviews(undefined)} onDone={(failed) => { setReviews(undefined); if (failed.length) act.setError(failed.join(" ")); else void act.run(async () => { const e = chosen!.engine; await afterInstall(e.id, e.family === "chromium" ? "Chromium" : e.label); }); }} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ 3 models
function Models(c: Ctx) {
  const prov = useLoad(() => api.providers(), []);
  const [open, setOpen] = useState<ProviderForm | undefined>();
  const [errs, setErrs] = useState<ReturnType<typeof validateProvider>>({});
  const act = useAction();
  const have = new Set((prov.data ?? []).map((p) => p.kind));
  const save = async () => {
    if (!open) return;
    const e = validateProvider(open);
    setErrs(e);
    if (Object.keys(e).length) return;
    const ok = await act.run(() => api.addProvider(providerBody(open)));
    setOpen((o) => (o ? { ...o, apiKey: "" } : o));
    if (ok !== undefined) { setOpen(undefined); c.toast("Connected. The key is in the vault."); void prov.reload(); }
  };
  return (
    <Frame title="Choose who thinks for the agent" sub="You can use several. Routing is in Settings, Models." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button onClick={c.next}>Later</Button><Button kind="primary" onClick={c.next}>Continue</Button></>}>
      {PROVIDER_KINDS.filter((p) => p.value !== "openai_compatible").map((p) => (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 2px", borderTop: "1px solid var(--hair)" }}>
            <Tile icon={p.value === "ollama" ? "cpu" : p.value === "anthropic" ? "key" : "globe"} size={30} radius={9} />
            <span style={{ flex: 1 }}><span style={{ display: "block", fontWeight: 600, fontSize: 13 }}>{p.label}</span><span class="muted" style={{ display: "block", fontSize: 12 }}>{p.value === "ollama" ? "Models on this Mac" : "Paste an API key"}</span></span>
            {have.has(p.value) ? <Pill kind="ok" dot>Connected</Pill>
              : <Button size="sm" onClick={() => { setErrs({}); act.setError(undefined); setOpen({ kind: p.value, baseUrl: p.defaultUrl ?? "", apiKey: "", models: p.sample }); }}>{p.value === "ollama" ? "Add local" : "Add key"}</Button>}
          </div>
          {open?.kind === p.value && (
            <div style={{ padding: "4px 0 12px 42px", display: "flex", flexDirection: "column", gap: 8 }}>
              {p.value === "ollama" && <Field label="Address" value={open.baseUrl} onInput={(v) => setOpen({ ...open, baseUrl: v })} mono error={errs.baseUrl} />}
              {p.keyed && <Field label="API key" type="password" value={open.apiKey} onInput={(v) => setOpen({ ...open, apiKey: v })} mono error={errs.apiKey} autoFocus onEnter={save} />}
              <Field label="Model" value={open.models} onInput={(v) => setOpen({ ...open, models: v })} mono error={errs.models} hint="Change it any time in Settings, Models." />
              <ErrorNote error={act.error} />
              <div style={{ display: "flex", gap: 8 }}><Button kind="primary" size="sm" onClick={save} disabled={act.busy}>{act.busy ? "Connecting..." : "Connect"}</Button><Button size="sm" kind="ghost" onClick={() => setOpen(undefined)}>Cancel</Button></div>
            </div>
          )}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, padding: "10px 12px", borderRadius: 10, background: "var(--fill)", fontSize: 12.5 }}><Icon name="lock" size={14} />Keys go to the vault. The agent never sees them.</div>
      <div><Button kind="ghost" size="sm" onClick={() => c.navigate("settings", { section: "models" })}>More options in Settings, Models</Button></div>
      {prov.error && <ErrorNote error={prov.error} />}
    </Frame>
  );
}

// ------------------------------------------------------------------ 4 agent mode
function AgentMode(c: Ctx & { last?: boolean }) {
  const [mode, setMode] = useState<AgentMode>("ask");
  const act = useAction();
  const done = async () => { const ok = await act.run(() => saveSetting("agent.mode", mode)); if (ok !== undefined) c.next(); };
  useEffect(() => { void api.coreSettings().then((s) => { const v = (s as any)?.["agent.mode"] ?? (s as any)?.agent?.mode; if (v) setMode(asMode(v)); }).catch(() => {}); }, []);
  return (
    <Frame title="The agent asks first" sub="Pick how much room it gets. You can change this any time." left={stepText(c)}
      right={<><Button kind="ghost" onClick={c.back}>Back</Button><Button kind="primary" onClick={done} disabled={act.busy}>{act.busy ? "Saving..." : "Continue"}</Button></>}>
      <div role="radiogroup" aria-label="Agent mode" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {AGENT_MODES.map((m) => <Choice selected={mode === m.value} onClick={() => setMode(m.value)} title={<>{m.title}{m.value === "ask" && <span class="muted" style={{ fontWeight: 400 }}> (recommended)</span>}</>} sub={m.sub} />)}
      </div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
        {[["shield", "It follows your rules, and your organisation's rules win."], ["lock", "It never sees passwords. Mini fills them in."], ["history", "Everything it does is in Activity."]].map(([i, t]) => <li style={{ display: "flex", gap: 8 }}><span class="muted" style={{ display: "flex" }}><Icon name={i!} size={14} /></span>{t}</li>)}
      </ul>
      <ErrorNote error={act.error} />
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
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Pill kind="ok" dot>Connected</Pill><span style={{ fontSize: 13 }}>{acct.user.email} · {acct.portalUrl.replace(/^https?:\/\//, "")}</span></div>
            {[
              { icon: "shield", title: "Agent rules", sub: orgRules.length ? `${orgRules.length} ${orgRules.length === 1 ? "rule" : "rules"}` : "No organisation rules yet" },
              { icon: "grid", title: "Required apps", sub: required.length ? required.map((a) => a.manifest.name).join(", ") : "None installed yet" },
              { icon: "layers", title: "Workspaces", sub: org ? org.workspaces.map((w) => w.name).join(", ") || "None yet" : "" },
            ].map((r) => (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--hair)" }}>
                <span style={{ color: "var(--muted)", display: "flex" }}><Icon name={r.icon} size={14} /></span>
                <div style={{ flex: 1 }}><div style={{ fontSize: 13, fontWeight: 550 }}>{r.title}</div><div class="muted" style={{ fontSize: 12 }}>{r.sub}</div></div>
                <span class="muted" style={{ fontSize: 11.5, display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Set by {org?.name ?? "your organisation"}</span>
              </div>
            ))}
            {required.length === 0 && (
              <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12.5 }}>
                <span class="muted">Required apps are installed when you open the organisation's workspace.</span>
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
      <div style={{ fontSize: 13 }}>For now the portal is a command you run on a server or this Mac:</div>
      <Code copy>{"mini portal --data ~/mini-portal --listen 127.0.0.1:7420"}</Code>
      <div class="muted" style={{ fontSize: 12.5 }}>The first person to register becomes the operator. Add <span class="mono">--public-url https://mini.example.com</span> when it is reachable by others, and <span class="mono">--seed-demo</span> to try it with sample data.</div>
      <div style={{ fontSize: 13 }}>When it is running, connect to it from here. Mini fills in the local address; change it if yours differs.</div>
    </Frame>
  );
}

// ------------------------------------------------------------------ done
function Done(c: Ctx) {
  const apps = appsSignal.value;
  const prov = useLoad(() => api.providers(), []);
  const tree = contextsSignal.value;
  return (
    <Frame title="You are set" sub="Mini is ready. Everything here can be changed in Settings." left={`${FLOWS[c.start].length} of ${FLOWS[c.start].length} done`}
      right={<Button kind="primary" onClick={() => leaveOnboarding()}>Start using Mini</Button>}
      lead={<Tile icon="check" size={44} radius={13} color="var(--ok-ink)" bg="var(--ok-wash)" />}>
      {[
        { icon: "grid", text: apps.length ? `${apps.length} ${apps.length === 1 ? "app" : "apps"} ready: ${apps.slice(0, 5).map((a) => a.manifest.name).join(", ")}${apps.length > 5 ? "..." : ""}` : "No apps yet. Add some from the Library." },
        { icon: "cpu", text: (prov.data ?? []).length ? `Models: ${(prov.data ?? []).map((p) => kindLabel(p.kind)).join(", ")}` : "No model connected yet. Add one in Settings, Models." },
        ...(tree?.accounts.length ? [{ icon: "org", text: `Connected to ${tree.accounts[0]!.portalUrl.replace(/^https?:\/\//, "")}` }] : []),
      ].map((r) => <div style={{ display: "flex", gap: 10, fontSize: 13, alignItems: "flex-start" }}><span class="muted" style={{ display: "flex", paddingTop: 1 }}><Icon name={r.icon} size={14} /></span>{r.text}</div>)}
    </Frame>
  );
}
