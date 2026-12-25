// A teammate who was removed from a project or workspace is told who removed them and when, instead of finding an
// empty list or a bare "not found" (Prompt 30, PTL-23). The portal sends the notice with the `404` and at
// `GET /me/access-notices`. Each lost project sits as a row in the project list; opening it shows the notice with
// "Request access again" and "Dismiss" (put away for this person only, across reloads).
import { Button, Card, Chip, LinkButton, ListRow, Section } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Note, toast, useBusy, useResource } from "../kitx";
import { useSaidOver } from "../reach";
import { noticeFromError, noticeHeadline, noticeMeta, noticeRequested } from "../projectaccess";
import type { AccessNotice } from "../types";
import { answered, Arrive, Rows } from "../moves";

const KIND_WORD = { project: "Project", workspace: "Workspace" } as const;

/** The notice opened: who removed them and when, what stays, and what they can do about it. */
export function NoticeCard({ n, onChanged }: { n: AccessNotice; onChanged?: () => void }) {
  const [busy, wrap] = useBusy();
  const changing = useRef(false);
  const account = useRef(api.getAccount()).current;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && api.getAccount() === account;
  const change = async (work: () => Promise<unknown>, done: string) => {
    if (!current() || changing.current) return;
    changing.current = true;
    try {
      await wrap(async () => {
        try {
          await work();
          if (current()) { toast(done); answered(); onChanged?.(); }
        } catch (e) {
          if (current()) toast(toPortalError(e).message, "error");
        }
      });
    } finally { changing.current = false; }
  };
  const asked = noticeRequested(n);
  const ask = () => change(() => api.requestNoticeAccess(n), `Request sent to get back into ${n.scopeName}`);
  const withdraw = () => {
    const request = n.request;
    if (request) return change(() => api.withdrawNoticeAccess(n, request.id), "Request withdrawn");
  };
  const dismiss = () => change(() => api.dismissAccessNotice(n.id), `${n.scopeName} is gone from your list`);
  return (
    <Card>
      <div class="pt-notice">
      <div class="pt-notice-head">
        <b class="pt-notice-name">{n.scopeName}</b>
        <Chip tone="danger" size="sm">Removed</Chip>
      </div>
      <div class="muted pt-notice-meta">{KIND_WORD[n.scopeKind] ?? "Project"} · You lost access</div>
      <div class="pt-notice-body">{noticeHeadline(n)}</div>
      <div class="muted pt-notice-meta">{noticeMeta(n)}</div>
      {onChanged && (
        <div class="pt-notice-actions">
          {asked ? (
            <>
              <Chip tone="progress" size="sm" icon="clock">Request sent</Chip>
              <LinkButton tone="muted" size="sm" disabled={busy} onClick={withdraw}>Withdraw request</LinkButton>
            </>
          ) : (
            <Button kind="primary" size="sm" disabled={busy} onClick={ask}>Request access again</Button>
          )}
          <Button size="sm" disabled={busy} onClick={dismiss}>Dismiss</Button>
        </div>
      )}
      </div>
    </Card>
  );
}

/** "Harbor · You lost access · Removed": one lost project or workspace as a row; opening it shows the notice. */
export function NoticeRow({ n, onChanged }: { n: AccessNotice; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="pt-notice-row">
      <ListRow icon="lock" title={n.scopeName} sub={`${KIND_WORD[n.scopeKind] ?? "Project"} · You lost access${noticeRequested(n) ? " · Request sent" : ""}`}
        trail={<Chip tone="danger" size="sm">Removed</Chip>} selected={open} aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && <Arrive><NoticeCard n={n} onChanged={onChanged} /></Arrive>}
    </div>
  );
}

/** This person's notices, reloaded when membership changes. A portal without them gives none. */
export function useAccessNotices() {
  const res = useResource(api.accessNotices, [], false, ["members", "tree"]);
  return { list: res.data ?? [], error: res.error, reload: res.reload };
}

/** Rows for the project list: each lost project or workspace as an `<li>`. */
export function NoticeItems({ list, onChanged }: { list: AccessNotice[]; onChanged: () => void }) {
  return <>{list.map((n) => <li key={n.id} class="pt-notice-item"><NoticeRow n={n} onChanged={onChanged} /></li>)}</>;
}

/** Projects and workspaces this person lost and cannot see now (Home). Nothing is shown when there are none. */
export function AccessNotices() {
  const { list, error: failed, reload } = useAccessNotices();
  // A heading about lost access over "could not check" would read as if some was lost; the page says that it is offline.
  const error = useSaidOver(failed) ? null : failed;
  const checking = useRef(false);
  const [showChecking, setShowChecking] = useState(false);
  const account = useRef(api.getAccount()).current;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const retry = async () => {
    if (!mounted.current || account !== api.getAccount() || checking.current) return;
    checking.current = true;
    setShowChecking(true);
    try { await reload(); }
    finally {
      checking.current = false;
      if (mounted.current) setShowChecking(false);
    }
  };
  if (!list.length && !error && !showChecking) return null;
  return (
    <Section title="Access you no longer have" sub="Open one to ask to be let back in, or dismiss it.">
      {showChecking ? <p role="status">Checking access notices…</p>
        : error && <Note icon="warn">Could not check access notices. <LinkButton onClick={retry}>Retry access notices</LinkButton></Note>}
      {list.length > 0 && <Rows keys={list.map((n) => n.id)} class="portal-list" aria-label="Access you no longer have">
        <NoticeItems list={list} onChanged={reload} />
      </Rows>}
    </Section>
  );
}

/** A project that was asked for but is not in the person's list: says who removed them, or that they cannot open it. */
export function ProjectUnavailable({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const res = useResource(async () => {
    try { await api.withFreshPortalReads(() => api.milestones(id)); return null; }
    catch (e) {
      const error = toPortalError(e);
      if (!error.status || error.status === 408 || error.status >= 500) throw error;
      return { notice: noticeFromError(e), message: error.message };
    }
  }, [id]);
  const retrying = useRef(false);
  const retry = async () => {
    if (retrying.current) return;
    retrying.current = true;
    try { await res.reload(); } finally { retrying.current = false; }
  };
  if (res.loading && res.data === undefined) return <p class="muted" role="status">Checking project access…</p>;
  if (res.error) return <Note icon="warn">Could not check project access. <LinkButton onClick={retry}>Retry project access</LinkButton></Note>;
  const r = res.data;
  if (!r) return null;
  return r.notice ? <NoticeCard n={r.notice} onChanged={() => { void res.reload(); onChanged?.(); }} /> : <Note icon="lock">{r.message}</Note>;
}
