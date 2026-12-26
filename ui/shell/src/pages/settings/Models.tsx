// Models (V2): providers (keys go to the host's vault), routing per task type.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, Pill, Select, Table, Toggle } from "@mini/kit";
import { HostError, api, type AcpRegistration, type DetectedAgent, type DetectedView, type ModelProvider } from "../../api/client";
import { contexts, modelsTick, vaultTick } from "../../state";
import { appById } from "../../state/store";
import { visibleInterval } from "../../state/visibleInterval";
import { watchSignIn } from "../../state/signInWatch";
import { foundRows, type FoundRow } from "../../frame/connectModelLogic";
import { labPremended } from "../../state/labSignals";
import { connectError, modelKeyError, planFix, routingError } from "../common/fixPlanners";
import { keepFix, scopeOf } from "../common/fixKeep";
import { hasModel } from "../onboarding/logic";
import { useAction, useLoad, useRowMotion, useWatch } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading, useStagedFix } from "../common/ui";
import type { PageProps } from "../common/shell";
import { PROVIDER_KINDS, ROUTING_TASKS, assistantSteps, assistantSub, detectedActions, detectedChip, detectedSub, kindLabel, modelOptions, modelsText, parseModels, hasSpeech, providerBody, validateProvider, type AssistantStep, type ProviderForm, type ProviderKind } from "./modelsLogic";
import { plainReason } from "./assistantWords";
import { AppMissing } from "./AppMissing";
import { AcpRegistry } from "./AcpRegistry";
import { AgentHarness, EnableRuntimeDialog } from "./AgentHarness";
import { HARNESS_LINES, RUNTIME_PRESETS, ownDetails, protocolOf, technicalError, type RuntimePreset } from "./harnessLogic";
import { Choice, ChoiceGroup, MoreOptions, Room, RowMenu, SectionHead, Setting, SettingGroup, useWanted } from "./SettingsUi";
import { SettingsNone } from "./SettingsNone";
import { GetKey, ProviderKeyDialog } from "./ProviderKeyDialog";
import { ProviderModelsDialog } from "./ProviderModelsDialog";
import { canCheck, checkConnected, checkService, connectedText, pickModels, worksText } from "./serviceCheck";
import { canRestore, clearRoutes, movesOnRemoval, restoreProvider, routesLost, voiceUse } from "./providerUse";
import { VOICE_APP_ID } from "./voiceModel";
import { keyWhen, takesKey } from "./providerKey";
import { QuotaMeters } from "./QuotaMeters";
import { RunCostsGroup } from "./RunCosts";
import { needsQuotaRefresh, quotaExpired, quotaReading, quotaText } from "./quotaMeter";


export function Models(props: PageProps) {
  const providers = useLoad(() => api.providers(), []);
  const registrations = useLoad(api.acpRegistrations, []);
  const routing = useLoad(() => api.routing(), []);
  // The host says providers or routing changed (another window, the Agent, the CLI): read them again.
  useWatch(() => modelsTick.value, () => { void providers.reload(); void routing.reload(); void registrations.reload(); });
  // A provider added settles into the table, and one removed lets the others close up.
  const table = useRef<HTMLDivElement>(null);
  useRowMotion(table, providers.data?.map((p) => p.id), { selector: "tbody tr" });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ModelProvider | undefined>();
  // A preset picked under Agent harness › Set up another opens the Add an assistant dialog with it filled in.
  const [preset, setPreset] = useState<RuntimePreset>();
  const [keying, setKeying] = useState<ModelProvider | undefined>();
  const [editing, setEditing] = useState<ModelProvider | undefined>();
  // When each key was last changed is in the vault's own list, which names no key; a locked vault says nothing.
  const anyKey = !!providers.data?.some((p) => p.apiKeyItem);
  const keys = useLoad(() => (anyKey ? api.vaultItems().catch(() => []) : Promise.resolve([])), [anyKey]);
  useWatch(() => vaultTick.value, () => { void keys.reload(); });
  // What a connected service answered when it was last asked, said under the table.
  const [check, setCheck] = useState<{ id: string; busy?: boolean; ok?: boolean; say?: string }>();
  const ask = async (p: ModelProvider) => {
    setCheck({ id: p.id, busy: true });
    const said = await checkConnected(p);
    setCheck((c) => (c?.id === p.id ? { id: p.id, ...said } : c));
  };
  const said = check && providers.data?.some((p) => p.id === check.id) ? check : undefined;
  const rm = useAction();
  const route = useAction();
  const opts = [
    ...modelOptions(providers.data ?? []),
    ...(registrations.data ?? []).flatMap((row) => row.allowTurns ? (row.status?.models ?? []).map((model) => ({
      value: `${row.id}/${model}`, label: `${model} · ${row.name}`,
    })) : []),
  ];

  // Pre-mended: a route to a model no provider offers (the host keeps routes when a provider is removed) is staged back to
  // the provider default (fixPlanners.ts). Judged only once providers, registrations and routing have all loaded.
  const seen = labPremended.value && providers.data && registrations.data && routing.data
    ? { routing: routing.data, providers: providers.data, registrations: registrations.data } : undefined;
  const inOrg = !!contexts.value?.active?.org;
  const moves = removing ? movesOnRemoval(removing.id, providers.data ?? [], routing.data ?? {}, inOrg) : [];
  // Voice can be told to use one provider for speech. Read when a removal is asked for; not known, nothing is said of it.
  const voice = useLoad(() => (removing && appById.peek().has(VOICE_APP_ID) ? api.settings(VOICE_APP_ID).catch(() => undefined) : Promise.resolve(undefined)), [removing?.id]);
  const spoken = removing ? voiceUse(removing.id, voice.data) : undefined;
  const remove = async (gone: ModelProvider) => {
    const before = providers.data ?? [], routes = routing.data ?? {}, name = kindLabel(gone.kind);
    const lost = routesLost(routes, before, before.filter((p) => p.id !== gone.id));
    const ok = await rm.run(async () => {
      await api.deleteProvider(gone.id);
      // The host leaves the routes to it as they are, and they would fail: they go back to the default.
      await clearRoutes(lost);
    });
    if (ok === undefined) return;
    setRemoving(undefined);
    const again = () => { void providers.reload(); void routing.reload(); };
    again();
    if (!canRestore(gone)) { props.toast(`${name} was removed.`); return; }
    props.toast(`${name} was removed.`, { label: "Undo", run: () => {
      void restoreProvider(gone, before, Object.fromEntries(lost.map((k) => [k, routes[k] ?? ""]))).then(() => props.toast(`${name} is back.`), () => props.toast(`${name} could not be put back. Add it again with Add provider.`, undefined, "error")).then(again);
    } });
  };
  const updateRouting = async (change: (current: Record<string, string>) => Record<string, string>) => {
    const next = change(await api.routing()); await api.saveRouting(next); routing.set(next);
  };
  // A fix that ran keeps its Undo on this device until its horizon, past leaving this page (fixKeep.ts), in this context only.
  const scope = labPremended.value ? scopeOf(contexts.value?.active) : undefined;
  const routeErr = seen && routingError(seen);
  // A fix with several routes is tried on a copy of the routing as the host has it now (`read`) before Fix it turns on.
  const routeFix = useStagedFix(seen && routeErr ? planFix(routeErr, { ...seen, inOrg, update: updateRouting, read: () => api.routing() }) : undefined, routeErr?.message,
    keepFix("models.routing", scope, { update: updateRouting }));
  // A task routed to a provider with no API key (the host refuses to call it) is staged onto another provider that is set up.
  const keyErr = seen && modelKeyError(seen);
  const keyFix = useStagedFix(seen && keyErr ? planFix(keyErr, { ...seen, inOrg, update: updateRouting, read: () => api.routing() }) : undefined, keyErr?.message,
    keepFix("models.key", scope, { update: updateRouting }));
  // No model connected (STA-16): with nothing that lets the agent think, a local runtime that answers with models is staged
  // to connect (the host's 1-click connect). Looked for only when no provider is set up, outside an organisation.
  const lookLocal = labPremended.value && !inOrg && providers.data?.length === 0;
  const detected = useLoad(() => (lookLocal ? api.detected() : Promise.resolve(undefined)), [lookLocal]);
  const local = useLoad(() => (lookLocal ? api.discoverProviders() : Promise.resolve(undefined)), [lookLocal]);
  useWatch(() => modelsTick.value, () => { if (lookLocal) { void detected.reload(); void local.reload(); } });
  const unconnected = lookLocal && providers.data && detected.data && local.data
    ? { hasModel: hasModel(providers.data, detected.data), runtimes: local.data.runtimes } : undefined;
  const connectErr = unconnected && connectError(unconnected);
  const providerKeep = { list: () => api.providers(), remove: async (id: string) => { await api.deleteProvider(id); void providers.reload(); void routing.reload(); } };
  const connectFix = useStagedFix(unconnected && connectErr ? planFix(connectErr, {
    ...unconnected, inOrg,
    connect: async (kind) => { const p = await api.autoConnectProvider({ kind }); void providers.reload(); return p; },
    ...providerKeep,
  }) : undefined, connectErr?.message, keepFix("models.connect", scope, providerKeep));

  // Simple first: which model does what is a choice only once there are two to choose from, a choice was made, or one broke.
  // A search or a link that asks for it still shows it.
  const routingAsked = useWanted("routing", "routing-");
  const showRouting = routingAsked || opts.length > 1 || !!routeErr || !!keyErr || !!routing.error || Object.values(routing.data ?? {}).some(Boolean);

  const setRoute = async (key: string, model: string) => {
    const next = { ...(routing.data ?? {}) };
    if (model) next[key] = model; else delete next[key];
    const ok = await route.run(() => api.saveRouting(next));
    if (ok !== undefined) routing.set(next);
  };

  return (
    <>
      <SectionHead title="Models" sub="The AI services Mini can use." />
      <SettingGroup id="providers" title="AI services" sub="Keys are stored in the vault. The agent never sees them.">
        <Setting id="add-provider" title="Connect an AI service" sub="Mini needs one to answer and work for you."
          help="You can connect several and choose which does what. When you join an organisation, the ones it sets appear here too, locked."
          control={<Button icon="plus" onClick={() => setAdding(true)}>Connect</Button>} />
        <div ref={table} class="set-list">
          {labPremended.value && connectFix && <ErrorState title="No model is connected" error={connectFix.message} safe="Apps that do not need a model keep working." fix={connectFix} />}
          {providers.error && !providers.data ? <ErrorState error={providers.error} cause={providers.cause} onRetry={providers.reload} title="Mini cannot load your AI services" safe="Your AI services and keys were not changed." />
            : providers.loading && !providers.data ? <Loading rows={3} />
            : (
              <Table<ModelProvider> rows={providers.data ?? []}
                empty={<SettingsNone icon="cpu" title="No AI service connected" sub="Connect one to start." />}
                columns={[
                  { key: "p", title: "Service", render: (p) => <span class="set-row-acts"><b style={{ fontWeight: "var(--fw-semibold)" }}>{kindLabel(p.kind)}</b>{p.default && (providers.data?.length ?? 0) > 1 && <Pill>Default</Pill>}</span> },
                  { key: "s", title: "Sign-in", render: (p) => p.kind === "ollama" ? <span>Local <span class="muted">{p.baseUrl?.replace(/^https?:\/\//, "")}</span></span>
                    : p.apiKeyItem ? <span>API key <Pill kind="ok" dot>Connected</Pill>{keyWhen(p, keys.data) && <span class="muted" data-key-when="" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{keyWhen(p, keys.data)}</span>}</span>
                    : <span>{p.baseUrl?.replace(/^https?:\/\//, "") ?? "No key"} {p.kind === "openai_compatible" ? <Pill>No key</Pill> : <Pill kind="warn">Key missing</Pill>}</span> },
                  { key: "m", title: "Models", render: (p) => <span title={p.models.join(", ")}>{modelsText(p.models)}</span> },
                  { key: "x", title: "", align: "right", width: 150, render: (p) => <span class="set-row-acts">
                    {takesKey(p) && <Button size="sm" label={`${p.apiKeyItem ? "Change key" : "Add key"} for ${kindLabel(p.kind)}`} onClick={() => setKeying(p)}>{p.apiKeyItem ? "Change key" : "Add key"}</Button>}
                    {canCheck(p) && !takesKey(p) && <Button size="sm" label={`Check ${kindLabel(p.kind)}`} disabled={said?.busy} onClick={() => void ask(p)}>{said?.busy && said.id === p.id ? "Checking…" : "Check"}</Button>}
                    <RowMenu label={`More for ${kindLabel(p.kind)}`} items={[...(canCheck(p) && takesKey(p) ? [{ text: "Check", icon: "refresh", run: () => void ask(p) }] : []), { text: "Edit models", icon: "edit", run: () => setEditing(p) }, { text: "Remove", icon: "trash", danger: true, run: () => { rm.setError(undefined); setRemoving(p); } }]} />
                  </span> },
                ]} />
            )}
          <div role="status">{said && <p class="pm-said" data-ok={said.ok ? "" : undefined}>
            {!said.busy && <Icon name={said.ok ? "check" : "warn"} size={14} />}{said.busy ? "Checking…" : said.say}
          </p>}</div>
        </div>
      </SettingGroup>

      {showRouting && <SettingGroup id="routing" title="Which model does what" sub="The model Mini uses for each kind of task. A chat can pick another.">
        {labPremended.value && routeFix ? <ErrorState title="Some tasks use a model that is gone" error={routeFix.message} fix={routeFix} />
          : routeErr ? <ErrorState title="Some tasks use a model that is gone" error={routeErr.message} todo="Pick a model for each task below." /> : null}
        {labPremended.value && keyFix ? <ErrorState title="A task uses an AI service with no key" error={keyFix.message} fix={keyFix} />
          : keyErr ? <ErrorState title="A task uses an AI service with no key" error={keyErr.message} todo="Pick a model from one that has a key below, or press Add key beside it above." /> : null}
        {routing.loading && !routing.data ? <Loading rows={3} /> : ROUTING_TASKS.map((t) => (
          <Setting id={`routing-${t.key}`} title={t.title} sub={t.sub}
            control={<Select ariaLabel={t.title} width={280} value={routing.data?.[t.key] ?? ""} disabled={!opts.length} onChange={(v) => void setRoute(t.key, v)}
              options={[{ value: "", label: opts.length ? "Default model" : "Connect an AI service first" }, ...opts]} />} />
        ))}
        <ErrorNote error={route.error ?? routing.error} />
      </SettingGroup>}

      <RunCostsGroup providers={providers.data} />

      {/* Simple first: which assistant runs the chats and the assistants on this computer are for people who use more than
          Mini's own. Open by itself once an assistant is registered or one is being set up. */}
      <MoreOptions groups name="models-more" summary="More options · which assistant runs your chats" open={!!registrations.data?.length || !!preset}>
        <AgentHarness providers={providers.data} registrations={registrations.data} toast={props.toast}
          onChanged={() => void registrations.reload()} onSetUp={setPreset} navigate={props.navigate} />

        <DetectedAgents openApp={props.openApp} navigate={props.navigate} toast={props.toast} onChanged={() => void registrations.reload()} />

        <AcpRegistrations registrations={registrations} openApp={props.openApp} navigate={props.navigate} toast={props.toast} preset={preset} onPresetOpened={() => setPreset(undefined)} />
      </MoreOptions>

      {adding && <ProviderDialog have={providers.data} onClose={() => setAdding(false)} onSaved={(said) => { setAdding(false); props.toast(said); void providers.reload(); }} />}
      {keying && <ProviderKeyDialog provider={keying} onClose={() => setKeying(undefined)} onSaved={() => {
        props.toast(keying.apiKeyItem ? `The ${kindLabel(keying.kind)} key was changed.` : `${kindLabel(keying.kind)} has a key now.`);
        setKeying(undefined);
        void providers.reload(); void keys.reload();
      }} />}
      {editing && <ProviderModelsDialog provider={editing} providers={providers.data ?? []} routing={routing.data ?? {}} onClose={() => setEditing(undefined)} onSaved={() => {
        props.toast(`The models from ${kindLabel(editing.kind)} are saved.`);
        setEditing(undefined);
        void providers.reload(); void routing.reload();
      }} />}
      {removing && (
        <ConfirmDialog title={`Remove ${kindLabel(removing.kind)}?`} sub={moves.length || spoken ? undefined : "No kind of task uses it now."} confirm="Remove" danger
          busy={rm.busy} error={rm.error} onClose={() => setRemoving(undefined)}
          onConfirm={() => void remove(removing)}>
          {moves.length > 0 && <div style={{ fontSize: "var(--fs-body)" }}>
            <p style={{ margin: "0 0 var(--sp-1)" }}>{moves.some((m) => m.to) || inOrg ? "It answers these now. Afterwards they use:" : "It answers these now. No other AI service is set up, so they stop working until you connect one:"}</p>
            <ul class="pm-moves" aria-label="What uses it">{moves.map((m) => <li key={m.key}><span>{m.title}</span>{(m.to || inOrg) && <span class="muted">{m.to ?? "Your organisation's default"}</span>}</li>)}</ul>
          </div>}
          {spoken && <p style={{ margin: 0, fontSize: "var(--fs-body)" }}>Voice uses it to {spoken}. Afterwards Voice picks another way by itself, if there is one.</p>}
          {removing.apiKeyItem && <div style={{ fontSize: "var(--fs-body)" }}>Its key is deleted from the vault too.</div>}
        </ConfirmDialog>
      )}
    </>
  );
}

const NONE: readonly ModelProvider[] = [];

/** Connecting a service asks for what it needs and no more: a key, or an address. The service is asked before it is kept (serviceCheck.ts),
 *  and its own list fills in the models. Naming them, and the models for speech, wait under More details. */
export function ProviderDialog({ onClose, onSaved, initialKind = "anthropic", have = NONE }: { onClose: () => void; onSaved: (said: string) => void; initialKind?: ProviderKind; /** What is connected already. */ have?: readonly ModelProvider[] }) {
  const meta = (k: ProviderKind) => PROVIDER_KINDS.find((p) => p.value === k)!;
  const init = (k: ProviderKind): ProviderForm => ({ kind: k, baseUrl: meta(k).defaultUrl ?? "", apiKey: "", models: "" });
  const [f, setF] = useState<ProviderForm>(init(initialKind));
  const [errs, setErrs] = useState<ReturnType<typeof validateProvider>>({});
  // What could not be checked: only that may be connected anyway. Any change to the form is checked again.
  const [unsure, setUnsure] = useState<string>();
  const [checking, setChecking] = useState(false);
  const act = useAction();
  const catalog = useAction();
  const form = useRef<HTMLDivElement>(null);
  // Apps on this computer that answer with models of their own need no key and no address: one press connects them.
  const local = useLoad(() => api.discoverProviders(), []);
  const [joining, setJoining] = useState<string>();
  const found = foundRows(undefined, local.data, [...have]).filter((r) => r.step === "connect");
  const m = meta(f.kind), busy = act.busy || checking;
  const join = async (r: FoundRow) => {
    if (busy || !r.runtime) return;
    const kind = r.runtime;
    setJoining(r.key);
    const p = await act.run(() => api.autoConnectProvider({ kind }).catch((e) => {
      throw e instanceof HostError && /not reachable/i.test(e.message) ? new HostError(e.status, { code: "upstream_error", message: `${r.name} stopped answering. Open it, then try again.` }) : e;
    }));
    setJoining(undefined);
    if (p) onSaved(worksText(r.name, p.models.length));
  };
  const set = (patch: Partial<ProviderForm>) => { setF((x) => ({ ...x, ...patch })); setErrs({}); setUnsure(undefined); };
  const fetchModels = async () => {
    const { kind, baseUrl, apiKey } = providerBody(f);
    const models = await catalog.run(() => api.fetchProviderCatalog({ kind, baseUrl, apiKey }));
    if (models) setF((current) => current === f ? { ...current, models: models.join(", ") } : current);
  };
  /** Show what is wrong, with the keyboard on the first field that has it. */
  const stop = (e: typeof errs) => { setErrs(e); requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); };
  const save = async (anyway = false) => {
    if (busy) return;
    // A blank Models is filled from the service's list, so it is no mistake before the service was asked.
    const early = validateProvider(f);
    if (!f.models.trim()) delete early.models;
    if (Object.keys(early).length) { stop(early); return; }
    setErrs({}); setUnsure(undefined);
    let listed: string[] = [];
    if (!anyway) {
      setChecking(true);
      const said = await checkService(f);
      setChecking(false);
      if (said.kind !== "ok") {
        if (said.kind === "unsure") setUnsure(said.why);
        if (said.field) stop({ [said.field]: said.why }); else act.setError(said.kind === "refused" ? said.why : undefined);
        return;
      }
      listed = said.models;
    }
    const full = { ...f, models: pickModels(f, listed).join(", ") };
    const late = validateProvider(full);
    if (Object.keys(late).length) { stop(late); return; }
    const ok = await act.run(() => api.addProvider(providerBody(full)));
    if (ok === undefined) return;
    setF((x) => ({ ...x, apiKey: "" })); // never keep the key in memory longer than needed
    onSaved(connectedText(f.kind, parseModels(full.models), !anyway));
  };
  return (
    <Dialog title="Connect an AI service" sub="Mini checks that it works before it connects." width={520} onClose={() => { if (!busy) onClose(); }} typed={!!f.apiKey.trim()}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button>
        {unsure && <Button onClick={() => void save(true)} disabled={busy}>Connect anyway</Button>}
        <Button kind="primary" onClick={() => void save()} disabled={busy}>{checking ? "Checking…" : act.busy && !joining ? "Connecting…" : unsure ? "Check again" : "Connect"}</Button></>}>
      <div ref={form} style={{ display: "contents" }}>
        {found.length > 0 && <section class="pm-found" aria-labelledby="pm-found">
          <h3 id="pm-found" class="lbl">On this computer</h3>
          <ul class="pm-list">{found.map((r) => <li key={r.key} class="pm-row" data-found={r.key}>
            <span class="pm-n"><b>{r.name}</b><span class="muted">{r.sub}</span></span>
            <Button size="sm" label={`Connect ${r.name}`} disabled={busy} onClick={() => void join(r)}>{joining === r.key ? "Connecting…" : "Connect"}</Button>
          </li>)}</ul>
        </section>}
        <ChoiceGroup label="AI service" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-2)" }}>
          {PROVIDER_KINDS.map((p) => <Choice key={p.value} selected={f.kind === p.value} title={p.label} sub={p.sub} onClick={() => { if (f.kind !== p.value) { set(init(p.value)); act.setError(undefined); } }} />)}
        </ChoiceGroup>
        <Room shows={f.kind}>
        {(f.kind === "ollama" || f.kind === "openai_compatible") && <Field key={`${f.kind}-address`} label="Address" value={f.baseUrl} onInput={(v) => set({ baseUrl: v })} onEnter={() => void save()} mono placeholder="http://localhost:11434" error={errs.baseUrl} />}
        {m.keyed && <div key={f.kind}><Field label={f.kind === "openai_compatible" ? "API key (if the server needs one)" : "API key"} type="password" value={f.apiKey} onInput={(v) => set({ apiKey: v })} onEnter={() => void save()} mono placeholder="Paste your key" error={errs.apiKey}
          hint={<span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Stored in the vault. The agent never sees it.</span>} />
          <GetKey kind={f.kind} onOpened={onClose} disabled={busy} /></div>}
        </Room>
        <MoreOptions name="provider-more" summary={hasSpeech(f.kind) ? "More details · models, speech" : "More details · models"} open={!!(errs.models || errs.transcribe || errs.speak || errs.voice)}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", paddingBottom: "var(--sp-2)" }}>
            <Field label="Models" value={f.models} onInput={(v) => set({ models: v })} mono placeholder={m.sample} error={errs.models} hint="Leave this empty to use what the service offers. Or name models, separated by commas, the default first." />
            <div><Button size="sm" disabled={catalog.busy || busy} onClick={fetchModels}>{catalog.busy ? "Fetching models…" : "Fetch models"}</Button></div>
            {hasSpeech(f.kind) && <>
              <Field label="Speech-to-text model (optional)" value={f.transcribe ?? ""} onInput={(v) => set({ transcribe: v })} mono placeholder={f.kind === "openai" ? "whisper-1" : "ggml-base.en"} error={errs.transcribe}
                hint="Voice sends recordings to this model. Use the name your server expects." />
              <Field label="Text-to-speech model (optional)" value={f.speak ?? ""} onInput={(v) => set({ speak: v })} mono placeholder={f.kind === "openai" ? "tts-1" : "kokoro"} error={errs.speak}
                hint="Voice can read replies aloud with this model." />
              <Field label="Voice (optional)" value={f.voice ?? ""} onInput={(v) => set({ voice: v })} mono placeholder={f.kind === "openai" ? "alloy" : "af_heart"} error={errs.voice} />
            </>}
          </div>
        </MoreOptions>
        <ErrorNote error={act.error ?? catalog.error ?? (Object.keys(errs).length ? undefined : unsure)} />
        <span class="sr-only" role="status">{checking ? `Checking ${kindLabel(f.kind)}.` : ""}</span>
      </div>
    </Dialog>
  );
}

/** Removing an assistant asks first and says what goes: Mini's own record of it, never the program or its sign-in. */
function RemoveAssistantDialog({ name, busy, error, onClose, onConfirm }: { name: string; busy: boolean; error?: string; onClose: () => void; onConfirm: () => void }) {
  return (
    <ConfirmDialog title={`Remove ${name}?`} sub="Mini forgets its models and usage. A chat it is running now stops." confirm="Remove" danger busy={busy} error={error} onClose={onClose} onConfirm={onConfirm}>
      <div style={{ fontSize: "var(--fs-body)" }}>The assistant itself and its sign-in stay on this computer. You can add it again later.</div>
    </ConfirmDialog>
  );
}

const TERMINAL_APP = "dev.mini.terminal";
/** Opens an assistant's own sign-in, which runs in Terminal. Without Terminal nothing failed: "terminal" says what to get first. */
async function openSignIn(id: string) {
  try { return await api.signInAcp(id); } catch (e) { if (e instanceof HostError && e.code === "unsupported_role" && !appById.peek().has(TERMINAL_APP)) return "terminal"; throw e; }
}
/** What a press on Sign in says where Terminal is not installed. */
function NeedsTerminal({ navigate }: Partial<Pick<PageProps, "navigate">>) {
  return <div role="status"><AppMissing id="sign-in-terminal" appId={TERMINAL_APP} name="Terminal" to="sign in to an assistant" navigate={navigate} /></div>;
}

/** Coding agents found on this computer (signed-in ones are on by default) and providers read live from env keys. */
export function DetectedAgents({ openApp, navigate, toast, onChanged }: Pick<PageProps, "openApp" | "toast"> & Partial<Pick<PageProps, "navigate">> & { onChanged?: () => void }) {
  const detected = useLoad(api.detected, []);
  useWatch(() => modelsTick.value, () => { void detected.reload(); });
  const action = useAction();
  const [removing, setRemoving] = useState<{ id: string; name: string }>();
  const [noTerminal, setNoTerminal] = useState(false);
  const apply = (view: DetectedView | undefined) => { if (view) { detected.set(view); onChanged?.(); } };
  const after = async (ok: unknown) => { if (ok !== undefined) { await detected.reload(); onChanged?.(); } };
  const signIn = async (a: DetectedAgent) => {
    // Not signed in means not registered yet: register it the ordinary way, then use the existing sign-in.
    const id = a.registration?.id ?? (await action.run(() => api.registerAcp({ name: a.name, command: a.command, args: a.args, profile: a.profile })))?.id;
    if (!id) return;
    const result = await action.run(() => openSignIn(id));
    // As one that was signed in when it was found: the agent may use it as soon as it answers, and the person can turn it off.
    if (!a.registration && result && result !== "terminal") await api.setAcpTurns(id, true).catch(() => undefined);
    setNoTerminal(result === "terminal");
    if (!result) return;
    if (result === "terminal") { await after(true); return; }
    openApp(TERMINAL_APP, undefined, { sessionId: result.sessionId });
    toast(result.instruction ?? `Sign in to ${a.name} in the Terminal. Mini connects it when you are done.`);
    watchSignIn({ id, sessionId: result.sessionId, name: a.name, used: a.registration?.allowTurns ?? true });
    await after(true);
  };
  const view = detected.data;

  return <SettingGroup id="detected" title="Found on this computer" sub="Coding assistants you are signed in to, and API keys set up outside Mini. Nothing is copied into the vault.">
    <Setting id="detected-rescan" title="Look again" sub={view?.locked ? "Mini is locked. Unlock it to use what was found." : "Finds assistants you installed or signed in to since."}
      control={<Button icon="refresh" disabled={action.busy || view?.locked} onClick={async () => apply(await action.run(api.rescanDetected))}>Rescan</Button>} />
    {detected.error && !view ? <ErrorState error={detected.error} cause={detected.cause} onRetry={detected.reload} title="Mini cannot look for assistants" safe="Nothing was connected or changed." />
      : detected.loading && !view ? <Loading rows={2} />
      : !view?.agents.length && !view?.envProviders.length ? <p class="muted" style={{ margin: "var(--sp-1) 0 var(--sp-3)" }}>No coding assistants or API keys found.</p>
      : <>
        {view.agents.map((a) => {
          const chip = detectedChip(a);
          const can = detectedActions(a);
          const reg = a.registration;
          return <Setting key={a.id} id={`detected-${a.id}`} title={a.name} sub={detectedSub(a)}
            control={<>
              <Pill kind={chip.kind} dot>{chip.label}</Pill>
              {can.signIn && <Button size="sm" disabled={action.busy} onClick={() => void signIn(a)}>Sign in</Button>}
              {can.restore && <Button size="sm" disabled={action.busy} onClick={async () => apply(await action.run(() => api.restoreDetected(a.id)))}>Restore</Button>}
              {can.toggle && reg && <Toggle label={`Use ${a.name} in Agent`} on={reg.allowTurns} disabled={action.busy}
                onChange={async (on) => after(await action.run(() => api.setAcpTurns(reg.id, on)))} />}
              {can.remove && reg && <RowMenu label={`More for ${a.name}`} disabled={action.busy} items={[
                { text: "Remove", icon: "trash", danger: true, run: () => { action.setError(undefined); setRemoving({ id: reg.id, name: a.name }); } },
              ]} />}
            </>} />;
        })}
        {view.envProviders.filter((p) => !p.coveredByOwn).map((p) => (
          <Setting key={p.id} id={`env-${p.id}`} title={p.name}
            sub={p.reason ?? (p.models.length ? `${p.models.length} model${p.models.length === 1 ? "" : "s"} · from $${p.envVar}` : `From $${p.envVar}`)}
            control={<Pill kind={p.reason ? "danger" : "ok"} dot>{p.reason ? "Unreachable" : "Key found"}</Pill>} />
        ))}
      </>}
    {noTerminal && <NeedsTerminal navigate={navigate} />}
    <ErrorNote error={removing ? undefined : plainReason(action.error)} />
    {removing && <RemoveAssistantDialog name={removing.name} busy={action.busy} error={plainReason(action.error)} onClose={() => setRemoving(undefined)} onConfirm={async () => {
      const ok = await action.run(() => api.removeAcp(removing.id));
      if (ok === undefined) return;
      setRemoving(undefined);
      toast(`${removing.name} removed. Restore brings it back.`);
      await after(ok);
    }} />}
  </SettingGroup>;
}

/** How often an open Models page looks for a quota reading that has gone out of date. */
const QUOTA_LOOK_MS = 60_000;

export function AcpRegistrations({ registrations, openApp, navigate, toast, preset, onPresetOpened }: Pick<PageProps, "openApp" | "toast"> & Partial<Pick<PageProps, "navigate">> & {
  registrations: ReturnType<typeof useLoad<AcpRegistration[]>>;
  /** A preset to open the Register dialog with (Agent harness › Set up another). */
  preset?: RuntimePreset;
  onPresetOpened?: () => void;
}) {
  const action = useAction();
  const list = useRef<HTMLDivElement>(null);
  useRowMotion(list, registrations.data?.map((row) => row.id));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  // The preset picked, kept while its command is edited, so the field being typed in never moves.
  const [picked, setPicked] = useState<RuntimePreset>();
  const [args, setArgs] = useState<string[]>([]);
  const [profileKey, setProfileKey] = useState<string>();
  const [profilePath, setProfilePath] = useState("");
  const [checking, setChecking] = useState<string>();
  const [enabling, setEnabling] = useState<AcpRegistration>();
  const [removing, setRemoving] = useState<AcpRegistration>();
  // The assistant whose sign-in was opened from here: what it needs next is to be read again.
  const [signingIn, setSigningIn] = useState<string>();
  const [noTerminal, setNoTerminal] = useState(false);
  const [showRegistry, setShowRegistry] = useState(false);
  // Quota goes out of date while this page is open, so one stale reading at a time is read again unasked. Each read
  // starts the provider's CLI: it only happens while the page can be seen, and `needsQuotaRefresh` spaces the attempts.
  // It is a quiet check outside `action`: a background attempt disables no button and shows no error, and when it
  // fails the host records nothing, so it can never mark a working provider unreachable.
  const [auto, setAuto] = useState<string>();
  const attempts = useRef<Record<string, number>>({});
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const refreshStaleQuota = useRef(() => {});
  refreshStaleQuota.current = () => {
    if (document.visibilityState !== "visible" || action.busy || inFlight.current) return;
    const now = Date.now();
    const row = registrations.data?.find((row) => needsQuotaRefresh(row, now, attempts.current[row.id]));
    if (!row) return;
    inFlight.current = true;
    attempts.current[row.id] = now;
    setAuto(row.id);
    void api.checkAcp(row.id, { quiet: true }).then(() => true, () => false).then((read) => {
      inFlight.current = false;
      if (!mounted.current) return;
      setAuto(undefined);
      // The reload brings the next stale row round; after a failure it waits for the next look.
      if (read) void registrations.reload();
    });
  };
  // A fresh list may arrive while an attempt is still out (`models.changed` reloads this page): `inFlight` holds it back.
  useEffect(() => { refreshStaleQuota.current(); }, [registrations.data]);
  useEffect(() => {
    mounted.current = true;
    const stop = visibleInterval(() => refreshStaleQuota.current(), QUOTA_LOOK_MS);
    return () => { mounted.current = false; stop(); };
  }, []);
  const applyPreset = (p: RuntimePreset) => {
    setPicked(p);
    // Its own name is a good start; one the person typed stays.
    if (!name.trim() || name === picked?.label) setName(p.label);
    setCommand(p.command);
    setArgs([...p.args]);
    setProfileKey(p.profile);
    setProfilePath("");
  };
  useEffect(() => {
    if (!preset) return;
    action.setError(undefined);
    applyPreset(preset);
    setAdding(true);
    onPresetOpened?.();
  }, [preset]);
  const setTurns = async (row: AcpRegistration, allow: boolean) => {
    if (await action.run(() => api.setAcpTurns(row.id, allow))) {
      setEnabling(undefined);
      await registrations.reload();
    }
  };
  const steps: Record<AssistantStep, { text: string; icon: string; run: (row: AcpRegistration) => Promise<void> | void }> = {
    refresh: { text: "Refresh", icon: "refresh", run: async (row) => {
      setChecking(row.id);
      if (await action.run(() => api.checkAcp(row.id))) { setSigningIn(undefined); await registrations.reload(); }
      setChecking(undefined);
    } },
    signIn: { text: "Sign in", icon: "key", run: async (row) => {
      const result = await action.run(() => openSignIn(row.id));
      setNoTerminal(result === "terminal");
      if (!result || result === "terminal") return;
      setSigningIn(row.id);
      openApp(TERMINAL_APP, undefined, { sessionId: result.sessionId });
      toast(result.instruction ?? `Sign in to ${row.name} in the Terminal. Mini sees when you are done.`);
      watchSignIn({ id: row.id, sessionId: result.sessionId, name: row.name, used: row.allowTurns });
    } },
    enable: { text: "Turn on in Agent", icon: "check", run: (row) => { action.setError(undefined); setEnabling(row); } },
    disable: { text: "Turn off in Agent", icon: "pause", run: (row) => setTurns(row, false) },
  };
  const add = async () => {
    const row = await action.run(() => api.registerAcp({ name: name.trim(), command: command.trim(), args, profile: profileKey && profilePath.trim() ? [profileKey, profilePath.trim()] : undefined }));
    if (!row) return;
    setAdding(false);
    setPicked(undefined);
    setName("");
    setCommand("");
    setArgs([]);
    setProfileKey(undefined);
    setProfilePath("");
    await registrations.reload();
  };

  const technical = <>
    <Field label="Command" value={command} onInput={setCommand} placeholder="hermes" mono />
    {args.map((arg, i) => <Field key={i} label={`Argument ${i + 1}`} value={arg} mono
      onInput={(value) => setArgs((current) => current.map((item, index) => index === i ? value : item))} />)}
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
      <Button size="sm" disabled={args.length >= 32} onClick={() => setArgs((current) => [...current, ""])}>Add argument</Button>
      {args.length > 0 && <Button size="sm" kind="ghost" onClick={() => setArgs((current) => current.slice(0, -1))}>Remove last argument</Button>}
    </div>
    {profileKey && <Field label="Account folder" value={profilePath} onInput={setProfilePath} mono
      hint="Optional. The full path of the folder that keeps its sign-in. Give each account its own." />}
  </>;

  return <SettingGroup boxRef={list} id="acp" title="Other assistants" sub="Assistants installed on this computer that Mini can start and use.">
    <Setting id="add-acp" title="Add an assistant" sub="Add one that is installed on this computer, or find more in the public list." control={<div class="set-acts">
      <Button icon="plus" label="Add an assistant" disabled={action.busy} onClick={() => {
        action.setError(undefined);
        setAdding(true);
      }}>Add</Button>
      <Button onClick={() => setShowRegistry((visible) => !visible)}>{showRegistry ? "Hide the list" : "Find more assistants"}</Button>
    </div>} />
    {showRegistry && <AcpRegistry list={api.acpRegistry} added={registrations.data?.map((r) => r.name)} register={async (id) => {
      const result = await api.registerAcpRegistry(id);
      await registrations.reload();
      return result;
    }} />}
    {registrations.loading && !registrations.data && <Loading rows={1} />}
    {registrations.data?.map((row) => {
      const [first, ...rest] = assistantSteps(row, signingIn === row.id);
      return <div key={row.id} data-flip-key={row.id}>
      <Setting id={row.id} title={row.name} sub={checking === row.id ? "Refreshing…" : assistantSub(row)}
        control={<>
          {first && <Button size="sm" disabled={action.busy} onClick={() => void steps[first].run(row)}>{steps[first].text}</Button>}
          <RowMenu label={`More for ${row.name}`} disabled={action.busy} items={[
            ...rest.map((s) => ({ text: steps[s].text, icon: steps[s].icon, run: () => void steps[s].run(row) })),
            { text: "Remove", icon: "trash", danger: true, run: () => { action.setError(undefined); setRemoving(row); } },
          ]} />
        </>} />
      <QuotaMeters row={row} refreshing={checking === row.id || auto === row.id} />
      {row.status && <details class="mdl-use" style={{ margin: "0 0 var(--sp-3)" }}>
        <summary>Models and usage</summary>
        {row.status.authMethodsOffered && !row.canSignIn && <p>To sign in, open the assistant itself on this computer.</p>}
        {!!row.status.models.length && <p>{row.status.models.join(", ")}</p>}
        {!quotaReading(row, Date.now()) && <p>{quotaExpired(row, Date.now())
          ? "The last reading of your plan's use is more than a day old. Press Refresh to read it again."
          : "This assistant does not say how much of your plan is used."}</p>}
        {!!row.history.length && <>
          <strong>Recent usage</strong>
          <ul>{row.history.slice().reverse().map((sample, index) => <li key={index}>
            {new Date(sample.at).toLocaleString()} · {sample.kind === "turn"
              ? `${sample.model} · ${sample.tokens.inputTokens.toLocaleString()} input / ${sample.tokens.outputTokens.toLocaleString()} output tokens${sample.tokens.cachedInputTokens === undefined ? "" : ` · ${sample.tokens.cachedInputTokens.toLocaleString()} cached input`}`
              : sample.windows.map((window) => quotaText(window, sample.at)).join(" · ")}
          </li>)}</ul>
        </>}
      </details>}
      </div>;
    })}
    {noTerminal && <NeedsTerminal navigate={navigate} />}
    <ErrorNote error={registrations.error ?? (!adding && !enabling && !removing ? plainReason(action.error) : undefined)} />
    {removing && <RemoveAssistantDialog name={removing.name} busy={action.busy} error={plainReason(action.error)} onClose={() => setRemoving(undefined)} onConfirm={async () => {
      if (await action.run(() => api.removeAcp(removing.id)) === undefined) return;
      setRemoving(undefined);
      toast(`${removing.name} removed.`);
      await registrations.reload();
    }} />}
    {enabling && <EnableRuntimeDialog name={enabling.name} busy={action.busy} error={plainReason(action.error)} confirm="Turn on"
      onCancel={() => setEnabling(undefined)} onConfirm={() => void setTurns(enabling, true)} />}
    {adding && <Dialog title="Add an assistant" width={520} onClose={() => setAdding(false)} typed={[name, command, args, profilePath]} footer={<>
      <Button onClick={() => setAdding(false)} disabled={action.busy}>Cancel</Button>
      <Button kind="primary" onClick={add} disabled={action.busy || !name.trim() || !command.trim()}>{action.busy ? "Adding…" : "Add"}</Button>
    </>}>
      <Select label="Assistant" value={picked?.label ?? ""} options={[{ value: "", label: "Another one, by its command" },
        ...RUNTIME_PRESETS.map((preset) => ({ value: preset.label, label: preset.label }))]} onChange={(value) => {
        const chosen = RUNTIME_PRESETS.find((item) => item.label === value);
        if (chosen) applyPreset(chosen);
        else setPicked(undefined);
      }} />
      {command.trim() && <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{HARNESS_LINES[protocolOf(command.trim(), args)]}</p>}
      <Field label="Name" value={name} onInput={setName} placeholder="Hermes personal" />
      {/* A preset fills these in, so they wait under "More details" unless the person changed one or one is wrong. */}
      {picked ? <MoreOptions key={picked.label} name="assistant-details" summary="More details · how Mini starts it"
        open={ownDetails(picked, { command, args, profilePath }) || technicalError(action.error)}><div class="set-disc-form">{technical}</div></MoreOptions> : technical}
      <ErrorNote error={plainReason(action.error)} />
    </Dialog>}
  </SettingGroup>;
}
