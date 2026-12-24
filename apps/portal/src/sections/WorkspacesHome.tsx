import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, LinkButton, ListRow, Section } from "@mini/kit";
import type { ChipTone } from "@mini/kit";
import * as api from "../portal";
import { PortalError, toPortalError } from "../host";
import { Async, EmptyState, Page, PageHead, SearchBox, confirmDialog, toast, useResource } from "../kitx";
import { withdrawWorkspaceAccess } from "../myRequests";
import { useSession } from "../session";
import { FORMER, bare, plural } from "../util";
import type { Workspace } from "../types";
import { approverWords, checkWorkspaceRequest, pendingWords, requestWorkspaceAccess, sentWords, workspaceAccess, type AccessOption, type WorkspaceAccess } from "../workspaceAccess";
import { FIND_FROM, findWorkspaces, projectNames } from "../workspaceFind";
import { Workspaces } from "./Workspaces";
import { Rows, List } from "../moves";

/** One workspace as the member's list shows it. Counts are `undefined` when the server would not say. */
export interface WorkspaceRow { ws: Workspace; people?: number; projects?: number }

const ROLE_LABEL: Record<string, string> = { admin: "Admin", member: "Member", viewer: "Viewer" };
export const roleLabel = (role: string) => ROLE_LABEL[role] ?? role;
const roleTone = (role: string): ChipTone => (role === "admin" || role === "member" ? "ok" : "neutral");

/** "22 people · 3 projects", leaving out whatever is unknown. */
export function workspaceSub(r: WorkspaceRow): string {
  return [r.people === undefined ? "" : plural(r.people, "person", "people"), r.projects === undefined ? "" : plural(r.projects, "project")]
    .filter(Boolean).join(" · ");
}

/**
 * What a workspace is for and who is in it, from what the workspace list already returns: its description, the counts and
 * its lead. `lead` is the lead's display name, or empty when it is not known.
 */
export function workspaceFacts(r: WorkspaceRow, lead = ""): string {
  return [r.ws.description?.trim() ?? "", workspaceSub(r), lead ? `Lead ${lead}` : ""].filter(Boolean).join(" · ");
}

/** Where the member stands with an access request: none yet, waiting (with or without an id Withdraw can use). */
export type AskState = { asked: false } | { asked: true; requestId?: string; approvers: string[] };

/**
 * Folds what this page did (sent, withdrawn) over what the Portal last said about one workspace, so a press shows at once
 * and a reload that has not landed yet cannot bring a withdrawn request back.
 */
export function askState(o: AccessOption, sent: Record<string, { approvers: string[]; requestId?: string }>, withdrawn: ReadonlySet<string>): AskState {
  const mine = sent[o.workspaceId];
  if (mine) return { asked: true, requestId: mine.requestId ?? o.requestId, approvers: mine.approvers.length ? mine.approvers : o.approvers };
  if (o.requested && !withdrawn.has(o.workspaceId)) return { asked: true, requestId: o.requestId, approvers: o.approvers };
  return { asked: false };
}

/** Mine: workspaces the member belongs to. Available: ones the server lists without a role for this member. */
export function splitWorkspaces(rows: WorkspaceRow[]): { mine: WorkspaceRow[]; available: WorkspaceRow[] } {
  return { mine: rows.filter((r) => !!r.ws.role), available: rows.filter((r) => !r.ws.role) };
}

/**
 * The Workspaces page. Organisation admins keep the working view (list, detail and shortcuts); everyone else
 * gets the member list, and opening one shows the same detail, read-only unless their role allows more.
 */
export function WorkspacesHome() {
  const s = useSession();
  if (s.isAdmin) return <Workspaces manage={false} />;
  if (s.nav.params.workspace) {
    return (
      <Workspaces key={JSON.stringify([s.account, s.me.user.id, s.org.id, s.role, s.nav.params.workspace])}
        manage={false} keepLinkedSelection
        back={<LinkButton onClick={() => s.go("workspaces", {})}>All your workspaces</LinkButton>} />
    );
  }
  return <MemberWorkspaces key={JSON.stringify([s.account, s.me.user.id, s.org.id, s.role])} />;
}

function mineWorkspaceLabels(rows: readonly WorkspaceRow[]): Map<string, string> {
  const groups = new Map<string, Workspace[]>();
  const ids = new Set(rows.flatMap(({ ws }) => [ws.id, bare(ws.id)]));
  for (const { ws } of rows) {
    const group = groups.get(ws.name);
    if (group) group.push(ws);
    else groups.set(ws.name, [ws]);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const slugs = group.map(ws => ws.slug?.trim() ?? "");
    if (slugs.some(slug => !slug || ids.has(slug)) || new Set(slugs.map(slug => slug.toLowerCase())).size !== group.length) continue;
    group.forEach((ws, index) => {
      labels.set(ws.id, `${ws.name} (${slugs[index]})`);
    });
  }
  return labels;
}

function MemberWorkspaces() {
  const s = useSession();
  const org = bare(s.org.id);
  const active = useRef(false);
  const dialogs = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    active.current = true;
    dialogs.current = new AbortController();
    return () => { active.current = false; dialogs.current?.abort(); };
  }, []);
  // Workspaces this member is not in are invisible to the server's list; the access endpoint names the ones they may ask for.
  const asks = useResource<WorkspaceAccess>(async () => {
    try { return await workspaceAccess(s.account, org); }
    catch (e) {
      if (e instanceof PortalError && e.status === 404) return { available: [], mine: [], toDecide: [] }; // Older Portals lack this route.
      throw e;
    }
  }, [s.account, org]);
  const res = useResource<WorkspaceRow[]>(async () => {
    const list = await api.workspaces(org);
    return Promise.all(list.map(async (ws) => {
      const id = bare(ws.id);
      const [people, projects] = await Promise.all([
        api.scopeMembers("workspace", id).then((m) => m.length, () => undefined),
        api.projects(id).then((p) => p.length, () => undefined),
      ]);
      return { ws, people, projects };
    }));
  }, [org]);
  const [q, setQ] = useState("");
  const [sent, setSent] = useState<Record<string, { approvers: string[]; requestId?: string }>>({});
  const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(new Set());
  // Once the Portal itself no longer lists a withdrawn request as pending, its word is enough again.
  useEffect(() => {
    const data = asks.data?.available;
    if (!data) return;
    setWithdrawn((w) => {
      const still = [...w].filter((id) => data.some((o) => o.workspaceId === id && o.requested));
      return still.length === w.size ? w : new Set(still);
    });
  }, [asks.data]);
  const pending = useRef(new Set<string>());
  const confirmedPending = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (asks.loading || asks.error || !asks.data) return;
    const terminal = [...asks.data.mine, ...(asks.data.recentWithdrawals ?? [])]
      .filter(row => row.status === "denied" || row.status === "withdrawn");
    // Absence in the overview is not proof that a previously confirmed request ended.
    const retired = Object.entries(sent).filter(([workspaceId, receipt]) =>
      receipt.requestId && terminal.some(row => row.id === receipt.requestId && row.workspaceId === workspaceId));
    if (!retired.length) return;
    const next = { ...sent };
    for (const [workspaceId] of retired) {
      confirmedPending.current.delete(workspaceId);
      delete next[workspaceId];
    }
    setSent(next);
  }, [asks.data, asks.loading, asks.error, sent]);
  const withdrawalChecks = useRef(new Map<string, { requestId: string; approved?: boolean }>());
  const unconfirmed = useRef(new Set<string>());
  const [unconfirmedIds, setUnconfirmedIds] = useState<string[]>([]);
  const markUnconfirmed = (id: string, waiting: boolean) => {
    if (waiting) unconfirmed.current.add(id); else unconfirmed.current.delete(id);
    setUnconfirmedIds([...unconfirmed.current]);
  };
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const hold = (id: string) => {
    if (!active.current || pending.current.has(id)) return false;
    pending.current.add(id);
    setBusyIds([...pending.current]);
    return true;
  };
  const release = (id: string) => {
    pending.current.delete(id);
    if (active.current) setBusyIds([...pending.current]);
  };
  const request = async (o: AccessOption) => {
    if (withdrawalChecks.current.has(o.workspaceId) || unconfirmed.current.has(o.workspaceId) || confirmedPending.current.has(o.workspaceId) || !hold(o.workspaceId)) return;
    try {
      const r = await requestWorkspaceAccess(s.account, o.workspaceId);
      if (!active.current) return;
      confirmedPending.current.add(o.workspaceId);
      const approvers = r.approvers.length ? r.approvers : o.approvers;
      setSent((m) => ({ ...m, [o.workspaceId]: { approvers, ...(r.requestId ? { requestId: r.requestId } : {}) } }));
      setWithdrawn((w) => { const next = new Set(w); next.delete(o.workspaceId); return next; });
      toast(sentWords(approvers), "ok");
      asks.reload();
    } catch (error) {
      if (!active.current) return;
      const e = toPortalError(error);
      if (!e.status || e.status === 408 || e.status >= 500) markUnconfirmed(o.workspaceId, true);
      toast(e.message, "error");
    } finally {
      release(o.workspaceId);
    }
  };
  const checkRequest = async (o: AccessOption) => {
    if (!unconfirmed.current.has(o.workspaceId) || !hold(o.workspaceId)) return;
    try {
      const latest = await workspaceAccess(s.account, org);
      if (!active.current) return;
      const option = latest.available.find(candidate => candidate.workspaceId === o.workspaceId);
      if (!option || (option.requested && !option.requestId)) {
        toast("Portal did not confirm the current request status for this workspace.", "error");
        // A joined workspace no longer appears in the access offer list. Refresh membership without inferring what happened to the request.
        if (!option) await res.reload();
        return;
      }
      if (option.requested) {
        confirmedPending.current.add(o.workspaceId);
        setSent(m => ({ ...m, [o.workspaceId]: { approvers: option.approvers, requestId: option.requestId } }));
      } else {
        toast("Portal shows no pending request. It does not confirm what happened to the earlier attempt.");
      }
      markUnconfirmed(o.workspaceId, false);
    } catch (error) {
      if (active.current) toast(toPortalError(error).message, "error");
    } finally {
      release(o.workspaceId);
    }
  };
  const clearPending = (id: string) => {
    confirmedPending.current.delete(id);
    setSent((m) => { const { [id]: _gone, ...rest } = m; return rest; });
    setWithdrawn((w) => new Set(w).add(id));
  };
  const checkWithdrawal = async (o: AccessOption) => {
    const saved = withdrawalChecks.current.get(o.workspaceId);
    if (!saved || saved.approved || !hold(o.workspaceId)) return;
    try {
      const status = await checkWorkspaceRequest(s.account, org, bare(o.workspaceId), saved.requestId);
      if (!active.current) return;
      if (status === "withdrawn" || status === "denied") {
        withdrawalChecks.current.delete(o.workspaceId);
        clearPending(o.workspaceId);
        toast(status === "withdrawn" ? "Portal confirmed this request was withdrawn." : "This workspace request was denied.");
        void asks.reload();
      } else if (status === "approved") {
        withdrawalChecks.current.set(o.workspaceId, { ...saved, approved: true });
        toast("This workspace request was approved.");
        void asks.reload();
        void res.reload();
      } else {
        toast(status === "pending" ? "Portal still lists this request as pending. The withdrawal is not confirmed."
          : "Portal did not return this exact request. The withdrawal is not confirmed.");
      }
    } catch (error) {
      if (active.current) toast(toPortalError(error).message, "error");
    } finally { release(o.workspaceId); }
  };
  const withdraw = async (o: AccessOption, requestId: string) => {
    if (withdrawalChecks.current.has(o.workspaceId) || !hold(o.workspaceId)) return;
    try {
      const ok = await confirmDialog({ title: `Withdraw your request to join ${o.name}?`, body: "It leaves the admins' queue. You can ask again later.",
        confirmLabel: "Withdraw request", danger: false, signal: dialogs.current?.signal });
      if (!ok || !active.current) return;
      await withdrawWorkspaceAccess(s.account, bare(o.workspaceId), requestId);
      if (!active.current) return;
      clearPending(o.workspaceId);
      toast("Request withdrawn", "ok");
      asks.reload();
    } catch (error) {
      if (!active.current) return;
      const e = toPortalError(error);
      if (!e.status || e.status === 408 || e.status >= 500) withdrawalChecks.current.set(o.workspaceId, { requestId });
      toast(e.message, "error");
      // Already decided (409): the outcome stands, so show it rather than the stale pending row.
      if (e.status === 409) { asks.reload(); res.reload(); }
    } finally {
      release(o.workspaceId);
    }
  };
  const open = (ws: Workspace) => s.go("workspaces", { workspace: bare(ws.id) });
  /** Its Home on the Projects page: its projects, and what the team works from. `at` makes it a new visit each time. */
  const openHome = (ws: Workspace) => s.go("projects", { openWorkspace: bare(ws.id), at: String(Date.now()) });
  const leadOf = (ws: Workspace) => {
    if (!ws.leadUserId) return "";
    const name = s.nameOf(ws.leadUserId);
    return name === "Someone" || name === FORMER || name === "System" ? "" : name;
  };
  const options = asks.loading || asks.error ? [] : asks.data?.available ?? [];
  const optionFor = (id: string) => options.find((o) => bare(o.workspaceId) === bare(id));
  /** The chip, second line and buttons of a workspace the member could join. `facts` leads the second line when known. */
  const askParts = (o: AccessOption, facts: string) => {
    const st = askState(o, sent, withdrawn);
    const busy = busyIds.includes(o.workspaceId);
    const requestId = st.asked ? st.requestId : undefined;
    const withdrawal = withdrawalChecks.current.get(o.workspaceId);
    const checking = unconfirmedIds.includes(o.workspaceId);
    const words = withdrawal ? (withdrawal.approved ? "This request was approved." : "Withdrawal not confirmed.") : checking ? "Request status not confirmed." : st.asked ? pendingWords(st.approvers) : approverWords(o.approvers);
    return {
      sub: [facts, words].filter(Boolean).join(" · "),
      trail: <Chip tone={withdrawal?.approved ? "neutral" : withdrawal || checking || st.asked ? "warn" : "neutral"}>{withdrawal ? (withdrawal.approved ? "Approved" : "Unconfirmed") : checking ? "Unconfirmed" : st.asked ? "Pending" : "Needs access"}</Chip>,
      actions: withdrawal ? (withdrawal.approved ? undefined
        : <LinkButton label={`Check withdrawal for ${o.name}`} disabled={busy} busy={busy} onClick={() => void checkWithdrawal(o)}>Check withdrawal</LinkButton>)
        : checking
        ? <LinkButton label={`Check request status for ${o.name}`} disabled={busy} busy={busy} onClick={() => void checkRequest(o)}>Check request status</LinkButton>
        : !st.asked
        ? <LinkButton label={`Request access to ${o.name}`} disabled={busy} busy={busy} onClick={() => void request(o)}>Request access</LinkButton>
        : requestId
          ? <LinkButton label={`Withdraw your request to join ${o.name}`} disabled={busy} busy={busy} onClick={() => void withdraw(o, requestId)}>Withdraw</LinkButton>
          : undefined,
    };
  };
  const rows = (items: WorkspaceRow[], label: string, labels?: Map<string, string>) => (
    <Rows keys={items.map((r) => r.ws.id)} class="portal-list gap pt-asks" role="list" aria-label={label}>
      {items.map((r) => {
        const facts = workspaceFacts(r, leadOf(r.ws));
        if (r.ws.role) {
          const title = labels?.get(r.ws.id) ?? r.ws.name;
          return (
            <li key={r.ws.id}>
              <ListRow icon="layers" title={title} sub={facts || undefined} wrap
                trail={<Chip tone={roleTone(r.ws.role)}>{roleLabel(r.ws.role)}</Chip>}
                actions={<>
                  <LinkButton tone="muted" label={`See work in ${title}`} onClick={() => openHome(r.ws)}>See work</LinkButton>
                  <LinkButton label={`Open ${title}`} onClick={() => open(r.ws)}>Open</LinkButton>
                </>}
                onClick={() => open(r.ws)} />
            </li>
          );
        }
        const o = optionFor(r.ws.id);
        const parts = o ? askParts(o, facts) : undefined;
        return (
          <li key={r.ws.id}>
            <ListRow icon="layers" title={r.ws.name} wrap
              sub={parts ? parts.sub : [facts, asks.loading ? "Checking how to join this workspace…"
                : asks.error ? "Could not confirm how to join this workspace." : "Ask a workspace admin to add you"].filter(Boolean).join(" · ")}
              trail={parts ? parts.trail : <Chip tone="neutral">Needs access</Chip>}
              actions={parts?.actions} />
          </li>
        );
      })}
    </Rows>
  );
  const askRows = (items: AccessOption[], label: string) => (
    <Rows keys={items.map((o) => o.workspaceId)} class="portal-list gap pt-asks" role="list" aria-label={label}>
      {items.map((o) => {
        const parts = askParts(o, "");
        return (
          <li key={o.workspaceId}>
            <ListRow icon="layers" title={o.name} sub={parts.sub} wrap trail={parts.trail} actions={parts.actions} />
          </li>
        );
      })}
    </Rows>
  );
  const askable = options.filter((o) => !res.data?.some((r) => bare(r.ws.id) === bare(o.workspaceId)));
  // Access options can confirm a pending request even when the separate directory cannot load.
  // Only use their current result; a refusal is not a fallback to wider directory or membership data.
  const directoryFailure = res.error && (res.error.status === 0 || res.error.status === 408 ||
    res.error.status === 429 || res.error.status >= 500) &&
    !["unauthenticated", "forbidden", "not_found"].includes(res.error.code);
  const membershipKnown = !res.loading && !res.error;
  const pendingWithoutDirectory = directoryFailure && res.data === undefined
    ? options.filter(o => o.requested && o.requestId?.trim())
    : [];
  return (
    <Page>
      <PageHead title="Workspaces" sub="Where your organisation works together." />
      {asks.loading && <div role="status">Checking workspace access…</div>}
      {asks.error && <Banner tone="warn">Could not check which workspaces you can request access to. <LinkButton onClick={asks.reload}>Retry workspace access</LinkButton></Banner>}
      {pendingWithoutDirectory.length > 0 && <Section title="Pending workspace requests">
        <List class="portal-list gap" aria-label="Pending workspace requests">
          {pendingWithoutDirectory.map(o => <li key={o.workspaceId}>
            <ListRow icon="layers" title={o.name === o.workspaceId ? "Workspace request" : o.name}
              sub={pendingWords(o.approvers)} trail={<Chip tone="warn">Pending</Chip>} />
          </li>)}
        </List>
      </Section>}
      <Async res={res} isEmpty={(d) => membershipKnown && d.length === 0 && askable.length === 0 && !asks.loading && !asks.error}
        empty={<EmptyState icon="layers" title="No workspaces yet" sub="You are not in a workspace yet. An admin can add you to one." />}>
        {(items) => {
          const hits = new Set(findWorkspaces(items.map((r) => r.ws), q, projectNames(s.org.workspaces ?? [])).map((h) => h.ws.id));
          const all = splitWorkspaces(items);
          const shown = (list: WorkspaceRow[]) => list.filter((r) => hits.has(r.ws.id));
          const mine = shown(all.mine), available = shown(all.available);
          const words = q.trim().toLowerCase();
          const joinable = askable.filter((o) => o.name.toLowerCase().includes(words));
          const search = (items.length + askable.length >= FIND_FROM || q !== "") &&
            <search class="portal-toolbar"><SearchBox value={q} onInput={setQ} placeholder="Find a workspace or project" page /></search>;
          if (words && !mine.length && !available.length && !joinable.length) return <>
            {search}
            <EmptyState icon="search" title="No workspaces match" sub="Try its name, what it is for, or a project in it." action={<Button onClick={() => setQ("")}>Show all workspaces</Button>} />
          </>;
          return (
            <>
              {search}
              {(mine.length > 0 || !words) && <Section title="Mine">
                {mine.length ? rows(mine, "Workspaces you are in", mineWorkspaceLabels(all.mine))
                  : membershipKnown ? <Banner tone="info">You are not a member of any workspace yet. Ask a workspace admin to add you.</Banner>
                  : <p role="status">{res.loading ? "Checking which workspaces you belong to…" : "Could not confirm which workspaces you belong to."}</p>}
              </Section>}
              {(available.length > 0 || joinable.length > 0) && <Section title="Available">
                {available.length > 0 && rows(available, "Workspaces you can see but are not in")}
                {joinable.length > 0 && askRows(joinable, "Workspaces you can ask to join")}
              </Section>}
            </>
          );
        }}
      </Async>
    </Page>
  );
}
