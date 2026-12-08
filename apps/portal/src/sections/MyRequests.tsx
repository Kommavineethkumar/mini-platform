import { useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Pill, Segmented, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Page, RiskPill, StatusPill, confirmDialog, run, useResource, PageHead } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { scopeLabel, usePackageNames } from "./common";
import { RunHandoffs } from "./RunHandoffs";
import { SUBMISSION_FILTERS, filterSubmissions, submissionCounts, type SubmissionFilter } from "../submissionfilter";

export function MyRequests() {
  const s = useSession();
  const org = bare(s.org.id);
  const [tab, setTab] = useState<"submissions" | "agent" | "handoffs">("submissions");
  const [filter, setFilter] = useState<SubmissionFilter>("all");
  const subs = useResource(async () => (await api.orgListings(org)).filter((l) => l.requestedBy === s.me.user.id).sort((a, b) => b.requestedAt - a.requestedAt), [org]);
  const agent = useResource(async () => (await api.agentRequests(org)).filter((r) => r.userId === s.me.user.id).sort((a, b) => b.createdAt - a.createdAt), [org]);
  const nameOf = usePackageNames((subs.data ?? []).filter((l) => !l.name).map((l) => l.packageId));
  const waiting = (subs.data ?? []).filter((l) => l.status === "pending").length + (agent.data ?? []).filter((r) => r.status === "pending").length;

  return (
    <Page>
      <PageHead title="My requests" sub={waiting ? `${waiting} waiting on an admin` : "What you have sent to your organisation, and what came of it."}
        right={<Segmented label="Kind" value={tab} onChange={setTab} items={[{ value: "submissions", label: "My submissions" }, { value: "agent", label: "Agent requests" }, { value: "handoffs", label: "Run handoffs" }]} />} />
      {tab === "submissions" ? (
        <Async res={subs} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="upload" title="No submissions" sub="Apps you publish to a project, workspace or the organisation wait here for an approver." />}>
          {(all) => { const counts = submissionCounts(all); const rows = filterSubmissions(all, filter); return (<>
            <ChipGroup label="Status">
              {SUBMISSION_FILTERS.map((f) => <Chip key={f.value} pressed={filter === f.value} onClick={() => setFilter(f.value)}>{f.label} {counts[f.value]}</Chip>)}
            </ChipGroup>
            <Table rows={rows} empty={<EmptyState icon="upload" title="Nothing here" sub="No submission has this status." />} columns={[
              { key: "app", title: "App", render: (l) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{l.name ?? nameOf(l.packageId)}</b> },
              { key: "v", title: "Version", width: 90, render: (l) => <span class="mono">{l.version}</span> },
              { key: "scope", title: "For", render: (l) => scopeLabel(s, l.scopeKind, l.scopeId) },
              { key: "status", title: "Status", width: 120, render: (l) => <StatusPill status={l.status} /> },
              { key: "note", title: "Note from reviewer", render: (l) => <span class="muted">{l.note ?? ""}</span> },
              { key: "at", title: "Sent", width: 100, render: (l) => <span class="muted">{ago(l.requestedAt)}</span> },
              { key: "act", title: "", width: 90, align: "right", render: (l) => l.status === "pending" ? <Button size="sm" onClick={async () => {
                if (!(await confirmDialog({ title: `Withdraw ${l.name ?? nameOf(l.packageId)}?`, body: "It leaves the review queue. You can submit it again later.", confirmLabel: "Withdraw" }))) return;
                await run({ done: "Submission withdrawn" }, () => api.withdrawListing(l.id), subs.reload);
              }}>Withdraw</Button> : null },
            ]} />
          </>); }}
        </Async>
      ) : tab === "handoffs" ? (
        <RunHandoffs key={JSON.stringify([s.account, org])} account={s.account} org={org} />
      ) : (
        <Async res={agent} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="agent" title="No agent requests" sub="When your agent needs an admin's approval, the request is routed there and shows up here." />}>
          {(rows) => (
            <Table rows={rows} columns={[
              { key: "what", title: "Request", render: (r) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{r.summary}</b> },
              { key: "risk", title: "Risk", width: 90, render: (r) => <RiskPill risk={r.risk} /> },
              { key: "status", title: "Status", width: 120, render: (r) => r.status === "pending" ? <Pill kind="warn" dot>Waiting</Pill> : <StatusPill status={r.status} /> },
              { key: "note", title: "Note from admin", render: (r) => <span class="muted">{r.note ?? ""}</span> },
              { key: "at", title: "Sent", width: 100, render: (r) => <span class="muted">{ago(r.createdAt)}</span> },
            ]} />
          )}
        </Async>
      )}
    </Page>
  );
}
