import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Card, IconButton, Pill, Section, Select, SettingRow, Table, TextArea, Toggle, Field } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, run, useBusy, useResource, PageHead } from "../kitx";
import { can } from "../perms";
import { useSession } from "../session";
import { bare, fmtTime, plural } from "../util";
import { PROVIDER_KINDS, blankProvider, dollarsToMicros, draftFromConfig, formatTokens, formatUsd, gatewayBody, hasErrors, isDirty, providerLabel, utilization, validateGateway, type GatewayDraft, type ProviderDraft } from "../gateway";
import type { GatewayView, Workspace } from "../types";
import { GatewayRequests } from "./GatewayRequests";

export function Gateway() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.gateway(org), [org]);
  const health = useResource(() => api.adminHealth(), [], !s.isOperator);
  const provider = s.isOperator ? health.data?.components.find((c) => c.id === "provider") : undefined;
  const wsRes = useResource<Workspace[]>(() => api.workspaces(org), [org]);
  return (
    <Page>
      {provider && (
        <Note icon={provider.status === "healthy" ? "check" : "warn"}>
          <b>Provider: {provider.status}.</b> {provider.detail} {provider.observedAt ? `Observed ${fmtTime(provider.observedAt)}.` : "Never observed."}{provider.status !== "healthy" && provider.nextCheck ? ` ${provider.nextCheck}` : ""}
        </Note>
      )}
      <Async res={res} rows={6}>
        {(view) => <GatewayBody key={`${view.gateway.updatedAt ?? 0}`} view={view} workspaces={wsRes.data ?? []} onSaved={(v) => res.set(v)} />}
      </Async>
      <GatewayRequests org={org} />
    </Page>
  );
}

function GatewayBody({ view, workspaces, onSaved }: { view: GatewayView; workspaces: Workspace[]; onSaved: (v: GatewayView) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const editable = view.canManage && can(s.role, "gateway.manage");
  const saved = view.gateway;
  const [draft, setDraft] = useState<GatewayDraft>(() => draftFromConfig(saved));
  const [showErrors, setShowErrors] = useState(false);
  const [busy, wrap] = useBusy();
  useEffect(() => setDraft(draftFromConfig(saved)), [saved]);

  const errors = useMemo(() => validateGateway(draft), [draft]);
  const dirty = isDirty(draft, saved);
  const set = <K extends keyof GatewayDraft>(k: K, v: GatewayDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setProvider = (i: number, patch: Partial<ProviderDraft>) => setDraft((d) => ({ ...d, providers: d.providers.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  const err = (e?: string) => (showErrors ? e : undefined);

  const save = () => {
    setShowErrors(true);
    if (hasErrors(errors)) return;
    return wrap(async () => {
      let next: GatewayView | undefined;
      await run({ done: "AI Gateway saved" }, async () => (next = await api.putGateway(org, gatewayBody(draft))));
      if (next) onSaved(next);
    });
  };

  const u = view.usage;
  const monthly = saved.monthlyBudgetMicros;
  const month = utilization(u.spentMicros, monthly);
  const today = utilization(u.myTodayMicros, saved.perMemberDailyMicros);

  // every workspace of the org, spend first, so a budget can be set before anyone has spent
  const rows = useMemo(() => {
    const spend = new Map(u.byWorkspace.map((w) => [w.workspaceId ?? "", w]));
    const list = workspaces.map((w) => ({ id: w.id, name: w.name, w: spend.get(w.id) }));
    return { list, none: spend.get("") };
  }, [u.byWorkspace, workspaces]);

  return (
    <>
      <PageHead icon="cpu" title="AI Gateway" sub="Give members models without handing out provider keys. Spend is metered here and capped before it happens."
        right={editable ? <Button kind="primary" disabled={busy || !dirty} onClick={save}>Save changes</Button> : <Pill kind={saved.enabled ? "ok" : "neutral"} dot>{saved.enabled ? "On" : "Off"}</Pill>} />
      {!editable && <Note icon="lock">Only owners and admins can change the gateway. You can see the budget and your own spend.</Note>}
      {showErrors && hasErrors(errors) && <Note icon="warn">Fix the highlighted fields to save.</Note>}

      <div class="portal-split">
        <div style={{ display: "flex", flexDirection: "column", gap: 24, minWidth: 0 }}>
          <Section title="Gateway">
            <SettingRow first title="Turn on the org model gateway" sub={saved.enabled ? "Members' agents can use the organisation's models." : "Off: no one can spend through the portal."}
              control={<Toggle on={draft.enabled} label="Turn on the org model gateway" disabled={!editable} onChange={(v) => set("enabled", v)} />} />
            {err(errors.providers) && <div role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{errors.providers}</div>}
          </Section>

          <Section title="Budgets" sub="in US dollars · leave empty for no limit">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
              <Field label="Monthly budget (USD)" placeholder="No limit" disabled={!editable} value={draft.monthlyUsd} onInput={(v) => set("monthlyUsd", v)} error={err(errors.monthly)}
                hint={err(errors.monthly) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.monthly}</span> : "For the whole organisation. Resets on the 1st (UTC)."} />
              <Field label="Per member, per day (USD)" placeholder="No limit" disabled={!editable} value={draft.dailyUsd} onInput={(v) => set("dailyUsd", v)} error={err(errors.daily)}
                hint={err(errors.daily) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.daily}</span> : "Each member's own allowance. Resets at midnight UTC."} />
            </div>
          </Section>

          <Section title="Models" sub="what members can ask for">
            <Field label="Default model" placeholder="e.g. claude-sonnet-5-5" mono disabled={!editable} value={draft.defaultModel} onInput={(v) => set("defaultModel", v)} error={err(errors.defaultModel)}
              hint={err(errors.defaultModel) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.defaultModel}</span> : undefined} />
            <TextArea label="Allowed models (one per line)" rows={4} mono value={draft.allowedModels} onInput={(v) => editable && set("allowedModels", v)} placeholder={"claude-sonnet-5-5\nclaude-haiku-5-5"} />
            <div class="hint">Leave empty to allow any model your providers offer.</div>
          </Section>

          <Section title="Upstream providers" sub="keys stay on the portal" right={editable && draft.providers.length < 10 ? <Button size="sm" icon="plus" onClick={() => set("providers", [...draft.providers, blankProvider()])}>Add provider</Button> : undefined}>
            {draft.providers.length === 0 && <EmptyState icon="key" title="No provider yet" sub="Add the provider whose models your organisation pays for. Members never see its key." />}
            {draft.providers.map((p, i) => <ProviderCard key={p.id ?? `new${i}`} p={p} index={i} editable={editable} error={err(errors.provider?.[i])} onChange={(patch) => setProvider(i, patch)} onRemove={() => set("providers", draft.providers.filter((_, j) => j !== i))} />)}
          </Section>
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }} aria-label="Usage this month">
          <Card style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <span class="cap">Spent in {u.month || "this month"}</span>
              <span style={{ flex: 1 }} />
              {month.level === "danger" && <Pill kind="danger">Budget reached</Pill>}
              {month.level === "warn" && <Pill kind="warn">Almost used</Pill>}
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontSize: 26, fontWeight: 650, fontVariantNumeric: "tabular-nums" }}>{formatUsd(u.spentMicros)}</span>
              <span class="muted" style={{ fontSize: 13 }}>{monthly > 0 ? `of ${formatUsd(monthly)}` : "no limit set"}</span>
            </div>
            <Meter pct={month.pct} level={month.level} label={`Monthly budget used: ${monthly > 0 ? `${month.pct}%` : "no limit"}`} />
            <div class="muted" style={{ fontSize: 12 }}>{u.remainingMicros === null ? "Unlimited" : `${formatUsd(u.remainingMicros)} left`} · {plural(u.requests, "request")} · {formatTokens(u.inputTokens)} in / {formatTokens(u.outputTokens)} out</div>
          </Card>
          <Card style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span class="cap">Your spend today</span>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <span style={{ fontSize: 18, fontWeight: 650, fontVariantNumeric: "tabular-nums" }}>{formatUsd(u.myTodayMicros)}</span>
              <span class="muted" style={{ fontSize: 12.5 }}>{saved.perMemberDailyMicros > 0 ? `of ${formatUsd(saved.perMemberDailyMicros)}` : "no daily limit"}</span>
            </div>
            <Meter pct={today.pct} level={today.level} label={`Your daily allowance used: ${saved.perMemberDailyMicros > 0 ? `${today.pct}%` : "no limit"}`} />
          </Card>
          {saved.updatedAt ? <div class="muted" style={{ fontSize: 12 }}>Last changed {fmtTime(saved.updatedAt)}{saved.updatedBy?.name ? ` by ${saved.updatedBy.name}` : ""}.</div> : null}
        </aside>
      </div>

      <Section title="Usage by workspace" sub={u.month} >
        {rows.list.length === 0 && !rows.none && u.byWorkspace.length === 0 ? (
          <EmptyState icon="chart" title="No usage yet" sub="Spend appears here as members' agents use the gateway." />
        ) : (
          <Table rows={[...rows.list.map((r) => ({ key: r.id, id: r.id as string | null, name: r.name, w: r.w })), ...(rows.none ? [{ key: "none", id: null as string | null, name: "No workspace", w: rows.none }] : [])]} columns={[
            { key: "n", title: "Workspace", render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> },
            { key: "s", title: "Spent", width: 110, align: "right", render: (r) => <span class="num">{formatUsd(r.w?.spentMicros ?? 0)}</span> },
            { key: "t", title: "Tokens in / out", width: 150, align: "right", render: (r) => <span class="num muted">{formatTokens(r.w?.inputTokens ?? 0)} / {formatTokens(r.w?.outputTokens ?? 0)}</span> },
            { key: "r", title: "Requests", width: 90, align: "right", render: (r) => <span class="num muted">{r.w?.requests ?? 0}</span> },
            { key: "b", title: "Budget (USD)", width: 170, render: (r) => {
              if (r.id === null) return <span class="muted">—</span>;
              const id = r.id;
              const used = utilization(r.w?.spentMicros ?? 0, dollarsToMicros(draft.workspaceUsd[id] ?? "") ?? 0);
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <input class="inp num" aria-label={`Monthly budget for ${r.name}, in dollars`} placeholder="No limit" inputMode="decimal" disabled={!editable} value={draft.workspaceUsd[id] ?? ""}
                    onInput={(e) => set("workspaceUsd", { ...draft.workspaceUsd, [id]: (e.target as HTMLInputElement).value })}
                    style={{ width: 110, boxShadow: err(errors.workspaces?.[id]) ? "0 0 0 1.5px var(--danger)" : undefined }} />
                  {used.level !== "none" && <Meter pct={used.pct} level={used.level} label={`${r.name} budget used: ${used.pct}%`} />}
                </div>
              );
            } },
          ]} />
        )}
        <div class="hint">A workspace budget stops its spend inside the monthly total; it does not add to it.</div>
      </Section>
    </>
  );
}

function Meter({ pct, level, label }: { pct: number; level: string; label: string }) {
  return <div class="portal-meter" data-level={level} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={level === "none" ? undefined : pct}><span style={{ width: level === "none" ? "100%" : `${pct}%` }} /></div>;
}

function ProviderCard({ p, index, editable, error, onChange, onRemove }: { p: ProviderDraft; index: number; editable: boolean; error?: string; onChange: (patch: Partial<ProviderDraft>) => void; onRemove: () => void }) {
  const hasKey = p.keySet && !p.removeKey;
  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ fontSize: 13.5 }}>{providerLabel(p.kind)}</b>
        {hasKey ? <Pill kind="ok" dot>Key set {p.keyHint ? <span class="mono">{p.keyHint}</span> : null}</Pill> : p.secret ? <Pill kind="progress">New key</Pill> : <Pill kind="warn">No key</Pill>}
        <span style={{ flex: 1 }} />
        {editable && <IconButton icon="trash" label={`Remove provider ${index + 1}, ${providerLabel(p.kind)}`} onClick={onRemove} />}
      </div>
      <div class="portal-provider">
        <Select label="Kind" value={p.kind} options={PROVIDER_KINDS} disabled={!editable || !!p.id} onChange={(v) => onChange({ kind: v })} />
        <Field label="Base URL (optional)" placeholder="https://" mono disabled={!editable} value={p.baseUrl} onInput={(v) => onChange({ baseUrl: v })} />
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label={p.keySet ? "Replace API key" : "API key"} type="password" mono disabled={!editable} value={p.secret} placeholder={hasKey ? "Leave empty to keep the current key" : "Paste the key"} name={`provider-key-${index}`}
            onInput={(v) => onChange({ secret: v, removeKey: false })}
            trailing={editable && p.keySet ? <Button size="sm" kind="ghost" onClick={() => onChange({ removeKey: !p.removeKey, secret: "" })}>{p.removeKey ? "Keep key" : "Remove key"}</Button> : undefined} />
          {error ? <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div> : <div class="hint">The key is stored on the portal and is never shown again{p.keySet ? "; only its last four characters are" : ""}.</div>}
        </div>
      </div>
    </Card>
  );
}
