// Identity-provider group onboarding on the Organisation page: map provider groups to workspace roles, preview what a
// provisioning snapshot would change (including who loses access), then apply it. An older portal answers 404 and the
// section says so instead of offering controls that cannot work.
import { useEffect, useState } from "preact/hooks";
import { Button, Pill, Section, Select, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, confirmDialog, run, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { mappingErrors, parseSnapshot, planSummary, type IdpMapping, type IdpPlan } from "../governance";
import { WS_ROLES } from "../perms";
import { bare } from "../util";

const BLANK: IdpMapping = { group: "", workspaceId: "", role: "member" };

export function IdentityGroupsSection({ editable }: { editable: boolean }) {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(async () => ({ mappings: await api.idpMappings(org), workspaces: await api.workspaces(org) }), [org]);
  const saved = res.data?.mappings ?? null;
  const workspaces = res.data?.workspaces ?? [];
  const [rows, setRows] = useState<IdpMapping[]>([]);
  const [text, setText] = useState('{\n  "eng": ["subject-id"]\n}');
  const [plan, setPlan] = useState<IdpPlan | null>(null);
  const [busy, wrap] = useBusy();
  useEffect(() => { setRows(saved ?? []); }, [res.data]);
  const wsIds = workspaces.map((w) => w.id);
  const error = mappingErrors(rows, wsIds);
  const set = (i: number, patch: Partial<IdpMapping>) => { setPlan(null); setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))); };

  const save = () => wrap(() => run({ done: "Group mappings saved" }, () => api.putIdpMappings(org, rows.map((r) => ({ ...r, group: r.group.trim() }))), () => res.reload()));
  const snapshot = () => { const p = parseSnapshot(text); if ("error" in p) { toast(p.error, "error"); return null; } return p.groups; };
  const preview = () => { const g = snapshot(); if (g) void wrap(async () => { try { setPlan(await api.idpPreview(org, g)); } catch (e) { toast((e as Error).message, "error"); } }); };
  const apply = async () => {
    const g = snapshot();
    if (!g || !plan) return;
    const leaving = plan.removeFromOrganization.length;
    const ok = await confirmDialog({
      title: "Apply this snapshot?",
      body: <>{planSummary(plan)}.{plan.removalEffects && <> {plan.removalEffects.revokes} {plan.removalEffects.keeps}</>}</>,
      confirmLabel: leaving ? "Apply and remove people" : "Apply", danger: leaving > 0,
    });
    if (ok) void wrap(() => run({ done: "Snapshot applied" }, () => api.idpApply(org, `ui-${Date.now()}`, g), () => setPlan(null)));
  };

  return (
    <Section title="Identity provider groups" right={saved === null ? <Pill>Not available</Pill> : undefined}>
      <Async res={res} rows={2}>
        {() => saved === null ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This portal does not offer group onboarding yet; ask your operator to update it.</div> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div class="hint">People in a mapped group get that role in the workspace the next time the provider sends its groups. Someone not yet signed in is granted at first sign-in.</div>
            {rows.length === 0 && <EmptyState icon="users" title="No groups mapped" sub="Add a row to start." />}
            {rows.map((r, i) => (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input class="inp mono" aria-label="Provider group" placeholder="eng" disabled={!editable} value={r.group} onInput={(e) => set(i, { group: (e.target as HTMLInputElement).value })} />
                <Select label="Workspace" value={r.workspaceId} disabled={!editable} onChange={(v) => set(i, { workspaceId: v })} options={[{ value: "", label: "Choose…" }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))]} />
                <Select label="Role" value={r.role} disabled={!editable} onChange={(v) => set(i, { role: v })} options={WS_ROLES.map((x) => ({ value: x, label: x }))} />
                {editable && <Button size="sm" kind="ghost" onClick={() => { setPlan(null); setRows(rows.filter((_, j) => j !== i)); }}>Remove</Button>}
              </div>
            ))}
            {editable && (
              <div style={{ display: "flex", gap: 8 }}>
                <Button size="sm" onClick={() => setRows([...rows, { ...BLANK }])}>Add mapping</Button>
                <Button size="sm" kind="primary" disabled={busy || !!error || JSON.stringify(rows) === JSON.stringify(saved)} onClick={save}>Save mappings</Button>
              </div>
            )}
            {error && rows.length > 0 && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
            {editable && saved.length > 0 && (
              <>
                <TextArea label="Provider snapshot" rows={5} mono value={text} onInput={(v) => { setPlan(null); setText(v); }} hint="Each group and the subject ids of its members, as your provider sends them. Preview changes nothing." />
                <div style={{ display: "flex", gap: 8 }}>
                  <Button size="sm" disabled={busy} onClick={preview}>Preview</Button>
                  <Button size="sm" kind="primary" disabled={busy || !plan || plan.applied} onClick={() => void apply()}>Apply</Button>
                </div>
                {plan && (
                  <Note>
                    <strong>{planSummary(plan)}.</strong>
                    {plan.removalEffects && <div>{plan.removalEffects.revokes}<br />{plan.removalEffects.keeps}</div>}
                    {plan.pendingSignIn.length > 0 && <div>{plan.pendingSignIn.length} not signed in yet; access follows their first sign-in.</div>}
                    {plan.protected.length > 0 && <div>{plan.protected.length} owner or admin kept, because a provider fault must not lock the organization out.</div>}
                  </Note>
                )}
              </>
            )}
          </div>
        )}
      </Async>
    </Section>
  );
}
