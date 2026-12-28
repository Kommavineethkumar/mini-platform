// Install flow (LIB-03): pick a scope, confirm the app, version and scope, call api.install, show the review (L2) when
// permissions need consent, then an Installing step while the host works and the installed screen.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CapabilityRequest, ContextsTree, InstalledApp, Scope } from "@mini/types";
import { Badge, Banner, Button, Checkbox, Dialog, ErrorNote, Icon, Pill, ProgressLine, Radio, Scrim, SETTLE_SM, settle, useDelayed } from "@mini/kit";
import { api, HostError, type ExistingApp, type InstallReview, type ShellApp } from "../../api/client";
import { capabilityInfo, capabilitySummary } from "../common/capabilities";
import { hereWords } from "../common/hereWords";
import { useAction } from "../common/hooks";
import { findActive, firstEnabled, installScopes, scopeLabel } from "../common/scopes";
import { AppIcon } from "../common/ui";
import { CapabilityMap } from "../common/CapabilityMap";
import { AUTO_GRANTED, diffSentences, keepCurrentText, reachSentence, updateDiff, withDropped, type TouchLine } from "../common/touchMap";
import { labTouch } from "../../state/labs";
import { labLibRollBack } from "../../state/labSignals";
import { appById } from "../../state/store";
import { openApp } from "../../state/launcher";
import { noteUpdated } from "../../state/updates";
import { REPLACE_LOSSES, acceptedIds, existingText, keptLines, reviewLines, sourceText, takenBy, type ReviewLine } from "./logic";
import { reviewCells, type ReviewCells } from "./reviewCells";
import { addedLines, confirmCopy, forWhom, forYou, needsConsent } from "./installSteps";
import { UNDO_GLYPH, UNDO_TONE } from "../../state/trustModel";
import { elsewhereHeading } from "./incomingWords";
import { TurnOnBackground } from "./TurnOnBackground";
import { SettleIn } from "./SettleIn";
import "../../frame/approvalCard.css";

/** The id a catalogue entry installs as, so its icon is drawn as it will be once it is here. A local or shared build keeps the icon it was given. */
const listedId = (t: InstallTarget): string | undefined => (t.source.kind === "catalog" && !t.local && !t.shared && typeof t.source.packageId === "string" ? t.source.packageId : undefined);

export interface InstallTarget {
  source: Record<string, unknown>;
  name: string;
  icon?: string;
  category?: string;
  appId?: string;
  /** Programs the listing says the app runs on this computer; checked when the flow opens. */
  needs?: string[];
  /** What the app says it needs and this computer cannot do, as one ready line ("" when nothing is missing). */
  missing?: string;
  /** Set when updating: the install keeps its scope and new permissions are marked. */
  updating?: ShellApp;
  updateOffer?: { version: string; expectedSource?: string; expectedSha256?: string };
  /** The catalogue's version of a fresh install: with it, a Confirm step names the app, version and scope first (LIB-03). */
  version?: string;
  /** What the listing asks for, when the catalogue says: the Confirm step says whether a permission review follows. */
  asks?: CapabilityRequest[];
  /** Somebody else's app whose review the host shows whatever it asks for: nothing is confirmed before it (installSteps.ts). */
  reviewed?: boolean;
  /** BLD-10: a build the Builder made on this computer. It installs for you alone, the review says so, and
   *  it ends on a note that says it is on this computer only. */
  local?: boolean;
  /** A local build of an app that is here, sent only to change its name or icon. It decides the words, never what is asked. */
  naming?: boolean;
  /** Someone here shared it (docs/design/builder-share.md): `by` is who. It is added for the person alone, with one press, and ends on Open. */
  shared?: { by: string };
  /** The line that says who in the team shared it, for someone who chooses who it is for. */
  team?: string;
  /** What the app says it is, in its own words. */
  about?: string;
}

/** An install that takes longer than this gets a window of its own that says so; a shorter one would only flash it. */
export const INSTALLING_AFTER_MS = 400;

/** BLD-10: the words of a local build's review and of the note after it. */
export const LOCAL_BUILD = {
  sub: "From Builder on this computer, for you only.",
  title: (name: string) => `Add ${name} to your Mini?`,
  /** In place of the warning for a stranger's file: it is no stranger's, and still nobody has checked it. */
  unchecked: "Mini has not checked this app. What it can do is below.",
  update: (name: string) => `Update ${name}?`,
  rename: (from: string, to: string) => (from === to ? `Change the icon of ${to}?` : `Rename ${from} to ${to}?`),
  kept: "From Builder, for you only. What it keeps stays, and so does what you allowed.",
  renamed: (from: string, to: string) => (from === to ? `${to} has its new icon` : `${from} is now ${to}`),
  note: "It is on this computer only.",
  next: "To give it to other people, press Share in Builder.",
  updated: "Updated on this computer only. If you shared it, press Share in Builder to send people this version.",
} as const;

interface InstallFlowProps {
  target: InstallTarget; tree: ContextsTree | undefined;
  onDone: (app: InstalledApp) => void; onCheckUpdates?: () => void; onClose: () => void; toast: (t: string) => void;
}

/**
 * Adding an app, from the first question to "ready". Its windows follow each other over one backdrop: each used to bring its own, so the
 * page flashed up between them (library.css `.lib-flow`).
 */
export function InstallFlow(props: InstallFlowProps) {
  return <><span class="lib-flow" hidden /><Scrim dark /><InstallSteps {...props} /></>;
}

function InstallSteps(props: InstallFlowProps) {
  const { target, tree } = props;
  const opts = installScopes(tree);
  // An app from a file, where the person is alone or may add it for nobody else: there is nothing to choose.
  const fromFile = target.source.kind === "file" || target.source.kind === "bytes";
  const solo = fromFile && !target.updating && (findActive(tree)?.local === true || opts.filter((o) => !o.disabled).length < 2);
  // An app from the catalogue, on a Mini with one workspace and that one the person's own: both answers mean the same, so it is not asked.
  const alone = !fromFile && !target.updating && !target.local && !target.shared && Boolean(target.version) && findActive(tree)?.local === true && (tree?.local.length ?? 0) < 2;
  const fixed: Scope | undefined = target.updating?.scope ?? (target.local || target.shared || solo || alone ? { kind: "user" } : undefined);
  // A shared app that is looked over goes straight to its review, which has the Install press. One that asks for nothing would
  // install at once, so it waits for a press here.
  const pressFirst = Boolean(target.shared) && !target.reviewed && needsConsent(target.asks) !== true;
  const [pick, setPick] = useState(firstEnabled(opts)?.value ?? "user");
  const [review, setReview] = useState<{ r: InstallReview; lines: ReviewLine[]; had?: ShellApp } | undefined>();
  /** Set when the host refused because the package's app id belongs to an app from someone else (SEC1). */
  const [taken, setTaken] = useState<ExistingApp | undefined>();
  /** "What it can touch" lab: a fresh install ends on a ready screen (LIB-03) with what it can reach, until Done or Open. */
  const [ready, setReady] = useState<{ app: InstalledApp; reach: string[] } | undefined>();
  /** LIB-03: the Confirm step, after the scope and before anything is asked of the host (a fresh catalogue install only).
   *  With no scope to ask it comes first, or not at all when a review follows: there is one question before the install, not three. */
  const [confirming, setConfirming] = useState(alone && needsConsent(target.asks) !== true);
  /** BLD-10: a local build that installed: the note says where it lives and that it is not signed. */
  const [local, setLocal] = useState<InstalledApp | undefined>();
  /** The press that started the host call installs (no review expected), so the Installing step shows while it runs. */
  const [installing, setInstalling] = useState(false);
  const act = useAction();
  /** The apps as they were before this one went in: an app that was here is offered only what is new in it (SettleIn.tsx). */
  const before = useRef(appById.peek()).current;
  // "Who is this for?" and Confirm share one dialog, which stays: the step inside it settles, forward and back.
  const step = useRef<HTMLDivElement>(null);
  const stepAt = useRef(confirming);
  useLayoutEffect(() => {
    if (stepAt.current === confirming) return;
    stepAt.current = confirming;
    const body = step.current?.parentElement;
    if (body) settle(body, SETTLE_SM);
  }, [confirming]);

  const finish = (app: InstalledApp, reach?: string[], had?: ShellApp) => {
    // A new name or icon for an app that is here is said in one line; there is nothing to open or to turn on.
    if (had && target.naming) { props.toast(LOCAL_BUILD.renamed(had.manifest.name, app?.manifest?.name || target.name)); props.onDone(app); return; }
    const said = () => props.toast(target.updating || had ? `${target.name} updated` : `${target.name} installed`);
    if (target.updating && target.appId) noteUpdated(target.appId, app?.version || review?.r.app.version || target.updateOffer?.version, target.updating.version);
    if (target.local && !target.updating) { setLocal(app); return; } // Its window says that it is in.
    // A service from outside Mini does nothing until it is turned on: the ready screen says so and offers it.
    const offers = review?.r.background?.needsEnable ?? (Boolean(app?.manifest?.background) && (app as { firstParty?: boolean }).firstParty !== true);
    // Its own screen says that it is in, so no notice says it again.
    if ((labTouch.value || offers || target.shared || fromFile) && !target.updating) { setReady({ app, reach: reach ?? autoReach(app) }); return; }
    said();
    props.onDone(app);
  };

  const start = (replace = false, final = false) => { setInstalling(final || Boolean(target.updating)); return act.run(async () => {
    const scope = fixed ?? opts.find((o) => o.value === pick)?.scope ?? { kind: "user" };
    // The apps as they are before this one goes in: a local build of one of them is an update, whatever the host calls it.
    const here = target.local ? appById.peek() : undefined;
    const mine = (id: string | undefined) => { const a = id ? here?.get(id) : undefined; return a?.scope.kind === "user" ? a : undefined; };
    let res: Awaited<ReturnType<typeof api.install>> | Awaited<ReturnType<typeof api.updateApp>>;
    try { res = target.updating && target.appId ? await api.updateApp(target.appId, { scope, ...target.updateOffer }) : await api.install(target.source, scope, replace); }
    catch (e) { const t = takenBy(e); if (t) { setTaken(t); return; } throw e; }
    setTaken(undefined);
    if (res.status === "installed" || res.status === "updated") return finish(res.app, undefined, mine(res.app?.id));
    const had = mine(res.review.app.id);
    const lines = reviewLines(res.review, target.updating?.manifest);
    const grants = had ? (await api.grants(had.id)).filter((g) => g.scope.kind === "user") : [];
    setConfirming(false);
    setReview({ r: res.review, lines: had ? keptLines(lines, had.manifest, grants) : lines, ...(had ? { had } : {}) });
  }).finally(() => setInstalling(false)); };

  const confirmation = useReviewConfirmation(review?.r.reviewId, Boolean(target.updating), (app, granted) => finish(app, granted, review?.had));
  const keep = () => {
    if (target.updating) props.toast(keepCurrentText(target.updating.version, review?.r.app.version ?? target.updateOffer?.version ?? "", Boolean(target.updateOffer)));
    props.onClose();
  };

  // Updates keep their scope, so go straight to the permission review.
  useEffect(() => { if (fixed && !pressFirst && !confirming) void start(); }, []);

  const working = Boolean((installing && act.busy && !review) || (review && confirmation.busy));
  const slow = useDelayed(working, INSTALLING_AFTER_MS);
  /** Once the host has started, nothing closes the window before it answers. */
  const close = () => { if (!working) props.onClose(); };

  if (local) return <LocalDoneDialog app={local} had={before.get(local?.id)?.manifest} name={target.name} onDone={() => props.onDone(local)} />;
  if (ready) return <ReadyDialog app={ready.app} alone={alone} had={before.get(ready.app?.id)?.manifest} settle={fromFile || Boolean(target.shared)} reach={ready.reach} about={target.about} plain={Boolean(target.shared)} name={target.name} tree={tree} onDone={() => props.onDone(ready.app)} />;

  const pickedScope: Scope = fixed ?? opts.find((o) => o.value === pick)?.scope ?? { kind: "user" };
  const where = scopeLabel(pickedScope, tree);
  // The Installing step (LIB-03): the host sends no progress for an install, so the bar runs without a value.
  // A quick one never gets there: the window that was pressed says "Installing…" on its button, and "ready" takes its place.
  if (slow) {
    return <InstallingDialog name={review?.r.app.name ?? target.name} version={review?.r.app.version ?? target.version} where={review ? scopeLabel({ kind: review.r.scope.kind as Scope["kind"], id: review.r.scope.id }, tree) : where} updating={Boolean(target.updating)} />;
  }

  if (taken && !review) {
    return (
      <Dialog title={`${target.name} would replace another app`} sub="Nothing was installed." width={520} onClose={close}
        footer={<>
          <Button onClick={close} disabled={act.busy}>Cancel</Button>
          <Button kind="danger" onClick={() => start(true)} disabled={act.busy}>{act.busy ? "Working…" : "Replace"}</Button>
        </>}>
        <TakenNote existing={taken} name={target.name} />
        <ErrorNote error={act.error} />
      </Dialog>
    );
  }

  if (review) {
    return <ReviewDialog target={target} alone={alone} review={review.r} lines={review.lines} tree={tree} busy={confirmation.busy} error={confirmation.error}
      updating={Boolean(target.updating)} had={review.had} onChange={(lines) => setReview({ ...review, lines })} onConfirm={confirmation.confirm}
      previous={target.updating?.manifest?.capabilities?.map((c) => c.id)} onKeep={target.updating ? keep : undefined}
      onCheckUpdates={confirmation.stale ? props.onCheckUpdates ?? props.onClose : undefined} onClose={close} />;
  }

  if (target.shared && pressFirst) {
    return (
      <Dialog title={`Install ${target.name}?`} sub={`Shared by ${target.shared.by}`} width={460} onClose={close}
        footer={<>
          <Button onClick={close} disabled={act.busy}>Not now</Button>
          <Button kind="primary" onClick={() => start(false, true)} disabled={act.busy}>{act.busy ? (installing ? "Installing…" : "Checking…") : "Install"}</Button>
        </>}>
        <div data-testid="install-shared" style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
          <AppIcon icon={target.icon} packId={listedId(target)} name={target.name} category={target.category} size={44} />
          <div style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{target.about || "It is added to your Mini, for you only."}</div>
        </div>
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{target.asks ? "It asks for nothing outside itself." : "If it asks for anything, you choose what to allow first."}</p>
        <MissingNote line={target.missing} />
        <ErrorNote error={act.error} />
      </Dialog>
    );
  }

  // A teammate's app that is looked over next has its Install press there, so no window before it says the same.
  const lookedOver = target.reviewed || (Boolean(target.team) && needsConsent(target.asks) === true);
  const confirmable = (!fixed || alone) && !target.updating && Boolean(target.version) && !lookedOver;
  if (confirming && confirmable && target.version) {
    const copy = confirmCopy({ where, asks: target.asks, alone });
    const final = copy.button !== "Continue";
    return (
      <Dialog title={`Install ${target.name}?`} sub={`Version ${target.version}`} width={480} onClose={close}
        footer={<>
          <Button onClick={() => (alone ? close() : setConfirming(false))} disabled={act.busy}>{alone ? "Cancel" : "Back"}</Button>
          <Button kind="primary" onClick={() => start(false, final)} disabled={act.busy}>{act.busy ? (installing ? "Installing…" : "Checking…") : copy.button}</Button>
        </>}>
        <div ref={step} data-testid="install-confirm" style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
          <AppIcon icon={target.icon} packId={listedId(target)} name={target.name} category={target.category} size={44} />
          <div style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-body)" }}>{copy.line}</div>
        </div>
        {target.asks && target.asks.length > 0 && <p style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{capabilitySummary(target.asks)}</p>}
        <MissingNote line={target.missing} />
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{copy.next}</p>
        <ErrorNote error={act.error} />
      </Dialog>
    );
  }

  return (
    <Dialog class={fixed && !act.error ? "lib-checking" : undefined} title={fixed && act.error ? `Couldn’t ${target.updating ? "update" : "install"} ${target.name}` : fixed || target.updating ? `${target.updating ? "Update" : "Install"} ${target.name}` : "Who is this for?"} sub={target.local && !target.updating ? LOCAL_BUILD.sub : target.shared ? `Shared by ${target.shared.by}` : solo || alone ? "For you only." : fixed ? `Stays installed for ${forYou(scopeLabel(fixed, tree))}.` : target.updating ? "Choose who gets it. You see its permissions next." : `Pick where ${target.name} lives. You see its permissions next.`} width={480} onClose={close}
      footer={<>
        <Button onClick={close} disabled={act.busy && !fixed}>Cancel</Button>
        {fixed ? act.error && <Button kind="primary" onClick={() => start()}>Try again</Button>
          : <Button kind="primary" onClick={() => (confirmable ? setConfirming(true) : void start())} disabled={act.busy}>{act.busy ? "Checking…" : "Continue"}</Button>}
      </>}>
      {fixed && !act.error && <div class="muted" role="status" style={{ fontSize: "var(--fs-body)" }}>{!target.updating ? "Checking what it asks for…" : "Checking what changed in this version…"}</div>}
      {!fixed && (
        <div ref={step} role="radiogroup" aria-label="Install for" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          {opts.map((o) => (
            <Radio name="scope" checked={pick === o.value} disabled={Boolean(o.disabled)} onChange={() => setPick(o.value)} label={<b style={{ fontWeight: "var(--fw-semibold)" }}>{o.label}</b>} sub={o.disabled ?? o.hint} />
          ))}
        </div>
      )}
      {!target.updating && <MissingNote line={target.missing} />}
      {!target.updating && <NeedsNote names={target.needs} />}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** What the app says it cannot work without and this computer does not offer (`requires`). It never blocks the install: the person may be setting Mini up for later. */
function MissingNote({ line }: { line?: string }) {
  return line ? <p role="note" data-testid="install-missing" style={{ margin: 0, fontSize: "var(--fs-sm)", color: "var(--warn-ink)" }}>{line}</p> : null;
}

/**
 * The programs the app runs on this computer (`needs` in its listing) and which of them the host found. Information only: it
 * never blocks an install, and when the host cannot say it just lists them.
 */
export function NeedsNote({ names }: { names: string[] | undefined }) {
  const [found, setFound] = useState<Record<string, boolean> | undefined>();
  const key = names?.join(",") ?? "";
  useEffect(() => {
    setFound(undefined);
    if (!key) return;
    let live = true;
    api.programsOnPath(key.split(",")).then((r) => { if (live) setFound(r.programs); }, () => undefined);
    return () => { live = false; };
  }, [key]);
  if (!names?.length) return null;
  const missing = found ? names.filter((n) => !found[n]) : [];
  return (
    <p role="status" data-testid="install-needs" style={{ margin: 0, fontSize: "var(--fs-sm)", color: missing.length ? "var(--warn-ink)" : undefined }} class={missing.length ? undefined : "muted"}>
      {`Runs ${names.join(", ")} on this computer. `}
      {!found ? null : missing.length ? `Not found: ${missing.join(", ")}. Install ${missing.length === 1 ? "it" : "them"} first, or this app will not work.` : "Found on this computer."}
    </p>
  );
}

/** Who the app you already have is from, and what replacing it costs. */
function TakenNote({ existing, name }: { existing: ExistingApp; name: string }) {
  return (
    <>
      <div style={{ fontSize: "var(--fs-body)" }}>
        You already have <b>{existingText(existing)}</b>. {name} uses the same app id but comes from someone else, so Mini did not install it over the top.
      </div>
      <Banner tone="danger" toneLabel="Warning" title={`Replacing removes ${existing.name} and cannot be undone.`}>
        <div>You lose:</div>
        <ul style={{ margin: 0 }}>{REPLACE_LOSSES.map((t) => <li key={t}>{t}</li>)}</ul>
        <div>{name} starts empty. You see its permissions before anything changes.</div>
      </Banner>
    </>
  );
}

/** Permission rows, each led by the permission's plain title with its exact id after it in small mono, then a plain sentence;
 *  New marks a change (L2). Each checkbox is named for its permission ("Terminal: Allow") so the name stays put while its
 *  checked state says on or off. */
export function PermissionLines({ lines, plain, onToggle }: { lines: ReviewLine[]; /** Without the exact ids. */ plain?: boolean; onToggle?: (id: string, on: boolean) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {lines.map((l) => {
        const info = capabilityInfo(l.id, { ...(l.constraints as object), reason: l.reason } as Partial<CapabilityRequest>);
        // An id this Mini does not know has no title but itself: it is shown once, as the id it is.
        const titled = info.title !== l.id;
        return (
          <div style={{ display: "flex", gap: "var(--sp-25)", padding: "var(--sp-25) 0", borderTop: "1px solid var(--hair)" }}>
            <span style={{ color: info.sensitive ? "var(--warn-ink)" : "var(--muted)", paddingTop: 1 }}><Icon name={info.sensitive ? "warn" : "shield"} size={14} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: "var(--fs-sm)", display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: "var(--sp-15)" }}>
                <span class={titled ? undefined : "mono"} style={{ fontWeight: "var(--fw-semibold)" }}>{info.title}</span>
                {titled && !plain && <span class="mono muted" style={{ fontSize: "var(--fs-meta)" }}>{l.id}</span>}
              </div>
              <div style={{ fontSize: "var(--fs-sm)" }}>{hereWords(info.sentence)}</div>
              {l.reason && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Why: {l.reason}</div>}
              {l.perUse && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Allowing this only lets the app ask. You decide each time.</div>}
            </div>
            {l.perUse && <span style={{ flex: "none", alignSelf: "flex-start" }}><Pill>Asks each time</Pill></span>}
            {l.isNew && <Badge kind="warn">New</Badge>}
            {l.autoGranted
              ? <span style={{ flex: "none", alignSelf: "flex-start" }}><Pill>Automatic</Pill></span>
              : onToggle && <Checkbox checked={l.accepted} onChange={(v) => onToggle(l.id, v)} label={<span class="muted" style={{ fontSize: "var(--fs-sm)" }}><span class="sr-only">{info.title}: </span>Allow</span>} />}
          </div>
        );
      })}
    </div>
  );
}

/** Review lines as the "What it can touch" map reads them: lit when it will be granted (lab `touch`). */
export const touchLines = (lines: ReviewLine[]): TouchLine[] =>
  lines.map((l) => ({ id: l.id, constraints: l.constraints, reason: l.reason, on: l.autoGranted || l.accepted, isNew: l.isNew, change: l.change, autoGranted: l.autoGranted, perUse: l.perUse }));

/** A refused Portal offer consumes the review. Its permission choices cannot be reused. */
export function useReviewConfirmation(reviewId: string | undefined, updating: boolean, onDone: (app: InstalledApp, granted: string[]) => void) {
  const act = useAction();
  const [staleId, setStaleId] = useState<string>();
  const stale = reviewId !== undefined && staleId === reviewId;
  const active = useRef<{ id: string | undefined; pending: boolean; settled: boolean }>();
  useLayoutEffect(() => {
    const scope = { id: reviewId, pending: false, settled: false };
    active.current = scope;
    return () => { active.current = undefined; };
  }, [reviewId]);
  const confirm = (lines: ReviewLine[]) => {
    const scope = active.current;
    if (!reviewId || stale || !scope || scope.id !== reviewId || scope.pending || scope.settled) return;
    scope.pending = true;
    return act.run(async () => {
      const granted = acceptedIds(lines);
      try {
        const res = await api.confirmInstall(reviewId, granted);
        if (active.current !== scope) return;
        scope.settled = true;
        onDone(res.app, granted);
      } catch (e) {
        if (active.current !== scope) return;
        if (updating && e instanceof HostError && (e.detail as { reason?: string } | undefined)?.reason === "update_review_offer_changed") {
          scope.settled = true;
          setStaleId(reviewId);
          return;
        }
        throw e;
      } finally {
        scope.pending = false;
      }
    });
  };
  return { busy: act.busy, error: act.error, stale, confirm };
}

/** A section heading in the review sheet: a real h3 for assistive tech that keeps the `.cap` label's look, so it drops
 *  the heading margin and display face it would otherwise take from the kit. */
const REVIEW_LIST = { margin: "var(--sp-15) 0 0", paddingLeft: 18, fontSize: "var(--fs-sm)", display: "flex", flexDirection: "column", gap: 3 };
const CAP_HEADING = { margin: 0, fontFamily: "inherit" };

/** Why nothing was installed: first in the review, and brought into sight when it comes, since the button that was pressed
 *  stays in the footer while the review may be scrolled far down. */
function WhyNot({ error }: { error?: string }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (error) at.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  return error ? <div ref={at}><ErrorNote error={error} /></div> : null;
}

export function ReviewDialog(props: {
  target: InstallTarget; review: InstallReview; lines: ReviewLine[]; tree: ContextsTree | undefined; updating: boolean; busy: boolean; error?: string;
  /** Nobody else could be meant (a Mini with one workspace, the person's own), so nothing says who it is for. */
  alone?: boolean;
  onChange: (l: ReviewLine[]) => void; onConfirm: (l: ReviewLine[]) => void; onCheckUpdates?: () => void; onClose: () => void;
  /** An update: the installed version's capability ids, so the map marks what this version no longer asks for. */
  previous?: readonly string[];
  /** An update that asks for more: "Keep current" (the caller says what that leaves). Without it, Keep current just closes. */
  onKeep?: () => void;
  /** Raised outside this window (`mini app install`, flow LIB-06): the heading says so, and what, from where and for whom. */
  elsewhere?: boolean;
  /** A local build of an app that is here: the app as it is now. */
  had?: ShellApp;
}) {
  const { review, lines, target, alone } = props;
  const stale = Boolean(props.onCheckUpdates);
  const recovery = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (stale) recovery.current?.querySelector("button")?.focus(); }, [stale]);
  const toggle = (id: string, on: boolean) => props.onChange(lines.map((l) => (l.id === id ? { ...l, accepted: on } : l)));
  const asking = lines.filter((l) => !l.autoGranted);
  const hasNew = lines.some((l) => l.isNew);
  const newOff = lines.map((l) => (l.isNew && !l.autoGranted ? { ...l, accepted: false } : l));
  const n = asking.filter((l) => l.accepted).length;
  const scope: Scope = { kind: review.scope.kind as Scope["kind"], id: review.scope.id };
  const replaces = review.replaces;
  // "What it can touch" lab: the map and the update's diff in words. The LIB-09 words (needs more, Keep current, Accept and
  // update) and the LIB-05 warning for a file are the core flow's, so they show with the lab off too. A file is not checked
  // against a signed catalogue (the review carries no signature), so Mini can't say who made it.
  const lab = labTouch.value;
  const needsMore = props.updating && hasNew;
  // What the Builder sends for an app it made here is no stranger's file.
  const fromFile = !props.updating && !replaces && !target.local && review.source === "file";
  const from = props.updating ? target.updating?.version || review.update?.from || undefined : undefined;
  const mapLines = props.updating ? withDropped(touchLines(lines), props.previous) : touchLines(lines);
  const diff = lab && props.updating ? diffSentences(updateDiff(mapLines), review.app.version, from) : [];
  const where = scopeLabel(scope, props.tree);
  const localBuild = Boolean(target.local) && !props.updating && !replaces;
  // A local build of an app that is here. A change of name or icon is called that only when it asks for nothing more.
  const had = localBuild ? props.had : undefined;
  const renaming = Boolean(had && target.naming && !hasNew);
  const title = replaces ? `Replace ${replaces.name}` : had ? (renaming ? LOCAL_BUILD.rename(had.manifest.name, review.app.name) : LOCAL_BUILD.update(review.app.name)) : localBuild ? LOCAL_BUILD.title(review.app.name) : needsMore ? `${review.app.name} ${review.app.version} needs more` : props.updating ? "Review update" : alone || target.team ? `Install ${review.app.name}?` : "Review install";
  const plainSub = had ? (hasNew ? "Added access is marked. Nothing changes until you accept." : LOCAL_BUILD.kept) : localBuild ? LOCAL_BUILD.sub : needsMore ? "Added access is marked. Nothing installs until you accept."
    : fromFile ? "From a file · publisher not verified. Nothing changes until you accept."
    : props.updating && hasNew ? "New permissions are marked. Nothing changes until you accept." : target.team ? `${target.team}. Nothing changes until you accept.` : alone ? "Nothing changes until you press Install." : "Nothing changes until you accept.";
  // Flow LIB-06: a review raised outside this window names that in its heading, unless a replace or added access is the headline.
  const away = props.elsewhere && !replaces && !needsMore && !localBuild
    ? elsewhereHeading({ name: review.app.name, version: review.app.version, source: review.source, updating: props.updating, where }) : undefined;
  const sub = away?.sub ?? plainSub;
  const working = lab ? (props.updating ? "Updating…" : "Installing…") : "Working…";
  const permsHead = `perms-${useId()}`;
  // Where there is nothing to allow, what the app does with no window open is why Mini asks at all: it stands first.
  const background = review.background && (
    <div data-testid="background-review">
      <h3 class="cap" style={CAP_HEADING}>Works in the background</h3>
      <ul style={REVIEW_LIST}>
        {review.background.lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
    </div>
  );
  const primary = props.busy ? working : replaces ? "Replace and install" : props.updating ? (needsMore ? "Accept and update" : "Update and allow")
    : had ? (renaming ? (had.manifest.name === review.app.name ? "Change icon" : "Rename") : "Update") : localBuild ? "Add" : fromFile ? "Install anyway" : alone ? "Install" : lab ? `Install for ${forWhom(where)}` : n ? "Install and allow" : "Install";
  return (
    <Dialog title={away?.title ?? title} sub={sub} width={600} onClose={props.onClose}
      footer={<>
        {(!lab || props.updating || replaces || fromFile) && <span class="muted" style={{ marginRight: "auto", fontSize: "var(--fs-sm)" }}>Installs for {forYou(where)}</span>}
        <Button onClick={needsMore ? props.onKeep ?? props.onClose : props.onClose} disabled={props.busy}>{needsMore ? "Keep current" : "Not now"}</Button>
        {needsMore && <Button onClick={() => props.onConfirm(newOff)} disabled={props.busy || stale}>Update without new access</Button>}
        {/* A stale offer cannot be accepted: its button stays, plain and disabled, so "Check for updates" is the one default. */}
        <Button kind={stale ? undefined : replaces ? "danger" : "primary"} onClick={() => props.onConfirm(lines)} disabled={props.busy || stale}>{primary}</Button>
        {stale && <span ref={recovery}><Button kind="primary" onClick={props.onCheckUpdates}>Check for updates</Button></span>}
      </>}>
      <WhyNot error={stale ? "This update offer changed. Nothing was installed. Check for updates to see what’s available now." : props.error} />
      {(replaces || review.warning) && (
        <Banner tone="danger" toneLabel="Warning" attrs={{ "data-testid": "replace-warning" }} title={replaces ? `This replaces ${existingText(replaces)}.` : "Read this first."}>
          {review.warning && <div>{review.warning}</div>}
          {replaces && <div>You lose: {REPLACE_LOSSES.map((t) => t.charAt(0).toLowerCase() + t.slice(1)).join(", ")}.</div>}
        </Banner>
      )}
      {fromFile && (
        <Banner tone="warn" attrs={{ "data-testid": "file-warning" }}>
          Mini can't check who made this file, so the publisher named below is only what the file says. Only install files you trust.
        </Banner>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
        {/* A fresh install keeps the listing's own picture from the card to here; the icon set dresses it once it is installed.
            With no listing (a file, an app from Builder), it is the picture the package brings. */}
        <AppIcon icon={target.icon ?? review.app.icon} appId={props.updating || !target.icon ? target.appId ?? review.app.id : undefined} packId={listedId(target)} name={review.app.name} category={target.category} size={44} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "var(--fs-lead)", fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{review.app.name} {review.app.version}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{review.app.publisher}{fromFile ? " (not verified)" : ""}{props.updating && from ? ` · updating from ${from}` : ""}</div>
        </div>
      </div>
      {localBuild ? !had && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{LOCAL_BUILD.unchecked}</div>
        : review.source && !target.team && <div class="muted" data-testid="install-source" style={{ fontSize: "var(--fs-sm)" }}>Comes from {sourceText(review.source)}.</div>}
      {diff.length > 0 && <p data-testid="update-diff" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{diff.join(" ")}</p>}
      {lines.length > 0 && (
        <p data-testid="capability-summary" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>
          {capabilitySummary(lines.map((l) => ({ ...(l.constraints as object), id: l.id, reason: l.reason ?? "" })))}
        </p>
      )}
      <NeedsNote names={props.target.needs} />
      {!asking.length && background}
      {/* Without the lab, the permission rows are a <fieldset> (a group) named by the heading above them, with no fieldset frame. */}
      {lab ? <div class="lib-touch"><CapabilityMap lines={mapLines} appName={review.app.name} brief onToggle={stale ? undefined : toggle} busy={props.busy} /></div> : (
        <fieldset aria-labelledby={permsHead} style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>
          <h3 class="cap" style={CAP_HEADING} id={permsHead}>Permissions</h3>
          {lines.length ? <PermissionLines lines={lines} onToggle={stale ? undefined : toggle} /> : <div class="muted" style={{ padding: "var(--sp-25) 0", fontSize: "var(--fs-sm)" }}>It asks for no permissions.</div>}
        </fieldset>
      )}
      {lab && !localBuild && <FourCells cells={reviewCells({
        lines: mapLines, name: review.app.name, version: review.app.version, where, scopeKind: scope.kind,
        updating: props.updating ? { from, keptReady: Boolean(props.target.updating) && props.target.updating?.source !== "dev", rollBack: labLibRollBack.value } : undefined, replaces: replaces ? { name: replaces.name } : undefined,
      })} />}
      {review.asksLess && (
        <Banner tone="warn" attrs={{ "data-testid": "asks-less-review" }} title="Your agent would ask you less.">
          <div>This version changes what the app says about {review.asksLess.length === 1 ? "this action, so your agent may run it" : "these actions, so your agent may run them"} without asking you first:</div>
          <ul style={{ margin: 0 }}>{review.asksLess.map((t) => <li key={t}>{t}</li>)}</ul>
        </Banner>
      )}
      {asking.length > 0 && background}
      {review.downloads && (
        <div data-testid="downloads-review">
          <h3 class="cap" style={CAP_HEADING}>Mini downloads this once</h3>
          <ul style={REVIEW_LIST}>
            {review.downloads.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
      )}
      {/* The fingerprint is for whoever compares files: one press away, not between the app's name and what it can touch. */}
      {review.sha256 && <details class="set-disc lib-tech"><summary>Technical details</summary>
        <div class="muted mono" data-testid="package-sha256">Package fingerprint (SHA-256) <span class="lib-sha">{review.sha256}</span></div></details>}
    </Dialog>
  );
}

/**
 * The review's four cells under the map (lab "What it can touch"): What, Where, Cost and Undo, in the approval card's order
 * and look, so an install asks the way every other request does. They follow the tiles as the person switches them off.
 * An installed app's Library page draws the same cells under its map (installedCells), with its own test id and label.
 */
export function FourCells({ cells, testid = "review-cells", label = "The request, in four cells" }: { cells: ReviewCells; testid?: string; label?: string }) {
  const row: [string, ReviewCells[keyof ReviewCells]][] = [["What", cells.what], ["Where", cells.where], ["Cost", cells.cost], ["Undo", cells.undo]];
  return (
    <dl class="ac-cells" data-testid={testid} aria-label={label}
      style={{ paddingTop: "var(--sp-25)", borderTop: "1px solid var(--hair)", fontSize: "var(--fs-sm)" }}>
      {row.map(([term, c]) => (
        <div class="ac-cell" key={term} data-cell={term.toLowerCase()}>
          <dt>{term}</dt>
          <dd>
            <span class="ac-head">
              {term === "Undo" && <span class={`ac-glyph ${UNDO_TONE[cells.undo.state]}`} aria-hidden="true">{UNDO_GLYPH[cells.undo.state]}</span>}
              {c.text}
            </span>
            {c.sub && <span class="ac-sub">{c.sub}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What an app reaches when it installed without a review: the permissions the host grants by itself. */
const autoReach = (app: InstalledApp): string[] => (app?.manifest?.capabilities ?? []).map((c) => c.id).filter((id) => AUTO_GRANTED.has(id));

/**
 * The installed screen (LIB-03, LIB-05), with the "What it can touch" lab: the app is ready, for whom, what it is good for, and
 * in one line what it can reach. What it added (screens, a widget, a background part) is one press away. Open is offered once
 * the app is in the shell's list with a view to open; nothing else happens on its own.
 */
export function ReadyDialog(props: { app: InstalledApp; /** Nobody else could be meant, so who it is for is not said. */ alone?: boolean; /** The person or someone they know brought this app: offer what it can do in their day. */ settle?: boolean; had?: ShellApp["manifest"]; reach: readonly string[]; /** What it does, in its own words: the reason to open it. */ about?: string; /** Leave out the parts it added: someone who was given an app wants to open it. */ plain?: boolean; name: string; tree: ContextsTree | undefined; onDone: () => void }) {
  const { app } = props;
  const name = app?.manifest?.name || props.name;
  const shell = app?.id ? appById.value.get(app.id) : undefined;
  const openable = Boolean(shell?.enabled && shell.manifest.views?.length);
  const doneRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { doneRef.current?.querySelector("button")?.focus(); }, []);
  const scope = app?.scope && !props.alone ? forYou(scopeLabel(app.scope, props.tree)) : undefined;
  const about = props.about?.trim() || app?.manifest?.description?.trim();
  const added = props.plain ? [] : addedLines(shell?.manifest ?? app?.manifest);
  return (
    <Dialog title={`${name} is ready`} sub={scope ? `Installed for ${scope}.` : props.alone ? undefined : "Installed."} width={460} onClose={props.onDone}
      footer={<>
        <span ref={doneRef}><Button kind={openable ? undefined : "primary"} onClick={props.onDone}>Done</Button></span>
        {openable && shell && <Button kind="primary" onClick={() => { openApp(shell); props.onDone(); }}>Open {name}</Button>}
      </>}>
      <div data-testid="install-ready" style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-3)" }}>
        <AppIcon appId={app?.id} name={name} category={app?.manifest?.category} size={44} />
        <div style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-sm)", display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          {about && <span class="lib-ready-about">{about}</span>}
          <span class={about ? "muted" : undefined}>{reachSentence(props.reach)} You can change that in its settings, in the Library.</span>
        </div>
      </div>
      {app?.id && (props.settle ? <SettleIn appId={app.id} had={props.had} /> : <TurnOnBackground appId={app.id} />)}
      {added.length > 0 && (
        <details class="set-disc lib-tech" data-testid="install-added"><summary>What it added</summary>
          <ul style={{ margin: 0, paddingLeft: "var(--sp-4)", fontSize: "var(--fs-sm)" }}>{added.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      )}
    </Dialog>
  );
}

/**
 * BLD-10: a local build is in. It opens from here, which is what a person who just made an app wants next; it also names where
 * the app lives and that it is not signed, and points to Publish for sharing it.
 */
export function LocalDoneDialog(props: { app: InstalledApp; had?: ShellApp["manifest"]; name: string; onDone: () => void }) {
  const name = props.app?.manifest?.name || props.name;
  const version = props.app?.version;
  const shell = props.app?.id ? appById.value.get(props.app.id) : undefined;
  const openable = Boolean(shell?.enabled && shell.manifest.views?.length);
  return (
    <Dialog title={`${name} is ready`} sub={version ? `Version ${version}` : undefined} width={460} onClose={props.onDone}
      footer={<>
        <Button kind={openable ? undefined : "primary"} onClick={props.onDone}>Done</Button>
        {openable && shell && <Button kind="primary" onClick={() => { openApp(shell); props.onDone(); }}>Open {name}</Button>}
      </>}>
      <div data-testid="install-local" style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)", fontSize: "var(--fs-sm)" }}>
        <AppIcon appId={props.app?.id} name={name} category={props.app?.manifest?.category} size={44} />
        <div class="muted" style={{ flex: 1, minWidth: 0 }}>{props.had ? LOCAL_BUILD.updated : `${LOCAL_BUILD.note} ${LOCAL_BUILD.next}`}</div>
      </div>
      {props.app?.id && <SettleIn appId={props.app.id} had={props.had} />}
    </Dialog>
  );
}

/**
 * The Installing step (LIB-03): what is being installed and for whom, and a bar while the host works. The host sends no
 * progress events for an install, so the bar runs without a value; it cannot be cancelled once the host has started.
 */
export function InstallingDialog(props: { name: string; version?: string; where: string; updating?: boolean }) {
  const verb = props.updating ? "Updating" : "Installing";
  return (
    <Dialog title={`${verb} ${props.name}`} sub={`${props.version ? `${props.version} · ` : ""}${props.updating ? "Stays installed for" : "For"} ${forYou(props.where)}`} width={440} onClose={() => {}}>
      <div data-testid="install-progress" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <ProgressLine label={`${verb} ${props.name}`} color="var(--progress)" />
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{props.updating ? "Mini is fetching the new version, and asks you first if it wants more access." : "Mini is getting it ready."} This takes a moment.</span>
      </div>
    </Dialog>
  );
}
