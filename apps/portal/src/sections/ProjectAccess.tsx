// Access to one project, for the people who manage it (Prompt 30): who can use it and why, what each person can use and
// their Agents. A change is previewed first (what is lost, kept and left behind), confirmed, and then verified. The
// view itself changes nothing.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, KV, Pill, Section, Select, Who } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { FitTable } from "../fitTable";
import { Async, EmptyState, ErrorState, Note, confirmDialog, toast, useBusy, useResource } from "../kitx";
import {
  agentLine, allowedText, buildChange, changeChoices, changeConfirmLabel, changeTitle, historyLines, isStalePreview, keptBecause, otherProjectLine,
  projectRoleOf, reasonLabel, roleChoices, surfaceSummary, verificationRows, verificationSummary,
} from "../projectaccess";
import { ROLE_LABEL } from "../perms";
import type { AccessApplied, AccessChange, AccessPerson, AccessPreview, ProjectAccess as Access, ProjectRoleChoice, SurfaceRef } from "../types";
import { ROLE_OPTIONS } from "./common";
import { Rows } from "../moves";

export function ProjectAccess({ projectId, onChanged }: { projectId: string; onChanged?: () => unknown }) {
  const account = api.getAccount();
  return <ProjectAccessScope key={JSON.stringify([account, projectId])} projectId={projectId} onChanged={onChanged} />;
}

function ProjectAccessScope({ projectId, onChanged }: { projectId: string; onChanged?: () => unknown }) {
  const res = useResource(() => api.projectAccess(projectId), [projectId]);
  const [target, setTarget] = useState<AccessPerson | null>(null);
  const refreshed = async () => { try { await res.reload(); await onChanged?.(); } catch { /* the view shows its own error */ } };

  return (
    <Async res={res} rows={4} isEmpty={(a) => a.people.length === 0} empty={<EmptyState icon="shield" title="Nobody can use this project yet" sub="Add people on the Overview tab." />}>
      {(a) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Who can use this project, why, and what they can use. Nothing changes until you preview a change and confirm it.</div>
          {a.operatorNote && <Note icon="info">{a.operatorNote}</Note>}
          <Rows keys={a.people.map((p) => p.user.id)} class="portal-list" aria-label={`People who can use ${a.project.name}`}>
            {a.people.map((p) => <PersonRow key={p.user.id} p={p} access={a} onPreview={() => setTarget(p)} />)}
          </Rows>
          {target && <ChangeDialog projectId={projectId} access={a} person={target} onClose={() => setTarget(null)} onApplied={refreshed} />}
        </div>
      )}
    </Async>
  );
}

const meta = { fontSize: "var(--fs-meta)", paddingLeft: 32 } as const;

function PersonRow({ p, access, onPreview }: { p: AccessPerson; access: Access; onPreview: () => void }) {
  const name = p.user.name || p.user.email;
  const { allowed, denied } = surfaceSummary(p, access.surfaces);
  const choices = changeChoices(p);
  return (
    <li class="portal-row" style={{ alignItems: "flex-start", padding: "var(--sp-25) 0" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        {/* The button stands beside the name alone, so the lines under it have the whole width. */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "var(--sp-2)" }}>
          <div style={{ flex: "1 1 200px", minWidth: 0 }}><Who name={name} sub={p.orgRole ? `${p.user.email} · ${ROLE_LABEL[p.orgRole]}` : p.user.email} /></div>
          {choices.length > 0
            ? <Button size="sm" label={`Preview a change for ${name}`} onClick={onPreview}>Preview a change…</Button>
            : <span class="muted" style={{ fontSize: "var(--fs-meta)", flex: "none" }}>Access comes from the organisation</span>}
        </div>
        <div class="portal-chips" style={{ paddingLeft: "var(--sp-8)" }}>
          {p.reasons.map((r, i) => <span key={i} title={`${name} ${r.text}`}><Pill kind={r.kind === "project" ? "progress" : "neutral"}>{reasonLabel(r)}</Pill></span>)}
          {!p.canOpen && <Pill kind="warn">Cannot open the project</Pill>}
        </div>
        <div class="pt-can">
          <span class="muted">Can use</span>
          {allowed.length ? <ul>{allowed.map((l) => <li key={l}><Icon name="check" size={12} />{l}</li>)}</ul> : <span class="muted">nothing</span>}
        </div>
        {denied.length > 0 && <div class="muted" style={meta}>Cannot use: {denied.join(", ")}</div>}
        {p.agents.length > 0 && <div class="muted" style={meta}>Agents: {p.agents.map((a) => a.name).join(", ")}</div>}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- preview, confirm, verify

function ChangeDialog({ projectId, access, person, onClose, onApplied }: { projectId: string; access: Access; person: AccessPerson; onClose: () => void; onApplied: () => Promise<void> }) {
  const choices = changeChoices(person);
  const roles = roleChoices(person);
  const [kind, setKind] = useState<AccessChange["kind"]>(choices[0].kind);
  const [role, setRole] = useState<ProjectRoleChoice>(roles[0]);
  const latestChoice = useRef({ kind, role });
  const [preview, setPreview] = useState<AccessPreview | null>(null);
  const [applied, setApplied] = useState<AccessApplied | null>(null);
  const [error, setError] = useState("");
  const [busy, wrap] = useBusy();
  const who = person.user.name || person.user.email;
  const labelOf = (key: string) => access.surfaces.find((s) => s.key === key)?.label ?? key;
  const previewVersion = useRef(0);
  const currentPreview = useRef<AccessPreview>();
  const confirmation = useRef<AbortController>();
  const active = useRef(true);
  const account = api.getAccount();
  const retire = () => {
    previewVersion.current++;
    currentPreview.current = undefined;
    confirmation.current?.abort();
    confirmation.current = undefined;
  };
  const close = () => { active.current = false; retire(); onClose(); };
  useLayoutEffect(() => () => { active.current = false; retire(); }, []);
  const current = () => active.current && api.getAccount() === account;
  /** A new choice retires both its old preview and any final confirmation. */
  const choose = (next: Partial<typeof latestChoice.current>) => {
    retire();
    latestChoice.current = { ...latestChoice.current, ...next };
    setKind(latestChoice.current.kind);
    setRole(latestChoice.current.role);
    setPreview(null);
    setError("");
  };

  const load = (change: AccessChange, note = "") => wrap(async () => {
    if (!current()) return;
    retire();
    const version = previewVersion.current;
    try {
      const result = await api.previewProjectAccess(projectId, change);
      if (!current() || version !== previewVersion.current) return;
      const returned = result?.change;
      if (returned?.kind !== change.kind || returned.userId !== change.userId || result.person?.id !== change.userId ||
          (change.kind === "setProjectRole" && (returned.kind !== "setProjectRole" || returned.role !== change.role)) ||
          (result.canApply && !result.fingerprint?.trim())) {
        throw new Error("Portal returned an access preview that did not match the selected change.");
      }
      currentPreview.current = result;
      setPreview(result);
      setError(note);
    } catch (e) {
      if (!current() || version !== previewVersion.current) return;
      setPreview(null);
      setError(toPortalError(e).message);
    }
  });

  const apply = async () => {
    if (!current() || !preview || currentPreview.current !== preview || !preview.canApply || !preview.membershipChanges || confirmation.current) return;
    const change = preview.change;
    const scope = new AbortController();
    confirmation.current = scope;
    const valid = () => current() && !scope.signal.aborted && confirmation.current === scope && currentPreview.current === preview;
    try {
      const ok = await confirmDialog({ title: changeTitle(change, who), body: preview.summary, confirmLabel: changeConfirmLabel(change),
        danger: change.kind !== "setProjectRole", signal: scope.signal });
      if (!ok || !valid()) return;
      const stale = await wrap(async () => {
        try {
          const r = await api.applyProjectAccess(projectId, change, preview.fingerprint);
          if (!valid()) return false;
          currentPreview.current = undefined;
          setApplied(r);
          toast(r.verification.ok ? `${who}: change applied and verified` : `${who}: change applied, but the check found a mismatch`, r.verification.ok ? "ok" : "error");
          await onApplied();
          return false;
        } catch (e) {
          if (!valid()) return false;
          if (isStalePreview(e)) return true;
          const error = toPortalError(e);
          if (error.status === 0 || error.status === 408 || error.status >= 500) {
            currentPreview.current = undefined;
            setPreview(null);
            setError("Portal did not confirm the access change. Preview current access before deciding again.");
            return false;
          }
          toast(error.message, "error");
          return false;
        }
      });
      if (stale && valid()) await load(change, "Who is in this project changed after you made this preview. Nothing was changed. This is a fresh preview: check it, then apply again.");
    } finally { if (confirmation.current === scope) confirmation.current = undefined; }
  };

  return (
    <Dialog title={`Preview a change for ${who}`} sub="Nothing changes until you apply it." width={640} onClose={close}
      footer={<>
        <Button onClick={close}>{applied ? "Close" : "Cancel"}</Button>
        {!applied && <Button kind={kind === "setProjectRole" ? "primary" : "danger"} disabled={busy || !preview?.canApply || !preview.membershipChanges} onClick={() => void apply()}>Apply change…</Button>}
      </>}>
      <div role="status" aria-live="polite">{applied && <Verification applied={applied} person={who} labelOf={labelOf} />}</div>
      {!applied && (
        <>
          <div class="portal-toolbar" style={{ alignItems: "flex-end" }}>
            <Select<AccessChange["kind"]> label="Change" value={kind} options={choices.map((c) => ({ value: c.kind, label: c.label }))} onChange={kind => choose({ kind })} />
            {kind === "setProjectRole" && (
              <Select<string> label={`New role (now ${projectRoleOf(person) ?? "none"})`} value={role} options={ROLE_OPTIONS(roles)} onChange={r => {
                const role = roles.find(x => x === r);
                if (role) choose({ role });
              }} />
            )}
            <Button disabled={busy} onClick={() => {
              const choice = latestChoice.current;
              void load(buildChange(choice.kind, person.user.id, choice.role));
            }}>Preview change</Button>
          </div>
          {error && <ErrorState error={error} />}
          {preview && <PreviewPanel p={preview} />}
        </>
      )}
    </Dialog>
  );
}

function Lines({ items }: { items: string[] }) {
  return <ul class="portal-list" style={{ gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>;
}

const chips = (list: SurfaceRef[], kind: "danger" | "neutral" | "ok") =>
  list.length ? <span class="portal-chips">{list.map((s) => <Pill key={s.key} kind={kind}>{s.label}</Pill>)}</span> : <span class="muted">Nothing</span>;

function PreviewPanel({ p }: { p: AccessPreview }) {
  const stays = keptBecause(p);
  const exported = p.exported.withdrawn || p.exported.notWithdrawable.length > 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <p class="portal-prose" style={{ margin: 0, fontWeight: "var(--fw-semibold)" }}>{p.summary}</p>
      {stays.length > 0 && (
        <div class="portal-callout" role="note">
          <b>Still has access because …</b>
          <Lines items={stays} />
        </div>
      )}
      <KV keyWidth={90} rows={[["Loses", chips(p.lost, "danger")], ["Keeps", chips(p.kept, "neutral")], ...(p.gained.length ? [["Gains", chips(p.gained, "ok")] as [string, any]] : [])]} />
      {p.agents.length > 0 && <Section title="Agents with the same access" gap={6}><Lines items={p.agents.map(agentLine)} /></Section>}
      {p.workspace && (
        <Section title={`Other projects in ${p.workspace.name}`} sub={p.workspace.losesWorkspace ? "They leave the workspace" : undefined} gap={6}>
          {p.workspace.otherProjects.length ? <Lines items={p.workspace.otherProjects.map(otherProjectLine)} /> : <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No other projects.</div>}
        </Section>
      )}
      {p.leadsCleared.length > 0 && <Section title="Stops leading" gap={6}><Lines items={p.leadsCleared.map((l) => `${l.name} (${l.kind})`)} /></Section>}
      <Section title="History that stays" gap={6}><Lines items={historyLines(p.history)} /></Section>
      {p.stillReachable.length > 0 && <Section title="Still reachable" gap={6}><Lines items={p.stillReachable.map((r) => r.text)} /></Section>}
      {exported && (
        <Section title="Already exported copies" gap={6}>
          {p.exported.withdrawn && <div style={{ fontSize: "var(--fs-sm)" }}>{p.exported.withdrawn}</div>}
          {p.exported.notWithdrawable.length > 0 && (
            <>
              <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>These cannot be taken back:</div>
              <Lines items={p.exported.notWithdrawable.map((n) => n.text)} />
            </>
          )}
        </Section>
      )}
      {p.applyNote && <Note icon={p.canApply ? "info" : "lock"}>{p.applyNote}</Note>}
    </div>
  );
}

function Verification({ applied, person, labelOf }: { applied: AccessApplied; person: string; labelOf: (key: string) => string }) {
  const v = applied.verification;
  const rows = verificationRows(v, person, labelOf);
  return (
    <Section title={v.ok ? "Verified" : "Check failed"} gap={8}>
      <p style={{ margin: 0, fontSize: "var(--fs-sm)", color: v.ok ? "var(--ok-ink)" : "var(--danger-ink)" }}>{verificationSummary(v, rows)}</p>
      <FitTable at={520} compact label="Checks after the change" rows={rows} columns={[
        { key: "who", title: "Who", render: (r) => r.who },
        { key: "surface", title: "Can use", narrow: "bare", render: (r) => r.surface },
        { key: "expected", title: "Expected", width: 90, render: (r) => allowedText(r.expected) },
        { key: "now", title: "Now", width: 90, render: (r) => allowedText(r.allowed) },
        { key: "ok", title: "Result", width: 90, narrow: "keep", render: (r) => (r.ok ? <Pill kind="ok" icon="check">OK</Pill> : <Pill kind="danger">Mismatch</Pill>) },
      ]} />
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{applied.preview.summary}</div>
    </Section>
  );
}
