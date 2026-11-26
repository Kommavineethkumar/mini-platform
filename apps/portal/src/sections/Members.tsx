import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, IconButton, Segmented, Select, Table, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, Note, Page, SearchBox, StatusPill, Who, confirmDialog, run, toast, useBusy, useDebounced, useResource, useWidth, PageHead } from "../kitx";
import { ORG_ROLES, ROLE_BLURB, ROLE_LABEL, can, type OrgRole } from "../perms";
import { useSession } from "../session";
import { bare, fmtDate, inviteWhen, parseEmails, plural, restoreRefusal } from "../util";
import { plainText, toPortalError } from "../host";
import { OffboardSheet } from "./Offboarding";
import { AccessReviews } from "./AccessReviews";
import type { Invite, InviteCreated, Member } from "../types";

/** What a restore brings back, said the same way in the confirmation, the toast, the Removed tab and the success message. */
const RESTORE_SCOPE = "Restoring brings back their membership and role only. Workspace and project seats, devices and the reporting line do not come back, and they sign in again.";
const INVITE_ROLES = ORG_ROLES.filter((r) => r !== "owner");

export type Tab = "active" | "invited" | "removed" | "reviews";
/** The tab named in the page location, or Members when it names none we have. */
export const asTab = (v: unknown): Tab => v === "invited" || v === "removed" || v === "reviews" ? v : "active";
/** One line for an invitation that was not created: the reason alone when it already names the address, otherwise address and reason. */
export const failureLine = (f: { email: string; reason: string }): string => f.reason.toLowerCase().includes(f.email.toLowerCase()) ? f.reason : `${f.email}: ${f.reason}`;

export function Members() {
  const s = useSession();
  // Under 600 px the columns would scroll sideways and hide the status and the actions: each row stacks instead.
  const [boxRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < 600;
  const org = bare(s.org.id);
  const manage = can(s.role, "members.manage");
  const [tab, setTab] = useState<Tab>(asTab(s.nav.params.tab));
  /** The tab is kept in the page location too, so the page comes back on the same tab after the sign-in has ended and returned. */
  const pickTab = (next: Tab) => { setTab(next); s.go("members", next === "active" ? {} : { tab: next }); };
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [roleHelp, setRoleHelp] = useState(false);
  const dq = useDebounced(q);
  const [inviting, setInviting] = useState(s.nav.params.invite === "1");
  const [offboard, setOffboard] = useState<Member | null>(null);
  const [busy, wrap] = useBusy();

  const list = useResource(() => api.members(org, { q: dq, role }), [org, dq, role]);
  const inv = useResource(() => api.invites(org), [org], !manage);
  const gone = useResource(() => api.removedMembers(org), [org], !manage);
  useEffect(() => { if (s.nav.params.invite === "1") setInviting(true); }, [s.nav.params.invite]);

  const rows = (list.data ?? []).filter((m) => m.status !== "removed");
  const pendingInvites = (inv.data ?? []).filter((i) => i.state === "pending");
  const removed = gone.data ?? [];
  const refresh = async () => { await Promise.all([list.reload(), inv.reload(), gone.reload(), s.reloadPeople(), s.refreshBadges()]); };
  /** Brings a removed person back. Used by the Undo on the removal toast and by the Removed tab. A refusal, or a lost race with another admin, ends with a fresh list. */
  const restore = async (m: Member) => {
    const ok = await run({ done: (back: Member) => `${m.name || m.email} is back as ${ROLE_LABEL[back.role as OrgRole] ?? back.role}. Their workspace and project seats, devices and reporting line did not come back. They sign in again, and you add them to workspaces and projects by hand.`, fail: (e) => restoreRefusal(e) ?? toPortalError(e).message }, () => api.restoreMember(org, m.userId), refresh);
    if (!ok) await refresh().catch(() => {});
    return ok;
  };

  const changeRole = async (m: Member, next: string) => {
    if (next === m.role) return;
    if ((m.role === "owner" || next === "owner") && !(await confirmDialog({ title: `Change ${m.name}'s role to ${ROLE_LABEL[next as OrgRole] ?? next}?`, body: next === "owner" ? "Owners have full control of the organisation." : "They lose owner rights straight away.", confirmLabel: "Change role", danger: false }))) return;
    await wrap(() => run({ done: `${m.name} is now ${ROLE_LABEL[next as OrgRole] ?? next}` }, () => api.setMemberRole(org, m.userId, next), refresh));
  };

  const roleCell = (m: Member) => manage && m.status === "active" && m.userId !== s.me.user.id
    ? <Select label="" value={m.role as string} disabled={busy} options={ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} onChange={(r) => changeRole(m, r)} />
    : <span>{ROLE_LABEL[m.role as OrgRole] ?? m.role}{m.userId === s.me.user.id ? <span class="muted"> · you</span> : ""}</span>;
  const actions = (m: Member) => m.userId === s.me.user.id ? null : (
    <span style={{ display: "inline-flex", gap: 4 }}>
      {m.status === "active" && <Button size="sm" onClick={() => setOffboard(m)}>Offboard</Button>}
      <IconButton icon="trash" label={`Remove ${m.name}`} onClick={async () => {
        if (!(await confirmDialog({ title: `Remove ${m.name} now?`, body: "They lose access straight away. For 30 days you can restore them from the Removed tab. Restoring brings back their membership and role only. Workspace and project seats, sign-ins, devices and the reporting line do not come back. To move their work to someone first, use Offboard instead.", confirmLabel: "Remove now" }))) return;
        await run({ done: `${m.name} removed. Undo brings back their membership and role only.`, undo: { label: "Undo", run: () => restore(m) } }, () => api.removeMember(org, m.userId), refresh);
      }} />
    </span>);
  const daysLeftText = (m: Member) => m.daysLeft === undefined ? "" : m.daysLeft === 1 ? "1 day left" : `${m.daysLeft} days left`;
  const restoreButton = (m: Member) => <Button size="sm" disabled={busy} onClick={() => wrap(() => restore(m))}>Restore</Button>;
  const revokeButton = (i: Invite) => i.state === "pending" ? <Button size="sm" kind="danger" onClick={async () => {
    if (!(await confirmDialog({ title: `Revoke the invitation for ${i.email}?`, body: "The link stops working immediately.", confirmLabel: "Revoke invite" }))) return;
    await run({ done: `Invitation for ${i.email} revoked` }, () => api.revokeInvite(org, i.id), refresh);
  }}>Revoke</Button> : null;

  return (
    <Page>
      <PageHead title="Members" sub={`${plural(rows.filter((m) => m.status === "active").length, "person", "people")}${manage ? ` · ${pendingInvites.length} invited` : ""}`}
        right={manage ? <Button kind="primary" icon="plus" onClick={() => setInviting(true)}>Invite</Button> : undefined} />
      {!manage && <Note icon="lock">Only owners and admins can change members. You can see who is here.</Note>}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {manage && <Segmented label="Members, invitations, removed people or access reviews" value={tab} onChange={pickTab} items={[{ value: "active", label: "Members" }, { value: "invited", label: <>Invited{pendingInvites.length > 0 && <span class="num muted"> {pendingInvites.length}</span>}</> }, { value: "removed", label: <>Removed{removed.length > 0 && <span class="num muted"> {removed.length}</span>}</> }, { value: "reviews", label: width > 0 && width < 420 ? "Reviews" : "Access reviews" }]} />}
        {tab === "active" && <>
          <SearchBox value={q} onInput={setQ} placeholder="Search by name or email" />
          <Select label="" width={160} value={role} options={[{ value: "", label: "All roles" }, ...ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))]} onChange={setRole} />
          <IconButton icon="info" label="What each role can do" pressed={roleHelp} expanded={roleHelp} onClick={() => setRoleHelp(!roleHelp)} />
        </>}
      </div>
      {tab === "active" && roleHelp && (
        <dl class="portal-rolehelp" aria-label="What each role can do">
          {ORG_ROLES.map((r) => <div key={r}><dt>{ROLE_LABEL[r]}</dt><dd>{ROLE_BLURB[r]}</dd></div>)}
        </dl>
      )}

      <div ref={boxRef} class={narrow ? "portal-stacked" : undefined} style={{ minWidth: 0 }}>
      {tab === "reviews" && manage ? <AccessReviews org={org} /> : tab === "active" ? (
        <Async res={list} isEmpty={() => rows.length === 0} empty={<EmptyState icon="users" title={q || role ? "Nobody matches" : "No members"} sub={q || role ? "Try a different search or role." : "Invite people to get started."} action={manage && !q && !role ? <Button kind="primary" onClick={() => setInviting(true)}>Invite people</Button> : undefined} />}>
          {() => (
            <Table rows={rows} label="Members" columns={narrow ? [
              { key: "who", title: "Person", render: (m: Member) => (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, padding: "2px 0" }}>
                  <Who name={m.name || m.email} sub={m.email} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {roleCell(m)}
                    <StatusPill status={m.status} />
                    {actions(m)}
                  </div>
                </div>) },
            ] : [
              { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={m.email} /> },
              { key: "role", title: "Role", width: 170, render: roleCell },
              { key: "status", title: "Status", width: 130, render: (m) => <StatusPill status={m.status} /> },
              { key: "joined", title: "Joined", width: 120, render: (m) => <span class="muted">{fmtDate(m.joinedAt)}</span> },
              ...(manage ? [{ key: "act", title: "", width: 150, align: "right" as const, render: actions }] : []),
            ]} />
          )}
        </Async>
      ) : tab === "removed" && manage ? (
        <Async res={gone} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="users" title="Nobody removed" sub={`People you remove stay here for 30 days. ${RESTORE_SCOPE}`} />}>
          {(rowsR) => (<>
            <Note icon="info">{RESTORE_SCOPE}</Note>
            <Table rows={rowsR} label="Removed people" columns={narrow ? [
              { key: "who", title: "Person", render: (m: Member) => (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, padding: "2px 0" }}>
                  <Who name={m.name || m.email} sub={m.email} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span>{ROLE_LABEL[m.role as OrgRole] ?? m.role}</span>
                    <span class="muted">{daysLeftText(m)}</span>
                    {restoreButton(m)}
                  </div>
                </div>) },
            ] : [
              { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={m.email} /> },
              { key: "role", title: "Role they had", width: 150, render: (m) => ROLE_LABEL[m.role as OrgRole] ?? m.role },
              { key: "removed", title: "Removed", width: 120, render: (m) => <span class="muted">{fmtDate(m.removedAt)}</span> },
              { key: "left", title: "Can be restored", width: 170, render: (m) => <span class="muted">{daysLeftText(m)}</span> },
              { key: "act", title: "", width: 110, align: "right", render: restoreButton },
            ]} /></>
          )}
        </Async>
      ) : (
        <Async res={inv} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="mail" title="No invitations" sub="People you invite show up here until they join." action={<Button kind="primary" onClick={() => setInviting(true)}>Invite people</Button>} />}>
          {(rowsI) => (
            <Table rows={rowsI} label="Invitations" columns={narrow ? [
              { key: "email", title: "Email", render: (i: Invite) => (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, padding: "2px 0" }}>
                  <b style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{i.email}</b>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span>{ROLE_LABEL[i.role as OrgRole] ?? i.role}</span>
                    <StatusPill status={i.state ?? "pending"} />
                    {inviteWhen(i) && <span class="muted">{inviteWhen(i)}</span>}
                    {revokeButton(i)}
                  </div>
                </div>) },
            ] : [
              { key: "email", title: "Email", render: (i) => <b style={{ fontWeight: 600 }}>{i.email}</b> },
              { key: "role", title: "Role", width: 110, render: (i) => ROLE_LABEL[i.role as OrgRole] ?? i.role },
              { key: "state", title: "Status", width: 120, render: (i) => <StatusPill status={i.state ?? "pending"} /> },
              { key: "sent", title: "Sent", width: 100, render: (i) => <span class="muted">{i.createdAt ? ago(i.createdAt) : ""}</span> },
              { key: "exp", title: "Date", width: 170, render: (i) => <span class="muted">{inviteWhen(i)}</span> },
              { key: "act", title: "", width: 90, align: "right", render: revokeButton },
            ]} />
          )}
        </Async>
      )}
      </div>

      {inviting && <InviteDialog onClose={() => setInviting(false)} onSent={() => { pickTab("invited"); void refresh(); }} />}
      {offboard && <OffboardSheet member={offboard} onClose={() => setOffboard(null)} onDone={refresh} />}
    </Page>
  );
}

const EXPIRY = [{ value: "1", label: "In 1 day" }, { value: "3", label: "In 3 days" }, { value: "7", label: "In 7 days" }, { value: "14", label: "In 14 days" }, { value: "30", label: "In 30 days" }];

/** One read-only value with its Copy button. Module-level on purpose: declared inside the dialog it was a new component type on every render, so the input and the button remounted each time the session refreshed and a click on Copy could land on a detached node. */
export function CodeRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <span class="muted" style={{ width: 80, fontSize: 12 }}>{label}</span>
      <input class="inp mono" readOnly aria-label={label} value={value} onFocus={(e) => (e.target as HTMLInputElement).select()} style={{ fontSize: 12 }} /><CopyButton text={value} />
    </div>
  );
}

function InviteDialog({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const wsRes = useResource(() => api.workspaces(org), [org]);
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [bad, setBad] = useState<string[]>([]);
  const [role, setRole] = useState<OrgRole>("member");
  const [wsIds, setWsIds] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [days, setDays] = useState("7");
  // Projects of the chosen workspaces; one left behind by unticking its workspace is dropped.
  const offered = s.org.workspaces.filter((w) => wsIds.includes(bare(w.id))).flatMap((w) => w.projects.map((p) => ({ id: bare(p.id), name: p.name, ws: w.name })));
  const chosen = projectIds.filter((id) => offered.some((p) => p.id === id));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ ok: InviteCreated[]; failed: { email: string; reason: string }[] } | null>(null);

  const commit = (text = draft) => {
    const r = parseEmails(text, emails);
    if (r.emails.length) setEmails((e) => [...e, ...r.emails]);
    setBad(r.invalid);
    setDraft(r.invalid.join(" "));
  };

  const send = async () => {
    const r = parseEmails(draft, emails);
    const all = [...emails, ...r.emails];
    if (r.invalid.length) { setBad(r.invalid); return; }
    if (!all.length) return;
    setBusy(true);
    setSendError(null);
    const ok: InviteCreated[] = [];
    const failed: { email: string; reason: string }[] = [];
    for (const email of all) {
      try { ok.push(await api.createInvite(org, { email, role, workspaceIds: wsIds, ...(chosen.length ? { projectIds: chosen } : {}), expiresInDays: Number(days), message: message.trim() || undefined })); }
      catch (e) { failed.push({ email, reason: plainReason(e as Error) }); }
    }
    setBusy(false);
    if (!ok.length) {
      // Nothing was created: stay on the form with the addresses kept, so a retry is one click.
      setEmails(all);
      setDraft("");
      const first = failed[0]?.reason ?? "";
      setSendError(failed.length === 1 ? first : `${first} (${failed.length} invitations)`);
      return;
    }
    setEmails([]); setDraft("");
    setCreated({ ok, failed });
    if (ok.length) { toast(ok.length === 1 ? `Invitation created for ${ok[0]!.email}` : `${ok.length} invitations created`); onSent(); }
  };

  if (created) {
    const addr = s.portalHost ? `${location.protocol === "https:" ? "https" : "http"}://${s.portalHost}` : "";
    return (
      <Dialog title="Invitations created" sub="These codes are shown once. Copy them now; they cannot be shown again." width={620} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
        {created.ok.map((c) => (
          <div key={c.email} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{c.email}</div>
            {c.url && <CodeRow label="Invite link" value={c.url} />}
            {c.token ? <CodeRow label="Invite code" value={c.token} /> : <div class="muted" style={{ fontSize: 12.5 }}>The portal did not return a code. Revoke this invitation under Invited and create it again.</div>}
          </div>
        ))}
        {created.ok.length > 0 && <Note>{c_hint(addr)}</Note>}
        {created.failed.map((f) => <div key={f.email} role="alert" style={{ fontSize: 12.5, color: "var(--danger-ink)" }}>{failureLine(f)}</div>)}
      </Dialog>
    );
  }

  const wsList = wsRes.data ?? [];
  const pendingCount = emails.length + parseEmails(draft, emails).emails.length;
  return (
    <Dialog title={`Invite people to ${s.org.name}`} sub="Each person gets their own invitation." width={600} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || (!emails.length && !draft.trim())} onClick={send}>{busy ? "Creating…" : sendError ? "Try again" : pendingCount > 1 ? `Create ${pendingCount} invites` : "Create invite"}</Button></>}>
      <div>
        <label class="lbl" for="invite-emails">People</label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: 6, borderRadius: 8, background: "var(--field)", boxShadow: bad.length ? "0 0 0 1.5px var(--danger)" : "var(--pill-shadow)" }}>
          {emails.map((e) => <span key={e} class="chip">{e}<button type="button" aria-label={`Remove ${e}`} class="portal-chip-x" onClick={() => setEmails(emails.filter((x) => x !== e))}>×</button></span>)}
          <input id="invite-emails" style={{ flex: 1, minWidth: 180, border: 0, background: "transparent", outline: "none", fontSize: 13, height: 24 }} placeholder={emails.length ? "" : "Add email or paste a list"} value={draft}
            onInput={(e) => { const v = (e.target as HTMLInputElement).value; if (/[\s,;]$/.test(v) || v.includes("\n")) commit(v); else setDraft(v); }}
            onPaste={(e) => { const t = e.clipboardData?.getData("text") ?? ""; if (/[\s,;]/.test(t.trim())) { e.preventDefault(); commit(draft + " " + t); } }}
            onBlur={() => draft.trim() && commit()}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Backspace" && !draft && emails.length) setEmails(emails.slice(0, -1)); }} />
        </div>
        {sendError && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>No invitation was created. {sendError}</div>}
        {bad.length > 0 && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{bad.join(", ")} {bad.length === 1 ? "is not a valid email address" : "are not valid email addresses"}.</div>}
      </div>
      <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <legend class="lbl" style={{ padding: 0 }}>Role</legend>
        <div class="portal-rolecards">
          {INVITE_ROLES.map((r) => (
            <button key={r} type="button" class="portal-cardbtn" aria-pressed={role === r} onClick={() => setRole(r)}>
              <b>{ROLE_LABEL[r]}</b>
              <span class="muted">{ROLE_BLURB[r]}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Select label="Invite expires" value={days} options={EXPIRY} onChange={setDays} />
      </div>
      <div>
        <div class="lbl">Workspaces</div>
        {wsRes.loading && !wsRes.data ? <div class="muted" style={{ fontSize: 12.5 }}>Loading workspaces…</div> : wsRes.error ? <div class="hint" style={{ color: "var(--danger-ink)" }}>{plainReason(wsRes.error)}</div> : wsList.length === 0 ? <div class="muted" style={{ fontSize: 12.5 }}>No workspaces yet. They join the organisation only.</div> : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 18px" }}>{wsList.map((w) => <Checkbox key={w.id} checked={wsIds.includes(bare(w.id))} label={w.name} onChange={(on) => setWsIds(on ? [...wsIds, bare(w.id)] : wsIds.filter((x) => x !== bare(w.id)))} />)}</div>
        )}
      </div>
      {offered.length > 0 && (
        <div>
          <div class="lbl">Projects</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 18px" }}>{offered.map((p) => <Checkbox key={p.id} checked={chosen.includes(p.id)} label={p.name} sub={wsIds.length > 1 ? p.ws : undefined} onChange={(on) => setProjectIds(on ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />)}</div>
          <div class="hint">They join the projects you tick as a member when they accept.</div>
        </div>
      )}
      <TextArea label="Message (optional)" rows={2} value={message} onInput={setMessage} placeholder="Welcome to the team. Start with the handbook." />
    </Dialog>
  );
}

/** The invite dialog's reading of a failed call. */
export function plainReason(e: Error): string {
  return plainText(e.message);
}

function c_hint(addr: string) {
  return <>To join: in Mini open Settings › Accounts › Add account{addr ? <>, enter the portal address <span class="mono">{addr}</span></> : ""} and paste the invite code. Anyone with the code can join until it expires, so share it only with that person.</>;
}
