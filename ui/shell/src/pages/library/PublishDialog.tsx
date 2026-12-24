// Publish (BLD-13): four steps, then the status. Package, then account and scope, then who must approve, then a confirm.
// With the lab "What it can touch" on, step 3 draws the package's access as the same map an install review shows, marked
// against an older copy installed here, and the confirm step names what it can reach (publishTouch.ts). It only shows.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Banner, Button, Chip, Dialog, EmptyPanel, ErrorNote, Field, ListRow, Select } from "@mini/kit";
import { api, type InstallReview, type PackageInspect } from "../../api/client";
import { examplePath } from "../common/hereWords";
import { useAction } from "../common/hooks";
import { approverFor, canSelfApprove, publishScopes } from "../common/scopes";
import { validatePackagePath } from "./paths";
import { typedPath } from "../../state/typedPath";
import { packageFile, recentPackages, rememberPackage } from "./recentPackages";
import { PermissionLines } from "./InstallFlow";
import { ScopeCards } from "./ScopeCards";
import { reviewLines } from "./logic";
import { publishOutcome, type ListingRow, type PublishOutcome } from "./publish";
import { CapabilityMap } from "../common/CapabilityMap";
import { comparable, publishDiff, publishLines, publishNote, publishReach } from "./publishTouch";
import { labTouch } from "../../state/labs";
import { apps as appsSignal } from "../../state";

type Step = "package" | "target" | "approver" | "confirm";
const STEPS: Step[] = ["package", "target", "approver", "confirm"];
const fileName = (p: string) => p.trim().split(/[\\/]/).pop() ?? p.trim();

/** What step 1 learned about the package: its name, version and permissions (host `POST /packages/inspect`), read once per path. */
type Inspected = { path: string; state: "loading" } | { path: string; state: "ok"; info: PackageInspect } | { path: string; state: "error"; error: string };

export function PublishDialog(props: {
  tree: ContextsTree | undefined; initialPath?: string; onClose: () => void; goAccounts: () => void;
  /** After a submit: the host closes this dialog and shows My listings with the outcome. Without it the outcome shows here. */
  onSubmitted?: (account: string, outcome: PublishOutcome) => void;
  /** BLD-14: publishing again after a listing was sent back. Step 1 says so, with the approver's note; step 3 warns when the
   *  package is still the version that was sent back. */
  resubmit?: Pick<ListingRow, "name" | "version" | "packageId" | "note">;
  /** The account the sent-back listing is on, picked first. */
  initialAccount?: string;
}) {
  const accounts = props.tree?.accounts ?? [];
  const [step, setStep] = useState<Step>("package");
  const [path, setPath] = useState(props.initialPath ?? "");
  // BLD-13: packages used here before, to choose from instead of typing (read once per dialog).
  const [recent] = useState(recentPackages);
  const [pathErr, setPathErr] = useState<string | undefined>();
  const [account, setAccount] = useState(props.initialAccount && accounts.some((a) => a.id === props.initialAccount) ? props.initialAccount : accounts[0]?.id ?? "");
  const acct = accounts.find((a) => a.id === account);
  const scopes = publishScopes(acct);
  const [scopeKey, setScopeKey] = useState("user");
  const scope = scopes.find((s) => s.value === scopeKey) ?? scopes[0]!;
  const [outcome, setOutcome] = useState<PublishOutcome | undefined>();
  const act = useAction();
  const [inspected, setInspected] = useState<Inspected | undefined>();
  const asked = useRef("");
  const submitting = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const close = () => { if (!submitting.current) props.onClose(); };

  if (!accounts.length) {
    return (
      <Dialog title="Publish" width={460} onClose={close} footer={<Button onClick={close}>Close</Button>}>
        <EmptyPanel size="compact" icon="cloud" title="Connect a portal first" body="Publishing sends your package to a portal account. Add one in Settings under Accounts and organisations."
          action={{ label: "Open Accounts", onClick: () => { props.onClose(); props.goAccounts(); } }} />
      </Dialog>
    );
  }

  const approver = approverFor(scope.scope.kind);
  const self = canSelfApprove(acct, scope);
  const acctLabel = acct ? `${acct.user.email} · ${acct.portalUrl.replace(/^https?:\/\//, "")}` : "";
  const goStep = (s: Step) => setStep(s);

  const next = () => {
    if (step === "package") {
      const e = validatePackagePath(path);
      if (e) return setPathErr(e);
    }
    if (step === "package") inspect(path.trim());
    goStep(STEPS[STEPS.indexOf(step) + 1]!);
  };
  // Read the package once per path. A host that cannot read it (older, or the file moved) does not stop the flow: step 3 says so.
  const inspect = (p: string) => {
    if (asked.current === p) return;
    asked.current = p;
    setInspected({ path: p, state: "loading" });
    api.inspectPackage(p).then(
      (info) => asked.current === p && setInspected({ path: p, state: "ok", info }),
      (e) => asked.current === p && setInspected({ path: p, state: "error", error: e instanceof Error ? e.message : String(e) }),
    );
  };
  const info = inspected?.path === path.trim() && inspected.state === "ok" ? inspected.info : undefined;
  const back = () => { if (!submitting.current) goStep(STEPS[STEPS.indexOf(step) - 1]!); };
  // "What it can touch": the package's asks as a map, compared with an older copy of the same app installed here.
  const lab = labTouch.value && Boolean(info?.capabilities.length);
  const mine = info && lab ? appsSignal.value.find((a) => a.id === info.appId) : undefined;
  const installed = mine ? { version: mine.version, capabilities: mine.manifest?.capabilities?.map((c) => c.id) } : undefined;
  const touchLines = info && lab ? publishLines(info.capabilities, comparable(info.version, installed) ? installed : undefined) : [];
  const touchDiff = info && lab ? publishDiff(touchLines, info.version, installed) : "";
  const touchReach = lab ? publishReach(touchLines) : "";

  const submit = async () => {
    if (submitting.current || !mounted.current) return;
    const e = validatePackagePath(path);
    if (e) { setPathErr(e); return setStep("package"); }
    submitting.current = true;
    try {
      const res = await act.run(() => api.publish({ path: path.trim(), account, scope: scope.scope }));
      if (res === undefined || !mounted.current) return;
      rememberPackage(path);
      const out = publishOutcome(res);
      if (props.onSubmitted) { props.onClose(); props.onSubmitted(account, out); } else setOutcome(out);
    } finally { submitting.current = false; }
  };

  if (outcome) {
    const tone = outcome.status === "approved" ? "ok" : outcome.status === "rejected" ? "danger" : "warn";
    return (
      <Dialog title="Publish" width={480} onClose={close} footer={<Button kind="primary" onClick={close}>Done</Button>}>
        <div class="pub-stack">
          <div><Chip tone={tone}>{outcome.status === "unknown" ? "Publication not confirmed" : outcome.status[0]!.toUpperCase() + outcome.status.slice(1)}</Chip></div>
          <div class="pub-text">{outcome.text}</div>
          <div class="muted pub-small">Scope: {scope.label}. {outcome.status === "pending" && `Who decides: ${approver.who}`}</div>
          <div class="muted pub-small" data-testid="publish-listings-pointer">Follow it in Library › My listings.</div>
        </div>
      </Dialog>
    );
  }

  const n = STEPS.indexOf(step) + 1;
  const sub = `Step ${n} of ${STEPS.length}`;
  const cancel = <Button onClick={close} disabled={act.busy}>Cancel</Button>;
  const backBtn = <Button onClick={back} disabled={act.busy}>Back</Button>;

  if (step === "package") {
    return (
      <Dialog title={props.resubmit ? `Resubmit ${props.resubmit.name}` : "Publish"} sub={sub} width={520} onClose={close}
        footer={<>{cancel}<Button kind="primary" onClick={next}>Continue</Button></>}>
        {props.resubmit && <Banner tone="warn" role="note" title={`${props.resubmit.name} ${props.resubmit.version} was sent back`}>
          {props.resubmit.note ? `“${props.resubmit.note}” ` : ""}Fix it, build a newer version, then choose that package here.
        </Banner>}
        <Field label="Package path" value={path} onInput={(v) => { setPath(typedPath(v)); setPathErr(undefined); }} placeholder={examplePath("notes-1.1.0.minipkg")} mono error={pathErr} autoFocus onEnter={next}
          hint="Choose a package to publish, or type its path. Build one with `mini app pack <folder>`." />
        {recent.length > 0 && (
          <div role="radiogroup" aria-label="Packages used here before" data-testid="publish-recent" class="pub-list">
            {recent.map((p) => (
              <ListRow key={p} role="radio" selected={path.trim() === p} tabIndex={0} icon="box" title={packageFile(p)} sub={p}
                onClick={() => { setPath(p); setPathErr(undefined); }} />
            ))}
          </div>
        )}
      </Dialog>
    );
  }

  if (step === "target") {
    return (
      <Dialog title="Publish to…" sub={sub} width={520} onClose={close}
        footer={<>{backBtn}<Button kind="primary" onClick={next}>Continue</Button></>}>
        <Select label="Portal account" value={account} onChange={(v) => { setAccount(v); setScopeKey("user"); }}
          options={accounts.map((a) => ({ value: a.id, label: `${a.user.email} · ${a.portalUrl.replace(/^https?:\/\//, "")}` }))} />
        <ScopeCards scopes={scopes} value={scope.value} onChange={setScopeKey} />
      </Dialog>
    );
  }

  if (step === "approver") {
    return (
      <Dialog title="Who must approve" sub={sub} width={520} onClose={close}
        footer={<>{backBtn}<Button kind="primary" onClick={next}>Looks right</Button></>}>
        <div class="pub-stack">
          <Banner tone={approver.needsApproval && !self ? "warn" : "ok"} icon={approver.needsApproval && !self ? "clock" : "check"} role="note"
            title={!approver.needsApproval ? "No approval needed." : self ? "You can approve this yourself." : "Needs approval."}>
            {!approver.needsApproval ? "It is private to you and available at once." : self ? `It goes live at once. Normally: ${approver.who}` : `Who decides: ${approver.who} It shows as pending until then.`}
          </Banner>
          <div class="muted pub-small">Publishing as {scope.label}. You'll see the status in My listings.</div>
          {info && props.resubmit && (info.appId === props.resubmit.packageId || !props.resubmit.packageId) && info.version === props.resubmit.version
            && <Banner tone="warn" role="alert" title="Same version as the one sent back">Build it again with a newer version number before you resubmit.</Banner>}
          {inspected?.path === path.trim() && inspected.state === "loading" && <div class="muted pub-small" role="status">Reading what the package can use…</div>}
          {inspected?.path === path.trim() && inspected.state === "error" && <div class="muted pub-small" role="status">Mini could not read the package's permissions. Publishing will check the file again.</div>}
          {info && lab && <section aria-label="What it can touch" class="pub-stack lib-touch" data-testid="publish-touch">
            {touchDiff && <div class="muted pub-small" data-testid="publish-touch-diff">{touchDiff}</div>}
            <CapabilityMap lines={touchLines} appName={info.name} compact title={`What ${info.name} ${info.version} can touch`} />
            <div class="muted pub-small" data-testid="publish-touch-note">{publishNote({ needsApproval: approver.needsApproval, self })}</div>
          </section>}
          {info && !lab && <section aria-label="What it can use">
            <div class="pub-text"><b>What {info.name} can use</b></div>
            {info.capabilities.length ? <PermissionLines lines={reviewLines({ capabilities: info.capabilities } as InstallReview)} /> : <div class="muted pub-small">It asks for no permissions.</div>}
          </section>}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={info ? `Submit ${info.name} ${info.version}?` : `Submit ${fileName(path)}?`} sub={sub} width={520} onClose={close}
      footer={<>{backBtn}<Button kind="primary" icon="upload" onClick={submit} disabled={act.busy}>{act.busy ? "Publishing…" : self ? "Publish" : "Submit for approval"}</Button></>}>
      <div class="pub-stack">
        <ListRow wrap title="Package" sub={path.trim()} />
        <ListRow wrap title="Account" sub={acctLabel} />
        <ListRow wrap title="Scope" sub={scope.label} />
        <ListRow wrap title="Approval" sub={!approver.needsApproval ? "None needed." : self ? "You can approve it yourself." : approver.who} />
        {touchReach && <ListRow wrap title="What it can touch" sub={touchReach} />}
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}
