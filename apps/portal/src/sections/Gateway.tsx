import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Card, IconButton, Pill, Section, Select, SettingRow, TextArea, Toggle, Field, textPx } from "@mini/kit";
import * as api from "../portal";
import { FitTable } from "../fitTable";
import { Async, EmptyState, Note, Page, SaidWith, run, useBusy, useResource, PageHead } from "../kitx";
import { Fold } from "../fold";
import { can } from "../perms";
import { useSession } from "../session";
import { bare, fmtTime, plural } from "../util";
import { PROVIDER_KINDS, blankProvider, dollarsToMicros, draftFromConfig, formatTokens, formatUsd, gatewayBody, hasErrors, isDirty, providerLabel, providerProblem, utilization, validateGateway, type GatewayDraft, type ProviderDraft } from "../gateway";
import { toPortalError } from "../host";
import type { GatewayCapacity, GatewayConfig, GatewayView, Workspace } from "../types";
import { GatewayRequests } from "./GatewayRequests";
import { StrategyRehearsal } from "./StrategyRehearsal";
import { healthWords, monthWords } from "../adminWords";
import "./admin.css";
import { MY_SPEND_PRIVACY, Meter } from "./MyAiSpend";

export function Gateway() {
  const s = useSession();
  const org = bare(s.org.id);
  return <GatewayScope key={JSON.stringify([s.account, org, s.me?.user?.id, s.role])} account={s.account} org={org} operator={s.isOperator} />;
}

function GatewayScope({ account, org, operator }: { account: string; org: string; operator: boolean }) {
  const res = useResource(() => api.gateway(org, account), [org, account]);
  const health = useResource(() => api.adminHealth(), [], !operator);
  const provider = operator ? health.data?.components.find((c) => c.id === "provider") : undefined;
  const wsRes = useResource<Workspace[]>(() => api.workspaces(org, account), [org, account]);
  return (
    <Page>
      {provider && (
        <Note icon={provider.status === "healthy" ? "check" : "warn"}>
          <b>AI provider: {healthWords(provider.status).toLowerCase()}.</b> {provider.detail}{provider.observedAt ? ` Checked ${fmtTime(provider.observedAt)}.` : ""}{provider.status !== "healthy" && provider.nextCheck ? ` ${provider.nextCheck}` : ""}
        </Note>
      )}
      <Async res={res} rows={6}>
        {(view) => (
          <GatewayBody key={String(view.canManage)} view={view} account={account} org={org}
            workspaces={wsRes.data ?? []} onSaved={(v) => res.set(v)} onRefresh={() => void res.reload()} refreshing={res.loading} />
        )}
      </Async>
      <Fold id="gateway.requests" title="Past requests" sub="Recent AI requests and usage holds.">
        <div class="portal-fold-stack"><GatewayRequests org={org} /></div>
      </Fold>
    </Page>
  );
}

const capacityUsd = (micros: number) => (micros / 1_000_000).toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6,
});

function CapacityDetail({ capacity }: { capacity: GatewayCapacity }) {
  return <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "grid", gap: 3, whiteSpace: "normal" }}>
    <strong>{capacity.availableMicros === null ? "No monthly limit" :
      `${capacityUsd(capacity.availableMicros)} available${capacity.limitedByOrganization ? " (organisation limit)" : ""}`}</strong>
    <span>AI spend {capacityUsd(capacity.bookedMicros)}
      {capacity.bookedEstimatedMicros !== undefined && <> ({capacityUsd(capacity.bookedEstimatedMicros)} estimated and already counted)</>}
    </span>
    <span>AI estimates still pending {capacityUsd(capacity.pendingMicros - (capacity.unconfirmedMicros ?? 0))}</span>
    {!!capacity.unconfirmedMicros && <span>Held for unconfirmed usage {capacityUsd(capacity.unconfirmedMicros)}</span>}
    <span>Joint reserved {capacityUsd(capacity.jointReservedMicros)} · Joint settled {capacityUsd(capacity.jointSettledMicros)}</span>
  </div>;
}

const providerKey = (p: ProviderDraft): string => p.id ? `saved:${p.id}` : `draft:${p.draftKey}`;

function GatewayBody({ view, account, org, workspaces, onSaved, onRefresh, refreshing }: {
  view: GatewayView; account: string; org: string; workspaces: Workspace[]; onSaved: (v: GatewayView) => void; onRefresh: () => void; refreshing: boolean;
}) {
  const s = useSession();
  const canEdit = view.canManage && can(s.role, "gateway.manage");
  const [rehearsal, setRehearsal] = useState(false);
  const saved = view.gateway;
  const [edit, renderEdit] = useState<{ base: GatewayConfig; draft: GatewayDraft }>();
  const latestEdit = useRef<typeof edit>();
  const providerSequence = useRef(0);
  const setEdit = (next: typeof edit) => { latestEdit.current = next; renderEdit(next); };
  const [recovery, setRecovery] = useState<"stale" | "unknown">();
  const [compared, setCompared] = useState<number | null>();
  const savedVersion = saved.updatedAt ?? null;
  const latestVersion = useRef(savedVersion);
  latestVersion.current = savedVersion;
  const [showErrors, setShowErrors] = useState(false);
  const [busy, wrap] = useBusy();
  const lock = useRef(false);
  const [lifetime] = useState(() => new AbortController());
  const signal = lifetime.signal;
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const inScope = () => {
    if (api.getAccount() !== account) lifetime.abort();
    return !signal.aborted;
  };
  const guarded = canEdit && view.supportsConditionalSave;
  const editable = guarded && !busy;
  const draft = (canEdit ? edit?.draft : undefined) ?? draftFromConfig(saved);
  const errors = useMemo(() => validateGateway(draft), [draft]);
  const stale = !!edit && edit.base.updatedAt !== saved.updatedAt;
  const dirty = !!edit && isDirty(draft, edit.base);
  const leaveBlocked = busy || dirty || stale || !!recovery;
  const update = (next: (form: GatewayDraft) => GatewayDraft) => {
    if (!editable || lock.current || !inScope()) return;
    const prior = latestEdit.current;
    const base = prior?.base ?? saved;
    setEdit({ base, draft: next(prior?.draft ?? draftFromConfig(base)) });
  };
  const set = <K extends keyof GatewayDraft>(k: K, v: GatewayDraft[K]) => update((d) => ({ ...d, [k]: v }));
  const setProvider = (key: string, patch: Partial<ProviderDraft>) => update(d => ({
    ...d, providers: d.providers.map(p => providerKey(p) === key ? { ...p, ...patch } : p),
  }));
  const removeProvider = (key: string) => update(d => ({ ...d, providers: d.providers.filter(p => providerKey(p) !== key) }));
  const addProvider = () => update(d => d.providers.length >= 10 ? d : ({
    ...d, providers: [...d.providers, { ...blankProvider(), draftKey: ++providerSequence.current }],
  }));
  const err = (e?: string) => (showErrors ? e : undefined);
  const whenCurrent = (action: () => Promise<void>) => {
    if (!canEdit || lock.current || !inScope()) return;
    lock.current = true;
    return wrap(async () => {
      try { await action(); } finally { lock.current = false; }
    });
  };
  const acceptSaved = (next: GatewayView) => {
    if (!inScope()) return;
    setEdit(undefined); setRecovery(undefined); setCompared(undefined); setShowErrors(false); onSaved(next);
  };
  const loadCurrent = () => whenCurrent(async () => {
    await run({ done: "Current AI budget settings loaded", signal }, async () => {
      acceptSaved(await api.gateway(org, account));
    });
  });
  const compareCurrent = () => whenCurrent(async () => {
    setCompared(undefined);
    await run({ done: "Current AI budgets checked", signal }, async () => {
      const current = await api.gateway(org, account);
      if (!inScope()) return;
      const revision = current.gateway.updatedAt ?? null;
      if ((revision ?? -1) < (latestVersion.current ?? -1)) throw new Error("Portal settings changed during the check. Compare again.");
      onSaved(current); // Refresh saved facts, not the administrator's draft.
      if (!current.canManage || !current.supportsConditionalSave) throw new Error("A guarded comparison is not available on this Portal.");
      setCompared(revision);
    });
  });
  const save = () => {
    const current = latestEdit.current;
    if (!editable || !current || current.base.updatedAt !== saved.updatedAt || recovery || !isDirty(current.draft, current.base)) return;
    setShowErrors(true);
    if (hasErrors(validateGateway(current.draft))) return;
    return whenCurrent(async () => {
      await run({ done: "AI budgets saved", signal }, async () => {
        try {
          const next = await api.putGateway(org, { ...gatewayBody(current.draft), expectedUpdatedAt: current.base.updatedAt ?? null }, account);
          acceptSaved(next);
        } catch (error) {
          if (!inScope()) return;
          const e = toPortalError(error);
          if (e.status === 409 && (e.detail as { reason?: string } | undefined)?.reason === "gateway_changed") setRecovery("stale");
          else if (e.status === 0 || e.status === 408 || e.status >= 500) setRecovery("unknown");
          throw error;
        }
      });
    });
  };

  const u = view.usage;
  const orgCapacity = u.budgetCapacity?.organization;
  const monthly = orgCapacity ? (orgCapacity.limitMicros ?? 0) : saved.monthlyBudgetMicros;
  const month = utilization(orgCapacity?.committedMicros ?? u.spentMicros, monthly);
  const today = utilization(u.myTodayMicros, saved.perMemberDailyMicros);

  // every workspace of the org, spend first, so a budget can be set before anyone has spent
  const rows = useMemo(() => {
    const spend = new Map(u.byWorkspace.map((w) => [w.workspaceId ?? "", w]));
    const capacity = new Map(u.budgetCapacity?.workspaces.map(w => [w.workspaceId, w.capacity]));
    const list = workspaces.map((w) => ({ id: w.id, name: w.name, w: spend.get(w.id), capacity: capacity.get(w.id) }));
    return { list, none: spend.get("") };
  }, [u.byWorkspace, u.budgetCapacity, workspaces]);

  return (
    <>
      <PageHead icon="cpu" title="AI budgets" sub="Give members models without handing out provider keys. Booking, estimates, and joint reservations share the same monthly limits."
        right={guarded ? <Button kind="primary" disabled={busy || !dirty || stale || !!recovery} onClick={save}>Save changes</Button> : <Pill kind={saved.enabled ? "ok" : "neutral"} dot>{saved.enabled ? "On" : "Off"}</Pill>} />
      {!canEdit && <Note icon="lock">Only owners and admins can change the gateway. You can see the budget and your own spend.</Note>}
      {canEdit && !view.supportsConditionalSave && <Note icon="lock">Update Portal to edit AI budget settings without overwriting another administrator’s changes.</Note>}
      {canEdit && (stale || recovery) && <Note icon="warn"
        action={<div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={busy || !view.supportsConditionalSave} onClick={compareCurrent}>Compare with current settings</Button>
          <Button size="sm" disabled={busy} onClick={loadCurrent}>Discard draft and load current settings</Button>
        </div>}>
        {recovery === "unknown" ? "Portal did not confirm the save. Your draft was kept. Check the current settings before making another change."
          : "The saved AI budget settings changed. Your draft was kept. Review the current settings before making another change."}
        {compared !== undefined && compared !== savedVersion && <p>The comparison is out of date. Compare again to see the current budgets.</p>}
      </Note>}
      {guarded && edit && (stale || recovery) && compared !== undefined && compared === savedVersion &&
        <BudgetComparison base={edit.base} current={saved} draft={draft} workspaces={workspaces} />}
      {showErrors && hasErrors(errors) && <Note icon="warn">Fix the highlighted fields to save.</Note>}

      <div class="portal-split">
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-6)", minWidth: 0 }}>
          <Section title="AI access">
            <SettingRow first title="Let members use the organisation’s AI models" sub={saved.enabled ? "Members' agents can use the organisation's models." : "Off: no one can spend through the portal."}
              control={<SaidWith ids={err(errors.providers) ? "gateway-enabled-e" : ""}><Toggle on={draft.enabled} label="Let members use the organisation’s AI models" disabled={!editable} onChange={(v) => set("enabled", v)} /></SaidWith>} />
            {err(errors.providers) && <div id="gateway-enabled-e" role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{errors.providers}</div>}
          </Section>

          <Section title="Budgets" sub="in US dollars · leave empty for no limit">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "var(--sp-35)" }}>
              <Field label="Monthly budget (USD)" placeholder="No limit" disabled={!editable} value={draft.monthlyUsd} onInput={(v) => set("monthlyUsd", v)} error={err(errors.monthly)}
                hint={err(errors.monthly) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.monthly}</span> : "For the whole organisation. Resets on the 1st (UTC)."} />
              <Field label="Per member, per day (USD)" placeholder="No limit" disabled={!editable} value={draft.dailyUsd} onInput={(v) => set("dailyUsd", v)} error={err(errors.daily)}
                hint={err(errors.daily) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.daily}</span> : "Each member's own allowance. Resets at midnight UTC."} />
            </div>
          </Section>

          <Fold id="gateway.advanced" title="Advanced tools" sub="Models, providers and rehearsal files."
            autoOpen={(canEdit && draft.providers.length === 0) || rehearsal || leaveBlocked || (showErrors && (!!err(errors.providers) || !!err(errors.defaultModel) || Object.keys(errors.provider ?? {}).length > 0))}>
            <div class="portal-fold-stack">
          <Section title="Models" sub="what members can ask for">
            <Field label="Default model" placeholder="e.g. claude-sonnet-5-5" mono disabled={!editable} value={draft.defaultModel} onInput={(v) => set("defaultModel", v)} error={err(errors.defaultModel)}
              hint={err(errors.defaultModel) ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.defaultModel}</span> : undefined} />
            <div>
              <TextArea label="Allowed models (one per line)" rows={4} mono disabled={!editable} value={draft.allowedModels} onInput={(v) => editable && set("allowedModels", v)} placeholder={"claude-sonnet-5-5\nclaude-haiku-5-5"} hint="Leave empty to allow any model your providers offer." />
            </div>
          </Section>

          <Section title={<span class="adm-keep">AI providers</span>} sub="Keys stay on the portal." right={editable && draft.providers.length < 10 ? <Button size="sm" icon="plus" onClick={addProvider}>Add provider</Button> : undefined}>
            {draft.providers.length === 0 && <EmptyState icon="key" title="No provider yet" sub="Add the provider whose models your organisation pays for. Members never see its key." />}
            {draft.providers.map((p, i) => {
              const key = providerKey(p);
              return <ProviderCard key={key} p={p} index={i} editable={editable} error={err(errors.provider?.[i])}
                onChange={patch => setProvider(key, patch)} onRemove={() => removeProvider(key)} />;
            })}
          </Section>
          {canEdit && <Section title={<span class="adm-keep">Agent strategy rehearsal</span>} sub="Compare made-up results first.">
            <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
              <Button size="sm" onClick={() => setRehearsal(true)}>Open rehearsal file</Button>
              <Button size="sm" disabled={leaveBlocked || rehearsal} onClick={() => {
                const current = latestEdit.current;
                if (current && isDirty(current.draft, current.base)) return;
                if (!leaveBlocked && !rehearsal && !lock.current && inScope()) s.go("workspaces");
              }}>Find shared rehearsal reviews</Button>
            </div>
            <p class="hint">In Workspaces, choose the team and open Rehearsal reviews. To share a new comparison, open Agent services and prepare it from a service you own.</p>
            {leaveBlocked && <p class="hint">Finish editing AI budget settings before leaving to find reviews.</p>}
            {rehearsal && <StrategyRehearsal onClose={() => setRehearsal(false)} />}
          </Section>}
            </div>
          </Fold>
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: "var(--sp-5)", minWidth: 0 }} aria-label="Usage this month">
          <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)" }}>
              <span class="cap">{orgCapacity ? "Committed" : "AI spend"} in {monthWords(u.month) || "this month"}</span>
              <span style={{ flex: 1 }} />
              {month.level === "danger" && <Pill kind="danger">Budget reached</Pill>}
              {month.level === "warn" && <Pill kind="warn">Almost used</Pill>}
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-15)" }}>
              <span style={{ fontSize: textPx(26), fontWeight: "var(--fw-semibold)", fontVariantNumeric: "tabular-nums" }}>{orgCapacity ? capacityUsd(orgCapacity.committedMicros) : formatUsd(u.spentMicros)}</span>
              <span class="muted" style={{ fontSize: "var(--fs-body)" }}>{monthly > 0 ? `of ${formatUsd(monthly)}` : "no limit set"}</span>
            </div>
            <Meter pct={month.pct} level={month.level} label={`Monthly budget ${orgCapacity ? "committed" : "recorded AI spend"}: ${monthly > 0 ? `${month.pct}%` : "no limit"}`} />
            {orgCapacity ? <><CapacityDetail capacity={orgCapacity} />
              {orgCapacity.bookedEstimatedMicros === undefined && <span class="muted">The booked estimate breakdown isn’t available.</span>}</> :
              <p class="muted">Shared budget availability isn’t available on this Portal. Only recorded AI spend is shown.</p>}
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{plural(u.requests, "request")} · {formatTokens(u.inputTokens)} in / {formatTokens(u.outputTokens)} out</div>
            <div><Button size="sm" onClick={onRefresh} disabled={refreshing}>Refresh capacity</Button></div>
          </Card>
          <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
            <span class="cap">Your spend today</span>
            <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-15)" }}>
              <span style={{ fontSize: textPx(18), fontWeight: "var(--fw-semibold)", fontVariantNumeric: "tabular-nums" }}>{formatUsd(u.myTodayMicros)}</span>
              <span class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{saved.perMemberDailyMicros > 0 ? `of ${formatUsd(saved.perMemberDailyMicros)}` : "no daily limit"}</span>
            </div>
            <Meter pct={today.pct} level={today.level} label={`Your daily allowance used: ${saved.perMemberDailyMicros > 0 ? `${today.pct}%` : "no limit"}`} />
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{MY_SPEND_PRIVACY}</div>
          </Card>
          {saved.updatedAt ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Last changed {fmtTime(saved.updatedAt)}{saved.updatedBy?.name ? ` by ${saved.updatedBy.name}` : ""}.</div> : null}
        </aside>
      </div>

      <Section title={<span class="adm-keep">Usage by workspace</span>} sub={monthWords(u.month)}>
        {rows.list.length === 0 && !rows.none && u.byWorkspace.length === 0 ? (
          <EmptyState icon="chart" title="No usage yet" sub="Spend appears here as members' agents use AI models." />
        ) : (
          <FitTable at={800} label="Usage by workspace" rows={[...rows.list.map((r) => ({ key: r.id, id: r.id as string | null, name: r.name, w: r.w, capacity: r.capacity })), ...(rows.none ? [{ key: "none", id: null as string | null, name: "No workspace", w: rows.none, capacity: undefined }] : [])]} columns={[
            { key: "n", title: "Workspace", render: (r) => <b style={{ display: "block", minWidth: 160, fontWeight: "var(--fw-semibold)", whiteSpace: "normal" }}>{r.name}</b> },
            { key: "s", title: "AI spend", width: 128, narrow: "keep", align: "right", render: (r) => <span class="num">{formatUsd(r.w?.spentMicros ?? 0)}</span> },
            { key: "t", title: "Tokens in / out", width: 150, align: "right", render: (r) => <span class="num muted">{formatTokens(r.w?.inputTokens ?? 0)} / {formatTokens(r.w?.outputTokens ?? 0)}</span> },
            { key: "r", title: "Requests", width: 90, align: "right", render: (r) => <span class="num muted">{r.w?.requests ?? 0}</span> },
            { key: "b", title: "Budget (USD)", width: 280, blank: (r) => r.id === null, render: (r) => {
              if (r.id === null) return <span class="muted">—</span>;
              const id = r.id;
              const limit = r.capacity ? (r.capacity.limitMicros ?? 0) : (saved.workspaceBudgetsMicros[id] ?? 0);
              const used = utilization(r.capacity?.committedMicros ?? r.w?.spentMicros ?? 0, limit);
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                  <input class="inp num" aria-label={`Monthly budget for ${r.name}, in dollars`} aria-invalid={err(errors.workspaces?.[id]) ? true : undefined} aria-describedby={err(errors.workspaces?.[id]) ? `gateway-ws-${id}-e` : undefined} placeholder="No limit" inputMode="decimal" disabled={!editable} value={draft.workspaceUsd[id] ?? ""}
                    onInput={(e) => set("workspaceUsd", { ...draft.workspaceUsd, [id]: (e.target as HTMLInputElement).value })}
                    style={{ width: 110, boxShadow: err(errors.workspaces?.[id]) ? "0 0 0 var(--bw-md) var(--danger)" : undefined }} />
                  {/* On screen the red edge says it. */}
                  {err(errors.workspaces?.[id]) && <span id={`gateway-ws-${id}-e`} class="sr-only" role="alert">{r.name}: {errors.workspaces?.[id]}</span>}
                  {used.level !== "none" && <Meter pct={used.pct} level={used.level} label={`${r.name} budget ${r.capacity ? "committed" : "recorded AI spend"}: ${used.pct}%`} />}
                  {r.capacity && <CapacityDetail capacity={r.capacity} />}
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

function BudgetComparison({ base, current, draft, workspaces }: {
  base: GatewayConfig; current: GatewayConfig; draft: GatewayDraft; workspaces: Workspace[];
}) {
  const rows = [
    { id: "month", name: "Organisation monthly budget", reviewed: base.monthlyBudgetMicros, saved: current.monthlyBudgetMicros, draft: draft.monthlyUsd },
    { id: "day", name: "Daily budget per member", reviewed: base.perMemberDailyMicros, saved: current.perMemberDailyMicros, draft: draft.dailyUsd },
    ...workspaces.map(w => ({
      id: `workspace:${w.id}`, name: `${w.name} monthly budget`, reviewed: base.workspaceBudgetsMicros[w.id] ?? 0,
      saved: current.workspaceBudgetsMicros[w.id] ?? 0, draft: draft.workspaceUsd[w.id] ?? "",
    })),
  ].map(r => ({ ...r, amount: dollarsToMicros(r.draft) })).filter(r => r.reviewed !== r.saved || r.amount !== r.saved);
  const budget = (amount: number | null) => amount === null ? "Invalid amount" : amount === 0 ? "No limit" : formatUsd(amount);
  return <Section title="Compare AI budgets" sub="Read-only. This comparison does not apply your draft or show provider settings.">
    {rows.length ? <div style={{ overflowX: "auto" }}>
      <table class="tbl" aria-label="AI budget comparison">
        <thead><tr><th scope="col">Budget</th><th scope="col">Previously reviewed</th><th scope="col">Saved on Portal</th><th scope="col">Your draft</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><th scope="row" style={{ color: "var(--ink)" }}>{r.name}</th><td>{budget(r.reviewed)}</td><td>{budget(r.saved)}</td><td>{budget(r.amount)}</td></tr>)}</tbody>
      </table>
    </div> : <p>There’s no difference in the budgets shown here.</p>}
  </Section>;
}

function ProviderCard({ p, index, editable, error, onChange, onRemove }: { p: ProviderDraft; index: number; editable: boolean; error?: string; onChange: (patch: Partial<ProviderDraft>) => void; onRemove: () => void }) {
  const hasKey = p.keySet && !p.removeKey;
  const errId = useId(), field = error ? providerProblem(p)?.field : undefined;
  return (
    <fieldset aria-label={`Provider ${index + 1}, ${providerLabel(p.kind)}`} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
    <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <b style={{ fontSize: "var(--pt-fs-body)" }}>{providerLabel(p.kind)}</b>
        {hasKey ? <Pill kind="ok" dot>Key set {p.keyHint ? <span class="mono">{p.keyHint}</span> : null}</Pill> : p.secret ? <Pill kind="progress">New key</Pill> : <Pill kind="warn">No key</Pill>}
        <span style={{ flex: 1 }} />
        {editable && <IconButton icon="trash" label={`Remove provider ${index + 1}, ${providerLabel(p.kind)}`} onClick={onRemove} />}
      </div>
      <div class="portal-provider">
        <Select label="Kind" value={p.kind} options={PROVIDER_KINDS} disabled={!editable || !!p.id} onChange={(v) => onChange({ kind: v })} />
        <Field label="Provider address (optional)" hint="The base URL. Leave empty for the provider's usual address." placeholder="https://" mono disabled={!editable} value={p.baseUrl} onInput={(v) => onChange({ baseUrl: v })} invalid={field === "baseUrl"} describedBy={errId} />
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label={p.keySet ? "Replace API key" : "API key"} type="password" mono disabled={!editable} value={p.secret} placeholder={hasKey ? "Leave empty to keep the current key" : "Paste the key"} name={`provider-key-${index}`} invalid={field === "secret"} describedBy={errId}
            onInput={(v) => onChange({ secret: v, removeKey: false })}
            trailing={editable && p.keySet ? <Button size="sm" kind="ghost" onClick={() => onChange({ removeKey: !p.removeKey, secret: "" })}>{p.removeKey ? "Keep key" : "Remove key"}</Button> : undefined} />
          {error ? <div id={errId} class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div> : <div class="hint">The key is stored on the portal and is never shown again{p.keySet ? "; only its last four characters are" : ""}.</div>}
        </div>
      </div>
    </Card>
    </fieldset>
  );
}
