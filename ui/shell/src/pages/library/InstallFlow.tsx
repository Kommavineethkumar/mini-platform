// Install flow: pick a scope, call api.install, show the review (L2) when permissions need consent, confirm.
import { useEffect, useState } from "preact/hooks";
import type { CapabilityRequest, ContextsTree, InstalledApp, Scope } from "@mini/types";
import { Badge, Button, Checkbox, Dialog, ErrorNote, Icon, Pill, Radio } from "@mini/kit";
import { api, type InstallReview } from "../../api/client";
import { capabilityInfo } from "../common/capabilities";
import { useAction } from "../common/hooks";
import { firstEnabled, installScopes, scopeLabel } from "../common/scopes";
import { AppIcon } from "../common/ui";
import { acceptedIds, reviewLines, type ReviewLine } from "./logic";

export interface InstallTarget {
  source: Record<string, unknown>;
  name: string;
  icon?: string;
  category?: string;
  appId?: string;
  /** Set when updating: the install keeps its scope and new permissions are marked. */
  updating?: InstalledApp;
}

export function InstallFlow(props: {
  target: InstallTarget; tree: ContextsTree | undefined;
  onDone: (app: InstalledApp) => void; onClose: () => void; toast: (t: string) => void;
}) {
  const { target, tree } = props;
  const opts = installScopes(tree);
  const fixed: Scope | undefined = target.updating?.scope;
  const [pick, setPick] = useState(firstEnabled(opts)?.value ?? "user");
  const [review, setReview] = useState<{ r: InstallReview; lines: ReviewLine[] } | undefined>();
  const act = useAction();

  const finish = (app: InstalledApp) => {
    props.toast(target.updating ? `${target.name} updated` : `${target.name} installed`);
    props.onDone(app);
  };

  const start = () => act.run(async () => {
    const scope = fixed ?? opts.find((o) => o.value === pick)?.scope ?? { kind: "user" };
    const res = await api.install(target.source, scope);
    if (res.status === "installed") return finish(res.app);
    setReview({ r: res.review, lines: reviewLines(res.review, target.updating?.manifest) });
  });

  const confirm = (lines: ReviewLine[]) => act.run(async () => {
    const res = await api.confirmInstall(review!.r.reviewId, acceptedIds(lines));
    finish(res.app);
  });

  // Updates keep their scope, so go straight to the permission review.
  useEffect(() => { if (fixed) void start(); }, []);

  if (review) {
    return <ReviewDialog target={target} review={review.r} lines={review.lines} tree={tree} busy={act.busy} error={act.error}
      updating={Boolean(target.updating)} onChange={(lines) => setReview({ r: review.r, lines })} onConfirm={confirm} onClose={props.onClose} />;
  }

  return (
    <Dialog title={`${target.updating ? "Update" : "Install"} ${target.name}`} sub={fixed ? `Stays installed for ${scopeLabel(fixed, tree)}.` : "Choose who gets it. You see its permissions next."} width={480} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={act.busy && !fixed}>Cancel</Button>
        {fixed ? act.error && <Button kind="primary" onClick={start}>Try again</Button>
          : <Button kind="primary" onClick={start} disabled={act.busy}>{act.busy ? "Checking..." : "Continue"}</Button>}
      </>}>
      {fixed && !act.error && <div class="muted" style={{ fontSize: 13 }}>Checking what changed in this version...</div>}
      {!fixed && (
        <div role="radiogroup" aria-label="Install for" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {opts.map((o) => (
            <div style={{ opacity: o.disabled ? 0.55 : 1 }}>
              <Radio name="scope" checked={pick === o.value} onChange={() => !o.disabled && setPick(o.value)} label={<b style={{ fontWeight: 600 }}>{o.label}</b>} sub={o.disabled ?? o.hint} />
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** Permission rows with a plain sentence each; New marks a change (L2). */
export function PermissionLines({ lines, onToggle }: { lines: ReviewLine[]; onToggle?: (id: string, on: boolean) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {lines.map((l, i) => {
        const info = capabilityInfo(l.id, { ...(l.constraints as object), reason: l.reason } as Partial<CapabilityRequest>);
        return (
          <div style={{ display: "flex", gap: 10, padding: "10px 0", borderTop: i ? "1px solid var(--hair)" : "1px solid var(--hair)" }}>
            <span style={{ color: info.sensitive ? "var(--warn-ink)" : "var(--muted)", paddingTop: 1 }}><Icon name={info.sensitive ? "warn" : "shield"} size={14} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div class="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>{l.id}</div>
              <div style={{ fontSize: 12.5 }}>{info.sentence}</div>
              {l.reason && <div class="muted" style={{ fontSize: 12 }}>Why: {l.reason}</div>}
            </div>
            {l.isNew && <Badge kind="warn">New</Badge>}
            {l.autoGranted
              ? <Pill>Automatic</Pill>
              : onToggle && <Checkbox checked={l.accepted} onChange={(v) => onToggle(l.id, v)} label={<span class="muted" style={{ fontSize: 12 }}>{l.accepted ? "Allow" : "Off"}</span>} />}
          </div>
        );
      })}
    </div>
  );
}

function ReviewDialog(props: {
  target: InstallTarget; review: InstallReview; lines: ReviewLine[]; tree: ContextsTree | undefined; updating: boolean; busy: boolean; error?: string;
  onChange: (l: ReviewLine[]) => void; onConfirm: (l: ReviewLine[]) => void; onClose: () => void;
}) {
  const { review, lines, target } = props;
  const toggle = (id: string, on: boolean) => props.onChange(lines.map((l) => (l.id === id ? { ...l, accepted: on } : l)));
  const asking = lines.filter((l) => !l.autoGranted);
  const hasNew = lines.some((l) => l.isNew);
  const newOff = lines.map((l) => (l.isNew && !l.autoGranted ? { ...l, accepted: false } : l));
  const n = asking.filter((l) => l.accepted).length;
  const scope: Scope = { kind: review.scope.kind as Scope["kind"], id: review.scope.id };
  return (
    <Dialog title={props.updating ? "Review update" : "Review install"} sub={props.updating && hasNew ? "New permissions are marked. Nothing changes until you accept." : "Nothing changes until you accept."} width={600} onClose={props.onClose}
      footer={<>
        <span class="muted" style={{ marginRight: "auto", fontSize: 12 }}>Installs for {scopeLabel(scope, props.tree)}</span>
        <Button onClick={props.onClose} disabled={props.busy}>Not now</Button>
        {props.updating && hasNew && <Button onClick={() => props.onConfirm(newOff)} disabled={props.busy}>Update without new permission</Button>}
        <Button kind="primary" onClick={() => props.onConfirm(lines)} disabled={props.busy}>{props.busy ? "Working..." : props.updating ? "Update and allow" : n ? "Install and allow" : "Install"}</Button>
      </>}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <AppIcon icon={target.icon} appId={target.appId ?? review.app.id} name={review.app.name} category={target.category} size={44} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 650 }}>{review.app.name} {review.app.version}</div>
          <div class="muted" style={{ fontSize: 12.5 }}>{review.app.publisher}{props.updating && target.updating ? ` · updating from ${target.updating.version}` : ""}</div>
        </div>
      </div>
      <div>
        <div class="cap">Permissions</div>
        {lines.length ? <PermissionLines lines={lines} onToggle={toggle} /> : <div class="muted" style={{ padding: "10px 0", fontSize: 12.5 }}>It asks for no permissions.</div>}
      </div>
      <ErrorNote error={props.error} />
    </Dialog>
  );
}
