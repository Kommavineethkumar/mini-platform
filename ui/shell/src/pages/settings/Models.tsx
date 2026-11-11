// Models (V2): providers (keys go to the host's vault), routing per task type.
import { useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, Locked, Pill, Section, Select, Table } from "@mini/kit";
import { api, type ModelProvider } from "../../api/client";
import { modelsTick } from "../../state";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { PROVIDER_KINDS, ROUTING_TASKS, kindLabel, modelOptions, providerBody, validateProvider, type ProviderForm, type ProviderKind } from "./modelsLogic";
import { Choice, SectionHead } from "./SettingsUi";

export function Models(props: PageProps) {
  const providers = useLoad(() => api.providers(), []);
  const routing = useLoad(() => api.routing(), []);
  // The host says providers or routing changed (another window, the Agent, the CLI): read them again.
  useWatch(() => modelsTick.value, () => { void providers.reload(); void routing.reload(); });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ModelProvider | undefined>();
  const rm = useAction();
  const route = useAction();
  const opts = modelOptions(providers.data ?? []);

  const setRoute = async (key: string, model: string) => {
    const next = { ...(routing.data ?? {}) };
    if (model) next[key] = model; else delete next[key];
    const ok = await route.run(() => api.saveRouting(next));
    if (ok !== undefined) routing.set(next);
  };

  return (
    <>
      <SectionHead title="Models" sub="Providers and which model handles what" />
      <Section title="Providers" sub="Keys are stored in the vault. The agent never sees them." right={<Button size="sm" icon="plus" onClick={() => setAdding(true)}>Add provider</Button>}>
        {providers.error && !providers.data ? <ErrorState error={providers.error} onRetry={providers.reload} title="Mini cannot load providers" />
          : providers.loading && !providers.data ? <Loading rows={3} />
          : (
            <Table<ModelProvider> rows={providers.data ?? []}
              empty={<Empty icon="cpu" title="No model connected" sub="Add a provider so the agent can think. You can use several and route tasks between them." action={<Button kind="primary" onClick={() => setAdding(true)}>Add provider</Button>} />}
              columns={[
                { key: "p", title: "Provider", render: (p) => <b style={{ fontWeight: 600 }}>{kindLabel(p.kind)}</b> },
                { key: "s", title: "Sign-in", render: (p) => p.kind === "ollama" ? <span>Local <span class="muted">{p.baseUrl?.replace(/^https?:\/\//, "")}</span></span>
                  : p.apiKeyItem ? <span>API key <Pill kind="ok" dot>Connected</Pill></span>
                  : <span>{p.baseUrl?.replace(/^https?:\/\//, "") ?? "No key"} {p.kind === "openai_compatible" ? <Pill>No key</Pill> : <Pill kind="warn">Key missing</Pill>}</span> },
                { key: "m", title: "Models", render: (p) => <span title={p.models.join(", ")}>{p.models.join(", ")}</span> },
                { key: "d", title: "Default", render: (p) => p.default ?? <span class="muted">None</span> },
                { key: "x", title: "", align: "right", width: 90, render: (p) => <Button size="sm" kind="ghost" onClick={() => { rm.setError(undefined); setRemoving(p); }}>Remove</Button> },
              ]} />
          )}
        <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", gap: 6, alignItems: "center" }}><Locked text="Gateways set by an organisation appear here, locked, when you join one." /></div>
      </Section>

      <Section title="Routing" sub="Which model handles what. A chat can override it.">
        {routing.loading && !routing.data ? <Loading rows={3} /> : (
          <div>
            {ROUTING_TASKS.map((t, i) => (
              <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "10px 0", borderTop: i ? "1px solid var(--hair)" : "1px solid var(--hair)" }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{t.title}<div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{t.sub}</div></div>
                <Select width={280} value={routing.data?.[t.key] ?? ""} disabled={!opts.length} onChange={(v) => void setRoute(t.key, v)}
                  options={[{ value: "", label: opts.length ? "Provider default" : "Add a provider first" }, ...opts]} />
              </div>
            ))}
          </div>
        )}
        <ErrorNote error={route.error ?? routing.error} />
      </Section>

      {adding && <ProviderDialog onClose={() => setAdding(false)} onSaved={() => { setAdding(false); props.toast("Provider added. Its key is in the vault."); void providers.reload(); }} />}
      {removing && (
        <Dialog title={`Remove ${kindLabel(removing.kind)}?`} sub="Tasks routed to its models fall back to another provider." width={440} onClose={() => setRemoving(undefined)}
          footer={<><Button onClick={() => setRemoving(undefined)} disabled={rm.busy}>Cancel</Button>
            <Button kind="danger" disabled={rm.busy} onClick={async () => { const ok = await rm.run(() => api.deleteProvider(removing.id)); if (ok !== undefined) { setRemoving(undefined); props.toast("Provider removed"); void providers.reload(); void routing.reload(); } }}>Remove</Button></>}>
          <div style={{ fontSize: "var(--fs-body)" }}>The key stays in the vault until you delete it there.</div>
          <ErrorNote error={rm.error} />
        </Dialog>
      )}
    </>
  );
}

export function ProviderDialog({ onClose, onSaved, initialKind = "anthropic" }: { onClose: () => void; onSaved: () => void; initialKind?: ProviderKind }) {
  const meta = (k: ProviderKind) => PROVIDER_KINDS.find((p) => p.value === k)!;
  const init = (k: ProviderKind): ProviderForm => ({ kind: k, baseUrl: meta(k).defaultUrl ?? "", apiKey: "", models: meta(k).sample });
  const [f, setF] = useState<ProviderForm>(init(initialKind));
  const [errs, setErrs] = useState<ReturnType<typeof validateProvider>>({});
  const act = useAction();
  const m = meta(f.kind);
  const save = async () => {
    const e = validateProvider(f);
    setErrs(e);
    if (Object.keys(e).length) return;
    const ok = await act.run(() => api.addProvider(providerBody(f)));
    setF((x) => ({ ...x, apiKey: "" })); // never keep the key in memory longer than needed
    if (ok !== undefined) onSaved();
  };
  return (
    <Dialog title="Add provider" sub="The key goes to the vault. Mini never shows it again." width={520} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Adding..." : "Add provider"}</Button></>}>
      <div role="radiogroup" aria-label="Provider" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {PROVIDER_KINDS.map((p) => <Choice selected={f.kind === p.value} title={p.label} sub={p.sub} onClick={() => { setF(init(p.value)); setErrs({}); }} />)}
      </div>
      {(f.kind === "ollama" || f.kind === "openai_compatible") && <Field label="Address" value={f.baseUrl} onInput={(v) => setF({ ...f, baseUrl: v })} mono placeholder="http://localhost:11434" error={errs.baseUrl} />}
      {m.keyed && <Field label={f.kind === "openai_compatible" ? "API key (if the server needs one)" : "API key"} type="password" value={f.apiKey} onInput={(v) => setF({ ...f, apiKey: v })} mono placeholder="Paste your key" error={errs.apiKey}
        hint={<span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Stored in the vault. The agent never sees it.</span>} />}
      <Field label="Models" value={f.models} onInput={(v) => setF({ ...f, models: v })} mono placeholder={m.sample} error={errs.models} hint="Model names, separated by commas. The first is the default." />
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
