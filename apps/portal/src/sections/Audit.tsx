import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Bars, Button, Card, Icon, IconButton, Pill, Select, Sheet, Table, textPx } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, Note, Page, SearchBox, copyText, downloadText, toast, useBusy, useDebounced, useResource, Who, PageHead } from "../kitx";
import { AUDIT_EXPORT_MAX, AUDIT_LIMIT } from "../portal";
import { auditCsv, auditMatchesTarget, auditTargetLabel, csvFileName, csvRecords } from "../csv";
import { useSession } from "../session";
import { bare, fmtTime, hourlyBuckets } from "../util";
import type { AuditRow } from "../types";

const RANGES = [{ value: "1h", label: "Last hour", ms: 3_600_000 }, { value: "24h", label: "Last 24 hours", ms: 86_400_000 }, { value: "7d", label: "Last 7 days", ms: 7 * 86_400_000 }, { value: "30d", label: "Last 30 days", ms: 30 * 86_400_000 }, { value: "all", label: "All time", ms: 0 }];

function targetText(r: AuditRow): string {
  const label = auditTargetLabel(r);
  return `${r.targetKind}${label ? ` ${label}` : ""}${r.targetId ? ` · ${String(r.targetId).slice(0, 14)}` : ""}`;
}

export function Audit() {
  const s = useSession();
  // Device and other detail links can change the filters while the log is already open.
  const linked = s.nav?.section === "audit" ? s.nav.params : {};
  return <ScopedAudit key={JSON.stringify([s.account, s.org.id, linked.action, linked.target, linked.range])} session={s} linked={linked} />;
}

function ScopedAudit({ session: s, linked }: { session: ReturnType<typeof useSession>; linked: Record<string, string> }) {
  const org = bare(s.org.id);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [actor, setActor] = useState("");
  const [action, setAction] = useState(() => linked.action ?? "");
  const [range, setRange] = useState(() => RANGES.find((r) => r.value === linked.range)?.value ?? "24h");
  const [target, setTarget] = useState(() => linked.target ?? "");
  const [open, setOpen] = useState<AuditRow | null>(null);
  const dAction = useDebounced(action, 300);
  const dTarget = useDebounced(target, 200);
  const ms = RANGES.find((r) => r.value === range)!.ms;
  const [exporting, wrapExport] = useBusy();
  const exportInFlight = useRef(false);
  const filter = () => ({ actor: actor || undefined, action: dAction.trim() || undefined, target: dTarget.trim() || undefined, since: ms ? Date.now() - ms : undefined });
  // Newer portals filter by target too (PO5); older ones ignore it, so the loaded rows are filtered here as well.
  const queryKey = JSON.stringify([actor, dAction, dTarget, range]);
  const filterRevision = useRef(0);
  const renderedRevision = filterRevision.current;
  const changeFilter = (set: (value: string) => void) => (value: string) => {
    filterRevision.current++;
    set(value);
  };
  const audit = useResource(async () => ({ queryKey, rows: await api.audit(org, { ...filter(), limit: AUDIT_LIMIT }) }), [org, queryKey]);
  const settling = action !== dAction || target !== dTarget;
  const res = {
    ...audit,
    reload: () => {
      filterRevision.current++;
      return audit.reload();
    },
    data: !settling && audit.data?.queryKey === queryKey ? audit.data.rows : undefined,
    error: settling ? null : audit.error,
    set: (value: AuditRow[]) => audit.set({ queryKey, rows: value }),
  };
  const current = !settling && !res.loading && !res.error && res.data !== undefined;
  const rows = useMemo(() => (res.data ?? []).filter((r) => auditMatchesTarget(r, dTarget)), [res.data, dTarget]);
  const cutOff = (res.data?.length ?? 0) >= AUDIT_LIMIT;

  /** The portal's own export (up to AUDIT_EXPORT_MAX rows) when it has one, otherwise the rows shown. */
  const exportCsv = () => {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    return wrapExport(async () => {
      const isCurrent = () => active.current && renderedRevision === filterRevision.current;
      if (!isCurrent() || !current || !rows.length) return;
      const name = csvFileName("audit", s.org.name);
      let csv: string | null = null, server = false;
      try { csv = await api.auditCsvExport(org, { ...filter(), limit: AUDIT_EXPORT_MAX }); server = csv !== null; } catch { /* fall back to the rows on screen */ }
      if (!isCurrent()) return;
      if (csv === null) csv = auditCsv(rows, s.nameOf);
      const count = server ? Math.max(0, csvRecords(csv) - 1) : rows.length;
      const what = `${count} event${count === 1 ? "" : "s"}`;
      if (downloadText(name, csv)) { toast(server ? `Exported ${what} to ${name}` : `Exported the ${what} shown to ${name}`); return; }
      const copied = await copyText(csv);
      if (isCurrent()) toast(copied ? "Downloads are blocked here. Copied the CSV instead." : "Could not export. Try again from a full-page Portal view.", "error");
    }).finally(() => { exportInFlight.current = false; });
  };

  const hourly = useMemo(() => hourlyBuckets(rows.map((r) => r.at)), [rows]);
  const peak = Math.max(0, ...hourly);
  const peakAt = hourly.indexOf(peak);
  const peakHour = new Date(Date.now() - (23 - peakAt) * 3_600_000);

  const actorOptions = [{ value: "", label: "Anyone" }, ...s.people.map((p) => ({ value: p.userId, label: p.name || p.email }))];

  return (
    <Page>
      <PageHead title="Activity" sub="Every admin, member, agent and system action in this organisation. No secret values are ever logged." />
      <div class="portal-toolbar" role="search" aria-label="Filter activity">
        <Select ariaLabel="Who acted" width={190} value={actor} options={actorOptions} onChange={changeFilter(setActor)} />
        <SearchBox value={action} onInput={changeFilter(setAction)} placeholder="Filter by action, for example member or policy" />
        <SearchBox value={target} onInput={changeFilter(setTarget)} placeholder="Target, for example an email or app id" />
        <Select ariaLabel="Period" width={160} value={range} options={RANGES.map(({ value, label }) => ({ value, label }))} onChange={changeFilter(setRange)} />
        <Button icon="refresh" onClick={() => res.reload()}>Refresh</Button>
        <Button icon="download" disabled={!current || !rows.length || exporting} onClick={exportCsv} title={`Saves up to ${AUDIT_EXPORT_MAX.toLocaleString()} events with the same filters`}>{exporting ? "Exporting…" : "Export CSV"}</Button>
      </div>
      <Card style={{ padding: "var(--sp-3) var(--sp-4)", display: "flex", alignItems: "center", gap: "var(--sp-2) 18px", flexWrap: "wrap" }}>
        <div class="cap" style={{ width: 90 }}>Events per hour</div>
        <div style={{ flex: "1 1 200px", minWidth: 0, maxWidth: 360, overflow: "hidden" }}><Bars values={hourly} width={360} height={44} highlight={peak > 0 ? peakAt : undefined} /></div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{!current ? "Event count not confirmed" : peak > 0 ? `Peak ${peak} at ${peakHour.getHours().toString().padStart(2, "0")}:00` : "No events in the last 24 hours"}</div>
      </Card>
      {cutOff && <Note icon="info">Showing the latest <span class="num">{AUDIT_LIMIT}</span> events. Older ones match too: narrow the time range or the filters to reach them.</Note>}
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="history" title="No events match" sub="Widen the time range or clear the filters." />}>
        {() => rows.length === 0 ? <EmptyState icon="filter" title="No events about that target" sub={`None of the ${res.data?.length ?? 0} events loaded mention “${dTarget}”.`} action={<Button onClick={() => changeFilter(setTarget)("")}>Clear target filter</Button>} /> : (
          <div class="portal-table portal-audit">
          <div class="muted" aria-live="polite" style={{ fontSize: textPx(11.5), marginBottom: "var(--sp-15)" }}><span class="num">{rows.length}</span> event{rows.length === 1 ? "" : "s"}{dTarget.trim() ? ` about “${dTarget.trim()}”` : ""}. Select a row for its details.</div>
          <Table label="Audit events" rows={rows} onRowClick={setOpen} selected={(r) => r.id === open?.id} columns={[
            { key: "t", title: "Time", width: 130, render: (r) => <span class="num muted">{fmtTime(r.at)}</span> },
            { key: "a", title: "Actor", width: 200, render: (r) => r.actorKind === "user" && r.actorUserId ? <Who name={r.actor?.name ?? s.nameOf(r.actorUserId)} size={22} /> : <Pill kind={r.actorKind === "agent" ? "agent" : "neutral"}>{r.actorKind === "agent" ? "Agent" : "System"}</Pill> },
            { key: "d", title: "Did", render: (r) => <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{r.action}</span> },
            { key: "w", title: "What", render: (r) => <span class="muted">{targetText(r)}</span> },
            { key: "o", title: <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Details</span>, width: 44, render: (r) => <IconButton icon="right" label={`Details of ${r.action} at ${fmtTime(r.at)}`} onClick={(e) => { e.stopPropagation(); setOpen(r); }} /> },
          ]} />
          </div>
        )}
      </Async>
      {open && (
        <Sheet title={`Event ${open.id.slice(0, 12)}`} sub={`${open.action} · ${fmtTime(open.at)}`} onClose={() => setOpen(null)}
          footer={<CopyButton text={JSON.stringify(open, null, 2)} label="Copy details" />}>
          <pre class="mono" style={{ margin: 0, padding: "var(--sp-3) var(--sp-35)", borderRadius: "var(--r-lg)", background: "var(--wash)", fontSize: "var(--fs-sm)", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(open, null, 2)}</pre>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}><Icon name="lock" size={12} /> Secret values are never written to the activity log.</div>
        </Sheet>
      )}
    </Page>
  );
}
