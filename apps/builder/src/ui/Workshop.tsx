// The private Workshop (Prompt 46): author a team app from an organisation starter or built-in template, run it on sample
// data, submit a frozen draft; maintainers review and decide; everyone on the project can see the catalog. The gate lives
// in core/workshop.ts and core/workshopStore.ts; this screen only asks and shows the answer in plain words.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Checkbox, Chip, ErrorNote, Field, Icon, Select } from "@mini/kit";
import { review } from "../core/capabilities";
import { patchCapability, toggleCapability } from "../core/edit";
import { fixturePreviewConfig, freezeDraft, type FixtureRun, type FrozenDraft, type IntroReview, type ReviewView } from "../core/workshop";
import {
  builtinWorkshopStarters,
  explain,
  type CatalogItem,
  type InstallResult,
  type SubmissionRow,
  type WorkshopStarter,
  type WorkshopStore,
} from "../core/workshopStore";
import { draftFromWorkshopTemplate, templateById } from "../core/workshopTemplates";
import { runFixtureInFrame } from "./usePreview";
import { FirstLookEditor } from "./FirstLook";
import type { Draft, IntroDraft } from "../core/types";

const ROLE_WORDS = { maintainer: "Maintainer", member: "Member", viewer: "Viewer" } as const;
const short = (sha: string) => sha.slice(0, 12);

const NO_REVIEWER_TEST = "No reviewer test is available for this draft.";

function Steps({ run, label }: { run: FixtureRun; label: string }) {
  return (
    <ul class="ws-steps" aria-label={label}>
      {run.steps.length === 0 && <li class="muted">No steps were run.</li>}
      {run.steps.map((s, i) => (
        <li key={i} class={s.ok ? "ok" : "bad"}>
          <Icon name={s.ok ? "check" : "x"} size={13} />
          <span class="mono">{s.action}</span> <span>{s.ok ? "passed" : `failed: ${s.error ?? "no reason given"}`}</span>
        </li>
      ))}
    </ul>
  );
}

/** A review status or a change kind as a chip: done and unchanged read green, rejected and removed red, waiting and new amber. */
function changeTone(word: string): "ok" | "danger" | "warn" | "neutral" {
  if (word === "approved" || word === "unchanged") return "ok";
  if (word === "rejected" || word === "removed") return "danger";
  if (word === "pending" || word === "new" || word === "changed") return "warn";
  return "neutral";
}

function Status({ row }: { row: SubmissionRow }) {
  return <Chip tone={changeTone(row.status)}>{row.status}</Chip>;
}

function useFixtureSession(store: WorkshopStore) {
  const active = useRef<AbortController | null>(null);
  const cancel = useCallback(() => { active.current?.abort(); active.current = null; }, []);
  useLayoutEffect(() => cancel, [cancel, store]);
  return {
    cancel,
    start() {
      cancel();
      const controller = new AbortController();
      active.current = controller;
      return controller.signal;
    },
  };
}

/** `firstLook`: Builder's Labs switch First look is on, so an author can add the note members see the first time they open the app. */
export function Workshop({ store, onInstall, firstLook = false }: { store: WorkshopStore; onInstall?: (m: InstallResult["message"]) => void; firstLook?: boolean }) {
  const me = store.me();
  const canAuthor = me.role !== "viewer";
  const [mine, setMine] = useState<SubmissionRow[]>([]);
  const [pending, setPending] = useState<SubmissionRow[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [starters, setStarters] = useState<WorkshopStarter[]>(() => builtinWorkshopStarters());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reviewing, setReviewing] = useState<SubmissionRow | null>(null);
  const [tried, setTried] = useState<{ id: string; run: FixtureRun } | null>(null);
  const fixtureSession = useFixtureSession(store);

  const refresh = useCallback(async () => {
    try {
      const [m, p, c, s] = await Promise.all([
        store.mine(),
        store.pending(),
        store.catalog(),
        store.starters ? store.starters().catch(() => builtinWorkshopStarters()) : Promise.resolve(builtinWorkshopStarters()),
      ]);
      setMine(m); setPending(p); setCatalog(c);
      setStarters(s.length ? s : builtinWorkshopStarters());
    } catch (e) { setError(explain(e)); }
    setLoaded(true);
  }, [store]);
  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (fn: () => Promise<void>, signal?: AbortSignal) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await fn();
      if (!signal?.aborted) await refresh();
    } catch (e) {
      if (!signal?.aborted) setError(explain(e));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  };
  const tryOut = (row: SubmissionRow) => {
    const signal = fixtureSession.start();
    setTried(null);
    const fixture = templateById(row.appId)?.fixture ?? { name: "no fixture", steps: [] };
    return run(async () => {
      const config = await store.tryOutConfig(row.id, fixture);
      const result = await runFixtureInFrame(config, fixture, signal);
      if (!signal.aborted) setTried({ id: row.id, run: result });
    }, signal);
  };

  const teammates = pending.filter((r) => r.author !== me.id);
  const knownOrgAppIds = useMemo(() => new Set(starters.filter((s) => s.kind === "org-starter").map((s) => s.appId)), [starters]);

  return (
    <section class="ws stack" aria-label="Workshop" data-role={me.role}>
      <header class="ws-head">
        <h2 class="cap-t">Private workshop</h2>
        <span class="muted">{me.name} · {ROLE_WORDS[me.role]}{store.kind === "local" ? " · kept in this profile" : " · shared through the project"}</span>
      </header>
      {me.role === "viewer" && (
        <Banner class="note" role="note">
          You can look at the team's catalog and see where each submission stands. Submitting, reviewing and installing need the Member or Maintainer role on this project: ask a project manager if you need it.
        </Banner>
      )}
      <ErrorNote error={error} />
      {notice && <Banner tone="ok">{notice}</Banner>}

      {canAuthor && (
        <Author
          store={store}
          starters={starters}
          busy={busy}
          firstLook={firstLook}
          onSubmit={(frozen) => run(async () => { const r = await store.submit(frozen); setNotice(`${r.name} ${r.version} is waiting for review.`); })}
        />
      )}

      <section class="ws-block" aria-label="My submissions">
        <h3 class="cap-t">My submissions</h3>
        {loaded && mine.length === 0 && <p class="muted">Nothing submitted yet.</p>}
        <ul class="ws-list">
          {mine.map((r) => (
            <li key={r.id} data-submission={r.id}>
              <span><strong>{r.name}</strong> <span class="mono">{r.version}</span></span> <Status row={r} />
              {store.kind === "local" && canAuthor && r.author === me.id && /^[a-f0-9]{64}$/i.test(r.sha256) && (
                <details style={{ maxWidth: "100%" }}>
                  <summary>Package fingerprint <span class="mono">{short(r.sha256)}</span></summary>
                  <code style={{ overflowWrap: "anywhere" }}>{r.sha256}</code>
                </details>
              )}
              {r.status === "rejected" && <Banner class="note" tone="warn" role="note">Rejected: {r.reason || "no reason was given"}</Banner>}
              {r.status === "pending" && canAuthor && (
                <button type="button" class="btn sm" disabled={busy} aria-label={`Withdraw ${r.name} ${r.version}`} onClick={() => run(() => store.withdraw(r.id))}>Withdraw</button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {canAuthor && me.role !== "maintainer" && (
        <section class="ws-block" aria-label="Teammates' drafts">
          <h3 class="cap-t">Teammates' drafts</h3>
          {teammates.length === 0 && <p class="muted">No one else is waiting for review.</p>}
          <ul class="ws-list">
            {teammates.map((r) => (
              <li key={r.id}>
                <span><strong>{r.name}</strong> <span class="mono">{r.version}</span> by {r.authorName}</span>
                {store.kind === "portal" && !templateById(r.appId)?.fixture && !knownOrgAppIds.has(r.appId)
                  ? <span class="muted">{NO_REVIEWER_TEST}</span>
                  : <button type="button" class="btn sm" disabled={busy} aria-label={`Try out ${r.name} ${r.version}`} onClick={() => tryOut(r)}>Try it out</button>}
                {tried?.id === r.id && <Steps run={tried.run} label={`Try-out of ${r.name}`} />}
              </li>
            ))}
          </ul>
          <p class="muted">Available tests run in the sandbox on made-up data. Nothing is installed.</p>
        </section>
      )}

      {me.role === "maintainer" && (
        <section class="ws-block" aria-label="Review queue">
          <h3 class="cap-t">Review queue</h3>
          {loaded && pending.length === 0 && <p class="muted">Nothing is waiting for review.</p>}
          <ul class="ws-list">
            {pending.map((r) => (
              <li key={r.id}>
                <span><strong>{r.name}</strong> <span class="mono">{r.version}</span> by {r.authorName}</span>
                <button type="button" class="btn sm" aria-label={`Review ${r.name} ${r.version}`} aria-pressed={reviewing?.id === r.id} onClick={() => { setReviewing(r); setError(null); }}>Review</button>
              </li>
            ))}
          </ul>
          {reviewing && pending.some((p) => p.id === reviewing.id) && (
            <ReviewPanel
              key={reviewing.id}
              store={store}
              row={reviewing}
              own={reviewing.author === me.id}
              onError={setError}
              onDecided={async (msg) => { setReviewing(null); setNotice(msg); await refresh(); }}
            />
          )}
        </section>
      )}

      <section class="ws-block" aria-label="Team catalog">
        <h3 class="cap-t">Team catalog</h3>
        {loaded && catalog.length === 0 && <p class="muted">No approved apps yet.</p>}
        <ul class="ws-list">
          {catalog.map((c) => (
            <li key={c.appId}>
              <span><strong>{c.name}</strong> <span class="mono">{c.version}</span> · approved by {c.approvedBy}</span>
              <span class="muted">Permissions: {c.capabilities.map((x) => review(x).title).join(", ") || "none"}</span>
              {canAuthor && (
                <button type="button" class="btn sm primary" disabled={busy} aria-label={`Install ${c.name} ${c.version}`} onClick={() => run(async () => {
                  const r = await store.install(c.appId);
                  (onInstall ?? ((m) => parent.postMessage(m, "*")))(r.message);
                  setNotice(`Sent ${c.name} ${r.version} to Mini to install.`);
                })}>Install</button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

// ---------------------------------------------------------------- author

function starterOptionLabel(s: WorkshopStarter, hasShared: boolean): string {
  if (!hasShared) return s.title;
  if (s.source === "org") return `${s.title} · organisation`;
  if (s.source === "local") return `${s.title} · your starter`;
  return `${s.title} · built-in`;
}

function Author({ store, starters, busy, onSubmit, firstLook = false }: { store: WorkshopStore; starters: readonly WorkshopStarter[]; busy: boolean; onSubmit: (f: FrozenDraft) => void; firstLook?: boolean }) {
  const me = store.me();
  const [starterId, setStarterId] = useState(() => starters[0]?.id ?? "");
  const [pickedByHand, setPickedByHand] = useState(false);
  const [version, setVersion] = useState("1.0.0");
  const [site, setSite] = useState(false);
  const [host, setHost] = useState("tickets.example.internal");
  const [intro, setIntro] = useState<IntroDraft | undefined>(undefined);
  const [run, setRun] = useState<FixtureRun | null>(null);
  const [frozen, setFrozen] = useState<FrozenDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const fixtureSession = useFixtureSession(store);

  // When the org starter feed arrives, pick its first entry unless the person already chose one.
  useEffect(() => {
    if (!starters.length) return;
    if (!pickedByHand || !starters.some((s) => s.id === starterId)) {
      setStarterId(starters[0].id);
    }
  }, [starters, pickedByHand, starterId]);

  const selected = starters.find((s) => s.id === starterId) ?? starters[0]!;
  const hasShared = starters.some((s) => s.source !== "builtin");

  const templateDraft = useMemo(() => {
    if (selected.kind !== "template") return null;
    const t = templateById(selected.appId);
    if (!t) return null;
    let d = draftFromWorkshopTemplate(t, version.trim() || "1.0.0");
    if (site) d = patchCapability(toggleCapability(d, "net.fetch", true), "net.fetch", { hosts: [host.trim()], reason: `Read this week's tickets from ${host.trim()}` });
    // First look goes in only while the lab is on, so turning it off never submits a note the author can no longer see.
    return firstLook && intro ? { ...d, intro } : d;
  }, [selected, version, site, host, firstLook, intro]);

  const reset = () => { fixtureSession.cancel(); setWorking(false); setRun(null); setFrozen(null); setError(null); };

  const go = async () => {
    reset(); setWorking(true);
    const signal = fixtureSession.start();
    try {
      const ver = version.trim() || "1.0.0";
      let d: Draft;
      let fixture: { name: string; kv?: Record<string, unknown>; steps: { action: string; input?: unknown }[] } = { name: "Smoke run", steps: [] };
      if (selected.kind === "template") {
        d = templateDraft ?? await selected.draft(ver);
        fixture = selected.fixture;
      } else {
        const built = await selected.draft(ver);
        if (signal.aborted) return;
        d = firstLook && intro ? { ...built, intro } : built;
      }
      const r = await runFixtureInFrame(fixturePreviewConfig(d, fixture), fixture, signal);
      if (signal.aborted) return;
      setRun(r);
      const candidate = await freezeDraft(d, me.id, r);
      if (!signal.aborted) setFrozen(candidate);
    } catch (e) {
      if (!signal.aborted) setError(explain(e));
    } finally {
      if (!signal.aborted) setWorking(false);
    }
  };

  return (
    <section class="ws-block" aria-label={hasShared ? "Build from a starter" : "Build from a template"}>
      <h3 class="cap-t">{hasShared ? "Build from a starter" : "Build from a template"}</h3>
      <div class="row-gap">
        <Select
          label={hasShared ? "Starter" : "Template"}
          width={280}
          value={selected.id}
          options={starters.map((s) => ({ value: s.id, label: starterOptionLabel(s, hasShared) }))}
          onChange={(v) => { setPickedByHand(true); setStarterId(v); reset(); }}
        />
        <Field label="Version" mono width={140} value={version} onInput={(v) => { setVersion(v); reset(); }} />
      </div>
      {selected.kind === "org-starter" && (
        <p class="muted small">
          {selected.description}
          {selected.source === "org" ? ` · shared by ${selected.by ?? "a teammate"} (v${selected.version})` : " · kept in your starters"}
        </p>
      )}
      {selected.kind === "template" && (
        <div class="row-gap">
          <Checkbox checked={site} label="Also read tickets from another site" onChange={(v) => { setSite(v); reset(); }} />
          {site && <input class="inp mono" aria-label="Site it may reach" value={host} onInput={(e) => { setHost((e.target as HTMLInputElement).value); reset(); }} />}
        </div>
      )}
      {firstLook && templateDraft && <FirstLookEditor draft={templateDraft} set={(next: Draft) => { setIntro(next.intro); reset(); }} />}
      <div class="row-gap">
        <button type="button" class="btn" disabled={working || busy} onClick={go}>Try it on sample data</button>
        <button type="button" class="btn primary" disabled={!frozen || busy || working} onClick={() => frozen && onSubmit(frozen)}>Submit for review</button>
      </div>
      <ErrorNote error={error} />
      {run && <Steps run={run} label="Fixture run" />}
      {frozen && (
        <p class="muted" data-frozen>
          Frozen: version <span class="mono">{frozen.version}</span> · sha256 <span class="mono">{short(frozen.sha256)}</span> · permissions {frozen.capabilities.map((c) => review(c).title).join(", ") || "none"}
        </p>
      )}
    </section>
  );
}

/** A permission by its plain name, with the exact id small after it (an id Mini does not know is shown once, as it is). */
function CapName({ id }: { id: string }) {
  const { title } = review({ id });
  return title === id ? <span class="mono">{id}</span> : <span class="bd-cap-title">{title} <span class="muted mono">{id}</span></span>;
}

// ---------------------------------------------------------------- maintainer review

function ReviewPanel({ store, row, own, onError, onDecided }: {
  store: WorkshopStore; row: SubmissionRow; own: boolean; onError: (m: string | null) => void; onDecided: (msg: string) => void | Promise<void>;
}) {
  const [view, setView] = useState<ReviewView | null>(null);
  const [acked, setAcked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    store.reviewView(row.id, (config, fixture) => runFixtureInFrame(config, fixture, signal))
      .then((v) => { if (!signal.aborted) setView(v); }, (e) => { if (!signal.aborted) onError(explain(e)); });
    return () => controller.abort();
  }, [store, row.id]);

  if (!view) return <p class="muted" role="status">Loading the review…</p>;
  const noReviewerTest = store.kind === "portal" && view.fixtureRun.fixture === "not available for this app" && view.fixtureRun.steps.length === 0;
  const must = view.mustAcknowledge;
  const allAcked = must.every((id) => acked.has(id));
  const decide = async (input: Parameters<WorkshopStore["decide"]>[1], msg: string) => {
    setBusy(true); onError(null);
    try { await store.decide(row.id, input); await onDecided(msg); } catch (e) { onError(explain(e)); } finally { setBusy(false); }
  };

  return (
    <section class="ws-review panel" aria-label={`Review of ${view.name} ${view.version}`}>
      <h4>{view.name} <span class="mono">{view.version}</span></h4>
      <p>{view.approvedVersion ? <>Replaces approved version <span class="mono">{view.approvedVersion}</span>.</> : "First version of this app in the catalog."} Author: {view.author}. sha256 <span class="mono">{short(view.sha256)}</span></p>
      <table class="ws-table" aria-label="Package contents">
        <thead><tr><th scope="col">File</th><th scope="col">Bytes</th></tr></thead>
        <tbody>
          {view.contents.map((f) => <tr key={f.path}><td class="mono">{f.path}</td><td>{f.bytes}</td></tr>)}
          <tr><th scope="row">Total</th><td>{view.totalBytes}</td></tr>
        </tbody>
      </table>
      <ul class="ws-caps" aria-label="Permissions">
        {view.capabilities.map((c) => (
          <li key={c.id} data-change={c.change}>
            {c.change === "unchanged"
              ? <CapName id={c.id} />
              : <Checkbox checked={acked.has(c.id)} label={<><span class="sr-only">Acknowledge </span><CapName id={c.id} /></>} onChange={(on) => {
                  const next = new Set(acked); on ? next.add(c.id) : next.delete(c.id); setAcked(next);
                }} />}
            <Chip tone={changeTone(c.change)}>{c.change}</Chip> <span class="muted">{c.reason}</span>
          </li>
        ))}
        {view.removed.map((id) => <li key={`r-${id}`} data-change="removed"><CapName id={id} /> <Chip tone="danger">removed</Chip></li>)}
      </ul>
      {view.intro && <IntroLines intro={view.intro} />}
      {noReviewerTest ? <p class="muted">{NO_REVIEWER_TEST}</p> : <>
        <p>Fixture: {view.fixtureRun.passed ? "passed" : "not passed"} · Readiness: {view.readiness.label} ({view.readiness.score})</p>
        <Steps run={view.fixtureRun} label="Fixture result" />
      </>}
      {own && <Banner class="note" tone="warn" role="note">This is your own submission. Another maintainer has to review it.</Banner>}
      {!own && must.length > 0 && !allAcked && <p class="muted">Tick every new or changed permission to say you have read it.</p>}
      <div class="stack">
        <label class="lbl" for="ws-reason">Reason for rejecting</label>
        <textarea id="ws-reason" class="inp" rows={2} value={reason} disabled={own} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} />
        <div class="row-gap">
          <button type="button" class="btn primary" disabled={own || busy || !allAcked} onClick={() => decide({ decision: "approve", acknowledged: [...acked] }, `${view.name} ${view.version} is in the catalog.`)}>Approve</button>
          <button type="button" class="btn" disabled={own || busy || !reason.trim()} onClick={() => decide({ decision: "reject", reason }, `${view.name} ${view.version} was rejected.`)}>Reject</button>
        </div>
      </div>
    </section>
  );
}

/** The First look note the build shows the first time someone opens it, marked against the approved version. It is plain text and grants nothing. */
function IntroLines({ intro }: { intro: IntroReview }) {
  const gone = intro.change === "removed";
  return (
    <section class="ws-intro" aria-label="First look note" data-change={intro.change}>
      <div class="row-gap">
        <strong>What people see the first time they open it</strong>
        <Chip tone={changeTone(intro.change)}>{intro.change}</Chip>
        {intro.badge && !gone && <span class="muted small">Badge: {intro.badge}</span>}
      </div>
      {gone
        ? <p class="muted small">The approved version showed a First look note; this one shows none.</p>
        : (
          <ol class="ws-intro-notes">
            {intro.notes.map((n, i) => (
              <li key={i}><b>{n.title}</b> <span>{n.body}</span>{n.view && <span class="muted small"> · only on the view {n.view}</span>}</li>
            ))}
          </ol>
        )}
    </section>
  );
}
