import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon, IconButton, LinkButton, Segmented, Select, Table, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, MoreMenu, Note, Page, SearchBox, StatusPill, Who, confirmDialog, copyText, run, toast, useBusy, useDebounced, useResource, PageHead, QuietSelect, type PageHeadMoreItem } from "../kitx";
import { ORG_ROLES, ROLE_BLURB, ROLE_LABEL, can, canOpenSection, mayChangeMember, roleChangeReview, type OrgRole } from "../perms";
import { useNarrow } from "../fitTable";
import { useSession, type Session } from "../session";
import { accessChangedFirst, bare, badEmails, fmtDate, keepRefusal, parseEmails, plural, restoreRefusal, workspaceDisplayNames } from "../util";
import { mini, plainText, toPortalError } from "../host";
import { MemberPage, RoleSelect } from "./MemberPage";
import { OffboardSheet, keptWords } from "./Offboarding";
import { MemberPasswordResetDialog, canResetPasswords } from "./MemberPasswordReset";
import { AccessReviews } from "./AccessReviews";
import { InvitedList } from "./Invited";
import type { Invite, InviteCreated, Member } from "../types";
import { inviteBatchJournal, settledBatch, type InviteBatch } from "../inviteBatchJournal";
import { Arrive, Panel, TableRows } from "../moves";
import { hasTyped, leaveTyped, takeTyped } from "../typedKept";

/** What a restore brings back, said the same way in the confirmation, the toast, the Removed tab and the success message. */
const RESTORE_SCOPE = "Restoring brings back their membership and role only. Workspace and project seats, devices and the reporting line do not come back, and they sign in again.";
/** How the portal refuses an invitation to a workspace or project that is gone. */
const PLACE_GONE = /^(Workspace|Project) \S+ is not in this organisation/;
const INVITE_ROLES = ORG_ROLES.filter((r) => r !== "owner");
const memberLabel = ({ name, email }: Member) => name && email && name !== email ? `${name} (${email})` : name || email;
/** A person's muted second line: their email, then one dated fact ("Joined 3 Mar 2026") when the date is known. This
 *  line carries what used to be its own table column, so a row stays readable at a glance. */
export const personSub = (email: string, word: string, at: number | undefined): string => {
  const d = fmtDate(at);
  return d ? `${email} · ${word} ${d}` : email;
};
/** How many people the list shows. The portal sends a page at a time and no total, so a list with more pages counts only its own. */
export const membersLine = (n: number, o: { filtered: boolean; paged: boolean }): string => {
  const people = plural(n, o.filtered ? "matching person" : "person", o.filtered ? "matching people" : "people");
  return o.paged ? `${people} on this page` : people;
};

export type Tab = "active" | "invited" | "removed" | "reviews";
/** The tab named in the page location, or Members when it names none we have. */
export const asTab = (v: unknown): Tab => v === "invited" || v === "removed" || v === "reviews" ? v : "active";
/** One line for an invitation that was not created: the reason alone when it already names the address, otherwise address and reason. */
export const failureLine = (f: { email: string; reason: string }): string => f.reason.toLowerCase().includes(f.email.toLowerCase()) ? f.reason : `${f.email}: ${f.reason}`;

export function Members() {
  const s = useSession();
  // Under 720 px the columns would scroll sideways and hide the status and the actions: each row stacks instead.
  const [boxRef, narrow, width] = useNarrow(720);
  const org = bare(s.org.id);
  const manage = can(s.role, "members.manage");
  const [tab, setTab] = useState<Tab>(asTab(s.nav.params.tab));
  /** The tab is kept in the page location too, so the page comes back on the same tab after the sign-in has ended and returned. */
  const pickTab = (next: Tab) => { setTab(next); s.go("members", next === "active" ? {} : { tab: next }); };
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [roleHelp, setRoleHelp] = useState(false);
  const dq = useDebounced(q);
  // Somebody whose sign-in ended while they were inviting goes on where they were.
  const [inviting, setInviting] = useState(s.nav.params.invite === "1" || hasTyped(inviteForm(s.account, org, s.me.user.id)));
  const [offboard, setOffboard] = useState<Member | null>(null);
  const [resetting, setResetting] = useState<Member | null>(null);
  /** The person whose row was pressed. A guest sees names only, so there is no page to open for them. */
  const [opened, setOpened] = useState<Member | null>(null);
  const openRow = s.role === "guest" ? undefined : setOpened;
  const [busy, wrap] = useBusy();

  const [breadcrumbs, setBreadcrumbs] = useState<{ filter: string; cursors: string[] }>({ filter: "", cursors: [] });
  const removedTab = tab === "removed";
  const filter = JSON.stringify([s.account, org, tab, removedTab ? "" : q, removedTab ? "" : role]);
  const cursors = breadcrumbs.filter === filter ? breadcrumbs.cursors : [];
  const cursor = cursors.at(-1);
  const waiting = !removedTab && q !== dq;
  const pageKey = JSON.stringify([filter, cursor]);
  const request = useRef({ key: pageKey });
  if (request.current.key !== pageKey) request.current = { key: pageKey };
  const generation = request.current;
  const members = useResource(async () => ({
    generation,
    ...await api.memberPage(org, removedTab ? { status: "removed", cursor } : { q: dq, role, cursor }),
  }), [pageKey, waiting], waiting || (tab !== "active" && !(manage && removedTab)), ["members", "tree"]);
  // useResource intentionally keeps previous data while it reloads. A previous
  // filter, page or organization must never supply actionable table rows.
  const list = { ...members, data: !waiting && members.data?.generation === generation ? members.data : undefined,
    error: waiting ? null : members.error };
  const page = list.data;
  const rows = page?.rows ?? [];
  const reviewKey = JSON.stringify([pageKey, s.me.user.id, manage]);
  const memberReview = useRef<{ controller: AbortController; key: string; member: Member } | null>(null);
  const currentReview = useRef({ key: reviewKey, rows });
  currentReview.current = { key: reviewKey, rows };
  const canSubmitMemberReview = (review: NonNullable<typeof memberReview.current>) => {
    const current = currentReview.current;
    return current.key === review.key && current.rows.some(row =>
      row.userId === review.member.userId && row.role === review.member.role && row.status === review.member.status
      && row.name === review.member.name && row.email === review.member.email);
  };
  useLayoutEffect(() => () => { memberReview.current?.controller.abort(); }, []);
  useLayoutEffect(() => {
    const review = memberReview.current;
    if (review && !canSubmitMemberReview(review)) review.controller.abort();
  }, [reviewKey, rows]);
  const inviteScope = JSON.stringify([s.account, org, s.me.user.id, manage]);
  const inviteScopeRef = useRef({ key: inviteScope });
  if (inviteScopeRef.current.key !== inviteScope) inviteScopeRef.current = { key: inviteScope };
  const inviteGeneration = inviteScopeRef.current;
  const revoking = useRef(new WeakMap<typeof inviteGeneration, Set<string>>());
  const invitations = useResource(async () => ({ generation: inviteGeneration, ...await api.invites(org, s.account) }), [inviteGeneration], !manage, ["members"]);
  const inv = { ...invitations, data: invitations.data?.generation === inviteGeneration ? invitations.data : undefined };
  const inviteReview = useRef<{ controller: AbortController; generation: typeof inviteGeneration; invite: Invite } | null>(null);
  const currentInvites = useRef({ generation: inviteGeneration, rows: inv.data?.rows, tab });
  currentInvites.current = { generation: inviteGeneration, rows: inv.data?.rows, tab };
  const canRevoke = (review: NonNullable<typeof inviteReview.current>) => {
    const current = currentInvites.current;
    return current.tab === "invited" && current.generation === review.generation && current.rows?.some(i =>
      i.id === review.invite.id && i.email === review.invite.email && i.state === "pending");
  };
  useLayoutEffect(() => () => { inviteReview.current?.controller.abort(); }, []);
  useLayoutEffect(() => {
    const review = inviteReview.current;
    if (review && !canRevoke(review)) review.controller.abort();
  }, [inviteGeneration, inv.data, tab]);
  useEffect(() => { if (s.nav.params.invite === "1") setInviting(true); }, [s.nav.params.invite, s.nav.params.at]);

  const pendingCount = !inv.loading && !inv.error && inv.data?.countKnown
    ? inv.data.rows.filter(i => i.state === "pending").length : undefined;
  const inviteSummary = inv.loading ? "Checking invitations…"
    : pendingCount === undefined ? "Couldn’t check invitations"
    : pendingCount === 0 ? "No pending invitations shown"
    : `${pendingCount} pending invitation${pendingCount === 1 ? "" : "s"} shown`;
  const refresh = async () => {
    await Promise.all([(tab === "active" || removedTab) && !waiting ? list.reload() : undefined, inv.reload(), s.refreshBadges()]);
  };
  // The request can fail before supplying a page, but the previous cursor is still known.
  const nextCursor = page?.nextCursor;
  // One page needs no pager: it shows once there is a page to go to.
  const pager = (nextCursor || cursors.length > 0) ? <section class="portal-pager" aria-label="Member pages" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", marginTop: "var(--sp-2)" }}>
    <Button disabled={!cursors.length} onClick={() => setBreadcrumbs({ filter, cursors: cursors.slice(0, -1) })}>Previous page</Button>
    <span role="status">Page {cursors.length + 1}</span>
    <Button disabled={!nextCursor || list.loading} onClick={() => {
      if (nextCursor) setBreadcrumbs({ filter, cursors: [...cursors, nextCursor] });
    }}>Next page</Button>
  </section> : null;
  /** Brings a removed person back. Used by the Undo on the removal toast and by the Removed tab. A refusal, or a lost race with another admin, ends with a fresh list. */
  const restore = async (m: Member) => {
    const ok = await run({ done: (back: Member) => `${m.name || m.email} is back as ${ROLE_LABEL[back.role as OrgRole] ?? back.role}. Their workspace and project seats, devices and reporting line did not come back. They sign in again, and you add them to workspaces and projects by hand.`, fail: (e) => restoreRefusal(e) ?? toPortalError(e).message }, () => api.restoreMember(org, m.userId), refresh);
    if (!ok) await refresh().catch(() => {});
    return ok;
  };

  const confirmMember = async (member: Member, options: Omit<Parameters<typeof confirmDialog>[0], "signal">) => {
    const review = { controller: new AbortController(), key: reviewKey, member };
    if (!canSubmitMemberReview(review)) return false;
    memberReview.current?.controller.abort();
    memberReview.current = review;
    const confirmed = await confirmDialog({ ...options, signal: review.controller.signal });
    if (memberReview.current !== review) return false;
    memberReview.current = null;
    return confirmed && !review.controller.signal.aborted && canSubmitMemberReview(review);
  };

  const changeRole = async (m: Member, next: string) => {
    if (next === m.role) return;
    // Every change asks first and says what the new role lets them do (PTL-26). The portal still refuses a last owner.
    if (!(await confirmMember(m, { ...roleChangeReview(memberLabel(m), m.role, next), confirmLabel: "Change role", danger: false }))) return;
    const saved = await wrap(() => run({ done: `${m.name} is now ${ROLE_LABEL[next as OrgRole] ?? next}`, fail: (e) => accessChangedFirst(e, m.name || m.email, (r) => ROLE_LABEL[r as OrgRole] ?? r) },
      () => api.setMemberRole(org, m.userId, next, m.role), refresh));
    // The list may be older than what refused it.
    if (!saved) await refresh().catch(() => {});
    // A list filtered by role may no longer hold them: their open page keeps what was just saved.
    if (saved) setOpened((o) => (o?.userId === m.userId ? { ...o, role: next } : o));
  };

  /** Nobody changes themself here, and only an owner changes an owner. */
  const mayChange = (m: Member) => m.userId !== s.me.user.id && mayChangeMember(s.role, s.isOperator, m.role);
  const roleCell = (m: Member) => manage && m.status === "active" && mayChange(m)
    ? <RoleSelect label={`Role for ${memberLabel(m)}`} width={118} value={m.role as string} disabled={busy} onChange={(r) => changeRole(m, r)} />
    : <span>{ROLE_LABEL[m.role as OrgRole] ?? m.role}{m.userId === s.me.user.id ? <span class="muted"> · you</span> : ""}</span>;
  const removeNow = async (m: Member) => {
    if (!(await confirmMember(m, { title: `Remove ${memberLabel(m)} now?`, body: "They lose access straight away. For 30 days you can restore them from Removed people under More actions. Restoring brings back their membership and role only. Workspace and project seats, sign-ins, devices and the reporting line do not come back. To move their work to someone first, use Offboard instead.", confirmLabel: "Remove now" }))) return;
    await run({ done: `${m.name} removed. Undo brings back their membership and role only.`, undo: { label: "Undo", run: () => restore(m) } }, () => api.removeMember(org, m.userId), refresh);
  };
  /** Calls off a removal that was scheduled for later. */
  const keep = (m: Member) => wrap(async () => {
    if (!(await run({ done: keptWords(m, s.org.name), fail: keepRefusal }, () => api.keepMember(org, m.userId), refresh))) await refresh().catch(() => {});
  });
  const keepButton = (m: Member) => m.status === "offboarding" && <Button size="sm" label={`Keep ${m.name || m.email}`} disabled={busy} onClick={() => void keep(m)}>Keep them</Button>;
  // Offboard and Remove show on the row under the pointer or keyboard focus (always on touch and in narrow panes, portal.css).
  const actions = (m: Member) => !mayChange(m) ? null : (
    <span class="portal-rowacts">
      {m.status === "active" && canResetPasswords(s.role, s.isOperator) && <Button size="sm" label={`Reset password of ${m.name || m.email}`} onClick={() => setResetting(m)}>Reset password</Button>}
      {m.status === "active" && <Button size="sm" label={`Offboard ${m.name || m.email}`} onClick={() => setOffboard(m)}>Offboard</Button>}
      {keepButton(m)}
      <IconButton icon="trash" label={`Remove ${m.name}`} onClick={() => void removeNow(m)} />
    </span>);
  /** A narrow row has room for one: Offboard, which moves the person's work on. The rest is in its menu. */
  const narrowActions = (m: Member) => !mayChange(m) ? null : (
    <span class="portal-rowacts mem-acts">
      {m.status === "active" && <Button size="sm" label={`Offboard ${m.name || m.email}`} onClick={() => setOffboard(m)}>Offboard</Button>}
      {keepButton(m)}
      <MoreMenu label={`More for ${m.name || m.email}`} items={[
        ...(m.status === "active" && canResetPasswords(s.role, s.isOperator) ? [{ label: "Reset password", icon: "lock", onClick: () => setResetting(m) }] : []),
        { label: "Remove now…", icon: "trash", danger: true, onClick: () => void removeNow(m) },
      ]} />
    </span>);
  const daysLeftText = (m: Member) => m.daysLeft === undefined ? "" : m.daysLeft === 1 ? "1 day left" : `${m.daysLeft} days left`;
  const restoreButton = (m: Member) => !mayChange(m) ? <span class="muted">Only an owner can restore an owner</span> : <Button size="sm" disabled={busy} onClick={() => wrap(() => restore(m))}>Restore</Button>;
  /** The links made since this page was opened, by invitation. The portal gives a link once, so a reload forgets them. */
  const [madeLinks, setMadeLinks] = useState<{ generation: typeof inviteGeneration; links: Record<string, MadeLink> }>();
  const links = madeLinks?.generation === inviteGeneration ? madeLinks.links : {};
  const keepLinks = (made: InviteCreated[]) => setMadeLinks((was) => ({ generation: inviteGeneration, links: { ...(was?.generation === inviteGeneration ? was.links : {}),
    ...Object.fromEntries(made.flatMap((c): [string, MadeLink][] => { const value = c.url ?? c.token; return c.invite && value ? [[c.invite.id, { value, word: c.url ? "link" : "code" }]] : []; })) } }));
  /** Asks about one open invitation, then does it once: a list that changes meanwhile takes the question away. */
  const withInvite = async (i: Invite, ask: Omit<Parameters<typeof confirmDialog>[0], "signal">, act: () => Promise<boolean>) => {
    const review = { controller: new AbortController(), generation: inviteGeneration, invite: i };
    const claimed = revoking.current.get(inviteGeneration) ?? new Set<string>();
    revoking.current.set(inviteGeneration, claimed);
    if (!canRevoke(review) || claimed.has(i.id)) return;
    inviteReview.current?.controller.abort();
    inviteReview.current = review;
    const confirmed = await confirmDialog({ ...ask, signal: review.controller.signal });
    if (inviteReview.current !== review) return;
    inviteReview.current = null;
    if (!confirmed || review.controller.signal.aborted || !canRevoke(review)) return;
    claimed.add(i.id);
    if (!await act()) claimed.delete(i.id);
  };
  const takeBack = (i: Invite) => withInvite(i, { title: `Take back the invitation for ${i.email}?`, body: "The link stops working immediately.", confirmLabel: "Take back invitation" },
    () => run({ done: `Invitation for ${i.email} taken back` }, () => api.revokeInvite(org, i.id), refresh));
  const copyLink = async (i: Invite, { value, word }: MadeLink) => {
    const ok = await copyText(value);
    toast(ok ? `Copied the ${word} for ${i.email}` : `Could not copy the ${word}. Try again.`, ok ? "ok" : "error");
  };
  const newLink = (i: Invite) => withInvite(i, { title: `Make a new link for ${i.email}?`, body: "The link you sent before stops working. Their role, places and end date stay the same.", confirmLabel: "Make a new link", danger: false }, async () => {
    try {
      const made = await api.replacePendingInvite(s.account, org, i.id);
      const value = made.url ?? made.token;
      if (currentInvites.current.generation !== inviteGeneration) return true;
      if (!value || !made.invite?.id || made.invite.email.toLowerCase() !== i.email.toLowerCase()) throw new Error("Portal did not send a new link. Look at the list again, then retry.");
      keepLinks([{ email: i.email, invite: made.invite, token: made.token, url: made.url }]);
      const ok = await copyText(value), word = made.url ? "link" : "code";
      toast(ok ? `Copied a new ${word} for ${i.email}` : `The new ${word} for ${i.email} is ready. Choose Copy ${word}.`);
      await refresh().catch(() => {});
      return true;
    } catch (e) {
      const pe = toPortalError(e);
      toast(pe.status === 404 ? "This invitation cannot get a new link. Take it back and invite them again."
        : PLACE_GONE.test(pe.message) ? "A place this invitation is for was deleted, so it cannot get a new link. Take it back and invite them again." : pe.message, "error");
      // The answer may have been lost after the old link stopped: the list says where it stands.
      await refresh().catch(() => {});
      return false;
    }
  });
  /** Only the person who sent an invitation can make its link again. */
  const sentByMe = (i: Invite) => !!i.createdBy?.id && bare(i.createdBy.id) === bare(s.me.user.id);
  const inviteActions = (i: Invite) => {
    const link = links[i.id];
    return <span class="portal-invite-acts">
      {link ? <Button size="sm" icon="copy" label={`Copy ${link.word} for ${i.email}`} onClick={() => void copyLink(i, link)}>Copy {link.word}</Button>
        : sentByMe(i) && <Button size="sm" label={`Make a new link for ${i.email}`} onClick={() => void newLink(i)}>Make a new link</Button>}
      <Button size="sm" kind="ghost" label={`Take back the invitation for ${i.email}`} onClick={() => void takeBack(i)}>Take back</Button>
    </span>;
  };

  // Only a settled page is counted or copied: never the rows of the filter before.
  const settled = tab === "active" && !!page && !list.loading && !list.error;
  const emails = settled ? rows.map((m) => m.email).filter(Boolean) : [];
  const copyAddresses = async () => {
    const ok = await copyText(emails.join(", "));
    toast(ok ? `Copied ${plural(emails.length, "email address", "email addresses")}` : "Could not copy. Select the addresses and copy them by hand.", ok ? "ok" : "error");
  };

  const more: PageHeadMoreItem[] = [
    ...(emails.length > 1 ? [{ label: `Copy ${plural(emails.length, "email address", "email addresses")}`, icon: "copy", onClick: () => void copyAddresses() }] : []),
    ...(manage ? [{ label: "Removed people", icon: "history", onClick: () => pickTab("removed") }, { label: "Access reviews", icon: "shield", onClick: () => pickTab("reviews") }] : []),
    { label: "What each role can do", icon: "info", check: roleHelp, sep: manage, onClick: () => {
      // From another view it opens the list on Members; on Members it switches the list on or off.
      setRoleHelp(tab !== "active" || !roleHelp);
      if (tab !== "active") pickTab("active");
    } },
  ];

  return (
    <Page>
      <PageHead title="Members" sub={manage ? inviteSummary : undefined} more={more}
        right={manage ? <Button kind="primary" icon="plus" onClick={() => setInviting(true)}>Invite</Button> : undefined} />
      {!manage && <Note icon="lock">Only owners and admins can change members. You can see who is here.</Note>}
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
        {manage && <Segmented label="Members, invitations, removed people or access reviews" value={tab} onChange={pickTab} items={[{ value: "active", label: "Members" }, { value: "invited", label: <>Invited{pendingCount !== undefined && pendingCount > 0 && <span class="num muted"> {pendingCount}</span>}</> },
          // Removed people and access reviews open from More; while one is open it shows here, selected, so the person sees where they are.
          ...(tab === "removed" ? [{ value: "removed" as const, label: "Removed" }] : []),
          ...(tab === "reviews" ? [{ value: "reviews" as const, label: width > 0 && width < 420 ? "Reviews" : "Access reviews" }] : [])]} />}
        {tab === "active" && <SearchBox value={q} onInput={setQ} placeholder="Search by name or email" page />}
      </div>
      {tab === "active" && <div class="portal-sentence-line">
        <fieldset class="portal-sentence" aria-label="Which members">
          <QuietSelect label="Role" value={role} set={role !== ""} words={(name, r) => (r ? `With the role ${name}` : "With any role")} options={[{ value: "", label: "All roles" }, ...ORG_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))]} onChange={setRole} />
          {role !== "" && <LinkButton tone="muted" onClick={() => setRole("")}>Clear</LinkButton>}
        </fieldset>
        <p class="muted" role="status" style={{ margin: 0, minHeight: "1lh", fontSize: "var(--fs-sm)" }}>{settled && rows.length > 0 ? membersLine(rows.length, { filtered: !!(q.trim() || role), paged: !!nextCursor || cursors.length > 0 }) : ""}</p>
      </div>}
      {tab === "active" && roleHelp && (
        <Arrive><dl class="portal-rolehelp" aria-label="What each role can do">
          {ORG_ROLES.map((r) => <div key={r}><dt>{ROLE_LABEL[r]}</dt><dd>{ROLE_BLURB[r]}</dd></div>)}
        </dl></Arrive>
      )}

      <Panel shows={tab} box={boxRef} class={narrow ? "portal-stacked" : ""} style={{ minWidth: 0 }}>
      {tab === "reviews" && manage ? <AccessReviews org={org} /> : tab === "active" ? (
        <Async res={list} isEmpty={() => rows.length === 0} empty={<EmptyState icon="users" title={q || role ? "Nobody matches" : "No members"} sub={q || role ? "Try a different search or role." : "Invite people to get started."} action={manage && !q && !role ? <Button onClick={() => setInviting(true)}>Invite people</Button> : undefined} />}>
          {() => (
            <TableRows key="active" lead={!narrow} keys={rows.map((m) => m.userId)}><Table rows={rows} label="Members" onRowClick={openRow} columns={narrow ? [
              { key: "who", title: "Person", render: (m: Member) => (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0, padding: "var(--sp-05) 0" }}>
                  <Who name={m.name || m.email} sub={personSub(m.email, "Joined", m.joinedAt)} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
                    <OwnPress>{roleCell(m)}</OwnPress>
                    <StatusPill status={m.status} />
                    {manage && <OwnPress>{narrowActions(m)}</OwnPress>}
                  </div>
                </div>) },
            ] : [
              { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={personSub(m.email, "Joined", m.joinedAt)} /> },
              { key: "role", title: "Role", width: 140, render: (m) => <OwnPress>{roleCell(m)}</OwnPress> },
              { key: "status", title: "Status", width: 100, render: (m) => <StatusPill status={m.status} /> },
              ...(manage ? [{ key: "act", title: <span class="sr-only">Actions</span>, width: 150, align: "right" as const, render: (m: Member) => <OwnPress>{actions(m)}</OwnPress> }] : []),
            ]} /></TableRows>
          )}
        </Async>
      ) : tab === "removed" && manage ? (
        <Async res={list} isEmpty={(d) => d.rows.length === 0} empty={<EmptyState icon="users" title="Nobody removed" sub={`People you remove stay here for 30 days. ${RESTORE_SCOPE}`} />}>
          {({ rows: rowsR }) => (<>
            <Note icon="info">{RESTORE_SCOPE}</Note>
            <TableRows key="removed" lead={!narrow} keys={rowsR.map((m) => m.userId)}><Table rows={rowsR} label="Removed people" columns={narrow ? [
              { key: "who", title: "Person", render: (m: Member) => (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0, padding: "var(--sp-05) 0" }}>
                  <Who name={m.name || m.email} sub={personSub(m.email, "Removed", m.removedAt)} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
                    <span>{ROLE_LABEL[m.role as OrgRole] ?? m.role}</span>
                    <span class="muted">{daysLeftText(m)}</span>
                    {restoreButton(m)}
                  </div>
                </div>) },
            ] : [
              { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={personSub(m.email, "Removed", m.removedAt)} /> },
              { key: "role", title: "Role they had", width: 150, render: (m) => ROLE_LABEL[m.role as OrgRole] ?? m.role },
              { key: "left", title: "Can be restored", width: 170, render: (m) => <span class="muted">{daysLeftText(m)}</span> },
              { key: "act", title: <span class="sr-only">Actions</span>, width: 110, align: "right", render: restoreButton },
            ]} /></TableRows></>
          )}
        </Async>
      ) : (
        <Async res={inv.data?.rows.length === 0 && (inv.loading || inv.error) ? { ...inv, data: undefined, loadedAt: undefined } : inv} isEmpty={(d) => d.rows.length === 0} empty={<EmptyState icon="mail" title="No invitations" sub="People you invite show up here until they join." action={<Button kind="primary" onClick={() => setInviting(true)}>Invite people</Button>} />}>
          {({ rows: rowsI }) => (
            <InvitedList rows={rowsI} narrow={narrow} places={s.org.workspaces} by={(i) => (sentByMe(i) ? "" : i.createdBy?.name ?? "")} actions={inviteActions} />
          )}
        </Async>
      )}
      {(tab === "active" || removedTab) && pager}
      </Panel>

      {inviting && manage && <InviteDialog key={JSON.stringify([s.account, s.org.id, s.me.user.id])} open={inv.data?.rows} workspace={s.nav.params.inviteTo} mail={s.nav.params.inviteMail} onClose={() => setInviting(false)} onSent={(made) => { keepLinks(made); pickTab("invited"); void refresh(); }} />}
      {opened && <MemberPage key={opened.userId} org={org} member={opened} onClose={() => setOpened(null)} onSaved={async () => { await Promise.all([list.reload(), s.reloadPeople()]); }}
        manage={manage ? { rowOf: (id) => rows.find((m) => m.userId === id), selfId: s.me.user.id, busy,
          onRole: changeRole, onOffboard: (m) => { setOpened(null); setOffboard(m); }, onDevices: () => { setOpened(null); s.go("devices"); }, onDecided: s.refreshBadges,
          onActivity: canOpenSection("audit", s.role, s.isOperator) ? (id) => { setOpened(null); s.go("audit", { actor: id, range: "all" }); } : undefined } : undefined} />}
      {offboard && <OffboardSheet member={offboard} onClose={() => setOffboard(null)} onDone={refresh} />}
      {resetting && <MemberPasswordResetDialog org={org} member={resetting} onClose={() => setResetting(null)} />}
    </Page>
  );
}

/** A control in a row that opens: its press is its own, and does not open the row as well. */
function OwnPress({ children }: { children?: ComponentChildren }) {
  // biome-ignore lint/a11y/noStaticElementInteractions: it only holds back the press of the button or list inside; nothing here is pressed
  return <span role="presentation" onClick={(e) => e.stopPropagation()}>{children}</span>;
}

/** What a portal gave once for an invitation: a link, or the bare code where it has no public address. */
type MadeLink = { value: string; word: "link" | "code" };
const EXPIRY = [{ value: "1", label: "In 1 day" }, { value: "3", label: "In 3 days" }, { value: "7", label: "In 7 days" }, { value: "14", label: "In 14 days" }, { value: "30", label: "In 30 days" }];

/** One read-only value with its Copy button. Module-level on purpose: declared inside the dialog it was a new component type on every render, so the input and the button remounted each time the session refreshed and a click on Copy could land on a detached node. */
export function CodeRow({ label, value, copy, message }: { label: string; value: string; copy?: string; /** The same in words to send as they are. */ message?: string }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
      <span class="muted" style={{ flex: "none", minWidth: 80, whiteSpace: "nowrap", fontSize: "var(--fs-sm)" }}>{label}</span>
      <input class="inp mono" readOnly aria-label={label} value={value} onFocus={(e) => (e.target as HTMLInputElement).select()} style={{ flex: "1 1 160px", width: "auto", minWidth: 0, fontSize: "var(--fs-sm)" }} /><CopyButton text={value} label={copy} />
      {message && <CopyButton text={message} label="Copy message" />}
    </div>
  );
}

type InviteAttempt = {
  reviewed: api.InviteInput & { operationId: string };
  issued?: InviteCreated;
  replacementFor?: string;
  statusNote?: string;
  /** The portal said no (already a member, for example): no invitation was made. */
  refused?: boolean;
  /** They are in the organisation already: the places picked for them can be given at once. */
  here?: boolean;
};

/** A plain "no" from the portal. No answer, a timeout or a fault of the server's own leaves open whether the invitation was made. */
export const refusedInvite = (e: unknown): boolean => {
  const { status } = toPortalError(e);
  return status >= 400 && status < 500 && status !== 408;
};

/** How many invitations are ready, for the head of the result. */
export const invitesMade = (made: number, total: number): string =>
  made === total ? (total === 1 ? "Invitation ready" : `${total} invitations ready`)
    : made > 0 ? `${made} of ${total} invitations ready` : total === 1 ? "Invitation not confirmed" : "No invitation is ready";

/** One line for each person, their address and then what to send them, for a sheet or a note to work from. */
export const shareLines = (entries: { reviewed: { email: string }; issued?: { url?: string; token?: string } }[]): string =>
  entries.map((e) => `${e.reviewed.email}: ${e.issued?.url ?? e.issued?.token ?? ""}`).join("\n");

/** The invitation in words to send as they are: what it is, where it goes and until when. Mini reads the whole message where it asks
    for an invite (`parseInvite` in ui/shell/src/pages/settings/accountsLogic.ts). */
export const inviteMessage = (o: { org: string; url?: string; token: string; portal?: string; until?: number | null }): string => {
  const day = fmtDate(o.until), only = `is only for you${day ? ` and works until ${day}` : ""}.`;
  return o.url
    ? `Join ${o.org} in Mini: ${o.url}\n\nThe link ${only} If you have Mini already, open Settings › Accounts › Join an organisation, choose “I have an invite” and paste it there.`
    : `Join ${o.org} in Mini.\n\n${o.portal ? `Portal address: ${o.portal}\n` : ""}Invite code: ${o.token}\n\nIn Mini, choose “I have an invite” during setup, or in Settings › Accounts › Join an organisation. Paste this whole message there. The code ${only}`;
};

/** What a guest gets with a workspace. Clients who are not to see each other's work need a place each. */
export const GUEST_SEES = "A guest sees everything in a workspace you tick, with all its projects. If two clients should not see each other's work, make a workspace for each of them.";

/** What the people will get, said before anything is made. */
export const inviteGives = (o: { people: number; org: string; role: OrgRole; workspaces: string[]; projects: number; days: number }): string => {
  const places = [...o.workspaces.slice(0, 2), ...(o.workspaces.length > 2 ? [plural(o.workspaces.length - 2, "more workspace")] : []), ...(o.projects ? [plural(o.projects, "project")] : [])];
  const last = places.pop();
  const where = last ? `, in ${places.length ? `${places.join(", ")} and ${last}` : last}` : "";
  return `${o.people > 1 ? `${o.people} people join` : "They join"} ${o.org} as ${/^[AEIOU]/.test(ROLE_LABEL[o.role]) ? "an" : "a"} ${ROLE_LABEL[o.role].toLowerCase()}${where}. ${o.people > 1 ? "Each link works" : "The link works"} for ${plural(o.days, "day")}.`;
};

/** Said beside the addresses: these people were invited already, by whom and until when, before a second link is made for them. */
export const alreadyInvited = (open: readonly Invite[], me: string): string => {
  const [i] = open;
  if (!i) return "";
  if (open.length > 1) return `${open.length} of them already have an open invitation. A second one does not replace it. You find it under Invited.`;
  const by = i.createdBy?.id && bare(i.createdBy.id) !== bare(me) ? ` from ${i.createdBy.name}` : "", day = fmtDate(i.expiresAt);
  return `${i.email} already has an open invitation${by}${day ? `, until ${day}` : ""}. A second one does not replace it. You find it under Invited.`;
};

type InviteAccess = { wsIds: string[]; projectIds: string[] };
/** The invite form as it was typed, for when the sign-in ends in the middle of it. */
type InviteTyped = { emails: string[]; draft: string; role: OrgRole; access: InviteAccess; days: string; message: string };
const inviteForm = (account: string, org: string, user: string) => JSON.stringify(["invite", account, org, bare(user)]);

type InviteFlowCallbacks = { onClose: () => void; onSent: (made: InviteCreated[]) => void; /** The workspace it was opened for, ticked to begin with. */ workspace?: string; /** The one it is for, already in the list. */ mail?: string;
  /** The organisation's invitations as the page knows them: who already has one that is open is said before a second is made. */ open?: readonly Invite[] };
export function InviteDialog(props: InviteFlowCallbacks) {
  const s = useSession();
  return <InviteFlow s={s} {...props} />;
}

export function InviteFlow({ s, checkOnly = false, onClose, onSent, workspace, mail, open: sent }: InviteFlowCallbacks & {
  s: Pick<Session, "account" | "org" | "me" | "portalOrigin">;
  checkOnly?: boolean;
}) {
  const org = bare(s.org.id);
  const wsRes = useResource(() => api.workspaces(org, s.account), [org, s.account], checkOnly);
  const retryWorkspaceError = useRef(wsRes.error);
  retryWorkspaceError.current = wsRes.error;
  const formKey = inviteForm(s.account, org, s.me.user.id);
  const [before] = useState(() => (checkOnly ? undefined : takeTyped<InviteTyped>(formKey)));
  const [emails, paintEmails] = useState<string[]>(() => before?.emails ?? parseEmails(mail ?? "").emails);
  /** Workspaces that were ticked and are gone: somebody deleted them while this was being filled in. */
  const [gone, setGone] = useState(0);
  const [draft, paintDraft] = useState(before?.draft ?? "");
  const currentEmails = useRef<string[]>(emails);
  const currentDraft = useRef(draft);
  const setEmails = (next: string[]) => { currentEmails.current = next; paintEmails(next); };
  const setDraft = (next: string) => { currentDraft.current = next; paintDraft(next); };
  const [bad, setBad] = useState<string[]>([]);
  const [role, paintRole] = useState<OrgRole>(before?.role ?? "member");
  const currentRole = useRef<OrgRole>(role);
  const [access, paintAccess] = useState<InviteAccess>(() => before?.access ?? ({ wsIds: workspace && s.org.workspaces.some((w) => bare(w.id) === workspace) ? [workspace] : [], projectIds: [] }));
  const currentAccess = useRef(access);
  const { wsIds, projectIds } = access;
  const [days, paintDays] = useState(before?.days ?? "7");
  const currentDays = useRef(days);
  const projectOptions = (ids: string[]) => checkOnly ? [] : s.org.workspaces
    .filter(w => ids.includes(bare(w.id))).flatMap(w => w.projects.map(p => ({ id: bare(p.id), name: p.name, ws: w.name, workspaceId: bare(w.id) })));
  const offered = projectOptions(wsIds);
  const chosen = projectIds.filter(id => offered.some(p => p.id === id));
  const [message, paintMessage] = useState(before?.message ?? "");
  const currentMessage = useRef(message);
  const composingMessage = useRef(false);
  const composingRecipient = useRef(false);
  const setMessage = (text: string) => { currentMessage.current = text; paintMessage(text); };
  const hostWorkspace = mini.context?.workspace ?? "";
  const issuer = bare(s.me.user.id);
  const scope = JSON.stringify([s.account, org, issuer, hostWorkspace]);
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const disposed = useRef(false);
  // Nothing was made yet, so it is still only typed. One that was closed is over.
  const unmade = useRef(true);
  useEffect(() => {
    disposed.current = false;
    return () => {
      if (!checkOnly && !disposed.current && !moved.current && unmade.current && (currentEmails.current.length || currentDraft.current.trim() || currentMessage.current.trim())) {
        leaveTyped(s.account, formKey, { emails: currentEmails.current, draft: currentDraft.current, role: currentRole.current, access: currentAccess.current, days: currentDays.current, message: currentMessage.current } satisfies InviteTyped);
      }
      disposed.current = true;
    };
  }, []);
  const running = useRef(false);
  const [operation, setOperation] = useState<"create" | "resume" | "other" | null>(null);
  const busy = operation !== null;
  const [sendError, setSendError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<InviteAttempt[] | null>(null);
  const [notAttempted, setNotAttempted] = useState<string[]>([]);
  const [saved, paintSaved] = useState<InviteBatch | null>(null);
  const visibleSaved = useRef<InviteBatch | null>(null);
  const setSaved = (next: InviteBatch | null) => {
    visibleSaved.current = next;
    paintSaved(next);
  };
  const [checks, setChecks] = useState<Record<string, string>>({});
  const [contextMoved, setContextMoved] = useState(false);
  const originalScope = useRef(scope);
  const moved = useRef(false);
  const sameContext = () => mini.context?.workspace === hostWorkspace &&
    (checkOnly ? mini.context?.account === s.account && bare(mini.context?.org) === org : api.getAccount() === s.account);
  useEffect(() => mini.on("context", () => {
    if (sameContext()) return;
    moved.current = true; setContextMoved(true);
    setAttempts(null); setNotAttempted([]); setSaved(null); setChecks({}); setEmails([]); setDraft(""); setMessage("");
  }), []);
  const journal = () => inviteBatchJournal(mini.kv, { account: s.account, org, issuer, hostWorkspace });
  unmade.current = !attempts;
  const batch = useRef<InviteBatch>();
  /** Invitations made here before that nobody knows the outcome of. They hold up new ones, so only then is there something to check. */
  const [unsure, setUnsure] = useState(false);
  useEffect(() => {
    if (checkOnly) return;
    let live = true;
    journal().read().then((b) => { if (live && b && !settledBatch(b)) setUnsure(true); }, () => { /* making invitations says so */ });
    return () => { live = false; };
  }, []);
  const isCurrent = () => !disposed.current && !moved.current && liveScope.current === originalScope.current
    && sameContext();
  const selectAccess = (kind: keyof InviteAccess, id: string, on: boolean) => {
    if (!isCurrent() || running.current) return;
    const previous = currentAccess.current;
    const ids = previous[kind].filter(value => value !== id);
    const next = { ...previous, [kind]: on ? [...ids, id] : ids };
    const offered = new Set(projectOptions(next.wsIds).map(project => project.id));
    next.projectIds = next.projectIds.filter(project => offered.has(project));
    currentAccess.current = next;
    paintAccess(next);
  };
  // A ticked workspace that a teammate deletes has no box to untick any more, and the portal would refuse everyone here for it.
  useEffect(() => {
    if (!wsRes.data || wsRes.error || running.current || !isCurrent()) return;
    const there = new Set(wsRes.data.map((w) => bare(w.id))), lost = currentAccess.current.wsIds.filter((id) => !there.has(id));
    if (!lost.length) return;
    for (const id of lost) selectAccess("wsIds", id, false);
    setGone((n) => n + lost.length);
  }, [wsRes.data, wsRes.error, operation]);
  const checkActor = async () => {
    if (!isCurrent()) return false;
    const me = await api.withFreshPortalReads(() => api.me(s.account));
    return isCurrent() && bare(me.user.id) === bare(s.me.user.id)
      && me.orgs.some((entry) => bare(entry.id) === org && can(entry.role, "members.manage"));
  };
  const close = () => {
    if (running.current || disposed.current) return;
    if (checkOnly) {
      if (!saved || visibleSaved.current !== saved) return;
      setSaved(null); setChecks({}); setSendError(null);
    }
    else {
      disposed.current = true;
      onClose();
    }
  };
  const begin = (next: NonNullable<typeof operation> = "other") => {
    if (running.current || !isCurrent()) return false;
    running.current = true;
    setOperation(next);
    return true;
  };
  const end = () => {
    running.current = false;
    if (!disposed.current) setOperation(null);
  };
  const sameIds = (received: string[] | undefined, expected: string[] | undefined) =>
    JSON.stringify((received ?? []).map(bare).sort()) === JSON.stringify((expected ?? []).slice().sort());
  const matchesScope = (row: Invite | undefined, reviewed: api.InviteInput) =>
    !!row?.id && !!row.orgId && bare(row.orgId) === org && !!row.createdBy?.id
    && bare(row.createdBy.id) === bare(s.me.user.id) && row.email.toLowerCase() === reviewed.email.toLowerCase()
    && row.role === reviewed.role && sameIds(row.workspaceIds, reviewed.workspaceIds) && sameIds(row.projectIds, reviewed.projectIds);

  const commit = (text = currentDraft.current) => {
    if (composingRecipient.current || running.current || !isCurrent()) return;
    const r = parseEmails(text, currentEmails.current);
    if (r.emails.length) setEmails([...currentEmails.current, ...r.emails]);
    setBad(r.invalid);
    setDraft(r.invalid.join(" "));
  };

  const send = async () => {
    if (composingMessage.current || composingRecipient.current) return;
    const picked = currentEmails.current;
    const r = parseEmails(currentDraft.current, picked);
    const all = [...picked, ...r.emails];
    if (r.invalid.length) { setBad(r.invalid); return; }
    if (!all.length || !begin("create")) return;
    setSendError(null);
    const next: InviteAttempt[] = [];
    let batchPrepared = false;
    try {
      const access = currentAccess.current;
      const offered = new Set(projectOptions(access.wsIds).map(project => project.id));
      const projects = access.projectIds.filter(project => offered.has(project));
      const reviewed = all.map((email) => ({
        email, role: currentRole.current, workspaceIds: [...access.wsIds], ...(projects.length ? { projectIds: [...projects] } : {}),
        expiresInDays: Number(currentDays.current), message: currentMessage.current.trim() || undefined, operationId: globalThis.crypto.randomUUID(),
      }));
      if (!await checkActor()) {
        if (isCurrent()) setSendError("Your account or what you may do here changed. No more invitations were made.");
        return;
      }
      const store = journal();
      const operations = reviewed.map(entry => entry.operationId);
      let prepared = await store.prepare(operations);
      if (!prepared) {
        // The batch before this one ended well: there is nothing to check, so it does not stand in the way.
        const earlier = await store.read();
        if (!isCurrent()) return;
        if (!earlier || (settledBatch(earlier) && await store.discard(earlier))) prepared = await store.prepare(operations);
      }
      if (!isCurrent()) return;
      if (!prepared) {
        setUnsure(true);
        setSendError("Mini could not confirm some earlier invitations. Choose Check earlier invitations first.");
        return;
      }
      batch.current = prepared;
      batchPrepared = true;
      for (const request of reviewed) {
        const reserved = await store.beforeCreate(batch.current ?? prepared, request.operationId);
        if (!isCurrent()) return;
        if (!reserved) { setSendError("These invitations changed in another window. No more were made."); break; }
        batch.current = reserved;
        let actorVerified = false;
        try {
          actorVerified = await checkActor();
        } finally {
          // No create has been called yet. Only undo this exact reservation in the original scope.
          if (!actorVerified && isCurrent()) {
            const restored = await store.notDispatched(reserved, request.operationId).catch(() => undefined);
            if (restored && isCurrent()) batch.current = restored;
          }
        }
        if (!actorVerified) {
          if (isCurrent()) setSendError("Your account or what you may do here changed. No more invitations were made.");
          break;
        }
        const entry: InviteAttempt = { reviewed: request };
        try {
          const issued = await api.createInvite(org, request, s.account);
          if (!isCurrent()) return;
          if (matchesScope(issued.invite, request)) {
            entry.issued = issued.recovered ? { ...issued, token: undefined, url: undefined } : issued;
            try {
              const updated = await store.confirmed(reserved, request.operationId);
              if (updated) batch.current = updated;
              else entry.statusNote = "The invitation was made, but the list Mini keeps for checking changed.";
            } catch { entry.statusNote = "The invitation was made, but Mini could not note that on this device."; }
          } else entry.statusNote = "Portal did not return a matching invitation. Check before trying again.";
        } catch (e) {
          if (!isCurrent()) return;
          entry.statusNote = plainReason(e as Error);
          if (refusedInvite(e)) {
            entry.refused = true;
            entry.statusNote = `Not invited. ${entry.statusNote}`;
            entry.here = toPortalError(e).status === 409 && /is already a member\.$/.test(toPortalError(e).message);
            // Nothing was made, so there is nothing to check later either.
            const updated = await store.notDispatched(reserved, request.operationId).catch(() => undefined);
            if (updated) batch.current = updated;
          }
        }
        if (!isCurrent()) return;
        next.push(entry);
        setAttempts([...next]);
      }
      if (isCurrent() && next.some((entry) => entry.issued)) onSent(next.flatMap((entry) => entry.issued ?? []));
    } catch (e) {
      if (isCurrent()) setSendError(plainReason(e as Error));
    } finally {
      if (isCurrent() && batchPrepared && next.length < all.length) {
        setAttempts([...next]);
        setNotAttempted(all.slice(next.length));
      }
      end();
    }
  };

  const changeAttempt = (entry: InviteAttempt, next: InviteAttempt) =>
    setAttempts((all) => all?.map((x) => x === entry ? next : x) ?? null);

  const recover = async (entry: InviteAttempt, replace = false) => {
    const prior = entry.replacementFor ?? entry.issued?.invite?.id;
    if ((replace && !prior) || !begin()) return;
    try {
      if (!await checkActor()) {
        if (isCurrent()) changeAttempt(entry, { ...entry, statusNote: "The Portal account or permission changed." });
        return;
      }
      const result = replace && prior
        ? await api.replacePendingInvite(s.account, org, prior)
        : entry.replacementFor
          ? await api.findInviteReplacement(s.account, org, entry.replacementFor)
          : await api.findInviteOperation(s.account, org, entry.reviewed.operationId);
      if (!isCurrent()) return;
      if (!matchesScope(result.invite, entry.reviewed) || (prior && result.invite?.id === prior) || (!replace && result.recovered !== true)) {
        throw new Error("Portal did not confirm the exact invitation.");
      }
      let statusNote: string | undefined;
      const snapshot = batch.current;
      if (!replace && !entry.replacementFor && snapshot?.entries.some(row => row.operation === entry.reviewed.operationId && row.phase === "uncertain")) {
        try {
          const updated = await journal().confirmed(snapshot, entry.reviewed.operationId);
          if (updated) batch.current = updated;
          else statusNote = "The invitation was made, but the list Mini keeps for checking changed.";
        } catch { statusNote = "The invitation was made, but Mini could not note that on this device."; }
      }
      if (!isCurrent()) return;
      changeAttempt(entry, {
        reviewed: entry.reviewed, statusNote,
        issued: { email: entry.reviewed.email, invite: result.invite,
          ...(replace && !result.recovered ? { token: result.token, url: result.url } : {}) },
      });
      onSent([{ email: entry.reviewed.email, ...result }]);
    } catch (e) {
      if (!isCurrent()) return;
      changeAttempt(entry, {
        ...entry, ...(replace ? { replacementFor: prior } : {}),
        statusNote: `Not confirmed. ${plainReason(e as Error)}`,
      });
    } finally { end(); }
  };

  /** For somebody who needs no invitation: puts them in the workspaces and projects that were picked. One they are in already stays as it is. */
  const addHere = async (entry: InviteAttempt) => {
    if (!begin()) return;
    const { email, workspaceIds = [], projectIds = [] } = entry.reviewed;
    try {
      if (!await checkActor()) throw new Error("Your account or what you may do here changed. Nobody was added.");
      const { rows } = await api.withFreshPortalReads(() => api.memberPage(org, { q: email }));
      const person = rows.find((m) => m.email.toLowerCase() === email.toLowerCase());
      if (!person) throw new Error("They are not here any more. Invite them again.");
      for (const [kind, ids] of [["workspace", workspaceIds], ["project", projectIds]] as const) for (const id of ids) {
        try { await api.addScopeMember(kind, id, person.userId, "member", null); }
        catch (e) { if (!accessChangedFirst(e, person.name)) throw e; }
      }
      if (isCurrent()) changeAttempt(entry, { ...entry, here: false, statusNote: `${person.name || email} is in ${placeNames(workspaceIds, projectIds)} now.` });
    } catch (e) {
      if (isCurrent()) changeAttempt(entry, { ...entry, statusNote: `Not added. ${plainReason(e as Error)}` });
    } finally { end(); }
  };
  const placeNames = (ws: readonly string[], projects: readonly string[]) => {
    const names = [...ws.map((id) => wsRes.data?.find((w) => bare(w.id) === id)?.name ?? "the workspace"), ...(projects.length ? [plural(projects.length, "project")] : [])], last = names.pop() ?? "";
    return names.length ? `${names.join(", ")} and ${last}` : last;
  };

  /** Reopening renders only phases. Names are fetched with an explicit, exact status lookup. */
  const viewSaved = async () => {
    if (!begin("resume")) return;
    setSendError(null);
    try {
      if (!await checkActor()) throw new Error("The Portal account or permission changed.");
      const record = await journal().read();
      if (!isCurrent()) return;
      if (record && !await checkActor()) throw new Error("The Portal account or permission changed.");
      if (!record) { setSendError("There are no earlier invitations to check here."); return; }
      setChecks({});
      setSaved(record);
    } catch (e) { if (isCurrent()) setSendError(plainReason(e as Error)); }
    finally { end(); }
  };
  const readSaved = async (operation: string) => {
    const shown = saved;
    if (!shown || visibleSaved.current !== shown || !begin()) return;
    let notice = "";
    try {
      if (!await checkActor()) throw new Error("The Portal account or permission changed.");
      const store = journal();
      const record = await store.read();
      const row = record?.entries.find(x => x.operation === operation);
      if (!isCurrent()) return;
      if (!record || record.batch !== shown.batch || !row || row.phase === "planned") throw new Error("These invitations changed. Open them again.");
      const verified = (receipt: Awaited<ReturnType<typeof api.findInviteOperation>>): Invite => {
        const inv = receipt?.invite;
        if (receipt?.recovered !== true || !inv?.id || bare(inv.orgId) !== org || bare(inv.createdBy?.id) !== issuer
          || typeof inv.email !== "string" || !["pending", "accepted", "revoked", "expired"].includes(inv.status ?? "")) {
          throw new Error("Portal did not confirm the exact invitation.");
        }
        return inv;
      };
      const first = verified(await api.withFreshPortalReads(() => api.findInviteOperation(s.account, org, operation)));
      if (!isCurrent()) return;
      let current = first;
      const seen = new Set([first.id]);
      // Original create receipts remain bound to the original invite. Follow only its exact, read-only replacement chain.
      while (current.status === "revoked") {
        if (seen.size > 8) throw new Error("Too many replacements to confirm the current invitation.");
        let next: Awaited<ReturnType<typeof api.findInviteReplacement>>;
        try {
          next = await api.withFreshPortalReads(() => api.findInviteReplacement(s.account, org, current.id));
        } catch (error) {
          const failure = toPortalError(error);
          // Only an exact absence confirms an ordinary revocation; an older Portal can lack the route entirely.
          if (failure.status === 404 && failure.code === "not_found" && failure.message === "Invitation replacement not found.") break;
          throw error;
        }
        if (!isCurrent()) return;
        const child = verified(next);
        if (seen.has(child.id) || child.email.toLowerCase() !== first.email.toLowerCase() || child.role !== first.role
          || child.expiresAt !== first.expiresAt || !sameIds(child.workspaceIds, first.workspaceIds?.map(bare))
          || !sameIds(child.projectIds, first.projectIds?.map(bare))) {
          throw new Error("Portal did not confirm the exact replacement.");
        }
        seen.add(child.id);
        current = child;
      }
      if (!isCurrent() || !await checkActor()) return;
      notice = `${current.email}: ${current.id === first.id ? "" : "replacement "}${current.status}. Codes cannot be recovered here.`;
      if (row.phase === "uncertain") {
        const updated = await store.confirmed(record, operation);
        if (!isCurrent()) return;
        if (updated) setSaved(updated);
      }
    } catch (e) { notice = `Current status not confirmed. ${plainReason(e as Error)}`; }
    finally { if (isCurrent() && notice) setChecks(prev => ({ ...prev, [operation]: notice })); end(); }
  };
  const forget = async (record: InviteBatch | undefined, closeAfter: boolean) => {
    if (!record || (!closeAfter && visibleSaved.current !== record) || !begin()) return;
    try {
      if (!await checkActor()) throw new Error("The Portal account or permission changed.");
      const removed = await journal().discard(record);
      if (!isCurrent()) return;
      if (!removed) throw new Error("These invitations changed. Open them again. Nothing was removed.");
      setSaved(null); setChecks({}); setSendError(null); setUnsure(false);
      if (closeAfter) onClose();
    } catch (e) { if (isCurrent()) setSendError(plainReason(e as Error)); }
    finally { end(); }
  };

  if (liveScope.current !== originalScope.current || contextMoved) return null;
  if (saved) return <Dialog title="Earlier invitations"
    sub="Mini keeps no names or links of them. Check one to see who it is for and where it stands. Forgetting them revokes nothing." width={620} onClose={close}
    footer={<><Button disabled={busy} onClick={() => void forget(saved, false)}>Forget these</Button><Button kind="primary" disabled={busy} onClick={close}>Close</Button></>}>
    {saved.entries.map((entry, index) => <div key={entry.operation} style={{ padding: "5px 0" }}>
      <div><b>Invitation {index + 1}</b>: {entry.phase === "planned" ? "Not made" : entry.phase === "confirmed" ? "Made" : "Not confirmed"}</div>
      {checks[entry.operation] && <div class="hint" role="status">{checks[entry.operation]}</div>}
      {entry.phase !== "planned" && <Button disabled={busy} onClick={() => void readSaved(entry.operation)}>Check invitation {index + 1}</Button>}
    </div>)}
    {sendError && <div class="hint" role="alert">{sendError}</div>}
  </Dialog>;
  const resuming = operation === "resume" ? <p role="status" class="hint">Looking for earlier invitations…</p> : null;
  if (checkOnly) return <>
    {resuming}
    <Button kind="primary" disabled={busy} onClick={() => void viewSaved()}>Check earlier invitations</Button>
    {sendError && <p role="status">{sendError}</p>}
  </>;
  if (attempts) {
    const total = batch.current?.entries.length ?? attempts.length;
    const made = attempts.filter(entry => entry.issued && !entry.replacementFor).length;
    const title = busy && attempts.length < total ? "Making invitations"
      : attempts.length === total && attempts.every(entry => entry.refused) ? "No invitation was made" : invitesMade(made, total);
    const toShare = attempts.filter(entry => entry.issued?.token);
    const hasLink = toShare.some(entry => entry.issued?.url);
    const hasCodeOnly = toShare.some(entry => !entry.issued?.url);
    // While one is not confirmed Mini keeps its reference, so it can be checked later; forgetting it is the person's choice.
    const open = !!batch.current && !settledBatch(batch.current);
    const copyAll = async () => {
      const ok = await copyText(shareLines(toShare));
      toast(ok ? `Copied ${plural(toShare.length, hasCodeOnly ? "invitation" : "link")} with their addresses` : "Could not copy. Copy them one by one.", ok ? "ok" : "error");
    };
    return (
      <Dialog title={title} sub={toShare.length ? `Send each person their own ${hasLink ? "link" : "code"}. You see ${toShare.length > 1 ? "them" : "it"} only now, so copy before you close.` : undefined} width={620} onClose={close}
        footer={<>{open && <Button disabled={busy} onClick={() => void forget(batch.current, true)}>Forget and close</Button>}
          {toShare.length > 1 && <Button icon="copy" disabled={busy} onClick={() => void copyAll()}>{hasCodeOnly ? "Copy all" : "Copy all links"}</Button>}
          <Button kind="primary" disabled={busy} onClick={close}>Done</Button></>}>
        {total > 1 && <p class={busy ? "hint" : "sr-only"} role="status">{busy ? `${attempts.length} of ${total} done` : title}</p>}
        {attempts.map((entry) => {
          const c = entry.issued;
          const email = entry.reviewed.email;
          const status = c?.invite?.status ?? c?.invite?.state;
          const message = c?.token ? inviteMessage({ org: s.org.name, url: c.url, token: c.token, portal: s.portalOrigin, until: c.invite?.expiresAt }) : undefined;
          const canReplace = !!c?.invite && !c.token && status === "pending" && !entry.replacementFor;
          return <div key={entry.reviewed.operationId} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
            <div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)", overflowWrap: "anywhere" }}>{email}</div>
            {c?.url && <CodeRow label="Invite link" value={c.url} copy="Copy link" message={message} />}
            {c?.token && (c.url ? <details class="adm-tech"><summary>Use a code instead</summary><CodeRow label="Invite code" value={c.token} copy="Copy code" /></details>
              : <CodeRow label="Invite code" value={c.token} copy="Copy code" message={message} />)}
            {!c?.token && !entry.refused && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>
              {entry.replacementFor ? "The new link is not confirmed." : status === "pending" ? "The invitation is there, but its link cannot be shown again."
                : status === "accepted" ? "They already joined." : status === "revoked" || status === "expired" ? `This invitation is ${status}.`
                : "Mini could not tell whether this invitation was made."}
            </div>}
            {entry.statusNote && <div role="status" class="hint">{entry.statusNote}</div>}
            {entry.here && !!entry.reviewed.workspaceIds?.length && <div><Button size="sm" disabled={busy} onClick={() => void addHere(entry)}>Add them to {placeNames(entry.reviewed.workspaceIds, entry.reviewed.projectIds ?? [])}</Button></div>}
            {(!c || entry.replacementFor) && !entry.refused && <Button disabled={busy} onClick={() => void recover(entry)}>Check invitation</Button>}
            {canReplace && <>
              <div class="hint">A new link stops the old one. The role, places and end date stay the same.</div>
              <Button disabled={busy} onClick={() => void recover(entry, true)}>Make a new link</Button>
            </>}
          </div>;
        })}
        {notAttempted.length > 0 && <section aria-label="Invitations not attempted">
          <p>These people were not invited:</p>
          <ul>{notAttempted.map(email => <li key={email}>{email}</li>)}</ul>
        </section>}
        {sendError && <div role="status" class="hint">{sendError}</div>}
        {(hasLink || hasCodeOnly) && <Note>
          {hasLink && <>The link opens a page where they choose a password and join. They see who invited them and where to first, and once they are in, their Home shows who is here and what to start with. </>}
          {hasCodeOnly && <>Send the code together with the portal address{s.portalOrigin ? <>, <span class="mono">{s.portalOrigin}</span></> : null}. They enter both there. </>}
          In Mini it goes under <b>I have an invite</b> during setup, or <b>Settings › Accounts › Join an organisation</b> later.
          {" "}Anyone who has it can use it, so send it only to them.
        </Note>}
      </Dialog>
    );
  }

  const wsList = wsRes.data ?? [];
  const knownLabels = workspaceDisplayNames(wsList);
  const labelsById = new Map(wsList.map(w => [bare(w.id), knownLabels.get(w.id) ?? w.name]));
  const ambiguous = new Set(labelsById.values()).size < labelsById.size;
  const wsFailure = wsRes.error;
  const retryWorkspaces = () => {
    if (!wsFailure || retryWorkspaceError.current !== wsFailure || !isCurrent() || running.current) return;
    retryWorkspaceError.current = null;
    void wsRes.reload();
  };
  const pendingCount = emails.length + parseEmails(draft, emails).emails.length;
  const invited = emails.flatMap((email) => sent?.find((i) => i.state === "pending" && i.email.toLowerCase() === email.toLowerCase()) ?? []);
  return (
    <Dialog title={`Invite people to ${s.org.name}`} sub="Mini makes a link for each person, and you send it to them. It sends no email itself." width={600} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" title={!emails.length && !draft.trim() ? "Add at least one email address first" : undefined} disabled={busy || (!emails.length && !draft.trim())} onClick={send}>{operation === "create" ? "Creating…" : pendingCount > 1 ? `Create ${pendingCount} invites` : "Create invite"}</Button></>}>
      {resuming}
      {unsure && <Note icon="alert" tone="warn" action={<Button size="sm" disabled={busy} onClick={() => void viewSaved()}>Check earlier invitations</Button>}>Some earlier invitations are not confirmed.</Note>}
      <div>
        <label class="lbl" for="invite-emails">People</label>
        <div class="inp" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)", height: "auto", padding: "var(--sp-15)", boxShadow: bad.length ? "0 0 0 var(--bw-md) var(--danger)" : undefined }}>
          {emails.map((e) => <span key={e} class="chip">{e}<button type="button" aria-label={`Remove ${e}`} title={`Remove ${e}`} disabled={busy} class="portal-chip-x" onClick={() => { if (isCurrent() && !running.current) setEmails(currentEmails.current.filter(x => x !== e)); }}><Icon name="x" size={12} /></button></span>)}
          <input id="invite-emails" aria-invalid={bad.length > 0 || undefined} aria-describedby={bad.length > 0 ? "invite-emails-e" : undefined} disabled={busy} style={{ flex: 1, minWidth: 180, border: 0, background: "transparent", outline: "none", fontSize: "var(--fs-body)", height: 24 }} placeholder={emails.length ? "" : "Add email or paste a list"} value={draft}
            onCompositionStart={() => { if (isCurrent() && !running.current) composingRecipient.current = true; }}
            onCompositionEnd={e => {
              if (!isCurrent() || running.current) return;
              composingRecipient.current = false;
              setDraft(e.currentTarget.value);
            }}
            onInput={(e) => { if (running.current || !isCurrent()) return; const v = e.currentTarget.value; if (!composingRecipient.current && (/[\s,;]$/.test(v) || v.includes("\n"))) commit(v); else setDraft(v); }}
            onPaste={(e) => {
              if (composingRecipient.current) return;
              const text = e.clipboardData?.getData("text") ?? "";
              if (!/[\s,;]/.test(text.trim())) return;
              e.preventDefault();
              const input = e.currentTarget;
              const start = input.selectionStart ?? input.value.length;
              const end = input.selectionEnd ?? start;
              // At the end, add a new batch; elsewhere, replace only the selected text just like a native paste.
              commit(start === end && end === input.value.length ? `${input.value} ${text}`
                : input.value.slice(0, start) + text + input.value.slice(end));
            }}
            onBlur={() => currentDraft.current.trim() && commit()}
            onKeyDown={(e) => {
              if (e.isComposing || composingRecipient.current) return;
              if (e.key === "Enter") { e.preventDefault(); commit(); }
              else if (e.key === "Backspace" && isCurrent() && !running.current && !currentDraft.current && currentEmails.current.length) setEmails(currentEmails.current.slice(0, -1));
            }} />
        </div>
        {sendError && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{sendError}</div>}
        {invited.length > 0 && <p class="hint" role="status">{alreadyInvited(invited, s.me.user.id)}</p>}
        {bad.length > 0 && <div id="invite-emails-e" class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{badEmails(bad)}</div>}
      </div>
      <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <legend class="lbl" style={{ padding: 0 }}>Role</legend>
        <div class="portal-rolecards">
          {INVITE_ROLES.map((r) => (
            <button key={r} type="button" class="portal-cardbtn" disabled={busy} aria-pressed={role === r} onClick={() => {
              if (!isCurrent() || running.current) return;
              currentRole.current = r;
              paintRole(r);
            }}>
              <b>{ROLE_LABEL[r]}</b>
              <span class="muted">{ROLE_BLURB[r]}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <div class="lbl">Workspaces</div>
        {wsRes.loading && !wsRes.data ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Loading workspaces…</div> : wsFailure ? <div>
          <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{plainReason(wsFailure)}</div>
          <Button size="sm" disabled={busy} onClick={retryWorkspaces}>Retry workspaces</Button>
        </div> : wsList.length === 0 ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No workspaces yet. They join the organisation only.</div> : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2) 18px" }}>{wsList.map((w) => <Checkbox key={w.id} disabled={busy} checked={wsIds.includes(bare(w.id))} label={labelsById.get(bare(w.id)) ?? w.name} onChange={(on) => selectAccess("wsIds", bare(w.id), on)} />)}</div>
        )}
      </div>
      {gone > 0 && <p class="hint" role="status">{gone === 1 ? "A workspace you ticked was deleted, so it is not part of this invitation." : `${gone} workspaces you ticked were deleted, so they are not part of this invitation.`}</p>}
      {role === "guest" && wsIds.length > 0 && <p class="hint" role="status">{GUEST_SEES}</p>}
      {ambiguous && !wsFailure && <p class="hint">Some workspaces share a name. Confirm which workspace you mean before including it in an invitation.</p>}
      {offered.length > 0 && (
        <div>
          <div class="lbl">Projects</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2) 18px" }}>{offered.map((p) => <Checkbox key={p.id} disabled={busy} checked={chosen.includes(p.id)} label={p.name} sub={wsIds.length > 1 ? labelsById.get(p.workspaceId) ?? p.ws : undefined} onChange={(on) => selectAccess("projectIds", p.id, on)} />)}</div>
          <div class="hint">{role === "guest" ? "They see every project of a workspace you ticked, also the ones you leave out here." : "They join the projects you tick as a member when they accept."}</div>
        </div>
      )}
      <details class="adm-tech">
        <summary>More options</summary>
        <div class="portal-invite-more">
          <Select label="Invite expires" disabled={busy} value={days} options={EXPIRY} onChange={next => {
            if (!isCurrent() || running.current) return;
            currentDays.current = next;
            paintDays(next);
          }} />
          <div onCompositionStart={() => { if (isCurrent() && !running.current) composingMessage.current = true; }}
            onCompositionEnd={event => {
              if (!isCurrent() || running.current || !(event.target instanceof HTMLTextAreaElement)) return;
              setMessage(event.target.value);
              composingMessage.current = false;
            }}>
            <TextArea label="Message (optional)" disabled={busy} rows={2} value={message} onInput={setMessage} placeholder="Welcome to the team. Start with the handbook." />
          </div>
        </div>
      </details>
      <p class="muted" style={{ margin: 0, fontSize: "var(--pt-fs-sm)" }}>{inviteGives({ people: pendingCount, org: s.org.name, role, days: Number(days),
        workspaces: wsIds.map((id) => labelsById.get(id)).filter((name): name is string => !!name), projects: chosen.length })}</p>
    </Dialog>
  );
}

/** The invite dialog's reading of a failed call. The portal names a place that is gone by its id, which says nothing to a person. */
export function plainReason(e: Error): string {
  const place = PLACE_GONE.exec(e.message)?.[1];
  return place ? `A ${place.toLowerCase()} this invitation is for was deleted. Invite them again without it.` : plainText(e.message);
}
