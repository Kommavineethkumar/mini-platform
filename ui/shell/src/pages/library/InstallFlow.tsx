// Install flow: pick a scope, call api.install, show the review (L2) when permissions need consent, confirm.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CapabilityRequest, ContextsTree, InstalledApp, Scope } from "@mini/types";
import { Badge, Button, Checkbox, Dialog, ErrorNote, Icon, Pill, Radio, textPx } from "@mini/kit";
import { api, HostError, type ExistingApp, type InstallReview, type ShellApp } from "../../api/client";
import { capabilityInfo } from "../common/capabilities";
import { useAction } from "../common/hooks";
import { firstEnabled, installScopes, scopeLabel } from "../common/scopes";
import { AppIcon } from "../common/ui";
import { CapabilityMap } from "../common/CapabilityMap";
import type { TouchLine } from "../common/touchMap";
import { labTouch } from "../../state/labs";
import { REPLACE_LOSSES, acceptedIds, existingText, reviewLines, takenBy, type ReviewLine } from "./logic";

export interface InstallTarget {
  source: Record<string, unknown>;
  name: string;
  icon?: string;
  category?: string;
  appId?: string;
  /** Set when updating: the install keeps its scope and new permissions are marked. */
  updating?: ShellApp;
  updateOffer?: { version: string; expectedSource?: string; expectedSha256?: string };
}

export function InstallFlow(props: {
  target: InstallTarget; tree: ContextsTree | undefined;
  onDone: (app: InstalledApp) => void; onCheckUpdates?: () => void; onClose: () => void; toast: (t: string) => void;
}) {
  const { target, tree } = props;
  const opts = installScopes(tree);
  const fixed: Scope | undefined = target.updating?.scope;
  const [pick, setPick] = useState(firstEnabled(opts)?.value ?? "user");
  const [review, setReview] = useState<{ r: InstallReview; lines: ReviewLine[] } | undefined>();
  /** Set when the host refused because the package's app id belongs to an app from someone else (SEC1). */
  const [taken, setTaken] = useState<ExistingApp | undefined>();
  const act = useAction();

  const finish = (app: InstalledApp) => {
    props.toast(target.updating ? `${target.name} updated` : `${target.name} installed`);
    props.onDone(app);
  };

  const start = (replace = false) => act.run(async () => {
    const scope = fixed ?? opts.find((o) => o.value === pick)?.scope ?? { kind: "user" };
    let res: Awaited<ReturnType<typeof api.install>> | Awaited<ReturnType<typeof api.updateApp>>;
    try { res = target.updating && target.appId ? await api.updateApp(target.appId, { scope, ...target.updateOffer }) : await api.install(target.source, scope, replace); }
    catch (e) { const t = takenBy(e); if (t) { setTaken(t); return; } throw e; }
    setTaken(undefined);
    if (res.status === "installed" || res.status === "updated") return finish(res.app);
    setReview({ r: res.review, lines: reviewLines(res.review, target.updating?.manifest) });
  });

  const confirmation = useReviewConfirmation(review?.r.reviewId, Boolean(target.updating), finish);

  // Updates keep their scope, so go straight to the permission review.
  useEffect(() => { if (fixed) void start(); }, []);

  if (taken && !review) {
    return (
      <Dialog title={`${target.name} would replace another app`} sub="Nothing was installed." width={520} onClose={props.onClose}
        footer={<>
          <Button onClick={props.onClose} disabled={act.busy}>Cancel</Button>
          <Button kind="danger" onClick={() => start(true)} disabled={act.busy}>{act.busy ? "Working..." : "Replace"}</Button>
        </>}>
        <TakenNote existing={taken} name={target.name} />
        <ErrorNote error={act.error} />
      </Dialog>
    );
  }

  if (review) {
    return <ReviewDialog target={target} review={review.r} lines={review.lines} tree={tree} busy={confirmation.busy} error={confirmation.error}
      updating={Boolean(target.updating)} onChange={(lines) => setReview({ r: review.r, lines })} onConfirm={confirmation.confirm}
      onCheckUpdates={confirmation.stale ? props.onCheckUpdates ?? props.onClose : undefined} onClose={props.onClose} />;
  }

  return (
    <Dialog title={fixed || target.updating ? `${target.updating ? "Update" : "Install"} ${target.name}` : "Who is this for?"} sub={fixed ? `Stays installed for ${scopeLabel(fixed, tree)}.` : target.updating ? "Choose who gets it. You see its permissions next." : `Pick where ${target.name} lives. You see its permissions next.`} width={480} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={act.busy && !fixed}>Cancel</Button>
        {fixed ? act.error && <Button kind="primary" onClick={() => start()}>Try again</Button>
          : <Button kind="primary" onClick={() => start()} disabled={act.busy}>{act.busy ? "Checking..." : "Continue"}</Button>}
      </>}>
      {fixed && !act.error && <div class="muted" style={{ fontSize: "var(--fs-body)" }}>Checking what changed in this version...</div>}
      {!fixed && (
        <div role="radiogroup" aria-label="Install for" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          {opts.map((o) => (
            <div style={{ opacity: o.disabled ? 0.55 : 1 }}>
              <Radio name="scope" checked={pick === o.value} onChange={() => !o.disabled && setPick(o.value)} label={<b style={{ fontWeight: "var(--fw-semibold)" }}>{o.label}</b>} sub={o.disabled ?? o.hint} />
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** Who the app you already have is from, and what replacing it costs. */
function TakenNote({ existing, name }: { existing: ExistingApp; name: string }) {
  return (
    <>
      <div style={{ fontSize: textPx(13.5) }}>
        You already have <b>{existingText(existing)}</b>. {name} uses the same app id but comes from someone else, so Mini did not install it over the top.
      </div>
      <div role="alert" style={{ borderRadius: "var(--r-lg)", background: "var(--danger-wash)", color: "var(--danger-ink)", padding: "var(--sp-25) var(--sp-3)", fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
        <b>Replacing removes {existing.name} and cannot be undone.</b>
        <span>You lose:</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>{REPLACE_LOSSES.map((t) => <li key={t}>{t}</li>)}</ul>
        <span>{name} starts empty. You see its permissions before anything changes.</span>
      </div>
    </>
  );
}

/** Permission rows with a plain sentence each; New marks a change (L2). */
export function PermissionLines({ lines, onToggle }: { lines: ReviewLine[]; onToggle?: (id: string, on: boolean) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {lines.map((l, i) => {
        const info = capabilityInfo(l.id, { ...(l.constraints as object), reason: l.reason } as Partial<CapabilityRequest>);
        return (
          <div style={{ display: "flex", gap: "var(--sp-25)", padding: "var(--sp-25) 0", borderTop: i ? "1px solid var(--hair)" : "1px solid var(--hair)" }}>
            <span style={{ color: info.sensitive ? "var(--warn-ink)" : "var(--muted)", paddingTop: 1 }}><Icon name={info.sensitive ? "warn" : "shield"} size={14} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div class="mono" style={{ fontSize: textPx(12.5), fontWeight: "var(--fw-semibold)" }}>{l.id}</div>
              <div style={{ fontSize: textPx(12.5) }}>{info.sentence}</div>
              {l.reason && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Why: {l.reason}</div>}
              {l.perUse && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Allowing this only lets the app ask. You decide each time.</div>}
            </div>
            {l.perUse && <span style={{ flex: "none", alignSelf: "flex-start" }}><Pill>Asks each time</Pill></span>}
            {l.isNew && <Badge kind="warn">New</Badge>}
            {l.autoGranted
              ? <span style={{ flex: "none", alignSelf: "flex-start" }}><Pill>Automatic</Pill></span>
              : onToggle && <Checkbox checked={l.accepted} onChange={(v) => onToggle(l.id, v)} label={<span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{l.accepted ? "Allow" : "Off"}</span>} />}
          </div>
        );
      })}
    </div>
  );
}

/** Review lines as the "What it can touch" map reads them: lit when it will be granted (lab `touch`). */
export const touchLines = (lines: ReviewLine[]): TouchLine[] =>
  lines.map((l) => ({ id: l.id, constraints: l.constraints, reason: l.reason, on: l.autoGranted || l.accepted, isNew: l.isNew, autoGranted: l.autoGranted, perUse: l.perUse }));

/** A refused Portal offer consumes the review. Its permission choices cannot be reused. */
export function useReviewConfirmation(reviewId: string | undefined, updating: boolean, onDone: (app: InstalledApp) => void) {
  const act = useAction();
  const [staleId, setStaleId] = useState<string>();
  const stale = reviewId !== undefined && staleId === reviewId;
  const confirm = (lines: ReviewLine[]) => {
    if (!reviewId || stale) return;
    return act.run(async () => {
      let res: Awaited<ReturnType<typeof api.confirmInstall>>;
      try {
        res = await api.confirmInstall(reviewId, acceptedIds(lines));
      } catch (e) {
        if (updating && e instanceof HostError && (e.detail as { reason?: string } | undefined)?.reason === "update_review_offer_changed") {
          setStaleId(reviewId);
          return;
        }
        throw e;
      }
      onDone(res.app);
    });
  };
  return { busy: act.busy, error: act.error, stale, confirm };
}

export function ReviewDialog(props: {
  target: InstallTarget; review: InstallReview; lines: ReviewLine[]; tree: ContextsTree | undefined; updating: boolean; busy: boolean; error?: string;
  onChange: (l: ReviewLine[]) => void; onConfirm: (l: ReviewLine[]) => void; onCheckUpdates?: () => void; onClose: () => void;
}) {
  const { review, lines, target } = props;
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
  return (
    <Dialog title={replaces ? `Replace ${replaces.name}` : props.updating ? "Review update" : "Review install"} sub={props.updating && hasNew ? "New permissions are marked. Nothing changes until you accept." : "Nothing changes until you accept."} width={600} onClose={props.onClose}
      footer={<>
        <span class="muted" style={{ marginRight: "auto", fontSize: "var(--fs-sm)" }}>Installs for {scopeLabel(scope, props.tree)}</span>
        <Button onClick={props.onClose} disabled={props.busy}>Not now</Button>
        {props.updating && hasNew && <Button onClick={() => props.onConfirm(newOff)} disabled={props.busy || stale}>Update without new permission</Button>}
        <Button kind={replaces ? "danger" : "primary"} onClick={() => props.onConfirm(lines)} disabled={props.busy || stale}>{props.busy ? "Working..." : replaces ? "Replace and install" : props.updating ? "Update and allow" : n ? "Install and allow" : "Install"}</Button>
        {stale && <span ref={recovery}><Button kind="primary" onClick={props.onCheckUpdates}>Check for updates</Button></span>}
      </>}>
      {(replaces || review.warning) && (
        <div role="alert" data-testid="replace-warning" style={{ borderRadius: "var(--r-lg)", background: "var(--danger-wash)", color: "var(--danger-ink)", padding: "var(--sp-25) var(--sp-3)", fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          <b>{replaces ? `This replaces ${existingText(replaces)}.` : "Read this first."}</b>
          {review.warning && <span>{review.warning}</span>}
          {replaces && <span>You lose: {REPLACE_LOSSES.map((t) => t.charAt(0).toLowerCase() + t.slice(1)).join(", ")}.</span>}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
        <AppIcon icon={target.icon} appId={target.appId ?? review.app.id} name={review.app.name} category={target.category} size={44} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: "var(--fs-lead)", fontWeight: 650 }}>{review.app.name} {review.app.version}</div>
          <div class="muted" style={{ fontSize: textPx(12.5) }}>{review.app.publisher}{props.updating && target.updating ? ` · updating from ${target.updating.version}` : ""}</div>
        </div>
      </div>
      {labTouch.value ? <CapabilityMap lines={touchLines(lines)} onToggle={stale ? undefined : toggle} busy={props.busy} /> : (
        <div>
          <div class="cap">Permissions</div>
          {lines.length ? <PermissionLines lines={lines} onToggle={stale ? undefined : toggle} /> : <div class="muted" style={{ padding: "var(--sp-25) 0", fontSize: textPx(12.5) }}>It asks for no permissions.</div>}
        </div>
      )}
      {review.background && (
        <div data-testid="background-review">
          <div class="cap">Works in the background</div>
          <ul style={{ margin: "var(--sp-15) 0 0", paddingLeft: 18, fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: 3 }}>
            {review.background.lines.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
      )}
      <ErrorNote error={stale ? "This update offer changed. Nothing was installed. Check for updates to see what’s available now." : props.error} />
    </Dialog>
  );
}
