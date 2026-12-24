import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Bars, Button, Card, Chip, ChipGroup, Icon, IconButton, KV, Pill, Select, Sheet, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, Note, Page, SearchBox, copyText, downloadText, toast, useBusy, useDebounced, useResource, Who, PageHead } from "../kitx";
import { AUDIT_EXPORT_MAX, AUDIT_LIMIT, AUDIT_MAX } from "../portal";
import { auditCsv, auditMatchesTarget, csvFileName, csvRecords } from "../csv";
import { useSession } from "../session";
import { bare, fmtTime, hourlyBuckets, plural } from "../util";
import { auditAbout, auditWords, byDay, dayWords, timeWords, type AuditNames } from "../adminWords";
import { AUDIT_GROUPS, auditGroup, auditGroupCounts, matchesAction, serverAction, serverTarget, type AuditGroup } from "../auditFilter";
import { usePackageNames } from "./common";
import type { AuditRow } from "../types";
import "./admin.css";

const RANGES = [{ value: "1h", label: "Last hour", ms: 3_600_000 }, { value: "24h", label: "Last 24 hours", ms: 86_400_000 }, { value: "7d", label: "Last 7 days", ms: 7 * 86_400_000 }, { value: "30d", label: "Last 30 days", ms: 30 * 86_400_000 }, { value: "all", label: "All time", ms: 0 }];

/** The recorded target ("task tsk_01a2…"), for the tooltip and Technical details: the table itself says names, not ids. */
const targetText = (r: AuditRow): string => [r.targetKind, r.targetId].filter(Boolean).join(" ");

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
  const [group, setGroup] = useState<AuditGroup>("all");
  const [open, setOpen] = useState<AuditRow | null>(null);
  const dAction = useDebounced(action, 300);
  const dTarget = useDebounced(target, 200);
  const ms = RANGES.find((r) => r.value === range)!.ms;
  const [exporting, wrapExport] = useBusy();
  const exportInFlight = useRef(false);
  // The portal filters by its own terms; words, names and emails are looked for here, in as many events as it will send at once.
  const askAction = serverAction(dAction, linked.action), askTarget = serverTarget(dTarget, linked.target);
  const searching = (!!dAction.trim() && !askAction) || (!!dTarget.trim() && !askTarget);
  const limit = searching ? AUDIT_MAX : AUDIT_LIMIT;
  const filter = () => ({ actor: actor || undefined, action: askAction, target: askTarget, since: ms ? Date.now() - ms : undefined });
  const queryKey = JSON.stringify([actor, askAction, askTarget, range, limit]);
  const filterRevision = useRef(0);
  const renderedRevision = filterRevision.current;
  const changeFilter = (set: (value: string) => void) => (value: string) => {
    filterRevision.current++;
    set(value);
  };
  const audit = useResource(async () => ({ queryKey, rows: await api.audit(org, { ...filter(), limit }) }), [org, queryKey]);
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
  const loaded = res.data ?? [];
  const appName = usePackageNames(loaded.flatMap((r) => typeof r.detail?.packageId === "string" && r.targetKind === "listing" ? [r.detail.packageId] : []));
  // The portal records people, workspaces and projects by id alone; the session knows their names.
  const known: AuditNames = (kind, id) => {
    if (!id) return "";
    if (kind === "user") { const name = s.nameOf(id); return name === "Someone" ? "" : name; }
    const workspaces = s.org.workspaces ?? [];
    if (kind === "workspace") return workspaces.find((w) => bare(w.id) === bare(id))?.name ?? "";
    if (kind === "project") return workspaces.flatMap((w) => w.projects).find((p) => bare(p.id) === bare(id))?.name ?? "";
    return "";
  };
  const about = (r: AuditRow) => auditAbout(r, appName, known);
  // Older portals ignore `target`, so the rows are always checked against it here as well.
  const matched = loaded.filter((r) => (!!askAction || matchesAction(r.action, dAction)) && auditMatchesTarget(r, dTarget, dTarget.trim() ? about(r) : ""));
  // The chips keep their last counts while a changed filter loads, so the row under the pointer does not jump away.
  const counts = useRef(auditGroupCounts([]));
  if (res.data !== undefined) counts.current = auditGroupCounts(matched);
  const chips = AUDIT_GROUPS.filter((g) => g.value === "all" || g.value === group || counts.current[g.value] > 0);
  const rows = group === "all" ? matched : matched.filter((r) => auditGroup(r.action) === group);
  const pickGroup = (next: AuditGroup) => { filterRevision.current++; setGroup(next); };
  const cutOff = loaded.length >= limit;
  const filtered = !!actor || !!action.trim() || !!target.trim() || group !== "all";
  const clearFilters = () => { filterRevision.current++; setActor(""); setAction(""); setTarget(""); setGroup("all"); };
  const clearButton = filtered ? <Button onClick={clearFilters}>Clear filters</Button> : undefined;

  /** The portal can apply neither a search for words nor a kind chip, so then the export is what the page shows. */
  const shownOnly = searching || group !== "all";
  /** The portal's own export (up to AUDIT_EXPORT_MAX rows) when it can apply the same filters, otherwise the rows shown. */
  const exportCsv = () => {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    return wrapExport(async () => {
      const isCurrent = () => active.current && renderedRevision === filterRevision.current;
      if (!isCurrent() || !current || !rows.length) return;
      const name = csvFileName("audit", s.org.name);
      let csv: string | null = null, server = false;
      if (!shownOnly) {
        try { csv = await api.auditCsvExport(org, { ...filter(), limit: AUDIT_EXPORT_MAX }); server = csv !== null; } catch { /* fall back to the rows on screen */ }
      }
      if (!isCurrent()) return;
      if (csv === null) csv = auditCsv(rows, s.nameOf);
      const count = server ? Math.max(0, csvRecords(csv) - 1) : rows.length;
      const what = `${count} event${count === 1 ? "" : "s"}`;
      if (downloadText(name, csv)) { toast(server ? `Exported ${what} to ${name}` : `Exported the ${what} shown to ${name}`); return; }
      const copied = await copyText(csv);
      if (isCurrent()) toast(copied ? "Downloads are blocked here. Copied the CSV instead." : "Could not export. Try again from a full-page Portal view.", "error");
    }).finally(() => { exportInFlight.current = false; });
  };

  const hourly = hourlyBuckets(rows.map((r) => r.at));
  const peak = Math.max(0, ...hourly);
  const peakAt = hourly.indexOf(peak);
  const peakHour = new Date(Date.now() - (23 - peakAt) * 3_600_000);

  const actorOptions = [{ value: "", label: "Anyone" }, ...s.people.map((p) => ({ value: p.userId, label: p.name || p.email }))];

  return (
    <Page>
      <PageHead title="Activity" sub="Every admin, member, agent and system action in this organisation. No secret values are ever logged."
        right={<><IconButton icon="refresh" label="Refresh" onClick={() => res.reload()} />
          <Button icon="download" disabled={!current || !rows.length || exporting} onClick={exportCsv} title={shownOnly ? "Saves the events shown" : `Saves up to ${AUDIT_EXPORT_MAX.toLocaleString()} events with the same filters`}>{exporting ? "Exporting…" : "Export CSV"}</Button></>} />
      <div class="portal-toolbar" role="search" aria-label="Filter activity">
        <Select ariaLabel="Who" width={150} value={actor} options={actorOptions} onChange={changeFilter(setActor)} />
        <SearchBox value={action} onInput={changeFilter(setAction)} placeholder="Filter by action" />
        <SearchBox value={target} onInput={changeFilter(setTarget)} placeholder="Filter by name or email" />
        <Select ariaLabel="Time range" width={140} value={range} options={RANGES.map(({ value, label }) => ({ value, label }))} onChange={changeFilter(setRange)} />
      </div>
      {/* One kind of activity needs no choice between kinds. */}
      {(chips.length > 2 || group !== "all") && <ChipGroup label="Kind of activity">
        {chips.map((g) => <Chip key={g.value} pressed={group === g.value} count={counts.current[g.value]} onClick={() => pickGroup(g.value)}>{g.label}</Chip>)}
      </ChipGroup>}
      <Card style={{ padding: "var(--sp-3) var(--sp-4)", display: "flex", alignItems: "center", gap: "var(--sp-2) 18px", flexWrap: "wrap" }}>
        <div class="cap adm-keep">Events per hour</div>
        <div style={{ flex: "1 1 200px", minWidth: 0, maxWidth: 360, overflow: "hidden", display: "flex", justifyContent: "flex-end" }}><Bars values={hourly} width={360} height={44} highlight={peak > 0 ? peakAt : undefined} /></div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{!current ? "Event count not confirmed" : peak > 0 ? `Peak ${peak} at ${new Date(peakHour.setMinutes(0, 0, 0)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : "No events in the last 24 hours"}</div>
      </Card>
      {cutOff && <Note icon="info">{searching
        ? <>Looked through the latest <span class="num">{limit.toLocaleString()}</span> events. There may be older ones: pick a person or a shorter time range to reach them.</>
        : <>Showing the latest <span class="num">{limit}</span> events. Older ones match too: narrow the time range or the filters to reach them.</>}</Note>}
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="history" title="No events match" sub={filtered ? "Widen the time range or clear the filters." : "Widen the time range to see older ones."} action={clearButton} />}>
        {() => rows.length === 0 && matched.length > 0 ? <EmptyState icon="filter" title="No events of this kind" sub="The time range and filters above still match events of other kinds." action={<Button onClick={() => pickGroup("all")}>Show all kinds</Button>} />
          : rows.length === 0 ? <EmptyState icon="filter" title="No events match" sub={`None of the ${loaded.length.toLocaleString()} events loaded mention “${[dAction, dTarget].map((t) => t.trim()).filter(Boolean).join("” and “")}”.`} action={clearButton} /> : (
          <div class="portal-table portal-audit">
          <div class="muted adm-table-note" aria-live="polite"><span class="num">{rows.length}</span> event{rows.length === 1 ? "" : "s"}{dTarget.trim() ? ` about “${dTarget.trim()}”` : ""}. Select a row for its details.</div>
          {byDay(rows).map((d, i) => <section key={d.day} class="adm-day" aria-label={dayWords(d.day)}>
          <h2 class="adm-day-head">{dayWords(d.day)} <span class="num muted">{plural(d.rows.length, "event")}</span></h2>
          {/* The first table names the columns; the others line up under it and keep theirs for a screen reader. */}
          <div class={i ? "adm-day-more" : undefined}><Table label={`Audit events, ${dayWords(d.day)}`} rows={d.rows} onRowClick={setOpen} selected={(r) => r.id === open?.id} columns={[
            { key: "t", title: "Time", width: 130, render: (r) => <span class="num muted" title={fmtTime(r.at)}>{timeWords(r.at)}</span> },
            { key: "a", title: "Who", width: 190, render: (r) => r.actorKind === "user" && r.actorUserId ? <Who name={r.actor?.name ?? s.nameOf(r.actorUserId)} size={22} /> : <Pill kind={r.actorKind === "agent" ? "agent" : "neutral"}>{r.actorKind === "agent" ? "Agent" : "System"}</Pill> },
            { key: "d", title: "Did", render: (r) => <span title={r.action}>{auditWords(r.action)}</span> },
            { key: "w", title: "What", render: (r) => <span class="muted" title={`${about(r)} · ${targetText(r)}`}>{about(r)}</span> },
            { key: "o", title: <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Details</span>, width: 44, render: (r) => <IconButton icon="right" label={`Details of ${auditWords(r.action)} at ${fmtTime(r.at)}`} onClick={(e) => { e.stopPropagation(); setOpen(r); }} /> },
          ]} /></div>
          </section>)}
          </div>
        )}
      </Async>
      {open && (
        <Sheet title={auditWords(open.action)} sub="Activity" onClose={() => setOpen(null)}
          footer={<CopyButton text={JSON.stringify(open, null, 2)} label="Copy details" />}>
          <KV keyWidth={80} rows={[
            ["Who", open.actorKind === "user" ? <Who name={open.actor?.name ?? s.nameOf(open.actorUserId)} size={20} /> : open.actorKind === "agent" ? "Agent" : "System"],
            ["What", about(open)],
            ["When", `${fmtTime(open.at)} (${ago(open.at)})`],
          ]} />
          <details class="adm-tech">
            <summary>Technical details</summary>
          <pre class="mono" style={{ margin: 0, padding: "var(--sp-3) var(--sp-35)", borderRadius: "var(--r-lg)", background: "var(--wash)", fontSize: "var(--fs-sm)", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(open, null, 2)}</pre>
          </details>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}><Icon name="lock" size={12} /> Secret values are never written to the activity log.</div>
        </Sheet>
      )}
    </Page>
  );
}
