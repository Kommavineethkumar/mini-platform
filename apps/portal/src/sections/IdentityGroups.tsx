// Identity-provider group onboarding on the Organisation page: map provider groups to workspace roles, preview what a
// provisioning snapshot would change (including who loses access), then apply it. An older portal answers 404 and the
// section says so instead of offering controls that cannot work.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Pill, Section, Select, TextArea } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import * as api from "../portal";
import { mini, toPortalError } from "../host";
import { Async, EmptyState, Note, SaidWith, confirmDialog, run, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { mappingProblem, parseSnapshot, planSummary, type IdpChange, type IdpMapping, type IdpPlan } from "../governance";
import { WS_ROLES } from "../perms";
import { SAVED_FIRST } from "../newer";
import { bare } from "../util";
import { Reveal, Rows } from "../moves";

type MappingRow = { id: number; mapping: IdpMapping };
const BLANK: IdpMapping = { group: "", workspaceId: "", role: "member" };
type ApplyCheck = { eventId: string; reviewBinding: string };
const managedId = (event: string) => /^idp_review_[a-f0-9]{32}$/.test(event);
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const validCheck = (value: unknown): value is ApplyCheck => {
  if (!value || typeof value !== "object") return false;
  const check = value as Partial<ApplyCheck>;
  return Object.keys(check).length === 2 && typeof check.eventId === "string"
    && (/^ui-[a-f0-9-]{36}$/.test(check.eventId) || managedId(check.eventId))
    && typeof check.reviewBinding === "string" && /^[a-f0-9]{64}$/.test(check.reviewBinding);
};

export function IdentityGroupsSection({ editable, onInUse }: { editable: boolean; onInUse?: (inUse: boolean) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [workspace, setWorkspace] = useState(mini.context?.workspace);
  useEffect(() => mini.on?.("context", () => setWorkspace(mini.context?.workspace)), []);
  const actor = bare(s.me.user.id);
  const scope = JSON.stringify([s.account, actor, org, workspace]);
  return <ScopedIdentityGroups key={JSON.stringify([scope, editable])} account={s.account} org={org}
    scope={scope} workspace={workspace} editable={editable} onInUse={onInUse} />;
}

function ScopedIdentityGroups({ account, org, editable, scope, workspace, onInUse }: {
  account: string; org: string; editable: boolean; scope: string; workspace?: string; onInUse?: (inUse: boolean) => void;
}) {
  const res = useResource(async () => ({
    mappings: await api.idpMappings(org, account), workspaces: await api.workspaces(org, account),
  }), [org, account]);
  const saved = res.data?.mappings ?? null;
  const inUse = !!saved && saved.length > 0;
  useEffect(() => { onInUse?.(inUse); }, [inUse]);
  const workspaces = res.data?.workspaces ?? [];
  const [rows, setRows] = useState<MappingRow[]>([]);
  const nextRowId = useRef(0);
  const newRow = (mapping: IdpMapping): MappingRow => ({ id: nextRowId.current++, mapping });
  const [text, setText] = useState('{\n  "eng": ["subject-id"]\n}');
  const latestText = useRef(text);
  const [previewed, setPlan] = useState<{ text: string; result: IdpPlan; revision: number } | null>(null);
  const plan = previewed?.text === text ? previewed.result : null;
  const skippedGroups = [...new Set(plan?.skippedGroups?.map(g => g.group) ?? [])];
  const noMappedGroups = !!plan && !!saved?.length && saved.every(m => skippedGroups.includes(m.group));
  const [busy, wrap] = useBusy();
  const [notice, setNotice] = useState("");
  const revision = useRef(0);
  const applying = useRef(false);
  const live = useRef(true);
  const [pending, setPending] = useState<ApplyCheck>();
  const [closable, setClosable] = useState<ApplyCheck>();
  const [journalReady, setJournalReady] = useState(false);
  const key = async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope)));
    return `portal.idp-apply.v1.${Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("")}`;
  };
  const sameScope = () => live.current && api.getAccount() === account && mini.context?.workspace === workspace;
  const readCheck = async () => {
    if (!workspace) throw new Error("Open a Mini workspace before applying a group snapshot.");
    const saved = await mini.kv.get<unknown>(await key(), workspace);
    if (saved !== undefined && !validCheck(saved)) throw new Error("The saved group application could not be read.");
    return saved as ApplyCheck | undefined;
  };
  const forget = async (check: ApplyCheck) => {
    if (!sameScope()) return false;
    if (await mini.kv.compareExchange?.(await key(), check, undefined, workspace) !== true) return false;
    if (sameScope()) { setPending(undefined); setClosable(undefined); }
    return true;
  };
  useEffect(() => {
    live.current = true;
    if (editable) void readCheck().then(saved => {
      if (sameScope()) { setPending(saved); setJournalReady(true); }
    }).catch(() => {
      if (sameScope()) setNotice("Mini could not read saved group applications. Reopen this section before applying.");
    });
    return () => { live.current = false; };
  }, []);
  const settle = async (exact: ApplyCheck, recorded: boolean) => {
    if (await forget(exact)) {
      if (!sameScope()) return;
      revision.current++;
      setPlan(null);
      setNotice(recorded
        ? "Portal recorded the reviewed group application. This receipt does not show current access."
        : "Portal closed this application without applying it. Preview a fresh snapshot before applying.");
    } else if (sameScope()) setNotice("Mini could not clear the saved check. Reopen this section to check again.");
  };
  const checkSaved = (close = false) => {
    if (!pending || busy || applying.current || !sameScope() || (close && closable !== pending)) return;
    const exact = pending;
    applying.current = true;
    void wrap(async () => {
      if (sameScope()) setClosable(undefined);
      try {
        if (close) {
          const confirmed = await confirmDialog({
            title: "Close this expired application?",
            body: "This stops any late request from applying this snapshot. It does not change current access.",
            confirmLabel: "Close application",
          });
          if (!sameScope()) return;
          if (!confirmed) { setClosable(exact); return; }
        }
        if (managedId(exact.eventId)) {
          const got = close ? await api.idpClosePreparation(org, exact.eventId, exact.reviewBinding, account)
            : await api.idpPreparedStatus(org, exact.eventId, account);
          if (!sameScope()) return;
          if (got?.eventId !== exact.eventId || got.reviewBinding !== exact.reviewBinding) {
            setNotice("Portal did not confirm the exact saved application.");
          } else if (got.state === "applied" && timestamp(got.recordedAt)) {
            await settle(exact, true);
          } else if (got.state === "closed" && timestamp(got.closedAt)) {
            await settle(exact, false);
          } else if (!close && got.state === "window-elapsed" && timestamp(got.expiresAt)) {
            setClosable(exact);
            setNotice("The application window ended. You can close this exact attempt without applying it.");
          } else if (!close && got.state === "prepared" && timestamp(got.expiresAt)) {
            setNotice("Portal has not confirmed an application. Check again after its window closes.");
          } else setNotice("Portal did not confirm the exact saved application.");
          return;
        }
        const got = await api.idpReviewedApplyReceipt(org, exact.eventId, account);
        if (!sameScope()) return;
        if (got?.eventId !== exact.eventId || got.reviewBinding !== exact.reviewBinding || !timestamp(got.recordedAt)) {
          setNotice("Portal did not confirm the exact saved application.");
          return;
        }
        await settle(exact, true);
      } catch {
        if (sameScope()) setNotice("Portal did not confirm the exact saved application. Check again; the snapshot was not resent.");
      } finally { applying.current = false; }
    });
  };
  const binding = typeof plan?.reviewBinding === "string" && /^[0-9a-f]{64}$/.test(plan.reviewBinding) ? plan.reviewBinding : undefined;
  const current = (expected: number) => revision.current === expected && sameScope();
  const resetReview = () => { revision.current++; setPlan(null); setNotice(""); };
  useEffect(() => () => { revision.current++; }, []);
  // It is read again whenever something in the organisation changes. The same answer changes nothing here, and rows that are being
  // written stay.
  const start = useRef(""), content = JSON.stringify(res.data ?? null), held = JSON.stringify(saved ?? []);
  const tidy = (list: IdpMapping[]) => JSON.stringify(list.map((r) => ({ ...r, group: r.group.trim() })));
  useEffect(() => {
    const was = start.current, typed = tidy(rows.map((row) => row.mapping));
    start.current = held;
    resetReview();
    if (was && typed !== was && typed !== held) {
      if (was !== held) setNotice("A teammate changed the saved mappings while you had this open. What you typed is still here, and saving uses it instead of theirs.");
      return;
    }
    if (was !== held || typed !== held) setRows((saved ?? []).map(newRow));
  }, [content]);
  const wsIds = workspaces.map((w) => w.id);
  const mappings = rows.map(row => row.mapping);
  const wrong = mappingProblem(mappings, wsIds), error = wrong?.problem ?? null;
  const errId = useId();
  const set = (id: number, patch: Partial<IdpMapping>) => {
    resetReview();
    setRows(current => current.map(row => row.id === id ? { ...row, mapping: { ...row.mapping, ...patch } } : row));
  };
  const remove = (id: number) => {
    resetReview();
    setRows(current => current.filter(row => row.id !== id));
  };

  const save = () => {
    resetReview();
    return wrap(() => run({ done: "Group mappings saved", fail: (e) => {
      if (!newerValues(e)) return undefined;
      void res.reload();
      return SAVED_FIRST;
    } }, () => api.putIdpMappings(org, mappings.map((r) => ({ ...r, group: r.group.trim() })), account, saved ?? undefined), () => res.reload()));
  };
  const snapshot = (value: string) => { const p = parseSnapshot(value); if ("error" in p) { toast(p.error, "error"); return null; } return p.groups; };
  const preview = () => {
    const text = latestText.current;
    const g = snapshot(text);
    if (!g) return;
    resetReview();
    const expected = revision.current;
    void wrap(async () => {
      try {
        const result = await api.idpPreview(org, g, account);
        if (current(expected)) setPlan({ text, result, revision: expected });
      } catch (e) { if (current(expected)) setNotice(toPortalError(e).message); }
    });
  };
  const apply = () => {
    if (!editable || !journalReady || pending || !workspace || !plan || !binding || noMappedGroups || applying.current ||
        previewed?.revision !== revision.current) return;
    const g = snapshot(text);
    if (!g) return;
    const expected = revision.current;
    const leaving = plan.removeFromOrganization.length;
    applying.current = true;
    void wrap(async () => {
      let reserved: ApplyCheck | undefined;
      let preparing = false;
      try {
        const ok = await confirmDialog({
          title: "Apply this snapshot?",
          body: <>{planSummary(plan)}.{plan.removalEffects && <> {plan.removalEffects.revokes} {plan.removalEffects.keeps}</>}</>,
          confirmLabel: leaving ? "Apply and remove people" : "Apply", danger: leaving > 0,
        });
        if (!ok || !current(expected)) return;
        setNotice("");
        let exact = { eventId: `ui-${crypto.randomUUID()}`, reviewBinding: binding };
        if (plan.preparedApply === true) {
          preparing = true;
          const prepared = await api.idpPrepareReviewed(org, g, binding, account);
          if (!current(expected)) return;
          if (typeof prepared?.eventId !== "string" || !managedId(prepared.eventId)
            || prepared.reviewBinding !== binding || !timestamp(prepared.expiresAt)) {
            setPlan(null);
            setNotice("Portal did not confirm the preparation. Preview the snapshot again; no application was sent.");
            return;
          }
          exact = { eventId: prepared.eventId, reviewBinding: binding };
          preparing = false;
        }
        const won = await mini.kv.compareExchange?.(await key(), undefined, exact, workspace);
        if (!current(expected)) return;
        if (won !== true) {
          if (won === false) {
            const saved = await readCheck();
            if (current(expected)) setPending(saved);
          }
          if (current(expected)) setNotice("Mini could not save a new application check. Nothing was sent.");
          return;
        }
        reserved = exact;
        setPending(exact);
        const result = managedId(exact.eventId)
          ? await api.idpCommitReviewed(org, exact.eventId, g, binding, account)
          : await api.idpApplyReviewed(org, exact.eventId, g, binding, account);
        if (!current(expected)) return;
        setPlan(null);
        if (result?.applied === true && await forget(exact)) {
          if (current(expected)) setNotice("Reviewed group changes applied.");
        } else if (current(expected)) setNotice("The result is not confirmed. Check the saved application.");
      } catch (e) {
        if (!current(expected)) return;
        const error = toPortalError(e);
        setPlan(null);
        if (preparing) {
          setNotice("Portal did not confirm the preparation. Preview the snapshot again; no application was sent.");
        } else if (reserved && managedId(reserved.eventId)) {
          setNotice("The result is not confirmed. Check the saved application.");
        } else if (error.code === "conflict" && (error.detail as { reason?: string } | null)?.reason === "idp_review_changed") {
          if (reserved && !await forget(reserved).catch(() => false)) {
            if (current(expected)) setNotice("Nothing was applied, but Mini could not clear the saved check.");
            return;
          }
          if (!current(expected)) return;
          setNotice("The group impact changed. Nothing was applied.");
          try {
            const result = await api.idpPreview(org, g, account);
            if (current(expected)) {
              setPlan({ text, result, revision: expected });
              setNotice("Review the updated impact. Nothing was applied.");
            }
          } catch { /* Keep the pasted snapshot and let the admin preview again. */ }
        } else if (error.status === 404 && error.message === "No such endpoint.") {
          if (reserved) await forget(reserved).catch(() => false);
          if (current(expected)) setNotice("This Portal cannot apply a reviewed snapshot. Nothing was sent through a fallback route.");
        } else {
          setNotice(reserved ? "The result is not confirmed. Check the saved application."
            : "Mini could not save an application check. Nothing was sent.");
        }
      } finally { applying.current = false; }
    });
  };

  return (
    <Section title="Groups from your company directory" sub="Identity provider groups" right={saved === null ? <Pill>Not available</Pill> : undefined}>
      {editable && pending && <div>
        <p class="hint">A reviewed group application still needs confirmation. Checking does not apply it again.</p>
        <Button size="sm" disabled={busy} onClick={() => checkSaved()}>Check saved application</Button>
        {closable === pending && <Button size="sm" disabled={busy} onClick={() => checkSaved(true)}>Close expired application</Button>}
      </div>}
      {notice && <p role="status" class="hint">{notice}</p>}
      <Async res={res} rows={2}>
        {() => saved === null ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This portal does not offer group onboarding yet; ask your operator to update it.</div> : (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
            <div class="hint">People in a mapped group get that role in the workspace the next time the provider sends its groups. Someone not yet signed in is granted at first sign-in.</div>
            <Reveal shows={rows.length ? "rows" : "none"}>
            {rows.length === 0 && <EmptyState icon="users" title="No groups mapped" sub="Add a row to start." />}
            {rows.length > 0 && <Rows as="div" class="portal-view" keys={rows.map((r) => String(r.id))}>
            {rows.map(({ id, mapping: r }, i) => {
              const bad = wrong?.index === i ? wrong.field : undefined;
              return (
              <fieldset key={id} aria-label={`Mapping ${i + 1}`} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", gap: "var(--sp-2)", alignItems: "flex-end", flexWrap: "wrap" }}>
                <input class="inp mono" aria-label="Provider group" aria-invalid={bad === "group" || undefined} aria-describedby={bad === "group" ? errId : undefined} placeholder="eng" disabled={!editable} value={r.group} onInput={(e) => set(id, { group: (e.target as HTMLInputElement).value })} />
                <SaidWith ids={bad === "workspaceId" ? errId : ""}><Select label="Workspace" invalid={bad === "workspaceId"} value={r.workspaceId} disabled={!editable} onChange={(v) => set(id, { workspaceId: v })} options={[{ value: "", label: "Choose…" }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))]} /></SaidWith>
                <Select label="Role" invalid={bad === "role"} value={r.role} disabled={!editable} onChange={(v) => set(id, { role: v })} options={WS_ROLES.map((x) => ({ value: x, label: x }))} />
                {editable && <Button size="sm" kind="ghost" onClick={() => remove(id)}>Remove</Button>}
              </fieldset>
              );
            })}
            </Rows>}
            </Reveal>
            {editable && (
              <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                <Button size="sm" onClick={() => { resetReview(); const row = newRow({ ...BLANK }); setRows(current => [...current, row]); }}>Add mapping</Button>
                <Button size="sm" disabled={busy || !!error || JSON.stringify(mappings) === JSON.stringify(saved)} describedBy={error && rows.length > 0 ? errId : undefined} onClick={save}>Save mappings</Button>
              </div>
            )}
            {/* Not an alert: it names the group being typed, so it would be read out again for every key. The field and Save carry it. */}
            {error && rows.length > 0 && <div id={errId} class="hint" style={{ color: "var(--danger-ink)" }}>{error}</div>}
            {editable && saved.length > 0 && (
              <>
                <TextArea label="Provider snapshot" rows={5} mono value={text} onInput={(v) => { latestText.current = v; resetReview(); setText(v); }} hint="Paste the groups and member IDs your provider returned. Leave missing groups out. An empty list means the provider confirmed that group has no members. Preview changes nothing." />
                <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                  <Button size="sm" disabled={busy} onClick={preview}>Preview</Button>
                  <Button size="sm" disabled={busy || !journalReady || !!pending || !plan || !binding || plan.applied || noMappedGroups} onClick={apply}>Apply</Button>
                </div>
                <Reveal shows={plan ? "plan" : ""}>{plan && (
                  <Note>
                    <strong>{planSummary(plan)}.</strong>
                    {!binding && <p role="status">This Portal supports previews only here. Update Portal to apply a reviewed snapshot.</p>}
                    {noMappedGroups && <p role="status">No mapped groups were included in this snapshot. Preview current data before applying.</p>}
                    {skippedGroups.length > 0 && <p role="note" aria-label="Groups not checked">
                      Missing from the snapshot: {skippedGroups.join(", ")}. Access from these groups stays unchanged.
                    </p>}
                    <PreviewImpact plan={plan} workspaceName={(id) => workspaces.find(w => bare(w.id) === bare(id))?.name ?? "Workspace unavailable"} />
                    {plan.removalEffects && <div>{plan.removalEffects.revokes}<br />{plan.removalEffects.keeps}</div>}
                    {plan.pendingSignIn.length > 0 && <div>{plan.pendingSignIn.length} not signed in yet; access follows their first sign-in.</div>}
                    {plan.protectedNotes.map((n) => <div key={n.userId}>{n.email}: {n.reason}</div>)}
                  </Note>
                )}</Reveal>
              </>
            )}
          </div>
        )}
      </Async>
    </Section>
  );
}


function PreviewImpact({ plan, workspaceName }: { plan: IdpPlan; workspaceName(id: string): string }) {
  const groups: { label: string; rows: IdpChange[] }[] = [
    { label: "Gain workspace access", rows: plan.gain },
    { label: "Change workspace role", rows: plan.change },
    { label: "Lose workspace access", rows: plan.lose },
  ].filter(group => group.rows.length > 0);
  if (!groups.length) return null;
  return <details>
    <summary>See who is affected</summary>
    {groups.map(group => <section aria-label={group.label} key={group.label}>
      <strong>{group.label}</strong>
      <ul>{group.rows.map(row => <li key={JSON.stringify([row.userId, row.workspaceId, row.group])}>
        <b>{row.email}</b> · {workspaceName(row.workspaceId)}. {row.reason}
        {plan.removeFromOrganization.includes(row.userId) && <> Would also leave the organisation if applied.</>}
      </li>)}</ul>
    </section>)}
  </details>;
}
