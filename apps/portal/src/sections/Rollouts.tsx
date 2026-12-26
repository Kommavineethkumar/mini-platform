import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, Section, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Async, EmptyState, Page, PageHead, confirmDialog, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import type { Workspace } from "../types";

export function Rollouts() {
  const s = useSession();
  const org = bare(s.org.id);
  const canManage = s.isOperator || ["owner", "admin", "approver"].includes(s.role);
  return <RolloutsView key={JSON.stringify([s.account, org])} account={s.account} org={org} canManage={canManage} canReport={s.role !== "guest"} />;
}

function RolloutsView({ account, org, canManage, canReport }: { account: string; org: string; canManage: boolean; canReport: boolean }) {
  const res = useResource(() => api.rollouts(org), [org]);
  const [creation, showCreation] = useState<symbol | null>(null);
  const currentCreation = useRef<symbol | null>(null);
  const mounted = useRef(true);
  const setCreation = (next: symbol | null) => { currentCreation.current = next; showCreation(next); };
  useLayoutEffect(() => () => { mounted.current = false; currentCreation.current = null; }, []);
  return <Page>
    <PageHead title="App rollouts" sub="Offer an app version to pilot workspaces before releasing it to the organisation."
      right={canManage ? <Button kind={creation ? undefined : "primary"} onClick={() => setCreation(currentCreation.current ? null : Symbol())}>{creation ? "Cancel" : "Start a rollout"}</Button> : undefined} />
    {canManage && creation && <Create org={org} account={account} isCurrent={() => currentCreation.current === creation && api.getAccount() === account}
      captureChecked={res.captureSet}
      onCreated={() => {
        if (!mounted.current || api.getAccount() !== account) return;
        if (currentCreation.current === creation) setCreation(null);
        void res.reload();
      }} />}
    <Async res={res} isEmpty={(r) => r.length === 0} empty={<EmptyState icon="box" title="No rollouts yet" sub={canManage ? "Start one to try a version with a few workspaces first." : "Rollouts you manage or pilot appear here."} />}>
      {(rows) => <div class="pt-rollouts">{rows.map((r) => <RolloutCard key={r.id} rollout={r} canManage={canManage} canReport={canReport} reload={res.reload} />)}</div>}
    </Async>
  </Page>;
}

function pilotWorkspaceLabels(rows: Workspace[]): Map<string, string> {
  const groups = new Map<string, Workspace[]>();
  const labels = new Map<string, string>();
  for (const row of rows) {
    const name = row.name.trim().toLowerCase();
    const group = groups.get(name) ?? [];
    group.push(row);
    groups.set(name, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Order duplicate labels by exact identity, without displaying an internal ID.
    group.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const slugs = group.map(row => typeof row.slug === "string" && row.slug.trim() !== row.id ? row.slug.trim() : "");
    group.forEach((row, index) => {
      const slug = slugs[index];
      const unique = slug && slugs.filter(other => other.toLowerCase() === slug.toLowerCase()).length === 1;
      labels.set(row.id, `${row.name} (${unique ? slug : `workspace ${index + 1} of ${group.length}`})`);
    });
  }
  return labels;
}

function Create({ org, account, isCurrent, captureChecked, onCreated }: {
  org: string; account: string; isCurrent: () => boolean; captureChecked: () => (rows: api.Rollout[]) => void; onCreated: () => void;
}) {
  const currentRoster = useRef<Set<string>>();
  const spaces = useResource(() => {
    currentRoster.current = undefined;
    return api.workspaces(org, account);
  }, [org, account]);
  const [draft, setDraft] = useState({ pkg: "", to: "", from: "", pilots: [] as string[], note: "" });
  const current = useRef(draft);
  const sending = useRef(false);
  const uncertain = useRef<Parameters<typeof api.createRollout>[1]>();
  const [status, setStatus] = useState("");
  const composing = useRef<"pkg" | "to" | "from" | "note">();
  const [unfinished, setUnfinished] = useState(false);
  const [busy, wrap] = useBusy();
  const { pkg, to, from, pilots, note } = draft;
  const confirmedPilots = !spaces.loading && !spaces.error && spaces.data
    ? new Set(spaces.data.map(workspace => workspace.id)) : undefined;
  currentRoster.current = confirmedPilots;
  const missingPilot = confirmedPilots && pilots.some(id => !confirmedPilots.has(id));
  const canUsePilots = (ids: string[]) => !!confirmedPilots && ids.length > 0 && ids.every(id => confirmedPilots.has(id));
  const edit = (patch: Partial<typeof draft>) => {
    if (sending.current || uncertain.current) return;
    current.current = { ...current.current, ...patch };
    setDraft(current.current);
  };
  const textEntry = (field: NonNullable<typeof composing.current>) => ({
    onCompositionStart: () => {
      if (sending.current || !isCurrent()) return;
      composing.current = field;
      setUnfinished(true);
    },
    onCompositionEnd: (event: CompositionEvent) => {
      const target = event.target;
      if (composing.current !== field || !isCurrent() || !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
      edit({ [field]: target.value });
      composing.current = undefined;
      setUnfinished(false);
    },
  });
  const selectPilot = (id: string, checked: boolean) => {
    const pilots = current.current.pilots.filter(pilot => pilot !== id);
    edit({ pilots: checked ? [...pilots, id] : pilots });
  };
  const checkStatus = async () => {
    const submitted = uncertain.current;
    if (!submitted || sending.current || !isCurrent()) return;
    sending.current = true;
    setStatus("Checking the current rollout list. Nothing will be resent.");
    try {
      await wrap(async () => {
        try {
          const applyChecked = captureChecked();
          const rows = await api.checkAppRollouts(account, org);
          if (!isCurrent()) return;
          const pilotIds = JSON.stringify([...submitted.pilotWorkspaces].sort());
          const same = rows.some(row => {
            const initial = Array.isArray(row?.history) && row.history.find(entry => entry.stage === "pilot");
            return !!initial && row.subject?.kind === submitted.subject.kind && row.subject.id === submitted.subject.id
              && row.toVersion === submitted.toVersion && (row.fromVersion ?? undefined) === submitted.fromVersion
              && (row.stage === "pilot" || row.stage === "paused")
              && Array.isArray(row.pilots) && JSON.stringify(row.pilots.map(pilot => pilot.workspaceId).sort()) === pilotIds
              && (initial.note ?? undefined) === submitted.note;
          });
          applyChecked(rows);
          setStatus(same
            ? "A matching pilot is visible. This does not confirm which request created it."
            : "No matching pilot was found. This does not confirm that your earlier request failed.");
        } catch {
          if (isCurrent()) setStatus("Could not check the rollout list. Nothing was resent.");
        }
      });
    } finally { sending.current = false; }
  };
  const submit = async () => {
    if (sending.current || uncertain.current || composing.current || !isCurrent()) return;
    const { pkg, to, from, pilots, note } = current.current;
    const roster = currentRoster.current;
    if (!pkg.trim() || !to.trim() || !roster || !pilots.length || !pilots.every(id => roster.has(id))) return;
    const submitted = { subject: { kind: "app" as const, id: pkg.trim() }, toVersion: to.trim(),
      ...(from.trim() ? { fromVersion: from.trim() } : {}), pilotWorkspaces: [...pilots], ...(note.trim() ? { note: note.trim() } : {}) };
    sending.current = true;
    try {
      await wrap(async () => {
        const ok = await run({ done: "Rollout started" }, async () => {
          try {
            return await api.createRollout(org, submitted);
          } catch (error) {
            const failure = toPortalError(error);
            if (isCurrent() && (!failure.status || failure.status === 408 || failure.status >= 500)) {
              uncertain.current = submitted;
              setStatus("Portal did not confirm this pilot start. Check the rollout status without resending.");
            }
            throw error;
          }
        });
        if (ok) onCreated();
      });
    } finally { sending.current = false; }
  };
  return <Section title="Start an app rollout">
    <p>Use a published version listed for this organisation. Public versions cannot be staged. Without an earlier version, rollback is unavailable.</p>
    <label {...textEntry("pkg")}>Package ID <input class="inp" value={pkg} readOnly={busy || !!status} onInput={(e) => edit({ pkg: e.currentTarget.value })} /></label>{" "}
    <label {...textEntry("to")}>New version <input class="inp" placeholder="1.2.0" value={to} readOnly={busy || !!status} onInput={(e) => edit({ to: e.currentTarget.value })} /></label>{" "}
    <label {...textEntry("from")}>Earlier version (optional) <input class="inp" placeholder="1.1.0" value={from} readOnly={busy || !!status} onInput={(e) => edit({ from: e.currentTarget.value })} /></label>
    <fieldset><legend>Pilot workspaces</legend><Async res={spaces} isEmpty={(w) => !w.length} empty={<p class="muted">There is no workspace to try it in yet. Create one under Workspaces, then start the rollout.</p>}>
      {(rows) => {
        const labels = pilotWorkspaceLabels(rows);
        return <>{rows.map((w) => <label key={w.id} style={{ display: "block" }}><input type="checkbox" checked={pilots.includes(w.id)} disabled={busy || !!status} onChange={(e) => selectPilot(w.id, e.currentTarget.checked)} /> {labels.get(w.id) ?? w.name}</label>)}</>;
      }}
    </Async></fieldset>
    {missingPilot && <div role="status">
      <p>A selected pilot workspace is no longer available. Remove unavailable selections before starting. Other checked pilots stay selected.</p>
      <Button size="sm" disabled={busy || !!status} onClick={() => {
        const roster = currentRoster.current;
        if (isCurrent() && roster) edit({ pilots: current.current.pilots.filter(id => roster.has(id)) });
      }}>Remove unavailable pilots</Button>
    </div>}
    <div {...textEntry("note")}>
      <TextArea label="Note (optional)" value={note} disabled={busy || !!status} onInput={note => edit({ note })} />
    </div>
    {status && <>
      <p role="status">{status}</p>
      <Button size="sm" disabled={busy} onClick={() => void checkStatus()}>Check rollout status</Button>
    </>}
    <Button kind="primary" disabled={busy || !!status || unfinished || !pkg.trim() || !to.trim() || !canUsePilots(pilots)} onClick={submit}>Start pilot</Button>
  </Section>;
}

const labels: Record<api.RolloutAction, string> = { promote: "Promote to everyone", pause: "Pause", resume: "Resume", stop: "Stop", rollback: "Roll back" };
export function availableActions(r: api.Rollout): api.RolloutAction[] {
  const actions: api.RolloutAction[] = [];
  if (r.stage === "pilot") { if (r.readyToPromote) actions.push("promote"); actions.push("pause"); }
  if (r.stage === "paused") actions.push("resume");
  if (["pilot", "paused", "broad"].includes(r.stage)) actions.push("stop");
  if (r.fromVersion && ["pilot", "paused", "broad", "stopped"].includes(r.stage)) actions.push("rollback");
  return actions;
}

const stageWord = (stage: string) => stage === "rolledBack" ? "Rolled back" : stage.charAt(0).toUpperCase() + stage.slice(1);

function RolloutCard({ rollout: r, canManage, canReport, reload }: { rollout: api.Rollout; canManage: boolean; canReport: boolean; reload: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const latestNote = useRef("");
  const composingNote = useRef(false);
  const editNote = (next: string) => { latestNote.current = next; setNote(next); };
  const [busy, wrap] = useBusy();
  const active = r.stage === "pilot" || r.stage === "paused";
  const inFlight = useRef(false);
  const perform = async (work: () => Promise<void>) => {
    if (inFlight.current || composingNote.current) return;
    inFlight.current = true;
    try { await wrap(work); } finally { inFlight.current = false; }
  };
  const act = (action: api.RolloutAction) => perform(async () => {
    const note = latestNote.current.trim();
    const body = action === "rollback" ? `The portal will request a return to ${r.fromVersion}; installed app data is kept. Host automation may not yet apply this.` : action === "stop" ? "The new version will be held back; existing installations are not removed." : action === "promote" ? "The new version will be offered across the organisation." : action === "pause" ? "The new version will also be held back from pilots; existing installations remain." : "The new version will be offered to pilots again.";
    if (!await confirmDialog({ title: `${labels[action]}?`, body, confirmLabel: labels[action], danger: action === "stop" || action === "rollback" })) return;
    if (await run({ done: "Rollout updated" }, () => api.changeRolloutStage(r.id, action, note || undefined), reload)) editNote("");
  });
  const report = (workspaceId: string, ok: boolean) => perform(async () => {
    const note = latestNote.current.trim();
    if (await run({ done: "Pilot report saved" }, () => api.reportRolloutCheck(r.id, { workspaceId, ok, ...(note ? { note } : {}) }), reload)) editNote("");
  });
  return <Section title={`${r.subject.id} · ${r.toVersion}`}>
    <div><Pill kind={r.stage === "broad" ? "ok" : r.stage === "paused" ? "warn" : "neutral"}>{stageWord(r.stage)}</Pill></div>
    <p>Earlier version: {r.fromVersion || "None"}. {r.stage === "pilot" ? (r.readyToPromote ? "All pilots passed." : "Waiting for passing reports from all pilots.") : ""}</p>
    <h3>Pilot workspaces</h3>
    {r.pilots.map((p) => <div key={p.workspaceId} style={{ marginBottom: "var(--sp-3)" }}>
      <strong>{p.name || p.workspaceId}</strong>: {p.check ? (p.check.ok ? "Passed" : "Failed") : "No report"}
      {p.check && <> · {ago(p.check.at)} by {p.check.by}{p.check.note ? ` · ${p.check.note}` : ""}</>}
      {active && canReport && <div class="pt-rollout-line"><Button size="sm" disabled={busy} onClick={() => report(p.workspaceId, true)}>Report pass</Button><Button size="sm" disabled={busy} onClick={() => report(p.workspaceId, false)}>Report failure</Button></div>}
    </div>)}
    {(active && canReport || canManage && availableActions(r).length > 0) && <div
      onCompositionStart={() => { if (!inFlight.current) composingNote.current = true; }}
      onCompositionEnd={event => {
        if (composingNote.current && event.target instanceof HTMLTextAreaElement) editNote(event.target.value);
        composingNote.current = false;
      }}>
      <TextArea label="Note for next report or action (optional)" value={note} disabled={busy} onInput={next => { if (!inFlight.current) editNote(next); }} />
    </div>}
    {canManage && availableActions(r).length > 0 && <div class="pt-rollout-line">{availableActions(r).map((a) => <Button key={a} disabled={busy} onClick={() => act(a)}>{labels[a]}</Button>)}</div>}
    <details><summary>Stage history</summary>{r.history.map((h, i) => <div key={i}>{stageWord(h.stage)} · {ago(h.at)} by {h.by}{h.note ? ` · ${h.note}` : ""}</div>)}</details>
  </Section>;
}
