import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, ChipGroup, KV, ListRow, Pill, Section, Segmented, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Page, RiskPill, StatusPill, confirmDialog, toast, useResource, PageHead } from "../kitx";
import { useNarrow } from "../fitTable";
import { useSession } from "../session";
import { toPortalError } from "../host";
import { bare, fmtDate, plural } from "../util";
import { KIND_ICON, KIND_LABEL, STATE_LABEL, STATE_TONE, followUpNames, fromAccess, fromDevices, fromListings, myDevices, newestFirst, withdrawWorkspaceAccess, type MyRequest } from "../myRequests";
import { canOpenSection } from "../perms";
import { mayStart } from "../answerHere";
import { meOf } from "./answerParts";
import { checkWorkspaceRequest, workspaceAccess } from "../workspaceAccess";
import { scopeLabel, usePackageNames } from "./common";
import { RunHandoffs } from "./RunHandoffs";
import { useWaiting } from "../waiting";
import { MyAiSpend } from "./MyAiSpend";
import { Fold } from "../fold";
import { AGENT_STATUS, SUBMISSION_STATUS, statusChoices, statusPicked, type StatusChoice } from "../submissionfilter";
import type { AgentRequest, Listing } from "../types";
import { answered, Arrive, Panel, Rows, TableRows, List } from "../moves";

export function MyRequests() {
  const s = useSession();
  return <ScopedMyRequests key={JSON.stringify([s.account, s.me.user.id, s.org.id])} />;
}

function ScopedMyRequests() {
  const s = useSession();
  const org = bare(s.org.id);
  const [tab, setTab] = useState<"all" | "submissions" | "agent" | "handoffs">(s.nav.params.tab === "agent" || s.nav.params.tab === "handoffs" ? s.nav.params.tab : "all");
  useEffect(() => { if (s.nav.params.tab === "agent" || s.nav.params.tab === "handoffs") setTab(s.nav.params.tab); }, [s.nav]);
  // One pick for every list here: looking at what still waits stays that way from one kind to the next.
  const [status, setStatus] = useState("");
  // In a narrow pane the tabs scroll: one opened by a link is brought into sight.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => { if (tab === "handoffs") tabs.current?.querySelector('[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [tab]);
  const offered = useWaiting().offers.waiting.length;
  // Under 600 px what was asked, its state and its button keep the row; the rest goes under the name.
  const [box, narrow] = useNarrow();
  const [withdrawalChecks, setWithdrawalChecks] = useState<Record<string, string>>({});
  const rememberWithdrawal = (key: string, notice: string) => setWithdrawalChecks(current => ({ ...current, [key]: notice }));
  const subs = useResource(async () => (await api.orgListings(org)).filter((l) => l.requestedBy === s.me.user.id).sort((a, b) => b.requestedAt - a.requestedAt), [org]);
  const agent = useResource(async () => (await api.agentRequests(org)).filter((r) => r.userId === s.me.user.id).sort((a, b) => b.createdAt - a.createdAt), [org]);
  // Each source may fail on its own (an older portal, a signed-out device list) without blanking the rest.
  const asked = useResource(async () => {
    const [access, devices] = await Promise.all([workspaceAccess(s.account, org).catch(() => undefined), myDevices(s.account).catch(() => undefined)]);
    return { access, devices };
  }, [s.account, org], false, ["members"]);
  const nameOf = usePackageNames((subs.data ?? []).filter((l) => !l.name).map((l) => l.packageId));
  const withdraw = (l: Listing) => l.status === "pending" ? <SubmissionWithdraw key={JSON.stringify([l.id, l.version, l.scopeKind, l.scopeId, l.name])} account={s.account} id={l.id}
    name={l.name ?? nameOf(l.packageId)} onChanged={subs.reload} /> : null;
  const agentStatus = (r: AgentRequest) => r.status === "pending" ? <Pill kind="warn" dot>Waiting</Pill> : <StatusPill status={r.status} />;
  const accessFresh = !asked.loading && !asked.error && asked.data?.access;
  const submitted = !subs.loading && !subs.error ? subs.data : undefined;
  const agentRequests = !agent.loading && !agent.error ? agent.data : undefined;
  const accessWaiting = (accessFresh ? accessFresh.mine : []).filter(r =>
    r.status === "pending" && !requestReceiptState(withdrawalChecks[workspaceCheckKey(r.workspaceId, r.id)])).length;
  const waiting = (submitted ?? []).filter(l => l.status === "pending").length
    + (agentRequests ?? []).filter(r => r.status === "pending").length + accessWaiting;
  const waitingComplete = !!accessFresh && submitted !== undefined && agentRequests !== undefined;
  const everything = (d: NonNullable<typeof asked.data>): MyRequest[] => newestFirst([
    ...fromAccess([...(d.access?.mine ?? []), ...(d.access?.recentWithdrawals ?? [])], (id) => d.access?.available.find((a) => a.workspaceId === id)?.approvers ?? []),
    ...fromListings(subs.data ?? [], (l) => l.name ?? nameOf(l.packageId)),
    ...fromDevices(d.devices ?? []),
  ]);
  const reloadAll = async () => { await Promise.all([asked.reload(), subs.reload()]); };

  return (
    <Page>
      <PageHead title="Requests" sub={waiting ? `${waitingComplete ? "" : "At least "}${waiting} waiting on an admin` : "What you have sent to your organisation, and what came of it."} />
      <div ref={tabs} class="portal-subtabs"><Segmented label="Kind" value={tab} onChange={setTab} items={[{ value: "all", label: "All requests" }, { value: "submissions", label: "My submissions" }, { value: "agent", label: "Asked by my agent" }, { value: "handoffs", label: offered ? `Handed-over work (${offered})` : "Handed-over work" }]} /></div>
      <MyAiSpend org={org} />
      <Panel shows={tab} box={box}>
      {tab === "all" ? (
        <Async res={asked}>
          {(d) => {
            const rows = everything(d);
            const loading = asked.loading || subs.loading;
            const unavailable = [
              ...(!d.access ? ["workspace access requests"] : []),
              ...(!d.devices ? ["device requests"] : []),
              ...(subs.error ? ["app submissions"] : []),
            ];
            return <>
              {unavailable.length > 0 && <Banner tone="warn" action={<Button size="sm" disabled={loading} onClick={() => void reloadAll()}>Retry request lists</Button>}>
                Could not load {unavailable.join(", ")}.
              </Banner>}
              {rows.length > 0 ? <AllRequests rows={rows} account={s.account} org={org} accessReady={!!accessFresh} withdrawalChecks={withdrawalChecks} rememberWithdrawal={rememberWithdrawal} status={status} setStatus={setStatus} onChanged={reloadAll} />
                : loading ? <p role="status">Loading request lists…</p>
                : unavailable.length === 0 ? <EmptyState icon="send" title="No workspace, app or device requests"
                  sub={agentRequests?.length ? "What your agent asked for is under Asked by my agent."
                    : "Requests to join a workspace, apps you submit and devices waiting for approval show up here."} />
                : null}
            </>;
          }}
        </Async>
      ) : tab === "submissions" ? (
        <Async res={subs} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="upload" title="No submissions" sub="Apps you publish to a project, workspace or the organisation wait here for an approver." />}>
          {(all) => { const choices = statusChoices(all.map((l) => l.status), SUBMISSION_STATUS), picked = statusPicked(status, choices); const rows = picked ? all.filter((l) => l.status === picked) : all; return (<>
            <StatusChips choices={choices} value={picked} total={all.length} onChange={setStatus} />
            <TableRows keys={rows.map((l) => l.id)} view={picked}><Table label="My submissions" rows={rows} columns={narrow ? [
              { key: "app", title: "App", render: (l: Listing) => <div class="portal-cell"><b>{l.name ?? nameOf(l.packageId)}</b><span class="muted">{l.version} · {scopeLabel(s, l.scopeKind, l.scopeId)} · {ago(l.requestedAt)}</span>{l.note && <span class="muted">Note: {l.note}</span>}</div> },
              { key: "status", title: "Status", width: 104, render: (l: Listing) => <StatusPill status={l.status} /> },
              { key: "act", title: <span class="sr-only">Actions</span>, width: 90, align: "right", render: withdraw },
            ] : [
              { key: "app", title: "App", render: (l) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{l.name ?? nameOf(l.packageId)}</b> },
              { key: "v", title: "Version", width: 90, render: (l) => <span class="mono">{l.version}</span> },
              { key: "scope", title: "For", render: (l) => scopeLabel(s, l.scopeKind, l.scopeId) },
              { key: "status", title: "Status", width: 120, render: (l) => <StatusPill status={l.status} /> },
              { key: "note", title: "Note from reviewer", render: (l) => <span class="muted">{l.note ?? ""}</span> },
              { key: "at", title: "Sent", width: 100, render: (l) => <span class="muted">{ago(l.requestedAt)}</span> },
              { key: "act", title: <span class="sr-only">Actions</span>, width: 90, align: "right", render: withdraw },
            ]} /></TableRows>
          </>); }}
        </Async>
      ) : tab === "handoffs" ? (
        <RunHandoffs key={JSON.stringify([s.account, org])} account={s.account} org={org} />
      ) : (
        <Async res={agent} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="agent" title="Your agent has asked for nothing" sub="When it needs an admin's approval, you can see here what came of it." />}>
          {(all) => { const choices = statusChoices(all.map((r) => r.status), AGENT_STATUS), picked = statusPicked(status, choices); return (<>
            <StatusChips choices={choices} value={picked} total={all.length} onChange={setStatus} />
            <Table label="Asked by my agent" rows={picked ? all.filter((r) => r.status === picked) : all} columns={narrow ? [
              { key: "what", title: "Request", render: (r: AgentRequest) => <div class="portal-cell"><b>{r.summary}</b><span class="muted">{ago(r.createdAt)}</span>{r.note && <span class="muted">Note: {r.note}</span>}</div> },
              { key: "risk", title: "Risk", width: 76, render: (r: AgentRequest) => <RiskPill risk={r.risk} /> },
              { key: "status", title: "Status", width: 104, render: agentStatus },
            ] : [
              { key: "what", title: "Request", render: (r) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{r.summary}</b> },
              { key: "risk", title: "Risk", width: 90, render: (r) => <RiskPill risk={r.risk} /> },
              { key: "status", title: "Status", width: 120, render: agentStatus },
              { key: "note", title: "Note from admin", render: (r) => <span class="muted">{r.note ?? ""}</span> },
              { key: "at", title: "Sent", width: 100, render: (r) => <span class="muted">{ago(r.createdAt)}</span> },
            ]} />
          </>); }}
        </Async>
      )}
      </Panel>
    </Page>
  );
}

/** All, then each status that has something, with counts; nothing while there is nothing to choose between. */
function StatusChips({ choices, value, total, onChange }: { choices: StatusChoice[]; value: string; total: number; onChange: (v: string) => void }) {
  if (choices.length < 2) return null;
  return <ChipGroup label="Status">
    <Chip pressed={value === ""} count={total} onClick={() => onChange("")}>All</Chip>
    {choices.map((c) => <Chip key={c.value} pressed={value === c.value} count={c.n} onClick={() => onChange(c.value)}>{c.label}</Chip>)}
  </ChipGroup>;
}

async function finishListingWithdrawal(account: string, id: string, signal: AbortSignal, done: string, onChanged: () => Promise<void>) {
  try {
    await api.withdrawListing(id, account);
    if (!signal.aborted) { toast(done, "ok"); answered(); await onChanged(); }
  } catch (e) {
    if (!signal.aborted) toast(toPortalError(e).message, "error");
  }
}

function SubmissionWithdraw({ account, id, name, onChanged }: { account: string; id: string; name: string; onChanged: () => Promise<void> }) {
  const review = useRef<AbortController>();
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => () => review.current?.abort(), []);
  const withdraw = async () => {
    if (review.current) return;
    const scope = new AbortController();
    review.current = scope;
    setBusy(true);
    try {
      const ok = await confirmDialog({ title: `Withdraw ${name}?`, body: "It leaves the review queue. You can submit it again later.", confirmLabel: "Withdraw", signal: scope.signal });
      if (ok && !scope.signal.aborted) await finishListingWithdrawal(account, id, scope.signal, "Submission withdrawn", onChanged);
    } finally {
      review.current = undefined;
      if (!scope.signal.aborted) setBusy(false);
    }
  };
  return <Button size="sm" disabled={busy} onClick={() => void withdraw()}>Withdraw</Button>;
}

/** Everything the person asked, newest first; choosing one shows what is known about it and what they can do. */
function AllRequests({ rows, account, org, accessReady, withdrawalChecks, rememberWithdrawal, status, setStatus, onChanged }: { rows: MyRequest[]; status: string; setStatus: (v: string) => void; account: string; org: string; accessReady: boolean; withdrawalChecks: Record<string, string>; rememberWithdrawal: (key: string, notice: string) => void; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const entries = rows.map((r) => {
    const w = r.withdraw;
    const receipt = r.state === "pending" && w?.kind === "workspace"
      ? requestReceiptState(withdrawalChecks[workspaceCheckKey(w.workspaceId, w.id)]) : undefined;
    return { r, state: receipt ?? r.state };
  });
  const choices = statusChoices(entries.map((e) => e.state), STATE_LABEL), picked = statusPicked(status, choices);
  const shown = picked ? entries.filter((e) => e.state === picked) : entries;
  const chosen = shown.find((e) => e.r.key === open)?.r;
  const checkKey = chosen?.withdraw?.kind === "workspace" ? workspaceCheckKey(chosen.withdraw.workspaceId, chosen.withdraw.id) : "";
  // With a status picked, that is the whole list; without one, what is over folds away under what still waits.
  const waiting = picked ? shown : entries.filter((e) => e.state === "pending");
  const closed = picked ? [] : entries.filter((e) => e.state !== "pending");
  const line = ({ r, state }: typeof entries[number]) => (
    <li key={r.key}>
      <ListRow icon={KIND_ICON[r.kind]} title={r.title} sub={[KIND_LABEL[r.kind], r.askedAt ? ago(r.askedAt) : ""].filter(Boolean).join(" · ")}
        trail={<Pill kind={STATE_TONE[state]} dot>{STATE_LABEL[state]}</Pill>}
        selected={r.key === open} onClick={() => setOpen(r.key === open ? null : r.key)} />
    </li>
  );
  return (<>
    <StatusChips choices={choices} value={picked} total={entries.length} onChange={setStatus} />
    <Rows as="section" rows="li" view={picked} keys={[...waiting, ...closed].map((e) => e.r.key)} aria-label="My requests">
      {waiting.length > 0 && <List class="portal-list gap">{waiting.map(line)}</List>}
      {closed.length > 0 && <Fold id="requests-closed" title="Closed requests" sub={plural(closed.length, "request")} autoOpen={waiting.length === 0 || closed.some((e) => e.r.key === open)}>
        <List class="portal-list gap">{closed.map(line)}</List>
      </Fold>}
    </Rows>
    {chosen && <Arrive key={chosen.key}><RequestDetail key={JSON.stringify([chosen.key, chosen.state, chosen.title, chosen.withdraw])} r={chosen} account={account} org={org} accessReady={accessReady} uncertain={withdrawalChecks[checkKey] ?? ""} setUncertain={notice => rememberWithdrawal(checkKey, notice)} onChanged={async () => { setOpen(null); await onChanged(); }} /></Arrive>}
  </>);
}

const WAITING_FOR_WITHDRAWAL = "Waiting for Portal to confirm the withdrawal.";
const WITHDRAWAL_CONFIRMED = "Portal confirmed this request was withdrawn.";
const REQUEST_APPROVED = "This workspace request was approved.";
const REQUEST_DENIED = "This workspace request was denied.";

const workspaceCheckKey = (workspace: string, id: string) => JSON.stringify([bare(workspace), id]);
function requestReceiptState(notice: string | undefined) {
  if (notice === WITHDRAWAL_CONFIRMED) return "withdrawn";
  if (notice === REQUEST_APPROVED) return "approved";
  if (notice === REQUEST_DENIED) return "denied";
}

function RequestDetail({ r, account, org, accessReady, uncertain, setUncertain, onChanged }: { r: MyRequest; account: string; org: string; accessReady: boolean; uncertain: string; setUncertain: (notice: string) => void; onChanged: () => Promise<void> }) {
  const s = useSession();
  const workspace = accessReady && !uncertain && r.approvedWorkspaceId ? bare(r.approvedWorkspaceId) : "";
  const matches = workspace ? s.org.workspaces.filter(w => bare(w.id) === workspace) : [];
  // The member's linked Workspaces route preserves the exact selection and checks its current directory.
  const canOpen = !s.isAdmin && matches.length === 1 && ["admin", "member", "viewer"].includes(matches[0]?.role ?? "")
    && canOpenSection("workspaces", s.role, s.isOperator);
  const [checking, setChecking] = useState(false);
  const terminal = !!requestReceiptState(uncertain);
  const terminalReceipt = useRef(terminal);
  const confirmStatus = (notice: string) => {
    terminalReceipt.current = true;
    setUncertain(notice);
  };
  const canCheck = !!uncertain && uncertain !== WAITING_FOR_WITHDRAWAL && !terminal;
  const facts: [string, ComponentChildren][] = [["Asked", fmtDate(r.askedAt) || "—"]];
  if (!uncertain && r.decider) facts.push([r.state === "pending" ? "Decider" : "Decided by", r.decider]);
  facts.push([uncertain ? "Before withdrawal" : "Status", <Pill kind={STATE_TONE[r.state]} dot>{STATE_LABEL[r.state]}</Pill>]);
  if (r.note) facts.push(["Note", r.note]);
  const w = r.withdraw;
  const review = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => review.current?.abort(), []);
  const withdraw = w && (async () => {
    if (review.current) return;
    const scope = new AbortController();
    review.current = scope;
    try {
      const ok = await confirmDialog({ title: `Withdraw ${r.title}?`, body: "It leaves the queue. You can ask again later.", confirmLabel: "Withdraw", signal: scope.signal });
      if (!ok || scope.signal.aborted) return;
      if (w.kind === "listing") {
        await finishListingWithdrawal(account, w.id, scope.signal, "Request withdrawn", onChanged);
        return;
      }
      setUncertain(WAITING_FOR_WITHDRAWAL);
      try { await withdrawWorkspaceAccess(account, bare(w.workspaceId), w.id); }
      catch {
        setUncertain("Portal did not confirm the withdrawal.");
        return;
      }
      confirmStatus(WITHDRAWAL_CONFIRMED);
      if (!scope.signal.aborted) {
        toast("Request withdrawn", "ok");
        answered();
        await onChanged();
      }
    } finally { review.current = null; }
  });
  const check = async () => {
    if (review.current || terminalReceipt.current || !canCheck || w?.kind !== "workspace") return;
    const scope = new AbortController();
    review.current = scope;
    setChecking(true);
    try {
      const status = await checkWorkspaceRequest(account, org, bare(w.workspaceId), w.id);
      if (scope.signal.aborted) return;
      switch (status) {
        case "approved": confirmStatus(REQUEST_APPROVED); break;
        case "denied": confirmStatus(REQUEST_DENIED); break;
        case "withdrawn": confirmStatus(WITHDRAWAL_CONFIRMED); break;
        default: setUncertain(status ? "Portal has not confirmed this withdrawal." : "Portal did not return this request. Withdrawal is still unconfirmed.");
      }
    } catch {
      if (!scope.signal.aborted) setUncertain("Could not check this request. Withdrawal is still unconfirmed.");
    } finally {
      review.current = null;
      if (!scope.signal.aborted) setChecking(false);
    }
  };
  return (
    <Section title={r.title} right={withdraw && !uncertain ? <Button size="sm" onClick={() => void withdraw()}>Withdraw</Button> : undefined}>
      {uncertain && <Banner tone="warn" action={canCheck && <Button size="sm" disabled={checking} onClick={() => void check()}>Check request status</Button>}>{uncertain}</Banner>}
      <KV keyWidth={96} rows={facts} />
      {!uncertain && r.state === "pending" && <p class="muted">The portal does not send reminders. {r.decider ? `If it is urgent, ask ${r.decider} directly.` : "If it is urgent, ask an admin directly."}</p>}
      {canOpen && <Button size="sm" kind="primary" onClick={() => {
        if (api.getAccount() === account) s.go("workspaces", { workspace });
      }}>Open workspace</Button>}
      {!uncertain && <FollowUp r={r} />}
    </Section>
  );
}

/** Follow up (PTL-18): open a direct message to a named decider in Messages. Nothing is sent until the person writes it. */
function FollowUp({ r }: { r: MyRequest }) {
  const s = useSession();
  const names = followUpNames(r);
  if (!names.length || !canOpenSection("messages", s.role, s.isOperator) || !mayStart(meOf(s))) return null;
  return (
    <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
      {names.map((n) => <Button key={n} size="sm" icon="mail" onClick={() => s.go("messages", { to: n })}>Message {n}</Button>)}
    </div>
  );
}
