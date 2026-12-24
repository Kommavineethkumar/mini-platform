import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Card, Dialog, Field, Icon, Pill, Stat } from "@mini/kit";
import { mini } from "@mini/sdk";
import * as api from "../portal";
import { FitTable } from "../fitTable";
import { Async, CopyButton, EmptyState, Note, Page, confirmDialog, downloadText, LoadingRows, toast, useResource, PageHead } from "../kitx";
import { importCommand, importSummary, keyLooksRight, verifySteps, type BundleStatus } from "../catalogbundle";
import { Fold } from "../fold";
import { Reveal } from "../moves";
import { PortalSettings } from "./PortalSettings";
import { useSession, type Session } from "../session";
import { toPortalError } from "../host";
import { fmtDate, fmtTime } from "../util";
import { healthWords, plainCount } from "../adminWords";
import "./admin.css";

const LABELS: Record<string, string> = { users: "Users", orgs: "Organisations", organisations: "Organisations", packages: "Packages", listings: "Listings", devices: "Devices", invites: "Invites", audit: "Audit events", blobBytes: "Package storage", packageBytes: "Package storage", auditRows: "Audit events", versions: "Package versions" };
const pretty = (k: string) => LABELS[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
function fmtValue(k: string, v: number): string {
  if (/bytes$/i.test(k)) return v > 1e9 ? `${(v / 1e9).toFixed(1)} GB` : v > 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${Math.round(v / 1024)} KB`;
  return String(v);
}

const HEALTH_KIND: Record<api.HealthStatus, "ok" | "warn" | "danger" | "neutral"> = { healthy: "ok", degraded: "warn", stale: "warn", down: "danger", unknown: "neutral" };

const HEALTH_POLL_MS = 30_000;
const DEFAULT_FRESH_MS = 5 * 60_000;
const MAX_CLOCK_LEAD_MS = 30_000;

const RESTORE_CHECK_LABELS = new Map([
  ["archive_identity", "Backup contents matched"],
  ["isolated_start", "Portal started in isolation"],
  ["teammate_session", "Teammate session still worked"],
  ["point_in_time_task", "The saved task version was restored"],
]);

function RestoreRehearsal({ proof, oldReport }: { proof?: api.RestoreProof; oldReport: boolean }) {
  const current = proof?.currentBackupId;
  const rehearsal = proof?.lastRehearsal;
  const sameBackup = Boolean(current && rehearsal?.backupId === current && proof?.status !== "neverRehearsed");
  const state = sameBackup ? proof?.status : undefined;
  const verified = state === "verified" && rehearsal?.outcome === "passed";
  const label = oldReport ? "Last report only" : !current
    ? "Restore not verified"
    : verified ? "Restore verified"
    : state === "failed" ? "Restore rehearsal failed"
    : state === "stale" ? "Restore verification expired"
    : "Current backup not rehearsed";
  return (
    <section aria-label="Restore rehearsal">
      <h3>Restore rehearsal</h3>
      <p class="muted">A recent backup does not mean it has been restored and tested. A rehearsal checks the listed steps only; it does not verify every team’s work after a restore.</p>
      <Pill kind={oldReport || state === "stale" ? "warn" : verified ? "ok" : state === "failed" ? "danger" : "neutral"}>{label}</Pill>
      {current && <p>{oldReport ? "Last reported backup" : "Current backup"}: <code>{current}</code></p>}
      {!current && <p>No identified backup in this report. A backup with only a timestamp is not restore evidence.</p>}
      {rehearsal && <>
        <p>{sameBackup ? "Latest rehearsal" : current === rehearsal.backupId
          ? "Latest rehearsal does not match the current backup" : "Latest rehearsal was for a different backup"}: {rehearsal.outcome === "passed" ? "Passed" : "Failed"} on {new Date(rehearsal.checkedAt).toLocaleString()}.</p>
        {!sameBackup && <p>Rehearsed backup: <code>{rehearsal.backupId}</code></p>}
        <details>
          <summary>What the rehearsal checked</summary>
          <p style={{ overflowWrap: "anywhere" }}>Tested Portal binary (SHA-256): <code>{rehearsal.portalBinarySha256}</code></p>
          {rehearsal.checks.length > 0 && <ul>{rehearsal.checks.map((check) => <li key={check}>{RESTORE_CHECK_LABELS.get(check) ?? check}</li>)}</ul>}
        </details>
      </>}
    </section>
  );
}

const RECEIPT_LIMIT = 4096;
const RECEIPT_KEYS = ["schemaVersion", "backupId", "contentSha256", "checkedAt", "portalBinarySha256", "outcome", "checks"];

function parseReceipt(text: string): api.RestoreReceipt {
  if (text.length > RECEIPT_LIMIT) throw new Error("The restore receipt is too long.");
  const v: unknown = JSON.parse(text);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
  const record = v as Record<string, unknown>;
  if (Object.keys(record).length !== RECEIPT_KEYS.length || !RECEIPT_KEYS.every((key) => Object.hasOwn(record, key))) throw new Error();
  const { schemaVersion, backupId, contentSha256, checkedAt, portalBinarySha256, outcome, checks } = record;
  if (schemaVersion !== 1 || typeof backupId !== "string" || !/^[a-f0-9]{32}$/.test(backupId)
    || typeof contentSha256 !== "string" || !/^[a-f0-9]{64}$/.test(contentSha256)
    || typeof portalBinarySha256 !== "string" || !/^[a-f0-9]{64}$/.test(portalBinarySha256)
    || typeof checkedAt !== "number" || !Number.isSafeInteger(checkedAt) || checkedAt < 1 || checkedAt > 8.64e15
    || (outcome !== "passed" && outcome !== "failed")
    || !Array.isArray(checks) || checks.length > RESTORE_CHECK_LABELS.size
    || !checks.every((key) => typeof key === "string" && RESTORE_CHECK_LABELS.has(key))
    || new Set(checks).size !== checks.length || (outcome === "passed" && checks.length !== RESTORE_CHECK_LABELS.size)) throw new Error();
  return { schemaVersion, backupId, contentSha256, checkedAt, portalBinarySha256, outcome, checks };
}

function matchesRecordedReceipt(proof: api.RestoreProof, receipt: api.RestoreReceipt) {
  const latest = proof.lastRehearsal;
  // The summary omits the historical digest. Only a rehearsal the server matches to the
  // current backup can stand in for the exact receipt, and only if it reports that digest.
  const matchesCurrent = receipt.outcome === "passed" ? proof.status === "verified" || proof.status === "stale" : proof.status === "failed";
  return matchesCurrent && proof.currentBackupId === receipt.backupId
    && proof.currentBackupContentSha256 === receipt.contentSha256
    && latest?.backupId === receipt.backupId && latest.checkedAt === receipt.checkedAt
    && latest.portalBinarySha256 === receipt.portalBinarySha256 && latest.outcome === receipt.outcome
    && Array.isArray(latest.checks) && latest.checks.length === receipt.checks.length
    && receipt.checks.every(check => latest.checks.includes(check));
}

function RestoreReceiptReview({ account, proof, stale, freshUntil, generatedAt, refreshing, onExpired, onRecorded }: {
  account: string; proof: api.RestoreProof; stale: boolean; freshUntil: number; generatedAt: number; refreshing: boolean;
  onExpired(): void; onRecorded(): void;
}) {
  const [opened, setOpened] = useState(false);
  const [text, paintText] = useState("");
  const [review, paintReview] = useState<api.RestoreReceipt>();
  const currentText = useRef("");
  const currentReview = useRef<api.RestoreReceipt>();
  const setText = (next: string) => { currentText.current = next; paintText(next); };
  const setReview = (next?: api.RestoreReceipt) => { currentReview.current = next; paintReview(next); };
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [recheckAfter, setRecheckAfter] = useState(0);
  const waitingForNewReport = generatedAt <= recheckAfter;
  const inFlight = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const reset = () => { setText(""); setReview(undefined); setError(undefined); };
  const preview = () => {
    setError(undefined); setNotice(undefined);
    if (inFlight.current || !currentText.current.trim()) return;
    try { setReview(parseReceipt(currentText.current)); }
    catch { setReview(undefined); setError("Use a supported restore receipt containing only the version, backup identity, tested binary, time, outcome and checks."); }
  };
  const wrongBackup = review && (review.backupId !== proof.currentBackupId
    || (!!proof.currentBackupContentSha256 && review.contentSha256 !== proof.currentBackupContentSha256));
  const recordedInHealth = recheckAfter > 0 && !waitingForNewReport && !stale && !refreshing
    && !!review && matchesRecordedReceipt(proof, review);
  const record = async () => {
    if (!review || currentReview.current !== review || wrongBackup || stale || refreshing || waitingForNewReport || recordedInHealth || inFlight.current) return;
    // A suspended frame can delay its expiry timer until after an operator clicks.
    if (Date.now() >= freshUntil) {
      onExpired();
      setError("This health report expired. Refresh health before recording.");
      return;
    }
    inFlight.current = true; setSaving(true); setError(undefined);
    try {
      const result = await api.recordRestoreReceipt(account, review);
      if (!live.current) return;
      if (typeof result?.changed !== "boolean") throw new Error();
      reset(); setOpened(false);
      setNotice(result.changed ? "Restore receipt recorded." : "This receipt was already recorded.");
      onRecorded();
    } catch (e) {
      if (!live.current) return;
      const p = toPortalError(e);
      if (p.status === 401 || p.status === 403) {
        reset(); setOpened(false);
        setError("This account is not allowed to record restore receipts.");
        onRecorded();
      } else if (p.status === 409 || p.code === "conflict") {
        setError("Portal did not record this receipt. Check the current backup and latest rehearsal before trying again.");
        onRecorded();
      } else {
        setRecheckAfter(generatedAt);
        setError("Portal did not confirm recording this receipt. Refresh health before trying again.");
        onRecorded();
      }
    } finally {
      inFlight.current = false;
      if (live.current) setSaving(false);
    }
  };
  return <section aria-label="Record restore receipt">
    <Reveal shows={opened ? "form" : notice ?? "closed"}>
    {notice && <p role="status">{notice}</p>}
    <Reveal shows={error && !recordedInHealth ? error : ""}>{error && !recordedInHealth && <p role="alert">{error}</p>}</Reveal>
    {!opened ? <Button size="sm" disabled={!proof.currentBackupId || stale || refreshing || waitingForNewReport} onClick={() => { setNotice(undefined); reset(); setOpened(true); }}>Review restore receipt</Button> : <>
      <p>Paste a receipt from an isolated restore rehearsal. Recording it does not start a restore.</p>
      <label>Restore receipt JSON
        <textarea rows={4} maxLength={RECEIPT_LIMIT} value={text} disabled={saving}
          onInput={(e) => { setText(e.currentTarget.value); setReview(undefined); setError(undefined); }} />
      </label>
      <Button size="sm" disabled={!text.trim() || saving} onClick={preview}>Preview receipt</Button>
      <Button size="sm" kind="ghost" disabled={saving} onClick={() => { if (!inFlight.current) { reset(); setOpened(false); } }}>Cancel receipt</Button>
      <Reveal shows={review ? "review" : ""}>{review && <section aria-label="Restore receipt preview">
        <p>{review.outcome === "passed" ? "Passed" : "Failed"} on {new Date(review.checkedAt).toLocaleString()}</p>
        <p>Backup: <code>{review.backupId}</code></p>
        <p style={{ overflowWrap: "anywhere" }}>Backup digest: <code>{review.contentSha256}</code></p>
        <p style={{ overflowWrap: "anywhere" }}>Tested Portal binary: <code>{review.portalBinarySha256}</code></p>
        <ul>{review.checks.map((key) => <li key={key}>{RESTORE_CHECK_LABELS.get(key)}</li>)}</ul>
        {wrongBackup && <p role="status">This receipt is not for the current backup.</p>}
        {refreshing ? <p role="status">Checking which backup is current before recording.</p>
          : (stale || waitingForNewReport) && <p role="status">Refresh health to check the current backup before recording.</p>}
        {recordedInHealth && <p role="status">Portal reports this exact restore receipt was recorded.</p>}
        <Button disabled={!!wrongBackup || stale || refreshing || waitingForNewReport || recordedInHealth || saving} size="sm" onClick={() => void record()}>{saving ? "Recording…" : "Record reviewed receipt"}</Button>
      </section>}</Reveal>
    </>}
    </Reveal>
  </section>;
}

function Health({ account }: { account: string }) {
  const [report, setReport] = useState<api.HealthReport>();
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [freshUntil, setFreshUntil] = useState(0);
  const [error, setError] = useState<string>();
  const refresh = useRef<() => void>(() => {});
  const refreshRecorded = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true, inFlight = false, reread = false;
    let latest: api.HealthReport | undefined;
    let latestDeadline = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!live || inFlight || document.visibilityState === "hidden") return;
      inFlight = true; setLoading(true);
      try {
        const value = await api.adminHealth(account);
        if (!live) return;
        if (!Number.isSafeInteger(value?.generatedAt) || value.generatedAt < 1 || value.generatedAt > 8.64e15
            || !Array.isArray(value?.components)) throw new Error("Missing health report");
        clearTimeout(expiry);
        const now = Date.now();
        if (value.generatedAt > now + MAX_CLOCK_LEAD_MS || latest && value.generatedAt < latest.generatedAt) {
          setReport(latest ?? value);
          setFreshUntil(0); setStale(true);
          setError(value.generatedAt > now + MAX_CLOCK_LEAD_MS
            ? "Portal's report is dated in the future. Check the Portal and device clocks before recording."
            : "Portal returned an older health report. Refresh health before recording.");
          return;
        }
        const freshFor = value.freshWithinMs;
        const duration = typeof freshFor === "number" && Number.isFinite(freshFor) && freshFor > 0 ? Math.min(freshFor, DEFAULT_FRESH_MS) : DEFAULT_FRESH_MS;
        const computedDeadline = Math.min(now, value.generatedAt) + duration;
        const deadline = latest?.generatedAt === value.generatedAt ? Math.min(latestDeadline, computedDeadline) : computedDeadline;
        latest = value; latestDeadline = deadline;
        setReport(value); setFreshUntil(deadline); setStale(deadline <= now); setError(undefined);
        if (deadline > now) expiry = setTimeout(() => { if (live) setStale(true); }, deadline - now);
      } catch (e) {
        if (!live) return;
        const p = toPortalError(e);
        if (p.status === 401 || p.status === 403 || p.code === "unauthenticated" || p.code === "forbidden") {
          latest = undefined;
          setReport(undefined);
        }
        setStale(true);
        setError("Could not refresh service health. Check your connection and try again.");
      } finally {
        inFlight = false;
        if (live) {
          setLoading(false);
          if (reread) { reread = false; void load(); }
        }
      }
    };
    const tick = () => { void load(); };
    refresh.current = tick;
    refreshRecorded.current = () => { if (inFlight) reread = true; else tick(); };
    // Polls only while the shell shows this frame; becoming visible reads once at once, then resumes the cadence.
    const stopPoll = mini.activeInterval(tick, HEALTH_POLL_MS, { immediate: true, resume: "always" });
    return () => {
      live = false;
      stopPoll();
      clearTimeout(expiry);
    };
  }, [account]);
  return (
    <section aria-label="Service health">
      <div class="adm-health-head">
        <span role="status">{report
          ? `${stale ? "Last report (not current)" : "Last report"}: ${fmtTime(report.generatedAt)}`
          : loading ? "Checking Portal…" : "No current health report."}</span>
        <Button size="sm" disabled={loading} onClick={() => refresh.current()}>{loading ? "Checking…" : "Refresh health"}</Button>
      </div>
      {error && <div role="alert">{error}</div>}
      {!report && loading && <LoadingRows rows={4} />}
      {report && <FitTable label="Parts of this server" rows={report.components} columns={[
        { key: "c", title: "Service", render: (c: api.HealthComponent) => <><b style={{ fontWeight: "var(--fw-semibold)" }}>{c.label}</b><div class="muted adm-wrap">{c.affectedWorkflow}</div></> },
        { key: "s", title: "State", width: 110, narrow: "keep", render: (c: api.HealthComponent) => stale
          ? <Pill kind="warn" dot>Out of date</Pill> : <Pill kind={HEALTH_KIND[c.status]} dot>{healthWords(c.status)}</Pill> },
        { key: "o", title: "Observed", width: 150, render: (c: api.HealthComponent) => <span class="muted">{c.observedAt ? fmtTime(c.observedAt) : "Never"}</span> },
        { key: "d", title: "What we know", render: (c: api.HealthComponent) => <div class="adm-wrap">{stale ? `Last reported ${healthWords(c.status).toLowerCase()}. ` : ""}{plainCount(c.detail)}</div> },
        { key: "n", title: "Next check", blank: (c: api.HealthComponent) => !stale && c.status === "healthy", render: (c: api.HealthComponent) => stale ? "Refresh Portal health." : c.status === "healthy" ? <span class="muted">—</span> : <div class="adm-wrap">{c.nextCheck}</div> },
      ]} />}
      {report && <RestoreRehearsal proof={report.restoreProof} oldReport={stale} />}
      {report?.restoreProof && <RestoreReceiptReview account={account} proof={report.restoreProof}
        stale={stale} freshUntil={freshUntil} generatedAt={report.generatedAt} refreshing={loading} onExpired={() => setStale(true)} onRecorded={() => refreshRecorded.current()} />}
    </section>
  );
}

export function Server() {
  const s = useSession();
  if (!s.isOperator) return <Page><Note icon="lock">The Server section is for the portal operator.</Note></Page>;
  return <OperatorServer key={JSON.stringify([s.account, s.me.user.id])} session={s} />;
}

function DiagnosticExport({ account }: { account: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; error?: boolean }>();
  const live = useRef(false);
  const exporting = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, [account]);
  const current = () => live.current && api.getAccount() === account;
  const save = async () => {
    if (exporting.current || !current()) return;
    exporting.current = true; setBusy(true); setStatus(undefined);
    try {
      const report = await api.adminHealthExport(account);
      if (!current()) return;
      if (report?.kind !== "portal-health-export" || report.redacted !== true || !Array.isArray(report.components)) {
        throw new Error("Portal did not confirm a redacted diagnostic report.");
      }
      const started = downloadText(`portal-health-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(report, null, 2), "application/json");
      if (!started) throw new Error("Could not start the diagnostic download. Check whether this view allows downloads.");
      setStatus({ message: "Diagnostic download started." });
    } catch (e) {
      if (current()) setStatus({ message: toPortalError(e).message, error: true });
    } finally { exporting.current = false; if (current()) setBusy(false); }
  };
  return <div>
    <div class="adm-sub-head">
      <div class="adm-sub-title">Diagnostic report</div>
      <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? "Preparing report…" : "Save diagnostic report"}</Button>
    </div>
    <Reveal shows={status?.message ?? ""}>{status && <p role={status.error ? "alert" : "status"}>{status.message}</p>}</Reveal>
  </div>;
}

/** Operator form: block a package version everywhere (a yank), or lift that block. The note is kept in the audit log. */
export function VersionBlock() {
  const [draft, showDraft] = useState({ pkg: "", version: "", note: "" });
  const draftRef = useRef(draft);
  const editDraft = (field: keyof typeof draft, value: string) => {
    const next = { ...draftRef.current, [field]: value };
    draftRef.current = next;
    showDraft(next);
  };
  const { pkg, version, note } = draft;
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController>();
  useEffect(() => () => { pending.current?.abort(); }, []);
  const ready = pkg.trim() !== "" && version.trim() !== "";
  const act = async (block: boolean) => {
    const active = draftRef.current;
    const id = active.pkg.trim(), v = active.version.trim(), reason = active.note.trim();
    if (!id || !v || pending.current) return;
    const account = api.getAccount();
    const review = new AbortController();
    pending.current = review;
    setBusy(true);
    const current = () => !review.signal.aborted && api.getAccount() === account;
    try {
      const description = block
        ? "The version is blocked in every organisation on this portal. It can no longer be installed or updated to, and members see it as blocked."
        : "Members can install and update to this version again wherever it is still approved.";
      const ok = await confirmDialog({
        title: `${block ? "Block" : "Unblock"} ${id} ${v}?`,
        body: <>{description}{reason && <p>Audit reason: {reason}</p>}</>,
        confirmLabel: block ? "Block version" : "Unblock version",
        danger: block, signal: review.signal,
      });
      if (!ok || !current()) return;
      await (block ? api.blockVersion : api.unblockVersion)(id, v, reason);
      if (current()) {
        toast(`${block ? "Blocked" : "Unblocked"} ${id} ${v}`);
        editDraft("note", "");
      }
    } catch (e) {
      if (current()) toast(toPortalError(e).message, "error");
    } finally {
      pending.current = undefined;
      if (!review.signal.aborted) setBusy(false);
    }
  };
  return <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
    <div class="adm-sub-title">Block a package version</div>
    <div class="adm-block-fields">
      <Field label="Package" value={pkg} onInput={(value) => editDraft("pkg", value)} placeholder="com.example.app" mono disabled={busy} />
      <Field label="Version" value={version} onInput={(value) => editDraft("version", value)} placeholder="1.0.0" mono disabled={busy} />
      <Field label="Reason (optional)" value={note} onInput={(value) => editDraft("note", value)} placeholder="Kept in the activity log" disabled={busy} />
    </div>
    <div style={{ display: "flex", gap: "var(--sp-2)" }}>
      <Button kind="danger" disabled={!ready || busy} onClick={() => void act(true)}>Block version</Button>
      <Button disabled={!ready || busy} onClick={() => void act(false)}>Unblock version</Button>
    </div>
  </div>;
}

const STEP_MARK = { passed: ["check", "Passed"], failed: ["x", "Failed"], not_reached: ["minus", "Not reached"] } as const;

/**
 * BLD-21: the private catalog as the operator sees it: what the last signed bundle import did, check by check, and how to import
 * the next one. Importing runs on the server with `mini portal import-bundle` (the portal has no upload route for a bundle), so
 * the dialog fills in that command rather than taking the file.
 */
export function PrivateCatalog({ status, email, check }: { status?: BundleStatus; email: string;
  check?: { loading: boolean; failed: boolean; canImport: boolean; retry(): void };
}) {
  const [open, setOpen] = useState(false);
  const last = status?.lastImport ?? null;
  const summary = importSummary(last);
  const imported = Object.keys(status?.origins ?? {}).length;
  return <section aria-label="Private catalog" class="pt-bundle">
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-2)" }}>
      <div class="adm-sub-title">Private catalog</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
        {check && <Button size="sm" disabled={check.loading} onClick={check.retry}>
          {check.loading ? "Checking bundle status…" : "Check bundle status"}
        </Button>}
        {(!check || check.canImport) && <Button size="sm" onClick={() => setOpen(true)}>Import signed bundle…</Button>}
      </div>
    </div>
    {check?.loading && <p role="status">Checking the last signed-bundle import…</p>}
    {check?.failed && <p role="alert">Could not check the last signed-bundle import.</p>}
    {status && <p class="muted" style={{ margin: 0 }}>
      {imported > 0 ? `${imported} app version${imported === 1 ? "" : "s"} here came from a signed bundle` : "No app here came from a signed bundle yet"}
      {status.highestBundleVersion != null ? ` · newest bundle imported: version ${status.highestBundleVersion}` : ""}.
      {" "}Imported apps work without a network once they are offered to an organisation.
    </p>}
    {last && summary && <div class="pt-bundle-last">
      <div><Pill kind={summary.ok ? "ok" : "danger"}>{summary.ok ? "Imported" : "Refused"}</Pill> <span class="muted">{fmtTime(last.checkedAt)}</span></div>
      <p style={{ margin: 0 }}>{summary.text}</p>
      <ol class="pt-bundle-steps" aria-label="Checks on the last bundle">
        {verifySteps(last.outcome).map((st) => {
          const [icon, word] = STEP_MARK[st.state];
          return <li key={st.label} class="pt-bundle-step" data-state={st.state}><span class="pt-bundle-mark" data-state={st.state}><Icon name={icon} size={14} /></span><span>{st.label}</span><span class="sr-only">{word}</span></li>;
        })}
      </ol>
      {summary.ok && last.packages.length > 0 && <p class="muted mono" style={{ margin: 0, overflowWrap: "anywhere" }}>{last.packages.map((p) => `${p.appId} ${p.version}`).join(" · ")}</p>}
    </div>}
    {open && <ImportBundleDialog email={email} onClose={() => setOpen(false)} />}
  </section>;
}

function ImportBundleDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [dir, setDir] = useState("");
  const [key, setKey] = useState("");
  const [who, setWho] = useState(email);
  const cmd = importCommand({ dir, key, email: who });
  const badKey = key.trim() !== "" && !keyLooksRight(key);
  const ready = Boolean(dir.trim() && keyLooksRight(key) && who.trim());
  return <Dialog title="Import a signed bundle" sub="It runs on the server, where the portal keeps its data." width={600} onClose={onClose}
    footer={<><Button onClick={onClose}>Done</Button>{ready ? <CopyButton text={cmd} label="Copy command" /> : <Button disabled>Copy command</Button>}</>}>
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <p style={{ margin: 0 }}>Carry the bundle folder (bundle.json, bundle.json.sig and packages/) to the server, stop the portal, then run this command there. Mini checks the signature, every package's sha256 and the versions before it imports anything, and imports the whole bundle or nothing.</p>
      <Field label="Bundle folder on the server" value={dir} onInput={setDir} placeholder="/srv/bundles/halcyon-2026-12" mono />
      <Field label="Trusted key" value={key} onInput={setKey} placeholder="64 hex characters: the Ed25519 public key that signs your bundles" mono error={badKey ? "A trusted key is 64 hex characters." : undefined} />
      <Field label="Operator email" value={who} onInput={setWho} mono />
      <figure aria-label="Command to run on the server" style={{ margin: 0 }}><pre class="mono pt-bundle-cmd">{cmd}</pre></figure>
      {!ready && <p class="muted" style={{ margin: 0 }}>Preview only. Complete all three fields before copying.</p>}
      <p class="muted" style={{ margin: 0 }}>When it finishes, start the portal again: this section shows each check and the apps it imported. A bundle is imported once; send a newer bundle version to change the catalog.</p>
    </div>
  </Dialog>;
}

function OrganisationDirectory({ account }: { account: string }) {
  const orgs = useResource(() => api.adminOrgs(account), []);
  const checking = useRef(false);
  const check = async () => {
    if (checking.current || orgs.loading) return;
    checking.current = true;
    try { await orgs.reload(); }
    finally { checking.current = false; }
  };

  return <section aria-label="Organisations on this server">
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-3)", marginBottom: "var(--sp-2)" }}>
      <h3>Organisations on this server</h3>
      <Button size="sm" disabled={orgs.loading} onClick={() => void check()}>
        {orgs.loading ? "Checking organisations…" : orgs.error ? "Retry organisation list" : "Check organisations"}
      </Button>
    </div>
    {orgs.loading ? <LoadingRows rows={2} /> : orgs.error ?
      <p role="alert">Organisation list unavailable. {orgs.error.message}</p> :
      orgs.data?.length === 0 ? <EmptyState icon="org" title="No organisations" sub="Organisations created on this portal appear here." /> :
      orgs.data && <FitTable label="Organisations on this server" rows={orgs.data} columns={[
        { key: "n", title: "Organisation", render: o => <b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b> },
        { key: "s", title: "Short name", render: o => <span class="mono">{o.slug}</span> },
        { key: "m", title: "Members", width: 100, blank: o => o.memberCount === undefined && o.members === undefined, render: o => o.memberCount ?? o.members ?? "—" },
        { key: "c", title: "Created", width: 130, blank: o => !o.createdAt, render: o => <span class="muted">{o.createdAt ? fmtDate(o.createdAt) : ""}</span> },
      ]} />}
  </section>;
}

function PrivateCatalogStatus({ account, email }: { account: string; email: string }) {
  const bundle = useResource(() => api.checkCatalogBundle(account), []);
  const checking = useRef(false);
  const check = async () => {
    if (checking.current || bundle.loading || api.getAccount() !== account) return;
    checking.current = true;
    try { await bundle.reload(); }
    finally { checking.current = false; }
  };
  return <PrivateCatalog status={!bundle.loading && !bundle.error ? bundle.data : undefined} email={email}
    check={{ loading: bundle.loading, failed: !!bundle.error, canImport: !!bundle.data, retry: () => void check() }} />;
}

function OperatorServer({ session: s }: { session: Session }) {
  const stats = useResource(() => api.adminStats(), []);
  return (
    <Page>
      <PageHead title="Server" sub={`${s.portalHost || "This portal"} · every organisation it holds stays isolated`} />
      {/* What a person can change here comes before the long report on how the server is doing. */}
      <PortalSettings account={s.account} />
      <Health account={s.account} />
      <Async res={stats} rows={2}>
        {(d) => {
          const tiles = Object.entries(d).filter(([, v]) => typeof v === "number" || typeof v === "string");
          return tiles.length ? (
            <div class="adm-server-stats">
              {tiles.map(([k, v]) => <Card key={k} style={{ padding: "var(--sp-4)" }}><Stat n={typeof v === "number" ? fmtValue(k, v) : String(v)} label={pretty(k)} /></Card>)}
            </div>
          ) : <EmptyState icon="server" title="No numbers yet" sub="Counts of people, workspaces and apps show here once this server reports them." />;
        }}
      </Async>
      <OrganisationDirectory account={s.account} />
      <Fold id="server-advanced" title="Advanced" sub="Diagnostic report, blocked versions and the private catalog" autoOpen={s.nav.params.open === "advanced"}>
        <div class="portal-fold-stack">
          <DiagnosticExport account={s.account} />
          <VersionBlock />
          <PrivateCatalogStatus account={s.account} email={s.me.user.email} />
        </div>
      </Fold>
    </Page>
  );
}
