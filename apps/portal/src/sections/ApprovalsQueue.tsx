// PTL-37: the kinds of request the Approvals queue gathers beside agent requests — listings, devices, joint runs and
// project access — as chips with counts, the rows under each, and the decision for a listing. Each kind is decided
// through the endpoint its own page already uses; joint runs open on the Runs with partners page, which holds the money check.
import { mustPassFirst, readListingVibe, toChange, yesSays } from "@mini/types/vibe";
import type { RefObject, VNode } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Field, Kbd, ListRow, Tile, ago, agoInline, useGrantReady } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { EmptyState, Note, confirmDialog, run, toast, useBusy } from "../kitx";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import { waitingWords } from "../sla";
import { osName } from "../adminWords";
import { KIND_LABEL, QUEUE_KINDS, jointTitle, listingSub, listingTitle, reasonError, type QueueCounts, type QueueKind } from "../approvalsQueue";
import { sponsorLine, type JointRun } from "../jointRun";
import { CapabilitiesCard, ChangesCard, ScanCard, VibeCard } from "./ListingFacts";
import { ownSubmissionNote } from "../listingChanges";
import type { Device, Listing } from "../types";
import { answered, Rows, useShown } from "../moves";
import { useDecline, usePageKeys, useRowKeys } from "../approvalKeys";

export function QueueChips({ counts, kind, onPick, projectCountKnown = true, projectFailed = false }: { counts: QueueCounts; kind: QueueKind; onPick: (k: QueueKind) => void; projectCountKnown?: boolean; projectFailed?: boolean }) {
  // A kind with nothing waiting is not a choice, except agent requests (their Decided list is behind that chip) and a
  // count that could not be read. One kind alone is no choice at all: the list says what it is.
  const shown = QUEUE_KINDS.filter((k) => counts[k] > 0 || k === kind || k === "agent" || (k === "project" && projectFailed));
  if (shown.length < 2) return null;
  return (
    <ChipGroup label="Kind of request" class="pt-queue-chips">
      {shown.map((k) => <Chip key={k} pressed={kind === k} count={k === "project" && !projectCountKnown ? undefined : counts[k]} onClick={() => onPick(k)}>{KIND_LABEL[k]}</Chip>)}
    </ChipGroup>
  );
}

const EMPTY: Record<Exclude<QueueKind, "agent">, string> = {
  listings: "Requests to list an app where you approve appear here.",
  devices: "New devices waiting for an admin appear here.",
  joint: "Runs with partners waiting for you as sponsor appear here.",
  project: "People asking to be let back into a project you manage appear here.",
};

export function QueueEmpty({ kind }: { kind: Exclude<QueueKind, "agent"> }) {
  return <EmptyState icon="check" title="Nothing waiting" sub={EMPTY[kind]} />;
}

export function ListingRows({ list, selected, onSelect, now }: { /** Now, so a row's wait stays true while the page is open. */ now?: number; list: Listing[]; selected: string; onSelect: (id: string) => void }) {
  const s = useSession();
  if (!list.length) return <QueueEmpty kind="listings" />;
  return (
    <Rows keys={list.map((l) => l.id)} class="pt-queue-list" role="list" aria-label="Listings">
      {list.map((l) => (
        <li key={l.id}>
          <ListRow lead={<Tile icon="box" size={26} svg={l.icon ?? undefined} />} title={listingTitle(l)} sub={[listingSub(l, s.nameOf), waitingWords(l.requestedAt, now)].filter(Boolean).join(" · ")} selected={selected === l.id} onClick={() => onSelect(l.id)} />
        </li>
      ))}
    </Rows>
  );
}

/** The keys that work on the queue, said once under its count. Hidden where there is no keyboard to press them on. */
export function QueueKeys({ yes, no }: { yes: string; no: string }) {
  return <p class="muted pt-queue-keys"><span class="pt-queue-key"><Kbd>↑</Kbd><Kbd>↓</Kbd> Choose</span><span class="pt-queue-key"><Kbd>A</Kbd> {yes}</span><span class="pt-queue-key"><Kbd>D</Kbd> {no}</span></p>;
}

/** Scan and permissions side by side, then a reason that sending back requires. No Block here: blocking keeps no reason. */
export function ListingDecision({ listing, onDecided, isCurrent = () => true, box }: {
  /** The panel's own element: it settles when another listing is shown. */
  box?: RefObject<HTMLDivElement>;
  listing: Listing; onDecided: () => unknown; isCurrent?: () => boolean;
}) {
  const s = useSession();
  // Where only apps that pass are shared, one that does not goes back with what the check found, which can be written over.
  const checked = readListingVibe(listing.vibe), vibe = yesSays(checked), held = mustPassFirst(checked);
  const [reason, setReason] = useState(() => (held ? toChange(checked) : ""));
  const currentReason = useRef(reason);
  const composingReason = useRef(false);
  const deciding = useRef(false);
  const live = useRef(true);
  const asking = useRef<AbortController>();
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; asking.current?.abort(); }; }, []);
  const ownPanel = useRef<HTMLDivElement>(null);
  const panel = box ?? ownPanel;
  const [err, setErr] = useState<string | null>(null);
  const [busy, wrap] = useBusy();
  const title = listingTitle(listing);
  const own = ownSubmissionNote(listing, s.me?.user.id);
  // Approve waits half a second on a listing that just came into view, or whose version changed under it.
  const ready = useGrantReady(JSON.stringify([listing.id, listing.version, listing.sha256]));
  const editReason = (value: string) => {
    if (!deciding.current) { currentReason.current = value; setReason(value); if (err) setErr(null); }
  };
  const decide = async (d: "approve" | "sendBack", byKey = false) => {
    if (!live.current || !isCurrent() || deciding.current || composingReason.current) return;
    const text = currentReason.current;
    const e = reasonError(d, text);
    setErr(e);
    if (e) return;
    const note = text.trim() || undefined;
    deciding.current = true;
    try {
      if (byKey && d === "approve") {
        asking.current = new AbortController();
        if (!(await confirmDialog({ title: `Approve ${title}?`, body: "People it is meant for can install it at once.", confirmLabel: "Approve", danger: false, signal: asking.current.signal })) || !live.current || !isCurrent()) return;
      }
      await wrap(() => run({ done: d === "approve" ? `${title} approved` : `${title} sent back` },
        () => api.decideListing(listing.id, { decision: d === "approve" ? "approve" : "reject", note, ...(d === "approve" && vibe ? { vibe } : {}) }), onDecided));
    } finally { deciding.current = false; }
  };
  const decline = useDecline();
  usePageKeys(panel, { a: !busy && ready && !held ? () => void decide("approve", true) : undefined, d: busy ? undefined : decline.start });
  return (
    <div ref={panel} class="pt-queue-detail">
      <ListRow class="adm-queue-title" wrap lead={<Tile icon="box" size={32} svg={listing.icon ?? undefined} />} title={title} sub={`${listingSub(listing, s.nameOf)} · asked ${agoInline(listing.requestedAt)}`} />
      <VibeCard listing={listing} />
      <div class="pt-queue-split">
        <ScanCard listing={listing} />
        <CapabilitiesCard listing={listing} />
      </div>
      <ChangesCard listing={listing} />
      {own && <Note icon="user">{own}</Note>}
      <div ref={decline.reason}><Field label="Reason" value={reason} disabled={busy} onInput={editReason} onEnter={decline.declining ? () => void decide("sendBack") : undefined}
        onCompositionStart={() => { if (!deciding.current) composingReason.current = true; }}
        onCompositionEnd={value => { editReason(value); composingReason.current = false; }}
        placeholder="Required when sending back" error={err ?? undefined} hint={decline.declining ? "Press Enter to send it back with this reason, or Esc to go back." : undefined} /></div>
      <div class="pt-queue-acts">
        <span class="muted pt-queue-hint">They see your reason when you send it back</span>
        <Button disabled={busy} onClick={() => void decide("sendBack")}>Send back</Button>
        <Button kind="primary" disabled={busy || !ready || held} onClick={() => void decide("approve")}>{vibe === "skipped" && !held ? "Approve without a check" : "Approve"}</Button>
      </div>
    </div>
  );
}

/**
 * The chosen request beside its list, for the kinds that need no scan or reason: who asks and since when, what they would get
 * and what a refusal means, and the two answers at the foot. Where Approve counts
 * at once (`guard`) it waits half a second as another request comes into view.
 */
function RequestPanel({ id, icon, title, by, since, now, facts, gets, refused, busy, hint, guard = false, onDeny, onApprove }: {
  id: string; icon: string; title: string; by: string; since: number | null | undefined; now?: number;
  facts: [string, string][]; gets: string; refused: string; busy: boolean; hint: string; guard?: boolean; onDeny: () => void; onApprove: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const ready = useGrantReady(id);
  useShown(box, id);
  return (
    <section ref={box} class="pt-queue-detail" aria-label="The chosen request">
      <ListRow lead={<Tile icon={icon} size={32} />} title={title} sub={[`${by} asked`, since ? ago(since) : ""].filter(Boolean).join(" · ")} wrap />
      <dl class="pt-card-cells" aria-label="The request">
        {[["Who asks", by] as const, ...facts, ...(since ? [["Since", `${fmtTime(since)}. ${waitingWords(since, now)}.`] as const] : [])].map(([k, v]) => (
          <div key={k} class="pt-card-cell"><dt class="cap">{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <div class="pt-queue-answers">
        <p><b>If you approve</b><span>{gets}</span></p>
        <p><b>If you deny</b><span>{refused}</span></p>
      </div>
      <div class="pt-queue-acts">
        <span class="muted pt-queue-hint">{hint}</span>
        <Button disabled={busy} onClick={onDeny}>Deny</Button>
        <Button kind="primary" disabled={busy || (guard && !ready)} onClick={onApprove}>Approve</Button>
      </div>
    </section>
  );
}

/** The panel in the page's own right side (`side`), or under the list where there is none. Under the list, a pick brings it into sight. */
const beside = (side: HTMLElement | null | undefined, panel: VNode) => (side ? createPortal(panel, side) : panel);
const showSide = (side: HTMLElement | null | undefined) => requestAnimationFrame(() => side?.scrollIntoView?.({ block: "nearest" }));

type RowsProps<T> = { now?: number; list: T[]; onDecided: () => unknown; /** Where the chosen request is shown. */ side?: HTMLElement | null };

export function DeviceRows({ list, onDecided, now, side }: RowsProps<Device>) {
  const s = useSession();
  const org = bare(s.org.id);
  const [busy, wrap] = useBusy();
  const asking = useRef<{ controller: AbortController; id: string }>();
  const owner = (d: Device) => d.ownerName ?? s.nameOf(d.userId);
  useEffect(() => () => asking.current?.controller.abort(), []);
  // Decided by someone else while the question is open: the question goes too.
  useEffect(() => { if (asking.current && !list.some((d) => d.id === asking.current?.id)) asking.current.controller.abort(); }, [list]);
  /** The button approves at once. A key is pressed more easily, so A asks first, and turning a device away always does. */
  const decide = async (d: Device | undefined, approve: boolean, ask: boolean) => {
    if (!d || busy || asking.current) return;
    const review = { controller: new AbortController(), id: d.id }, signal = review.controller.signal, account = api.getAccount();
    asking.current = review;
    try {
      if (ask && (!(await confirmDialog({
        title: `${approve ? "Approve" : "Deny"} ${d.name}?`,
        body: approve ? `${owner(d)} will be able to use ${s.org.name} on this device.` : `This device will stay blocked from signing in to ${s.org.name}.`,
        confirmLabel: approve ? "Approve" : "Deny device", danger: !approve, signal,
      })) || signal.aborted || account !== api.getAccount())) return;
    } finally { asking.current = undefined; }
    await wrap(() => run({ done: `${d.name} ${approve ? "approved" : "denied"}` }, () => (approve ? api.approveDevice : api.revokeDevice)(org, d.id), onDecided));
  };
  const find = (id: string) => list.find((d) => d.id === id);
  const { box, current, pick } = useRowKeys(list.map((d) => d.id), { a: (id) => void decide(find(id), true, true), d: (id) => void decide(find(id), false, true) });
  if (!list.length) return <QueueEmpty kind="devices" />;
  const cur = list.find((d) => d.id === current);
  return (<>
    <div ref={box}><Rows keys={list.map((d) => d.id)} class="pt-queue-list" role="list" aria-label="Devices">
      {list.map((d) => (
        <li key={d.id} data-queue-row="">
          <ListRow wrap selected={current === d.id} icon="laptop" title={d.name} sub={[owner(d), osName(d.os), waitingWords(d.createdAt, now)].filter(Boolean).join(" · ")}
            onClick={() => { pick(d.id); showSide(side); }} />
        </li>
      ))}
    </Rows></div>
    {cur && beside(side, <RequestPanel id={cur.id} icon="laptop" title={cur.name} by={owner(cur)} since={cur.createdAt} now={now} busy={busy}
      facts={[["Runs on", [osName(cur.os), cur.miniVersion && `Mini ${cur.miniVersion}`].filter(Boolean).join(", ")]]}
      gets={`${owner(cur)} can use ${s.org.name} on this device, with the access they already have.`}
      refused={`This device stays blocked from signing in to ${s.org.name}.`} hint="You can remove a device later, on Devices" guard
      onDeny={() => void decide(cur, false, true)} onApprove={() => void decide(cur, true, false)} />)}
  </>);
}

export function JointRows({ list }: { list: JointRun[] }) {
  const s = useSession();
  if (!list.length) return <QueueEmpty kind="joint" />;
  return (
    <Rows keys={list.map((r) => r.id)} class="pt-queue-list" role="list" aria-label="Runs with partners">
      {list.map((r) => (
        <li key={r.id}>
          <ListRow icon="layers" title={jointTitle(r)} sub={sponsorLine(r)} onClick={() => s.go("jointruns", { jointRun: r.id })} tip="Review this run on the Runs with partners page" />
        </li>
      ))}
    </Rows>
  );
}

export function ProjectAccessRows({ list, onDecided, now, side }: RowsProps<api.ProjectAccessToDecide>) {
  const [busy, wrap] = useBusy();
  const pending = useRef<{ controller: AbortController; row: api.ProjectAccessToDecide; submitted: boolean }>();
  const latest = useRef(list);
  latest.current = list;
  const stillListed = (r: api.ProjectAccessToDecide) => latest.current.some(item =>
    item.id === r.id && item.projectId === r.projectId && item.requesterId === r.requesterId &&
    item.projectName === r.projectName && item.requester === r.requester,
  );
  useEffect(() => () => pending.current?.controller.abort(), []);
  useEffect(() => {
    const review = pending.current;
    if (review && !review.submitted && !stillListed(review.row)) review.controller.abort();
  }, [list]);
  const decide = async (r: api.ProjectAccessToDecide, decision: "approve" | "deny") => {
    if (pending.current || !stillListed(r)) return;
    const account = api.getAccount();
    const review = { controller: new AbortController(), row: r, submitted: false };
    const current = () => !review.controller.signal.aborted && account === api.getAccount();
    pending.current = review;
    const approve = decision === "approve";
    try {
      await wrap(async () => {
        const ok = await confirmDialog({
          title: approve ? `Let ${r.requester} back into ${r.projectName}?` : `Deny ${r.requester}'s request?`,
          body: approve ? `${r.requester} rejoins ${r.projectName} as a member.` : `${r.requester} stays out of ${r.projectName}. They can ask again.`,
          confirmLabel: approve ? "Approve" : "Deny", danger: !approve, signal: review.controller.signal,
        });
        if (!ok || !current() || !stillListed(r)) return;
        review.submitted = true;
        await api.decideProjectAccess(r.projectId, r.id, decision);
        if (!current()) return;
        toast(approve ? `${r.requester} is back in ${r.projectName}` : `Request from ${r.requester} denied`);
        answered();
        try { await onDecided(); } catch { /* The decision was already confirmed. */ }
      });
    } catch (e) {
      if (current()) toast(toPortalError(e).message, "error");
    } finally { pending.current = undefined; }
  };
  const byKey = (id: string, decision: "approve" | "deny") => { const r = list.find((x) => x.id === id); if (r && !busy) void decide(r, decision); };
  const { box, current, pick } = useRowKeys(list.map((r) => r.id), { a: (id) => byKey(id, "approve"), d: (id) => byKey(id, "deny") });
  if (!list.length) return <QueueEmpty kind="project" />;
  const cur = list.find((r) => r.id === current);
  return (<>
    <div ref={box}><Rows keys={list.map((r) => r.id)} class="pt-queue-list" role="list" aria-label="Project access">
      {list.map((r) => (
        <li key={r.id} data-queue-row="">
          <ListRow wrap selected={current === r.id} icon="folder" title={`${r.requester} wants back into ${r.projectName}`} sub={waitingWords(r.createdAt, now) || undefined}
            onClick={() => { pick(r.id); showSide(side); }} />
        </li>
      ))}
    </Rows></div>
    {cur && beside(side, <RequestPanel id={cur.id} icon="folder" title={`${cur.requester} wants back into ${cur.projectName}`} by={cur.requester} since={cur.createdAt} now={now} busy={busy}
      facts={[["Project", cur.projectName]]}
      gets={`${cur.requester} rejoins ${cur.projectName} as a member.`} refused={`${cur.requester} stays out of ${cur.projectName}. They can ask again.`}
      hint="You are asked once more before it counts" onDeny={() => void decide(cur, "deny")} onApprove={() => void decide(cur, "approve")} />)}
  </>);
}
