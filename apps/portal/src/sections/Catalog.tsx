import { mustPassFirst, readListingVibe, yesSays } from "@mini/types/vibe";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, FilePicker, LinkButton, ListRow, Pill, Section, Segmented, Select, Sheet, Table, TextArea, Tile, ago } from "@mini/kit";
import * as api from "../portal";
import { mini, publishPackage, toPortalError, type PortalError, type PublishResult, uploadPackage } from "../host";
import { Async, confirmDialog, EmptyState, Failed, Note, Page, PageHead, QuietSelect, SaidWith, SaysFound, SearchBox, StatusPill, toast, useResource } from "../kitx";
import { mayTry } from "../perms";
import { FitTable, useNarrow } from "../fitTable";
import { useSession } from "../session";
import { Fold } from "../fold";
import { bare, fmtDate, midName, plural } from "../util";
import { requesterName } from "../approvalsQueue";
import { scopeLabel, usePackageNames } from "./common";
import { StagedRollouts } from "./StagedRollouts";
import "./admin.css";
import { CapabilitiesCard, ScanCard, VibeCard } from "./ListingFacts";
import { templatePreview, templateSummary, templateVersionLabel, type SavedRequiredTemplate } from "../templatepreview";
import { templateCreationJournal } from "../templateCreationJournal";
import { importSummary, originLine, type BundleStatus } from "../catalogbundle";
import type { Listing, Template, TemplateItem } from "../types";
import { TableRows } from "../moves";

type Tab = "listings" | "review" | "templates" | "rollouts";
/** The statuses over "All apps", in the words the status pills use. */
export const LISTING_STATUSES = [
  { value: "", label: "All" }, { value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Sent back" },
  { value: "blocked", label: "Blocked" }, { value: "withdrawn", label: "Withdrawn" },
] as const;
type StatusFilter = (typeof LISTING_STATUSES)[number]["value"];
/** A status as the sentence over the list says it. */
const statusWords = (v: StatusFilter): string => ({ "": "With any status", pending: "Waiting for review", approved: "Approved", rejected: "Sent back", blocked: "Blocked", withdrawn: "Withdrawn" })[v];

export function Catalog() {
  const s = useSession();
  const org = bare(s.org.id);
  const [tab, setTab] = useState<Tab>((["listings", "review", "templates", "rollouts"].includes(s.nav.params.tab ?? "") ? s.nav.params.tab : s.role === "approver" ? "review" : "listings") as Tab);
  const [publishing, setPublishing] = useState(false);
  const [open, setOpen] = useState<Listing | null>(null);
  const pending = useResource(() => api.pendingListings(org), [org]);
  // Counts what was decided or published from this page, so "All apps" reads the listings again too.
  const [changes, setChanges] = useState(0);
  const refresh = async () => { setChanges((n) => n + 1); await pending.reload(); await s.refreshBadges(); };
  const waiting = pending.data?.length ?? 0;
  const views: { value: Tab; label: string }[] = [
    ...(s.isAdmin ? [{ value: "listings" as Tab, label: "All apps" }] : []),
    { value: "review", label: waiting > 0 ? `Waiting for review (${waiting})` : "Waiting for review" },
    ...(s.isAdmin ? [{ value: "templates" as Tab, label: "Templates" }] : []),
    ...(s.isAdmin || s.role === "approver" ? [{ value: "rollouts" as Tab, label: "Staged rollouts" }] : []),
  ];
  const active: Tab = views.some((v) => v.value === tab) ? tab : "review";
  // The less used views are also one click away in "More actions"; the "Show" picker still lists every view.
  const more = [
    ...views.filter((v) => v.value === "templates" || v.value === "rollouts").map((v) => ({ label: v.label, icon: v.value === "templates" ? "layers" : "send", onClick: () => setTab(v.value) })),
    ...(s.isOperator ? [{ label: "Import signed bundle", icon: "upload", onClick: () => s.go("server", { open: "advanced" }) }] : []),
  ];
  // Apps' page tabs sit above this section (nav.ts), so its own views are one picker, on the same line as what narrows them.
  const show = views.length > 1 ? <div class="adm-show"><Select ariaLabel="Show" value={active} onChange={setTab} options={views} /></div> : undefined;

  return (
    <Page>
      <PageHead title="Catalog" sub="What members can find, get, or must have." more={more}
        right={mayTry(s.role, "publish") ? <Button kind="primary" icon="upload" onClick={() => setPublishing(true)}>Publish…</Button> : undefined} />
      {active === "listings" ? <Listings show={show} changes={changes} onOpen={setOpen} /> : show && <div class="portal-toolbar">{show}</div>}
      {active === "review" && (
        <Async res={pending} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="check" title="Nothing to review" sub="Requests for project, workspace and organisation listings you can decide arrive here." />}>
          {(rows) => <ListingTable rows={rows} onOpen={setOpen} />}
        </Async>
      )}
      {active === "templates" && <Templates />}
      {active === "rollouts" && <StagedRollouts key={JSON.stringify([s.account, org, mini.context?.workspace])} org={org} account={s.account} />}
      {open && <ReviewSheet listing={open} onClose={() => setOpen(null)} onDecided={async () => { setOpen(null); await refresh(); }} />}
      {publishing && <PublishDialog onClose={() => setPublishing(false)} onDone={refresh} />}
    </Page>
  );
}

function ListingTable({ rows, onOpen, bundle }: { rows: Listing[]; onOpen: (l: Listing) => void; bundle?: BundleStatus }) {
  const s = useSession();
  const nameOf = usePackageNames(rows.filter((r) => !r.name).map((r) => r.packageId));
  // Under 720 px eight columns scroll sideways and hide who must have the app: the version and the place go under its name,
  // and the rest is one press away in its sheet.
  const [box, narrow, width] = useNarrow(720);
  const medium = !narrow && width > 0 && width < 940, phone = width > 0 && width < 420;
  const app = (l: Listing) => <span class="pt-who">
    <Tile icon="box" size={26} svg={l.icon ?? undefined} />
    <span class="pt-who-words">
      <b class="pt-who-name" title={l.name ?? nameOf(l.packageId)}>{l.name ?? nameOf(l.packageId)}</b>
      {(narrow || medium) && <span class="muted pt-who-sub"><span class="num">{l.version}</span> · {scopeLabel(s, l.scopeKind, l.scopeId)}</span>}
    </span>
  </span>;
  const status = { key: "status", title: "Status", width: narrow ? 104 : 120, render: (l: Listing) => phone ? <span class="pt-pills"><StatusPill status={l.status} /><StatusPill status={l.availability} /></span> : <StatusPill status={l.status} /> };
  const members = { key: "av", title: "Members", width: narrow ? 104 : 110, render: (l: Listing) => <StatusPill status={l.availability} /> };
  return (
    <div ref={box} class="pt-lead-col" style={{ minWidth: 0 }}><Table label="Catalog listings" rows={rows} onRowClick={onOpen} columns={narrow ? [{ key: "app", title: "App", render: app }, status, ...(phone ? [] : [members])] : [
      { key: "app", title: "App", render: app },
      ...(medium ? [] : [{ key: "v", title: "Version", width: 80, render: (l: Listing) => <span class="num">{l.version}</span> }]),
      ...(bundle && Object.keys(bundle.origins).length > 0 ? [{ key: "origin", title: "Origin", render: (l: Listing) => <span class="muted">{originLine(bundle, l.packageId, l.version) ?? "Published here"}</span> }] : []),
      ...(medium ? [] : [{ key: "scope", title: "For", render: (l: Listing) => scopeLabel(s, l.scopeKind, l.scopeId) }]),
      status,
      members,
      { key: "by", title: "Requested by", width: 150, render: (l) => <span class="pt-cell-cap" title={requesterName(l, s.nameOf)}>{requesterName(l, s.nameOf)}</span> },
      { key: "at", title: "Asked", width: 90, render: (l) => <span class="muted">{ago(l.requestedAt)}</span> },
    ]} /></div>
  );
}

function Listings({ show, changes, onOpen }: { /** The picker of views, first on the line. */ show?: ComponentChildren; changes: number; onOpen: (l: Listing) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  // A figure on Overview opens the apps it counted.
  const [status, setStatus] = useState<StatusFilter>(() => LISTING_STATUSES.find((x) => x.value === s.nav.params.status)?.value ?? "");
  const [q, setQ] = useState("");
  const bundle = useResource(() => api.catalogBundle(), [org]);
  const last = s.isOperator ? importSummary(bundle.data?.lastImport ?? null) : null;
  const imported = Object.keys(bundle.data?.origins ?? {}).length;
  // One read answers every choice, so switching between them waits for nothing.
  const read = useResource(async () => ({ org, rows: await api.orgListings(org) }), [org, changes]);
  const res = { ...read, data: read.data?.org === org ? read.data.rows : undefined, set: (rows: Listing[]) => read.set({ org, rows }) };
  const nameOf = s.nameOf;
  const found = useMemo(() => matchListings(res.data ?? [], q, nameOf), [res.data, q, nameOf]);
  const [place, setPlace] = useState("");
  const placeOf = (l: Listing) => `${l.scopeKind} ${l.scopeKind === "org" ? "" : bare(l.scopeId)}`;
  const places = [{ value: "", label: "Anyone" }, ...[...new Map((res.data ?? []).map((l) => [placeOf(l), scopeLabel(s, l.scopeKind, l.scopeId)]))].map(([value, label]) => ({ value, label: label === "Organisation" ? `Everyone in ${s.org.name}` : label.replace(/^(Workspace|Project) · /, "") })).sort((a, b) => a.label.localeCompare(b.label))];
  const here = place ? found.filter((l) => placeOf(l) === place) : found;
  const narrowed = status !== "" || place !== "";
  const count = (value: StatusFilter) => value ? here.filter((l) => l.status === value).length : here.length;
  const statuses = LISTING_STATUSES.map((c) => ({ ...c, n: count(c.value) })).filter((c) => !c.value || c.n > 0 || c.value === status);
  // The other choice never takes this one off the page.
  const pickStatus = status !== "" || new Set((res.data ?? []).map((l) => l.status)).size > 1;
  const rows = status ? here.filter((l) => l.status === status) : here;
  const all = res.data?.length ?? 0;
  return (
    <>
      {last && <Note icon={last.ok ? "check" : "warn"}>Private catalog bundle: {last.text}</Note>}
      {!last && imported > 0 && <Note>{plural(imported, "app version")} in this catalog came from a signed bundle.</Note>}
      {/* The view, the search and the sentence share a line, and wrap in that order when the pane is narrow. */}
      <search class="portal-toolbar">
        {show}
        <SearchBox value={q} onInput={setQ} placeholder="Find an app or requester" page />
      {/* One status, or one place, is no choice: every row already says it. */}
      {(pickStatus || places.length > 2 || narrowed) && <fieldset class="portal-sentence" aria-label="Which apps">
        {pickStatus && <QuietSelect<StatusFilter> label="Status" value={status} set={status !== ""} words={(_, v) => `${statusWords(v)}${places.length > 2 || place ? "," : ""}`}
          options={statuses.map((c) => ({ value: c.value, label: `${c.label} (${c.n})` }))} onChange={setStatus} />}
        {(places.length > 2 || place !== "") && <QuietSelect label="For" value={place} set={place !== ""} words={(name, v) => (v ? `for ${name || "a place that is gone"}` : "for anyone")} options={places} onChange={setPlace} />}
        {narrowed && <LinkButton tone="muted" onClick={() => { setStatus(""); setPlace(""); }}>Clear</LinkButton>}
      </fieldset>}
      </search>
      {/* The table changes under a search, a status or a place, and an empty one takes its line of words along. */}
      <SaysFound text={res.data && (q.trim() || narrowed) ? (rows.length ? `${plural(rows.length, "listing")} found` : "No listings match") : ""} />
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="box" title="No listings yet" sub="Publish an app, or approve what members request, and it shows up here." />}>
        {() => rows.length === 0
          ? <EmptyState icon="search" title="No listings match" sub={q.trim() ? "Try an app name, a version or who asked for it." : "No app fits both choices above."}
              action={<Button onClick={() => { setQ(""); setStatus(""); setPlace(""); }}>Show all apps</Button>} />
          : <>
            {q.trim() !== "" && <p class="muted" style={{ margin: "0 0 var(--sp-2)", fontSize: "var(--fs-sm)" }}><span class="num">{rows.length}</span> of {plural(all, "listing")}</p>}
            <ListingTable rows={rows} onOpen={onOpen} bundle={bundle.data} />
          </>}
      </Async>
    </>
  );
}

/** Listings whose app name, package id, version or requester holds `query` (case ignored). */
export function matchListings(rows: readonly Listing[], query: string, nameOf: (userId: string) => string = () => ""): Listing[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((l) => [l.name, l.packageId, l.version, requesterName(l, nameOf)].some((v) => (v ?? "").toLowerCase().includes(q)));
}

// ---------------------------------------------------------------- review sheet (PA6 right side)


function useCatalogMutation(account: string, refresh: () => unknown) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController>();
  const retired = useRef(false);
  const retire = () => {
    if (retired.current) return false;
    retired.current = true;
    inFlight.current?.abort();
    return true;
  };
  useLayoutEffect(() => { retired.current = false; return () => { retire(); }; }, []);
  const mutate = async (done: string | undefined, apply: () => Promise<unknown>, review?: Parameters<typeof confirmDialog>[0],
    after?: () => void, onError?: (error: PortalError) => void) => {
    if (retired.current || inFlight.current || api.getAccount() !== account) return;
    const scope = new AbortController();
    inFlight.current = scope;
    setBusy(true);
    const current = () => !scope.signal.aborted && api.getAccount() === account;
    try {
      if (review && !(await confirmDialog({ ...review, signal: scope.signal }))) return;
      if (!current()) return;
      await apply();
      if (!current()) return;
      after?.();
      if (done !== undefined) {
        toast(done);
        try { await refresh(); } catch { /* A failed refresh is shown by its own resource. */ }
      }
    } catch (e) {
      if (current()) {
        const error = toPortalError(e);
        onError?.(error);
        toast(error.message, "error");
      }
    } finally {
      inFlight.current = undefined;
      if (!scope.signal.aborted) setBusy(false);
    }
  };
  return { busy, mutate, retire, editingLocked: () => !!inFlight.current, isCurrent: () => !retired.current && api.getAccount() === account };
}

type ReviewSheetProps = { listing: Listing; onClose: () => void; onDecided: () => unknown };

export function ReviewSheet(props: ReviewSheetProps) {
  const s = useSession();
  const account = api.getAccount();
  const l = props.listing;
  return <ScopedReviewSheet key={JSON.stringify([account, s.account, bare(s.me?.user.id), bare(s.org.id), s.role, s.isAdmin, s.isOperator,
    l.id, l.orgId, l.scopeKind, l.scopeId, l.packageId, l.version, l.sha256, l.status, l.versionBlockedAt])} {...props} account={account} />;
}

function ScopedReviewSheet({ listing, onClose, onDecided, account }: ReviewSheetProps & { account: string }) {
  const s = useSession();
  const [availability, setAvailability] = useState<"available" | "required">(listing.availability);
  const currentAvailability = useRef(availability);
  const [note, setNote] = useState("");
  const currentNote = useRef(note);
  const composingNote = useRef(false);
  const [unfinishedNote, setUnfinishedNote] = useState(false);
  const composeNote = (next: boolean) => { composingNote.current = next; setUnfinishedNote(next); };
  const changeNote = (text: string) => { currentNote.current = text; setNote(text); };
  const chooseAvailability = (value: string) => {
    if (value === "available" || value === "required") { currentAvailability.current = value; setAvailability(value); }
  };
  const { busy, mutate, retire, isCurrent } = useCatalogMutation(account, onDecided);
  const [requiredTemplates, setRequiredTemplates] = useState<{ kind: "idle" | "checking" | "unknown" } | {
    kind: "checked"; rows: SavedRequiredTemplate[];
  }>({ kind: "idle" });
  const readingTemplates = useRef(false);
  const org = bare(s.org.id);
  const canCheckTemplates = s.isAdmin && !!account && account === s.account && !!org &&
    listing.scopeKind === "org" && listing.orgId === org && listing.scopeId === org &&
    listing.status === "approved" && !listing.versionBlockedAt;
  const checkTemplates = async () => {
    if (!canCheckTemplates || readingTemplates.current || !isCurrent()) return;
    readingTemplates.current = true;
    setRequiredTemplates({ kind: "checking" });
    try {
      const rows = await api.requiredTemplatesForListing(account, org, listing.packageId, listing.version);
      if (isCurrent()) setRequiredTemplates({ kind: "checked", rows });
    } catch {
      if (isCurrent()) setRequiredTemplates({ kind: "unknown" });
    } finally {
      readingTemplates.current = false;
    }
  };
  const templateScope = (t: SavedRequiredTemplate) => {
    const label = scopeLabel(s, t.scopeKind, t.scopeId);
    const w = t.scopeKind === "workspace" ? s.org.workspaces.find(w => bare(w.id) === t.scopeId) : undefined;
    return w?.slug && s.org.workspaces.some(other => other.id !== w.id && other.name === w.name) ? `${label} (${w.slug})` : label;
  };
  const pending = listing.status === "pending", checked = readListingVibe(listing.vibe), vibe = yesSays(checked), held = mustPassFirst(checked);
  const name = listing.name ?? listing.packageId;
  const canRequire = listing.scopeKind === "org" || listing.scopeKind === "workspace";
  const scopeName = scopeLabel(s, listing.scopeKind, listing.scopeId);

  const decide = (decision: "approve" | "reject" | "block") => {
    if (composingNote.current) return;
    const label = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "blocked";
    const reviewed = {
      decision, note: currentNote.current.trim() || undefined, availability: decision === "approve" && canRequire ? currentAvailability.current : undefined,
      ...(decision === "approve" && vibe ? { vibe } : {}),
    };
    return mutate(`${name} ${label}`, () => api.decideListing(listing.id, reviewed), decision === "block" ? {
      title: `Block this listing for ${name} ${listing.version}?`,
      body: `This blocks only the listing for ${scopeName}. Other listings of this version are unchanged.`,
      confirmLabel: "Block",
    } : undefined);
  };
  const unblock = () => {
    if (!s.isOperator || !listing.versionBlockedAt) return;
    return mutate(`${name} ${listing.version} unblocked`, () => api.unblockVersion(listing.packageId, listing.version), {
      title: `Unblock ${name} ${listing.version}?`,
      body: "Members can install and update to this version again wherever it is still approved.",
      confirmLabel: "Unblock version",
    });
  };

  return (
    <Sheet title={pending ? "Review request" : "Listing"} sub={`Catalog › ${name}`} width={460} onClose={() => { if (retire()) onClose(); }}
      footer={pending ? <><Button kind="danger" disabled={busy || unfinishedNote} onClick={() => decide("block")}>Block</Button><Button disabled={busy || unfinishedNote} onClick={() => decide("reject")}>Reject</Button><Button kind="primary" disabled={busy || unfinishedNote || held} onClick={() => decide("approve")}>{vibe === "skipped" && !held ? "Approve without a check" : "Approve"} for {scopeName.replace(/^.* · /, "")}</Button></>
        : listing.status === "approved" ? <Button kind="danger" disabled={busy} onClick={() => decide("block")}>Block</Button> : undefined}>
      {listing.versionBlockedAt ? <Note icon="lock" tone="err" action={s.isOperator && <Button size="sm" disabled={busy} onClick={() => void unblock()}>Unblock version</Button>}>Version {listing.version} is blocked on this whole portal since {fmtDate(listing.versionBlockedAt)}. Nobody can install or update to it.{s.isOperator ? "" : " Only the portal operator can unblock it."}</Note> : null}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
        <Tile icon="box" size={36} svg={listing.icon ?? undefined} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-title)" }}>{name} <span class="mono muted" style={{ fontSize: "var(--fs-sm)" }}>{listing.version}</span></div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{scopeName} · requested by {midName(requesterName(listing, s.nameOf))} · {ago(listing.requestedAt)}</div>
        </div>
        <StatusPill status={listing.status} />
      </div>
      {listing.description && <div style={{ fontSize: "var(--fs-body)" }}>{listing.description}</div>}

      <VibeCard listing={listing} />
      {/* The package facts fold away; a scan warning opens them, because it bears on the decision. */}
      <Fold id="catalog-listing-details" title="Details" sub="Security scan, what it can use, onboarding templates"
        autoOpen={(listing.scan?.findings ?? []).some((f) => f.level !== "info")}>
      <ScanCard listing={listing} />
      <CapabilitiesCard listing={listing} />
      {canCheckTemplates && <Section title="Onboarding templates">
        <Button size="sm" kind="ghost" onClick={checkTemplates} disabled={requiredTemplates.kind === "checking"}>
          {requiredTemplates.kind === "checked" || requiredTemplates.kind === "unknown" ? "Check again" : "Check required templates"}
        </Button>
        <div aria-live="polite">
          {requiredTemplates.kind === "checking" && <div class="muted">Checking saved requirements…</div>}
          {requiredTemplates.kind === "unknown" && <div class="muted">Could not check saved requirements.</div>}
          {requiredTemplates.kind === "checked" && <>
            {requiredTemplates.rows.length > 0 ? <ul class="portal-list" aria-label="Saved requirements">
              {requiredTemplates.rows.map(t => <li key={t.id}><ListRow icon="box" title={t.name} sub={templateScope(t)} /></li>)}
            </ul> : <div class="muted">No saved templates require this exact version.</div>}
            <div class="muted">This does not check templates without a fixed version or what members can install.</div>
          </>}
        </div>
      </Section>}
      </Fold>

      {pending && canRequire && <Select label="Make it" disabled={busy} value={availability} options={[{ value: "available", label: "Suggested (members choose)" }, { value: "required", label: "Required (installed for everyone it covers)" }]} onChange={chooseAvailability} />}
      {!pending && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Members get it as: {listing.availability === "required" ? "required (installed for everyone it covers)" : "suggested (members choose)"}.</div>}
      {pending && <div onCompositionStart={() => composeNote(true)} onCompositionEnd={e => {
        if (e.target instanceof HTMLTextAreaElement) changeNote(e.target.value);
        composeNote(false);
      }}>
        <TextArea label="Note to the requester (optional)" disabled={busy} rows={2} value={note} onInput={changeNote} placeholder="Why you decided this" />
      </div>}
      {!pending && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{listing.status === "approved" ? "Approved" : listing.status === "rejected" ? "Sent back" : listing.status === "blocked" ? "Blocked" : "Withdrawn"}{listing.decidedBy ? ` by ${listing.decidedByName ?? s.nameOf(listing.decidedBy)}` : ""}{listing.decidedAt ? ` · ${fmtDate(listing.decidedAt)}` : ""}{listing.note ? ` — “${listing.note}”` : ""}</div>}
    </Sheet>
  );
}

// ---------------------------------------------------------------- publish from a file path

function PublishDialog({ onClose, onDone }: { onClose: () => void; onDone: () => unknown }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [mode, setMode] = useState<"file" | "path">("file");
  const [file, setFile] = useState<File | null>(null);
  const [path, setPath] = useState("");
  const latestPath = useRef(path);
  const editPath = (value: string) => {
    if (phase.current !== "open") return;
    latestPath.current = value;
    setPath(value);
  };
  type Audience = { kind: "user" | "project" | "workspace" | "org"; target: string; availability: "available" | "required" };
  const [audience, setAudience] = useState<Audience>({ kind: "user", target: "", availability: "available" });
  const latestAudience = useRef(audience);
  const { kind, target, availability } = audience;
  const changeAudience = (patch: Partial<Audience>) => {
    if (phase.current !== "open") return;
    latestAudience.current = { ...latestAudience.current, ...patch };
    setAudience(latestAudience.current);
  };
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const phase = useRef<"open" | "publishing" | "unconfirmed" | "closed">("open");
  const locked = busy || unconfirmed;
  useLayoutEffect(() => () => { phase.current = "closed"; }, []);
  const dismiss = () => {
    if (phase.current !== "open" && phase.current !== "unconfirmed") return;
    phase.current = "closed";
    onClose();
  };
  const [err, setErr] = useState("");
  /** The field the error is about; none when the portal refused. */
  const [errAt, setErrAt] = useState<"file" | "path" | "target" | null>(null);
  const markUnconfirmed = () => {
    phase.current = "unconfirmed";
    setUnconfirmed(true);
    setBusy(false);
  };
  const wsList = useResource(() => api.workspaces(org), [org]);
  const projects = s.org.workspaces.flatMap((w) => w.projects.map((p) => ({
    id: bare(p.id), name: `${w.name} › ${p.name}`, path: `${w.slug || bare(w.id)}/${p.slug || bare(p.id)}`,
  })));
  const targets = kind === "workspace" ? (wsList.data ?? []).map((w) => ({
    id: bare(w.id), name: w.name, path: w.slug || bare(w.id),
  })) : kind === "project" ? projects : [];
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const { name } of targets) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  const canRequire = kind === "org" || kind === "workspace";

  const submit = async () => {
    if (phase.current !== "open" || latestAudience.current !== audience) return;
    setErr("");
    setErrAt(null);
    if ((kind === "workspace" || kind === "project") && !targets.some(item => item.id === target)) { setErr(`Choose a ${kind}.`); setErrAt("target"); return; }
    const scopeId = kind === "org" ? org : kind === "user" ? undefined : target;
    const avail = canRequire ? availability : undefined;
    phase.current = "publishing";
    setBusy(true);
    const publishing = () => phase.current === "publishing";
    try {
      let r: PublishResult;
      if (mode === "file") {
        if (!file) { setErr("Choose a .minipkg file."); setErrAt("file"); return; }
        if (!/\.minipkg$/i.test(file.name)) { setErr("The file must end in .minipkg. Build one with “mini app pack”."); setErrAt("file"); return; }
        r = await uploadPackage(s.account, file, { scopeKind: kind, scopeId, availability: avail });
      } else {
        const p = latestPath.current.trim();
        if (!/^(\/|[a-zA-Z]:[\\/])/.test(p)) { setErr("Enter the full path of the file, starting with / (or a drive letter on Windows)."); setErrAt("path"); return; }
        if (!/\.minipkg$/i.test(p)) { setErr("The file must end in .minipkg."); setErrAt("path"); return; }
        r = await publishPackage({ path: p, account: s.account, scope: { kind, id: scopeId }, availability: avail });
      }
      if (!publishing()) return;
      const st = r?.listing?.status ?? r?.status;
      if (st !== "approved" && st !== "pending") { markUnconfirmed(); return; }
      toast(st === "pending" ? "Sent for review. An approver will decide." : kind === "user" ? "Published for you only" : "Published and approved");
      phase.current = "closed";
      onClose();
      await onDone();
    } catch (e) {
      if (publishing()) {
        const failure = toPortalError(e);
        if (failure.status === 408 || failure.status >= 500 ||
            (failure.status === 0 && ["network_error", "timeout", "upstream_error"].includes(failure.code))) markUnconfirmed();
        else setErr(failure.message);
      }
    } finally {
      if (publishing()) { phase.current = "open"; setBusy(false); }
    }
  };

  return (
    <Dialog title="Publish an app" sub="Upload a packaged app to the portal." width={540} onClose={dismiss} footer={<>
      <Button disabled={busy} onClick={dismiss}>{unconfirmed ? "Close" : "Cancel"}</Button>
      {unconfirmed && kind !== "user" && <Button onClick={() => { if (phase.current === "unconfirmed") { dismiss(); s.go("requests"); } }}>Open Requests</Button>}
      <Button kind="primary" disabled={locked} onClick={submit}>{busy ? "Publishing…" : "Publish"}</Button>
    </>}>
      <Segmented kind="choice" label="How to pick the file" value={mode} onChange={next => { if (phase.current === "open") setMode(next); }} items={[{ value: "file", label: "Choose a file" }, { value: "path", label: "Use a file path" }]} />
      {mode === "file" ? (
        <div>
          <FilePicker label="Package file" disabled={locked} accept=".minipkg,application/zip" fileNames={file ? [file.name] : []} onFiles={fs => { if (phase.current === "open") setFile(fs[0] ?? null); }} invalid={errAt === "file"} describedBy="publish-e" />
          <div class="hint">A .minipkg built with “mini app pack”.</div>
        </div>
      ) : (
        <Field label="File path on this computer" mono value={path} disabled={locked} placeholder="/path/to/app.minipkg" onInput={editPath} onEnter={submit} hint="Mini reads the file on this computer and uploads it to the portal." invalid={errAt === "path"} describedBy="publish-e" />
      )}
      <div style={{ display: "grid", gridTemplateColumns: kind === "workspace" || kind === "project" ? "1fr 1fr" : "1fr", gap: "var(--sp-35)" }}>
        <Select label="Who gets it" value={kind} disabled={locked} onChange={(kind) => changeAudience({ kind, target: "", availability: "available" })} options={[{ value: "user", label: "Only me (private)" }, { value: "project", label: "A project" }, { value: "workspace", label: "A workspace" }, { value: "org", label: `Everyone in ${s.org.name}` }]} />
        {(kind === "workspace" || kind === "project") && <SaidWith ids={errAt === "target" ? "publish-e" : ""}><Select label={kind === "workspace" ? "Workspace" : "Project"} invalid={errAt === "target"} value={target} disabled={locked} onChange={(target) => changeAudience({ target })} options={[{ value: "", label: targets.length ? "Choose…" : "None available" }, ...targets.map((t) => ({ value: t.id, label: duplicates.has(t.name) ? `${t.name} · ${t.path}` : t.name }))]} /></SaidWith>}
      </div>
      {canRequire && <Select label="Make it" value={availability} disabled={locked} onChange={(availability) => changeAudience({ availability })} options={[{ value: "available", label: "Suggested (members choose)" }, { value: "required", label: "Required (installed for everyone)" }]} />}
      <Note>{kind === "user" ? "Private listings are available to you straight away." : "Project, workspace and organisation listings wait for an approver unless you may approve them there yourself."}</Note>
      {unconfirmed && <div role="status">Portal did not confirm this publication. {kind === "user" ? "Look for this version in Mini Library before uploading again." : "Open Requests to check before uploading again."} Nothing was resent.</div>}
      {err && <div id="publish-e" role="alert" style={{ fontSize: "var(--pt-fs-sm)", color: "var(--danger-ink)" }}>{err}</div>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- templates

function Templates() {
  const s = useSession();
  const org = bare(s.org.id);
  const tpls = useResource(() => api.templates(org), [org]);
  const wsRes = useResource(() => api.workspaces(org), [org]);
  const cat = useResource(() => api.catalog({ org }), [org]);
  const [target, setTarget] = useState("org");
  const selectedTarget = useRef(target);
  const account = api.getAccount(), actor = bare(s.me?.user.id);
  const exactWorkspace = target !== "org" && !wsRes.loading && !wsRes.error &&
    wsRes.data?.filter(w => bare(w.id) === target).length === 1;
  const targets = [{ value: "org", label: `${s.org.name} (everyone)` }, ...(wsRes.data ?? []).map((w) => ({ value: bare(w.id), label: w.name }))];
  const [opened, setOpened] = useState<{ target: string; id: string }>();
  const preferred = opened?.target === target ? opened.id : undefined;
  const existing = tpls.data?.find(t =>
    (target === "org" ? t.scopeKind === "org" : t.scopeKind === "workspace" && bare(t.scopeId) === target) && (!preferred || t.id === preferred));
  const targetName = targets.find((t) => t.value === target)?.label ?? "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <div style={{ display: "flex", gap: "var(--sp-3)", alignItems: "flex-end", flexWrap: "wrap" }}>
        <Select label="Template for" width={260} value={target} options={targets} onChange={next => { selectedTarget.current = next; setOpened(undefined); setTarget(next); }} />
        <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", flex: 1, minWidth: 220 }}>Choose the required and suggested apps for people joining an organisation or workspace. A template does not confirm which apps a teammate can receive or has installed.</div>
      </div>
      <Async res={tpls} rows={3}>
        {() => <Async res={cat} rows={1}>{(items) => <TemplateEditor target={target} targetName={targetName} existing={existing} catalog={items.map((c) => ({ id: c.packageId, name: c.name }))} onSaved={tpls.reload} onCreated={id => setOpened({ target, id })} />}</Async>}
      </Async>
      {exactWorkspace && s.isAdmin && account && account === s.account && actor &&
        <PublishedOnboardingSettings key={JSON.stringify([account, actor, org, target])}
          account={account} org={org} workspace={target} current={() => selectedTarget.current === target && api.getAccount() === account} />}
    </div>
  );
}

const onboardingSourceWords = { org: "Organisation template", workspace: "Workspace override", listing: "Required listing only" } as const;

function PublishedOnboardingSettings({ account, org, workspace, current }: {
  account: string; org: string; workspace: string; current: () => boolean;
}) {
  const [state, setState] = useState<"idle" | "reading" | "unknown" | api.PublishedOnboardingSource[]>("idle");
  const mounted = useRef(false);
  const reading = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const check = async () => {
    if (!mounted.current || !current() || reading.current) return;
    reading.current = true;
    setState("reading");
    try {
      const rows = await api.publishedOnboardingSources(account, org, workspace);
      if (mounted.current && current()) setState(rows);
    } catch {
      if (mounted.current && current()) setState("unknown");
    } finally { reading.current = false; }
  };
  return <section aria-label="Published onboarding settings">
    <h3>Published onboarding settings</h3>
    <p class="muted">Shows where the published settings come from, separately from your draft. It does not show why an app is required or whether teammates can receive or install it.</p>
    <Button size="sm" disabled={state === "reading"} onClick={() => void check()}>Check published onboarding settings</Button>
    {state === "unknown" && <Failed error="Published onboarding settings could not be confirmed." />}
    {/* What came of the check is read out too, as in a listing's own sheet: only "Checking…" was. */}
    <div role="status">{state === "reading" && <p>Checking published onboarding settings…</p>}
    {Array.isArray(state) && (state.length ? <ul>{state.map(row =>
      <li key={row.packageId}><strong>{row.name ?? "App name unavailable"}</strong> · {onboardingSourceWords[row.source]}</li>,
    )}</ul> : <p>No published onboarding apps were returned for this workspace.</p>)}</div>
  </section>;
}

type TemplateEditorProps = { target: string; targetName: string; existing?: Template; catalog: { id: string; name: string }[]; onSaved: () => Promise<void>; onCreated?: (id: string) => void };

function templateHostWorkspace(): string {
  try { return mini.context?.workspace ?? ""; }
  catch { return ""; }
}

export function TemplateEditor(props: TemplateEditorProps) {
  const s = useSession();
  const account = api.getAccount(), org = bare(s.org.id);
  const actor = bare(s.me?.user.id), hostWorkspace = templateHostWorkspace();
  return <ScopedTemplateEditor key={JSON.stringify([account, actor, org, hostWorkspace, props.target])}
    {...props} account={account} org={org} actor={actor} hostWorkspace={hostWorkspace} />;
}

function WorkspaceListingEvidence({ account, org, workspace, pins, nameOf, current }: {
  account: string; org: string; workspace: string; pins: TemplateItem[]; nameOf: (id: string) => string; current: () => boolean;
}) {
  const [state, setState] = useState<"idle" | "reading" | "unknown" | Awaited<ReturnType<typeof api.workspaceListingVersions>>>("idle");
  const reading = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const check = async () => {
    if (!mounted.current || !current() || reading.current) return;
    reading.current = true;
    setState("reading");
    try {
      const versions = await api.workspaceListingVersions(account, org, workspace, pins.map(item => item.packageId));
      if (mounted.current && current()) setState(versions);
    } catch {
      if (mounted.current && current()) setState("unknown");
    } finally { reading.current = false; }
  };
  return <section aria-label="Workspace listing evidence">
    <p>Compare saved requirements with approved, unblocked listings directly in this workspace. Inherited offers and member eligibility aren’t checked. This is not an install check.</p>
    <Button size="sm" disabled={state === "reading"} onClick={() => void check()}>{state === "idle" ? "Check workspace listing versions" : "Check again"}</Button>
    {state === "unknown" && <Failed error="Workspace listing evidence is unknown. Check again." />}
    <div role="status">{state === "reading" && <p>Checking workspace listing evidence…</p>}
    {Array.isArray(state) && <ul>{pins.map(pin => {
      const versions = state.filter(row => row.packageId === pin.packageId).map(row => row.version);
      const match = pin.version
        ? `Pinned version ${pin.version} ${versions.includes(pin.version) ? "found" : "not found"} in these direct listings`
        : "No version pinned";
      return <li key={pin.packageId}>
        <strong>{nameOf(pin.packageId)}</strong>{versions.length ? ` · ${versions.join(", ")}` : " · No direct listings found"}
        <div>{match}</div>
      </li>;
    })}</ul>}</div>
  </section>;
}

type CreationCheck =
  | { kind: "loading" | "empty" | "unavailable" }
  | { kind: "pending"; operation: string; result?: api.TemplateCreationReceipt };

function ScopedTemplateEditor({ target, targetName, existing: incoming, catalog, onSaved, onCreated, account, actor, org, hostWorkspace }: TemplateEditorProps & {
  account: string; actor: string; org: string; hostWorkspace: string;
}) {
  const canCheckListingEvidence = useSession().isAdmin;
  const [existing, setReviewed] = useState(incoming);
  const [cleanItems, setCleanItems] = useState<TemplateItem[]>(incoming?.items ?? []);
  const [items, paintItems] = useState<TemplateItem[]>(incoming?.items ?? []);
  const activeItems = useRef(items);
  const draftVersion = useRef(0);
  const reviewedDraft = draftVersion.current;
  const setItems = (next: TemplateItem[]) => { activeItems.current = next; draftVersion.current++; paintItems(next); };
  const [add, paintAdd] = useState("");
  const chosenApp = useRef(add);
  const chooseApp = (id: string) => { chosenApp.current = id; paintAdd(id); };
  const currentCatalog = useRef(catalog);
  currentCatalog.current = catalog;
  const { busy, mutate, editingLocked } = useCatalogMutation(account, onSaved);
  const journal = () => templateCreationJournal(mini.kv, { account, actor, org, hostWorkspace, target });
  const supportsSavedCheck = !!(account && actor && hostWorkspace);
  const [creation, setCreation] = useState<CreationCheck>({ kind: supportsSavedCheck ? "loading" : "unavailable" });
  const live = useRef(true);
  const sameContext = () => live.current && api.getAccount() === account && templateHostWorkspace() === hostWorkspace;
  const creationRead = useRef<"idle" | "reading" | "retry" | "complete">("idle");
  const readCreation = async () => {
    if (!supportsSavedCheck || !sameContext() || (creationRead.current !== "idle" && creationRead.current !== "retry")) return;
    creationRead.current = "reading";
    setCreation({ kind: "loading" });
    try {
      const operation = await journal().read();
      if (!sameContext()) return;
      creationRead.current = "complete";
      setCreation(operation ? { kind: "pending", operation } : { kind: "empty" });
    } catch {
      if (!sameContext()) return;
      creationRead.current = "retry";
      setCreation({ kind: "unavailable" });
    }
  };
  useLayoutEffect(() => {
    live.current = true;
    void readCreation();
    return () => { live.current = false; };
  }, []);
  const selectedCreation = creation.kind === "pending" && creation.result && "templateId" in creation.result
    ? creation.result.templateId : undefined;
  const creationBlocks = creation.kind === "loading" || (supportsSavedCheck && creation.kind === "unavailable") || (creation.kind === "pending" && (!selectedCreation || incoming?.id !== selectedCreation));
  const editLocked = () => editingLocked() || creationBlocks;

  const [conflict, setConflict] = useState(false);
  const [triedRefresh, setTriedRefresh] = useState(false);
  const onWriteError = (error: PortalError) => {
    if (error.code !== "conflict") return;
    setConflict(true);
    setTriedRefresh(false);
  };
  const stamp = existing?.updatedAt;
  const revision = typeof stamp === "number" && Number.isSafeInteger(stamp) && stamp > 0 ? stamp : undefined;
  const nameOf = (id: string) => catalog.find((c) => c.id === id)?.name ?? id;
  const itemSignature = (list: TemplateItem[]) => JSON.stringify(list.map(({ packageId, version, required }) => [packageId, version, required]));
  const dirty = itemSignature(items) !== itemSignature(cleanItems);
  const identity = (t?: Template) => JSON.stringify([t?.id, t?.orgId, t?.scopeKind, t?.scopeId]);
  const changed = identity(incoming) !== identity(existing) || incoming?.updatedAt !== existing?.updatedAt;
  const canReviewLatest = !!incoming && ((!existing && !!selectedCreation && incoming.id === selectedCreation) ||
    (!!existing && identity(incoming) === identity(existing))) &&
    typeof incoming.updatedAt === "number" && Number.isSafeInteger(incoming.updatedAt) &&
    incoming.updatedAt > (conflict ? revision ?? 0 : 0);
  const needsReview = changed || conflict;
  const savedRequired = existing?.items.filter(item => item.required) ?? [];
  const latestChanged = useRef(needsReview);
  latestChanged.current = needsReview;
  useLayoutEffect(() => {
    if (!changed || conflict || dirty || busy || creationBlocks) return;
    setReviewed(incoming);
    setCleanItems(incoming?.items ?? []);
    setItems(incoming?.items ?? []);
    chooseApp("");
  }, [incoming, changed, conflict, dirty, busy, creationBlocks]);
  const exact = (apply: () => Promise<unknown>) => () => {
    if (latestChanged.current) throw new Error("This template changed. Review the current Portal template first.");
    return apply();
  };
  const itemIds = new Set(items.map((i) => i.packageId));
  const addable = catalog.filter((c) => !itemIds.has(c.id));
  const body = { scopeKind: target === "org" ? "org" : "workspace", scopeId: target === "org" ? org : target, name: existing?.name ?? `${targetName.replace(/ \(everyone\)$/, "")} defaults`, items: items.map((i) => ({ packageId: i.packageId, version: i.version, required: i.required })) };

  const creationScope = (operation: string): api.TemplateCreationScope => ({
    account, actor, org, operation, scopeKind: target === "org" ? "org" : "workspace", scopeId: target === "org" ? org : target,
  });
  const showReceipt = (operation: string, result: api.TemplateCreationReceipt, posted = false) => {
    if (!sameContext()) return;
    setCreation({ kind: "pending", operation, result });
    if ("templateId" in result) {
      if (posted && result.state === "recorded") setCleanItems(items);
      onCreated?.(result.templateId);
      void onSaved().catch(() => { /* The template list shows reload errors. */ });
    }
  };
  const checkCreation = (operation: string) => mutate(undefined, async () => {
    if (!sameContext()) return;
    showReceipt(operation, await api.readTemplateCreation(creationScope(operation)));
  });
  const closeCreation = (operation: string) => mutate(undefined, async () => {
    if (!sameContext()) return;
    // If the reply is lost the next action is Check, not another close or create.
    setCreation({ kind: "pending", operation });
    showReceipt(operation, await api.closeTemplateCreation(creationScope(operation)));
  }, {
    title: "Close this unconfirmed save?",
    body: "Portal will prevent a late save from creating this template. If it was already created, it will stay. Your draft here will not be cleared.",
    confirmLabel: "Close unconfirmed save",
  });
  const create = () => mutate(undefined, exact(async () => {
    if (creation.kind !== "empty" || !sameContext()) return;
    const operation = await journal().reserve();
    if (!sameContext()) return;
    if (!operation) {
      const pending = await journal().read();
      if (pending && sameContext()) setCreation({ kind: "pending", operation: pending });
      return;
    }
    setCreation({ kind: "pending", operation });
    if (latestChanged.current) throw new Error("This template changed. No new template was submitted.");
    const result = await api.createReviewedTemplate(creationScope(operation), { name: body.name, items: body.items });
    showReceipt(operation, result, true);
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      {creation.kind === "pending" && <div role="status">
        <p>{creation.result?.state === "recorded" ? "Portal confirmed the template you created." :
          creation.result?.state === "changed" ? "Portal found the template you created, but it has since changed." :
          creation.result?.state === "removed" ? "Portal confirmed the template you created was removed." :
          creation.result?.state === "closed" ? "Portal closed the unconfirmed save. A late reply cannot create this template." :
          creation.result?.state === "not_recorded" ? "Portal has not recorded this creation. Check again or close this save to start over safely." :
          "This creation has not been confirmed. Check Portal before starting a new template."}</p>
        <Button disabled={busy} onClick={() => checkCreation(creation.operation)}>Check template creation</Button>
        {creation.result?.state === "not_recorded" &&
          <Button disabled={busy} onClick={() => closeCreation(creation.operation)}>Close unconfirmed save</Button>}
        {(creation.result?.state === "removed" || creation.result?.state === "closed") && <Button disabled={busy} onClick={() => mutate(undefined, async () => {
          if (!sameContext()) return;
          const removed = await journal().forget(creation.operation);
          if (removed && sameContext()) setCreation({ kind: "empty" });
        })}>Continue editing</Button>}
      </div>}
      {creation.kind === "loading" && <p role="status">Checking saved template creation…</p>}
      {creation.kind === "unavailable" && (supportsSavedCheck || !existing) &&
        <Note action={supportsSavedCheck && <Button size="sm" onClick={() => void readCreation()}>Retry saved template check</Button>}>This Mini cannot safely check a new template creation on this device.</Note>}
      {conflict && <div role="status">
        <p>{triedRefresh && !changed ? "Portal has not returned a newer version. Your draft is still here." :
          "Portal refused the old version. Refresh the current template before trying again."}</p>
        <Button disabled={busy} onClick={() => mutate(undefined, onSaved, undefined, () => setTriedRefresh(true))}>Refresh current template</Button>
      </div>}
      {changed && <Section title="Current Portal template" sub="Your unsaved draft is below. No change has been sent.">
        {incoming ? <ul aria-label="Current Portal template">
          {incoming.items.map(item => <li key={item.packageId}>{item.packageId} · {templateVersionLabel(item.version)} · {item.required ? "Required" : "Suggested"}</li>)}
          {incoming.items.length === 0 && <li>No default apps.</li>}
        </ul> : <Note>The reviewed template is no longer listed for this target.</Note>}
        {canReviewLatest
          ? <Button disabled={busy} onClick={() => {
            if (editLocked() || !incoming) return;
            setReviewed(incoming);
            setCleanItems(incoming.items);
            setConflict(false);
            setTriedRefresh(false);
          }}>Keep my draft against this version</Button>
          : <Note>This is not the same reviewed template. Reopen this target to edit the current template.</Note>}
      </Section>}
      {items.length === 0 ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{existing ? "This template has no apps." : "No template yet. Add apps below and save to create one."}</div> : (
        <TableRows keys={items.map((i) => i.packageId)}><FitTable at={560} label="Apps in this template" rows={items} columns={[
          { key: "app", title: "App", render: (i) => <span style={{ display: "inline-flex", gap: "var(--sp-2)", alignItems: "center" }}>
            <Tile icon="box" size={24} />
            <span>
              <b style={{ fontWeight: "var(--fw-semibold)" }}>{nameOf(i.packageId)}</b>
              <small class="muted" style={{ display: "block" }}>{templateVersionLabel(i.version)}</small>
            </span>
          </span> },
          { key: "req", title: "Template setting", width: 210, narrow: "bare", render: (i) => <Segmented kind="choice" label={`${nameOf(i.packageId)} availability`} value={i.required ? "required" : "suggested"} onChange={(v) => { if (!editLocked()) setItems(activeItems.current.map((x) => (x.packageId === i.packageId ? { ...x, required: v === "required" } : x))); }} items={[{ value: "required", label: "Required" }, { value: "suggested", label: "Suggested" }]} /> },
          { key: "rm", narrow: "keep", title: <span class="sr-only">Remove</span>, width: 90, align: "right", render: (i) => <Button size="sm" kind="ghost" label={`Remove ${nameOf(i.packageId)}`} disabled={busy} onClick={() => { if (!editLocked()) setItems(activeItems.current.filter((x) => x.packageId !== i.packageId)); }}>Remove</Button> },
        ]} /></TableRows>
      )}
      {target !== "org" && existing?.scopeKind === "workspace" && bare(existing.scopeId) === target &&
        bare(existing.orgId) === org && !needsReview && !!account && savedRequired.length > 0 && canCheckListingEvidence &&
        <WorkspaceListingEvidence key={JSON.stringify([existing.id, existing.updatedAt, itemSignature(savedRequired)])}
          account={account} org={org} workspace={target} pins={savedRequired}
          nameOf={nameOf} current={sameContext} />}
      {items.length > 0 && (
        <Section title="App settings for new members" sub="This preview does not check whether a teammate can receive or install these apps.">
          <ul class="portal-list" aria-label="App settings for new members">
            {templatePreview(items, nameOf).map((r) => (
              <li key={r.packageId}><ListRow icon="box" title={r.name} sub={r.line} trail={<Pill kind={r.required ? "progress" : "neutral"}>{r.pill}</Pill>} /></li>
            ))}
          </ul>
        </Section>
      )}
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-end", flexWrap: "wrap" }}>
        <Select label="Add an app" width={260} value={add} disabled={busy || creationBlocks || !addable.length} options={[{ value: "", label: addable.length ? "Choose an app" : catalog.length ? "All approved apps are in" : "No approved apps yet" }, ...addable.map((c) => ({ value: c.id, label: c.name }))]} onChange={(value) => { if (!editLocked()) chooseApp(value); }} />
        <Button disabled={busy || creationBlocks || !add} onClick={() => {
          const id = chosenApp.current;
          if (editLocked() || !id || !currentCatalog.current.some(app => app.id === id) || activeItems.current.some(item => item.packageId === id)) return;
          setItems([...activeItems.current, { packageId: id, required: false }]); chooseApp("");
        }}>Add</Button>
        <span style={{ flex: 1 }} />
        {existing && <Button kind="danger" disabled={busy || creationBlocks || needsReview || revision === undefined} onClick={() => {
          if (creationBlocks || needsReview || revision === undefined) return;
          return mutate("Template deleted", exact(() => api.deleteReviewedTemplate(account, existing.id, revision)), {
            title: "Delete this template?", body: `${targetName} will have no default apps. Apps people already installed stay.`, confirmLabel: "Delete template",
          }, () => setCleanItems(items), onWriteError);
        }}>Delete</Button>}
        <Button kind="primary" disabled={busy || creationBlocks || needsReview || !dirty || (existing ? revision === undefined : creation.kind !== "empty")} onClick={() => {
          if (creationBlocks || needsReview || draftVersion.current !== reviewedDraft) return;
          if (!existing) return create();
          if (revision === undefined) return;
          return mutate(`Template saved for ${targetName.replace(/ \(everyone\)$/, "")}. ${templateSummary(items, nameOf)}`,
            exact(() => api.putReviewedTemplate(account, existing.id, revision, body)),
            undefined, () => setCleanItems(items), onWriteError);
        }}>Save template</Button>
      </div>
      {existing && revision === undefined && <Note>Your organisation’s server is too old to say if someone else changed this template, so it cannot be saved or deleted here.</Note>}
    </div>
  );
}
