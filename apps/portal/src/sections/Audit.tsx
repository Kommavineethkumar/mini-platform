import { useMemo, useState } from "preact/hooks";
import { Bars, Button, Card, Icon, PageHead, Pill, Select, Sheet, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, Page, SearchBox, useDebounced, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, fmtTime, hourlyBuckets } from "../util";
import type { AuditRow } from "../types";

const RANGES = [{ value: "1h", label: "Last hour", ms: 3_600_000 }, { value: "24h", label: "Last 24 hours", ms: 86_400_000 }, { value: "7d", label: "Last 7 days", ms: 7 * 86_400_000 }, { value: "30d", label: "Last 30 days", ms: 30 * 86_400_000 }, { value: "all", label: "All time", ms: 0 }];

function targetText(r: AuditRow): string {
  const d = r.detail ?? {};
  const label = d.name ?? d.email ?? d.title ?? d.summary ?? d.area ?? "";
  return `${r.targetKind}${label ? ` ${label}` : ""}${r.targetId ? ` · ${String(r.targetId).slice(0, 14)}` : ""}`;
}

export function Audit() {
  const s = useSession();
  const org = bare(s.org.id);
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [range, setRange] = useState("24h");
  const [open, setOpen] = useState<AuditRow | null>(null);
  const dAction = useDebounced(action, 300);
  const ms = RANGES.find((r) => r.value === range)!.ms;
  const res = useResource(() => api.audit(org, { actor: actor || undefined, action: dAction.trim() || undefined, since: ms ? Date.now() - ms : undefined, limit: 300 }), [org, actor, dAction, range]);

  const hourly = useMemo(() => hourlyBuckets((res.data ?? []).map((r) => r.at)), [res.data]);
  const peak = Math.max(0, ...hourly);
  const peakAt = hourly.indexOf(peak);
  const peakHour = new Date(Date.now() - (23 - peakAt) * 3_600_000);

  const actorOptions = [{ value: "", label: "Anyone" }, ...s.people.map((p) => ({ value: p.userId, label: p.name || p.email }))];

  return (
    <Page>
      <PageHead title="Audit log" sub="Every admin, member, agent and system action in this organisation. No secret values are ever logged." />
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Select label="" width={190} value={actor} options={actorOptions} onChange={setActor} />
        <SearchBox value={action} onInput={setAction} placeholder="Action, for example member. or policy.publish" />
        <Select label="" width={160} value={range} options={RANGES.map(({ value, label }) => ({ value, label }))} onChange={setRange} />
        <Button icon="refresh" onClick={() => res.reload()}>Refresh</Button>
      </div>
      <Card style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 18 }}>
        <div class="cap" style={{ width: 90 }}>Events per hour</div>
        <Bars values={hourly} width={360} height={44} highlight={peak > 0 ? peakAt : undefined} />
        <div class="muted" style={{ fontSize: 12 }}>{peak > 0 ? `Peak ${peak} at ${peakHour.getHours().toString().padStart(2, "0")}:00` : "No events in the last 24 hours"}</div>
      </Card>
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="history" title="No events match" sub="Widen the time range or clear the filters." />}>
        {(rows) => (
          <Table rows={rows} onRowClick={setOpen} selected={(r) => r.id === open?.id} columns={[
            { key: "t", title: "Time", width: 130, render: (r) => <span class="num muted">{fmtTime(r.at)}</span> },
            { key: "a", title: "Actor", width: 200, render: (r) => r.actorKind === "user" && r.actorUserId ? <Who name={r.actor?.name ?? s.nameOf(r.actorUserId)} size={22} /> : <Pill kind={r.actorKind === "agent" ? "agent" : "neutral"}>{r.actorKind === "agent" ? "Agent" : "System"}</Pill> },
            { key: "d", title: "Did", render: (r) => <span class="mono" style={{ fontSize: 12 }}>{r.action}</span> },
            { key: "w", title: "What", render: (r) => <span class="muted">{targetText(r)}</span> },
          ]} />
        )}
      </Async>
      {open && (
        <Sheet title={`Event ${open.id.slice(0, 12)}`} sub={`${open.action} · ${fmtTime(open.at)}`} onClose={() => setOpen(null)}
          footer={<CopyButton text={JSON.stringify(open, null, 2)} label="Copy JSON" />}>
          <pre class="mono" style={{ margin: 0, padding: "12px 14px", borderRadius: 10, background: "var(--wash)", fontSize: 12, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(open, null, 2)}</pre>
          <div class="muted" style={{ fontSize: 12 }}><Icon name="lock" size={12} /> Secret values are never written to the audit log.</div>
        </Sheet>
      )}
    </Page>
  );
}
