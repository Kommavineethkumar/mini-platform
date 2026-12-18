import type { Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Section } from "@mini/kit";
import { ErrorState, LoadingRows, useResource } from "../kitx";
import * as api from "../portal";
import { mini } from "../host";
import { bare, fmtTime } from "../util";
import type { PacketLineage, PacketRevision } from "../packetHistory";
import { EVIDENCE_LABEL, packetOf, type PacketView } from "../collab";
import { comparePacketEntries } from "../packetComparison";

export function PacketHistory({ account, project, lineage, opened, onOpen, onRevise }: {
  account: string; project: string; lineage: PacketLineage; opened: string; onOpen: (id: string) => void; onRevise?: () => void;
}) {
  // Newer and older pages use exclusive revision cursors, not mutable list offsets.
  const [pages, setPages] = useState<(number | undefined)[]>([undefined]);
  const [compare, setCompare] = useState<PacketRevision>();
  const before = pages.at(-1);
  const res = useResource(async () => ({ before, page: await api.packetHistory(account, project, lineage.packetId, before) }),
    [account, project, lineage.packetId, before], false, ["snapshots"]);
  const page = res.data?.before === before ? res.data?.page : undefined;
  const next = page?.nextBefore;
  const heading = useRef<HTMLSpanElement>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const compareOpener = useRef<{ revision: PacketRevision; button: HTMLButtonElement; keyboard: boolean }>();
  useLayoutEffect(() => { compareOpener.current = undefined; }, [account, project, lineage.packetId, lineage.revision, opened, before]);
  useLayoutEffect(() => {
    const opener = compareOpener.current;
    const target = comparisonHeading.current;
    const doc = target?.ownerDocument;
    // Enter the comparison at open, not when data arrives or refreshes.
    if (opener?.keyboard && opener.revision === compare && target?.isConnected &&
      opener.button.isConnected && doc?.hasFocus() && doc.activeElement === opener.button) target.focus();
  }, [compare]);
  const openComparison = (revision: PacketRevision, event: MouseEvent) => {
    const button = event.currentTarget;
    compareOpener.current = button instanceof HTMLButtonElement && button.ownerDocument.hasFocus()
      && button.ownerDocument.activeElement === button ? { revision, button, keyboard: event.detail === 0 } : undefined;
    if (revision === compare && compareOpener.current?.keyboard) comparisonHeading.current?.focus();
    setCompare(revision);
  };
  const closeComparison = (event: MouseEvent, confirmed: boolean) => {
    const opener = compareOpener.current;
    compareOpener.current = undefined;
    // Move focus before the exact Close control is removed, never after a later user action.
    if (opener && compare === opener.revision && confirmed && event.detail === 0 && !res.loading && !res.error
      && page?.revisions.some((row) => row.snapshotId === compare.snapshotId && row.revision === compare.revision && row.readable)
      && opener.button.isConnected && opener.button.ownerDocument.hasFocus()
      && opener.button.ownerDocument.activeElement === event.currentTarget) opener.button.focus();
    setCompare(undefined);
  };
  const focusHistory = (event: MouseEvent) => {
    if (event.detail === 0 && document.activeElement === event.currentTarget) heading.current?.focus();
  };
  return (
    <Section title={<span ref={heading} tabIndex={-1}>Packet version history</span>} sub={`Viewing revision ${lineage.revision}`} gap={8}>
      {res.error ? <ErrorState error={res.error} onRetry={res.reload} />
        : res.loading || !page ? <LoadingRows rows={2} />
        : page.revisions.length ? (
          <ul class="portal-list" aria-label="Packet revisions">
            {page.revisions.map((revision, index) => {
              const current = revision.snapshotId === opened;
              return (
                <li class="portal-row" key={revision.snapshotId} style={{ padding: "var(--sp-1) 0" }}>
                  <div style={{ flex: 1 }}>
                    <b aria-current={current && revision.readable ? "true" : undefined}>Revision {revision.revision}</b>
                    <div class="muted">{[before === undefined && index === 0 ? "Most recent" : "", fmtTime(revision.publishedAt)].filter(Boolean).join(" · ")}</div>
                  </div>
                  {!revision.readable ? <span class="muted">Unavailable</span>
                    : current ? <span class="muted">Viewing</span>
                    : <>
                      <Button size="sm" onClick={() => onOpen(revision.snapshotId)}>Open revision {revision.revision}</Button>
                      {revision.revision !== lineage.revision && <Button size="sm" kind="ghost"
                        onClick={event => openComparison(revision, event)}>Compare with revision {revision.revision}</Button>}
                    </>}
                </li>
              );
            })}
          </ul>
        ) : <p class="muted">No more revisions.</p>}
      {compare && <PacketComparison key={JSON.stringify([account, project, lineage.packetId, lineage.revision, opened, compare.snapshotId])}
        account={account} project={project} packetId={lineage.packetId}
        first={{ snapshotId: opened, revision: lineage.revision }} second={compare} heading={comparisonHeading} onClose={closeComparison} />}
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        {onRevise && before === undefined && !res.loading && !res.error
          && page?.revisions[0]?.snapshotId === opened && page.revisions[0].readable
          && <Button onClick={onRevise}>Revise this packet</Button>}
        {pages.length > 1 && <Button disabled={res.loading} onClick={event => { focusHistory(event); setPages((p) => p.at(-1) === before ? p.slice(0, -1) : p); }}>Newer revisions</Button>}
        {!res.error && !res.loading && next != null && (
          <Button onClick={event => { focusHistory(event); setPages((p) => p.at(-1) === before ? [...p, next] : p); }}>Older revisions</Button>
        )}
      </div>
    </Section>
  );
}

type Exact = Pick<PacketRevision, "snapshotId" | "revision">;

async function loadExact(account: string, project: string, packetId: string, exact: Exact) {
  const fail = () => new Error(`Revision ${exact.revision} is unavailable or could not be confirmed. No comparison was shown.`);
  const snapshot = await api.snapshot(exact.snapshotId, account).catch(() => { throw fail(); });
  const packet = packetOf(snapshot.body);
  const expiresAt = typeof snapshot.expiresAt === "number" && Number.isFinite(snapshot.expiresAt) ? snapshot.expiresAt : null;
  if (snapshot.id !== exact.snapshotId || !snapshot.projectId || bare(snapshot.projectId) !== bare(project)
    || snapshot.packetLineage?.packetId !== packetId || snapshot.packetLineage.revision !== exact.revision
    || packet?.revision !== exact.revision || !packet.entries.length || packet.entries.length > 25) throw fail();
  if (expiresAt !== null && expiresAt <= Date.now()) throw fail();
  return { packet, expiresAt };
}

function PacketComparison({ account, project, packetId, first, second, heading, onClose }: {
  account: string; project: string; packetId: string; first: Exact; second: Exact; heading: Ref<HTMLHeadingElement>; onClose: (event: MouseEvent, confirmed: boolean) => void;
}) {
  const before = first.revision < second.revision ? first : second;
  const after = before === first ? second : first;
  const res = useResource(async () => {
    const [old, next] = await Promise.all([loadExact(account, project, packetId, before), loadExact(account, project, packetId, after)]);
    const expiry = [{ revision: before.revision, at: old.expiresAt }, { revision: after.revision, at: next.expiresAt }]
      .flatMap((row) => row.at === null ? [] : [{ revision: row.revision, at: row.at }])
      .sort((a, b) => a.at - b.at)[0];
    return { expiry, oldTitle: old.packet.title, newTitle: next.packet.title,
      ...comparePacketEntries(old.packet.entries, next.packet.entries) };
  }, [account, project, packetId, before.snapshotId, after.snapshotId], false, ["snapshots", "members", "tree", "policy"]);
  const [, updateClock] = useState(0);
  const expiry = res.data?.expiry;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let returning: Promise<void> | undefined;
    let shellActive = true;
    let seenActivity = false;
    const checkExpiry = () => {
      if (!expiry) return;
      if (timer !== undefined) clearTimeout(timer);
      const delay = expiry.at - Date.now();
      if (delay <= 0) updateClock((n) => n + 1);
      // Native timers cannot reliably accept a delay above the signed 32-bit limit.
      else timer = setTimeout(checkExpiry, Math.min(delay, 2_147_483_647));
    };
    const leave = () => { returning = undefined; };
    const recheckOnReturn = () => {
      if (!shellActive || document.hidden) { leave(); return; }
      if (expiry && expiry.at <= Date.now()) { checkExpiry(); return; }
      if (returning) return;
      // Portal invalidations can be missed while this view is in the background.
      // Reload hides the old result until both exact snapshots are confirmed again.
      const check = res.reload();
      returning = check;
      void check.finally(() => { if (returning === check) leave(); });
    };
    checkExpiry();
    const offActive = mini.onActive?.((active) => {
      shellActive = active;
      if (!active) leave();
      else if (seenActivity) recheckOnReturn();
      seenActivity = true;
    });
    window.addEventListener("focus", recheckOnReturn);
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", recheckOnReturn);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      offActive?.();
      window.removeEventListener("focus", recheckOnReturn);
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", recheckOnReturn);
    };
  }, [expiry, res.reload]);
  const expired = expiry && expiry.at <= Date.now() ? expiry.revision : undefined;
  const result = res.loading || res.error || expired !== undefined ? undefined : res.data;
  return <section aria-label="Packet revision comparison" style={{ padding: "var(--sp-2) 0" }}>
    <h3 ref={heading} tabIndex={-1}>Revision {before.revision} compared with revision {after.revision}</h3>
    <Button size="sm" kind="ghost" onClick={event => onClose(event, result !== undefined)}>Close comparison</Button>
    <Button size="sm" kind="ghost" disabled={res.loading} onClick={() => void res.reload()}>Recheck access</Button>
    {res.error ? <ErrorState error={res.error} onRetry={res.reload} />
      : expired !== undefined ? <ErrorState error={`Revision ${expired} expired. No comparison is shown.`} />
      : !result ? <LoadingRows rows={2} /> : <>
      {result.oldTitle !== result.newTitle && <p>Packet title: {result.oldTitle} → {result.newTitle}</p>}
      {!result.added.length && !result.removed.length && !result.changed.length && <p>No entry changes.</p>}
      <ChangedEntries label="Added entries" revision={after.revision} rows={result.added} />
      <ChangedEntries label="Removed entries" revision={before.revision} rows={result.removed} />
      {result.changed.length > 0 && <ul aria-label="Changed entries">
        {result.changed.map((row) => <li key={row.after.position}>
          <b>{row.after.entry.title}</b>
          <div class="muted" style={{ overflowWrap: "anywhere" }}>{row.after.entry.url}</div>
          {row.reordered && <p>{row.before.position === row.after.position
            ? `Relative order changed; still at position ${row.after.position}.`
            : `Order changed: position ${row.before.position} → ${row.after.position}`}</p>}
          {row.changed.map((key) => <div key={key} style={{ overflowWrap: "anywhere" }}>
            <b>{fieldLabel[key]} changed</b>
            <p>Before: {entryValue(row.before.entry, key)}</p>
            <p>After: {entryValue(row.after.entry, key)}</p>
          </div>)}
        </li>)}
      </ul>}
      <p class="muted">Review notes stay with the revision they were written on. No live pages were opened.</p>
    </>}
  </section>;
}

const fieldLabel = { title: "Title", note: "Note", excerpt: "Excerpt", evidence: "Evidence label", capturedAt: "Capture time", by: "Attribution" };
function entryValue(entry: PacketView, key: keyof typeof fieldLabel): string {
  if (key === "evidence") return entry.evidence ? EVIDENCE_LABEL[entry.evidence] : "Not set";
  const value = entry[key];
  return value == null ? "Not set" : typeof value === "number" ? fmtTime(value) : value;
}

function ChangedEntries({ label, revision, rows }: {
  label: string; revision: number; rows: ReturnType<typeof comparePacketEntries>["added"];
}) {
  if (!rows.length) return null;
  return <><h4>{label}</h4><ul aria-label={label}>{rows.map(({ entry, position, ambiguous }) => {
    const available = (["note", "excerpt", "evidence", "capturedAt", "by"] as const).filter((key) => entry[key] !== null);
    return <li key={position} style={{ marginBottom: "var(--sp-2)" }}><b>{entry.title}</b> · position {position}
      <div class="muted" style={{ overflowWrap: "anywhere" }}>{entry.url}</div>
      {ambiguous && <p>Same address appears more than once. Mini did not assume a match.</p>}
      {available.length > 0 && <details>
        <summary>Show saved evidence from revision {revision}, entry {position}</summary>
        <dl style={{ margin: "var(--sp-1) 0", overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
          {available.map((key) => <div key={key}><dt><b>{fieldLabel[key]}</b></dt><dd>{entryValue(entry, key)}</dd></div>)}
        </dl>
      </details>}
    </li>;
  })}</ul></>;
}
