// Partner review (Prompt 40, docs/design/partner-review.md, docs/PORTAL_API.md § Partner review): on the origin, the
// preview of who receives a project snapshot and exactly what leaves, the sharing record and revoke; on the
// recipient's portal, opening a reference read-only. The origin checks every open; nothing is kept here.
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, KV, Pill, Section, TextArea, Toggle, ago, agoInline } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, ErrorState, Note, confirmDialog, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { fmtBytes, snapshotLabel, type SnapshotView } from "../collab";
import { fmtTime } from "../util";
import { mini, toPortalError, type PortalError } from "../host";
import { bare } from "../util";
import type { SnapshotMeta } from "../types";
import { STATE_LABEL, contentView, deliveryLabel, findReference, openErrorText, partnerReplies, type OpenedShare, type PartnerReply, type SharePreview, type ShareRecord } from "../partnerShare";
import { Rows } from "../moves";

type BodyView = (p: { view: SnapshotView }) => ComponentChildren;

/** The share-specific code the portal put in the error's detail (`share_revoked`, …), else the error's own code. */
const shareCode = (e: unknown): string => {
  const p = e as PortalError | undefined;
  const d = p?.detail as { code?: unknown } | undefined;
  return typeof d?.code === "string" ? d.code : String(p?.code ?? "");
};

// ---------------------------------------------------------------- origin: preview and share

export function ShareWithPartner({ snap, onClose }: { snap: SnapshotMeta; onClose: () => void }) {
  const s = useSession();
  const [recipient, setRecipient] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ for: string; p: SharePreview } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<{ for: string; recipient: string }>();
  const [checkNote, setCheckNote] = useState("");
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const [busy, wrap] = useBusy();
  const live = useRef(false);
  const working = useRef(false);
  const revision = useRef(0);
  const confirmation = useRef<AbortController>();
  const scope = JSON.stringify([s.account, s.org.id, snap.id]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; confirmation.current?.abort(); };
  }, [scope]);
  const edit = () => {
    revision.current++; setDismissBlocked(false); setPreview(null); setUnconfirmed(undefined); setCheckNote(""); confirmation.current?.abort();
  };
  const close = () => { live.current = false; confirmation.current?.abort(); onClose(); };
  const request = { snapshotId: snap.id, recipient: recipient.trim(), ...(note.trim() ? { note: note.trim() } : {}) };
  const key = JSON.stringify([scope, request]);
  const current = preview && preview.for === key ? preview.p : null;
  const reviewedRevision = revision.current;
  const isCurrent = () => live.current && latestScope.current === scope && revision.current === reviewedRevision && api.getAccount() === s.account;
  const one = async (task: () => Promise<void>) => {
    if (working.current || !isCurrent()) return;
    working.current = true;
    try { await wrap(task); }
    finally { working.current = false; }
  };

  const look = () => one(async () => {
    try {
      const p = await api.previewPartnerShare(s.org.id, request);
      if (isCurrent()) { setPreview({ for: key, p }); setUnconfirmed(undefined); setCheckNote(""); }
    } catch (e) {
      if (isCurrent()) { setPreview(null); toast((e as Error).message, "error"); }
    }
  });
  const pendingCheck = unconfirmed?.for === key ? unconfirmed : undefined;
  const dismiss = () => {
    if (pendingCheck && isCurrent()) {
      setDismissBlocked(true);
      return;
    }
    close();
  };
  const check = () => one(async () => {
    if (!pendingCheck) return;
    setCheckNote("");
    try {
      const list = await api.withFreshPortalReads(() => api.partnerShares(s.org.id, s.account));
      if (!isCurrent()) return;
      if (!list) { setCheckNote("The sharing record could not be checked."); return; }
      const matches = list.shares.filter(row => row.id && row.snapshotId === request.snapshotId &&
        row.recipient === pendingCheck.recipient && row.createdBy.id === s.me.user.id && row.state === "live");
      const [match] = matches;
      if (matches.length === 1 && match) setCheckNote(`Matching share found. That record’s delivery: ${deliveryLabel(match.delivery).label}. This does not confirm your latest share attempt.`);
      else if (matches.length > 1) setCheckNote("More than one matching share is visible. Open the sharing record to review them.");
      else setCheckNote("No matching live share is visible. This does not prove that the request failed.");
    } catch {
      if (isCurrent()) setCheckNote("The sharing record could not be checked. Nothing was sent again.");
    }
  });
  const share = () => one(async () => {
    if (!current?.allowed) return;
    const controller = new AbortController();
    confirmation.current = controller;
    try {
      const ok = await confirmDialog({ title: `Share with ${current.recipient.address}?`, body: current.cannotRecall, confirmLabel: "Share read-only", signal: controller.signal });
      if (!ok || controller.signal.aborted || !isCurrent()) return;
      try {
        const result = await api.createPartnerShare(s.org.id, request);
        if (!isCurrent()) return;
        if (!result?.id || result.snapshotId !== request.snapshotId ||
            result.recipient !== current.recipient.address || result.state !== "live") {
          setPreview(null);
          setUnconfirmed({ for: key, recipient: current.recipient.address });
          setCheckNote("");
          toast("Portal did not confirm this share. Check the sharing record before trying again.", "error");
          return;
        }
        toast("Share recorded. Check delivery in the sharing record.", "ok");
        close();
      } catch (error) {
        if (isCurrent()) {
          setPreview(null);
          setUnconfirmed({ for: key, recipient: current.recipient.address });
          setCheckNote("");
          toast(toPortalError(error).message, "error");
        }
      }
    } finally {
      if (confirmation.current === controller) confirmation.current = undefined;
    }
  });

  return (
    <Dialog title="Share with a partner" sub={`${snap.title} · read-only, one named person on another portal`} width={600} onClose={dismiss}
      footer={<>
        <Button onClick={close}>Cancel</Button>
        <span style={{ flex: 1 }} />
        <Button disabled={busy || !recipient.trim()} onClick={look}>Preview</Button>
        <Button kind="primary" disabled={busy || !current?.allowed} onClick={share}>Share</Button>
      </>}>
      <Field label="Partner" value={recipient} onInput={value => { edit(); setRecipient(value); }} mono placeholder="user:usr_…@partner.example.com"
        hint="Their address on their own portal. Only this person can open it, and only read-only." />
      <TextArea label="Note" value={note} onInput={value => { edit(); setNote(value); }} rows={2} maxLength={1000} placeholder="Optional, for example which section to look at" />
      {pendingCheck ? <>
        <Note icon="eye">Check whether a matching share is recorded. This does not send again.</Note>
        <Button disabled={busy} onClick={check}>Check sharing record</Button>
        {checkNote && <p role="status">{checkNote}</p>}
        {dismissBlocked && <p role="status">This share is still unconfirmed. Use Cancel if you want to close this check.</p>}
      </> : !current ? <Note icon="eye">Preview first: you see the recipient and exactly what leaves before anything is sent.</Note> : <PreviewBody p={current} />}
    </Dialog>
  );
}

function PreviewBody({ p }: { p: SharePreview }) {
  const each = p.leavesOnEachOpen;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }} aria-label="What will leave">
      <KV keyWidth={120} rows={[
        ["Recipient", <span class="mono">{p.recipient.address}</span>],
        ["Their portal", <span class="mono">{p.recipient.portal}</span>],
      ]} />
      {p.blockers.length > 0 && (
        <div role="alert" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
          {p.blockers.map((b) => <Note key={b.code} icon="lock">{b.message}</Note>)}
        </div>
      )}
      <Section title="Leaves now" sub="One direct message, through the usual mail path.">
        <pre class="mono" style={{ whiteSpace: "pre-wrap", margin: 0, fontSize: "var(--fs-sm)", padding: "var(--sp-25)", borderRadius: "var(--r-md)", background: "var(--wash)" }}>{p.leavesNow.body}</pre>
      </Section>
      <Section title="Leaves on each open" sub="Sent only when they open it, and only while it is not revoked.">
        <KV keyWidth={120} rows={[
          ["Title", each.title],
          ["Kind", snapshotLabel(each.kind)],
          ["Size", <span class="num">{fmtBytes(each.bytes)}</span>],
          ["Shared by", each.sharedBy ?? "Someone"],
        ]} />
      </Section>
      <Section title="Stays here">
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: "var(--pt-fs-sm)" }}>{p.staysHome.map((x) => <li key={x}>{x}</li>)}</ul>
      </Section>
      <Note icon="warn"><b>What cannot be recalled.</b> {p.cannotRecall}</Note>
    </div>
  );
}

// ---------------------------------------------------------------- origin: the sharing record

export function PartnerShares() {
  const { account, me, org } = useSession();
  return <ScopedPartnerShares key={JSON.stringify([account, org.id, me.user.id])} account={account} orgId={org.id} />;
}

function ScopedPartnerShares({ account, orgId }: { account: string; orgId: string }) {
  const res = useResource(() => api.partnerShares(orgId, account), [orgId, account]);
  const [busy, wrap] = useBusy();
  const reviewing = useRef<AbortController>();
  const live = useRef(false);
  const latest = useRef(res.data);
  latest.current = res.data;
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; reviewing.current?.abort(); };
  }, []);
  const current = () => live.current && api.getAccount() === account;
  const stillListed = (row: ShareRecord, recall: string) => latest.current?.cannotRecall === recall &&
    latest.current.shares.some(item => row.id === item.id && row.snapshotId === item.snapshotId &&
      row.title === item.title && row.recipient === item.recipient && row.state === item.state && item.state !== "revoked");
  if (res.data === null) return <Note icon="info">This portal version does not run partner review yet. Ask your operator to update it.</Note>;

  async function applyReviewedChange<T>(request: () => Promise<T>, matches: (reply: T) => boolean, done: string, unconfirmed: string) {
    try {
      const reply = await request();
      if (!current()) return;
      if (matches(reply)) toast(done, "ok");
      else toast(unconfirmed, "error");
    } catch (error) {
      if (current()) toast(toPortalError(error).message, "error");
    } finally {
      if (current()) await res.reload();
    }
  }

  const pilot = async (enabled: boolean) => {
    const matches = () => latest.current?.pilot.canEdit === true && latest.current.pilot.enabled !== enabled;
    if (reviewing.current || !current() || !matches()) return;
    const controller = new AbortController();
    reviewing.current = controller;
    try {
      await wrap(async () => {
        const ok = await confirmDialog({
          title: enabled ? "Turn on partner review for this organisation?" : "Turn off partner review for this organisation?",
          body: enabled ? "Eligible partner shares can be opened again, subject to the organisation’s policy. Individually revoked shares stay revoked." : "This stops every partner share from opening. The sharing records stay in place.",
          confirmLabel: enabled ? "Turn on" : "Turn off",
          danger: !enabled, signal: controller.signal,
        });
        if (!ok || controller.signal.aborted || !current() || !matches()) return;
        await applyReviewedChange(() => api.setPartnerPilot(orgId, enabled), result => {
          const saved = result && typeof result === "object" && "pilot" in result ? result.pilot : undefined;
          return !!saved && typeof saved === "object" && "enabled" in saved && saved.enabled === enabled;
        }, enabled ? "Partner review is on" : "Partner review is off; every share stops opening",
        "Portal did not confirm the partner access change. Checking the current setting without trying again.");
      });
    } finally {
      if (reviewing.current === controller) reviewing.current = undefined;
    }
  };
  const revoke = async (row: ShareRecord, recall: string) => {
    if (reviewing.current || !current() || !stillListed(row, recall)) return;
    const controller = new AbortController();
    reviewing.current = controller;
    try {
      await wrap(async () => {
        const ok = await confirmDialog({ title: `Stop ${row.recipient} opening “${row.title}”?`, body: recall, confirmLabel: "Revoke", danger: true, signal: controller.signal });
        if (!ok || !current() || controller.signal.aborted || !stillListed(row, recall)) return;
        await applyReviewedChange(() => api.revokePartnerShare(orgId, row.id), result => {
          const saved = result?.share;
          return saved?.id === row.id && saved.snapshotId === row.snapshotId && saved.recipient === row.recipient && saved.state === "revoked";
        }, "Revoked. The next open is refused.",
        "Portal did not confirm that share was revoked. Checking the sharing record without trying again.");
      });
    } finally {
      if (reviewing.current === controller) reviewing.current = undefined;
    }
  };

  return (
    <Async res={res}>
      {(d) => d && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
          <Section title="Partner review" sub="Share one read-only project snapshot with one named person on another portal. The organisation's federation policy still applies."
            right={<Toggle label="Partner review for this organisation" on={d.pilot.enabled} disabled={busy || !d.pilot.canEdit} onChange={pilot} />}>
            {!d.pilot.canEdit && <Note icon="lock">Only owners and admins can turn partner review on or off.</Note>}
            {d.pilot.updatedAt && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{d.pilot.enabled ? "Turned on" : "Turned off"} {ago(d.pilot.updatedAt)}</div>}
          </Section>
          <Section title="Sharing record" sub="Everything this organisation shared with partners that you can see, with every open counted.">
            {d.shares.length === 0
              ? <EmptyState icon="link" title="Nothing shared with partners" sub="Open a project snapshot under Shared snapshots and choose Share with a partner." />
              : <Rows keys={d.shares.map((r) => r.id)} class="portal-list" aria-label="Partner shares">{d.shares.map((r) => <RecordRow key={r.id} r={r} busy={busy} onRevoke={() => revoke(r, d.cannotRecall)} />)}</Rows>}
            {d.shares.some((r) => r.state === "live") && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>A share has no end date: it opens until it is revoked, its snapshot is deleted or partner review is turned off.</div>}
          </Section>
          <Note icon="warn"><b>What cannot be recalled.</b> {d.cannotRecall}</Note>
        </div>
      )}
    </Async>
  );
}

const shareRecordDate = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});
function shareRecordedAt(at: number): string {
  const date = new Date(at);
  // Records can remain open across years. Keep the year but don't format a missing/invalid date.
  return at >= Date.UTC(2000, 0, 1) && Number.isFinite(date.getTime()) ? shareRecordDate.format(date) : "";
}

function RecordRow({ r, busy, onRevoke }: { r: ShareRecord; busy: boolean; onRevoke: () => void }) {
  const s = useSession();
  // A live record says what Portal kept, not whether its message arrived or the recipient can open it now.
  const st = r.state === "live"
    ? { label: r.id.trim() ? "Share recorded" : "Share status unknown", kind: "neutral" as const }
    : STATE_LABEL[r.state];
  const dl = deliveryLabel(r.delivery);
  // The partner answers in the direct message the share sent; only its sender is in that conversation, so only they see replies.
  const canRead = !!r.conversationId && r.createdBy.id === s.me.user.id;
  const [showReplies, setShowReplies] = useState(false);
  const rowId = useId();
  const replyContext = `${rowId}-title ${rowId}-recipient ${rowId}-time`;
  return (
    <li class="portal-row" style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: "var(--sp-2)", padding: "var(--sp-25) 0" }}>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-3)", alignItems: "center" }}>
      <div style={{ flex: "1 1 180px", minWidth: 0, overflowWrap: "anywhere" }}>
        <div id={`${rowId}-title`} style={{ fontWeight: "var(--fw-semibold)" }}>{r.title}</div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
          To <span id={`${rowId}-recipient`} class="mono">{r.recipient}</span> · by {r.createdBy.name ?? "Someone"} · <span id={`${rowId}-time`}>{shareRecordedAt(r.createdAt)}</span>
          {" · "}{r.openCount === 1 ? "opened once" : `opened ${r.openCount} times`}{r.lastOpenedAt ? `, last ${agoInline(r.lastOpenedAt)}` : ""}
          {r.revokedAt ? ` · revoked ${fmtTime(r.revokedAt)}` : ""}
        </div>
        {r.delivery.error && r.delivery.state !== "delivered" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.delivery.error}</div>}
      </div>
      <Pill kind={dl.kind}>{dl.label}</Pill>
      <Pill kind={st.kind}>{st.label}</Pill>
      {canRead && <Button size="sm" expanded={showReplies} describedBy={replyContext} onClick={() => setShowReplies((v) => !v)}>{showReplies ? "Hide replies" : "Replies"}</Button>}
      {r.state !== "revoked" && <Button size="sm" kind="danger" disabled={busy} onClick={onRevoke}>Revoke</Button>}
    </div>
    {canRead && showReplies && r.conversationId && <PartnerReplies conversationId={r.conversationId} recipient={r.recipient} since={r.createdAt} describedBy={replyContext} />}
    </li>
  );
}

/** The partner's comments on a share (PTL-22): their messages in the share's direct message, read from Team messages. */
function PartnerReplies({ conversationId, recipient, since, describedBy }: { conversationId: string; recipient: string; since: number; describedBy: string }) {
  const s = useSession();
  const res = useResource(async (): Promise<{ replies: PartnerReply[]; partial: boolean }> => {
    const m = mini.messages;
    const msgs = typeof m.at === "function" ? m.at({ account: s.account, org: bare(s.org.id) }) : m;
    const h = msgs.open(conversationId);
    try {
      const history = await h.history();
      const received = history.filter(message => !message.pending);
      // history() returns the latest page, not the server's pagination metadata. Only seq 1 proves the start was reached.
      return { replies: partnerReplies(history, recipient, since), partial: received.length > 0 && !received.some(message => message.seq === 1) };
    } finally { h.close(); }
  }, [s.account, s.org.id, conversationId, recipient, since]);
  return (
    <div style={{ paddingLeft: "var(--sp-3)", borderLeft: "2px solid var(--hair2)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      <Async res={res} rows={1}>
        {({ replies, partial }) => (<>
          {replies.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
            No replies from {recipient} {partial ? "in the latest page." : "yet."}
          </div> : <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
            {replies.map((m) => (
              <li key={m.id}>
                <div class="muted" style={{ fontSize: "var(--fs-meta)" }}><span class="mono">{recipient}</span> · {fmtTime(m.at)}</div>
                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "var(--fs-sm)" }}>{m.body}</div>
              </li>
            ))}
          </ul>}
          {partial && <p class="muted" style={{ fontSize: "var(--fs-sm)" }}>Earlier replies may be in the conversation.</p>}
        </>)}
      </Async>
      <div><Button size="sm" kind="ghost" icon="mail" describedBy={describedBy} onClick={() => s.go("messages", { conversation: conversationId })}>Open the conversation</Button></div>
    </div>
  );
}

// ---------------------------------------------------------------- recipient: open a reference

export function OpenPartnerShare({ initial, Body }: { initial?: string; Body: BodyView }) {
  const [ref, setRef] = useState(initial ?? "");
  const [opened, setOpened] = useState<OpenedShare | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const currentRef = useRef(ref);
  const composing = useRef(false);
  const attempt = useRef(0);
  const pending = useRef(false);
  useLayoutEffect(() => () => { attempt.current++; }, []);
  const select = (raw: string) => {
    attempt.current++;
    pending.current = false;
    currentRef.current = raw;
    setRef(raw);
    setBusy(false);
    setOpened(null);
    setError(null);
  };
  const open = async () => {
    const raw = currentRef.current;
    const reference = findReference(raw) ?? raw.trim();
    if (composing.current || !reference || pending.current) return;
    pending.current = true;
    const id = ++attempt.current;
    const account = api.getAccount();
    const isCurrent = () => attempt.current === id && api.getAccount() === account;
    setBusy(true);
    setOpened(null);
    setError(null);
    try {
      const result = await api.openPartnerShare(reference);
      if (isCurrent()) setOpened(result);
    } catch (e) {
      if (isCurrent()) setError(openErrorText(shareCode(e), (e as Error).message));
    } finally {
      if (attempt.current === id) { pending.current = false; setBusy(false); }
    }
  };
  // A reference that arrived through the nav (the "Open" link in a message) opens straight away.
  useLayoutEffect(() => {
    composing.current = false;
    select(initial ?? "");
    if (initial) void open();
  }, [initial]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <Section title="Open a partner share" sub="Paste the reference from the message. The sender's portal checks it each time you open it.">
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Field ariaLabel="Share reference" value={ref} onInput={select} onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={value => { composing.current = false; select(value); }} mono placeholder="mini-share:portal.example.com/psh_…" /></div>
          <Button kind="primary" disabled={busy || !ref.trim()} onClick={open}>{opened ? "Open again" : "Open"}</Button>
        </div>
      </Section>
      {error && <ErrorState error={error} />}
      {opened && (
        <Section title={opened.title} sub={`${snapshotLabel(opened.kind)} · from ${opened.origin}${opened.sharedBy ? ` · shared by ${opened.sharedBy}` : ""}${opened.sharedAt ? ` · ${fmtTime(opened.sharedAt)}` : ""}`}>
          <Note icon="eye">Read-only and shared with you alone. Nothing is kept on this portal: each open asks the sender's portal again, and it stops working if they revoke it.</Note>
          <Body view={contentView(opened.content)} />
          <Note icon="warn">{opened.cannotRecall}</Note>
        </Section>
      )}
    </div>
  );
}
