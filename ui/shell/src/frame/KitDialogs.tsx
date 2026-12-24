// Workspace kits on screen: an admin publishes a workspace as a team kit, a teammate browses the kits, previews one and
// creates a workspace from it, and a workspace made from a kit shows the diff of a newer version before it adopts it.
// Each is a Dialog over the kit's actions (state/kitActions.ts); nothing is installed, run or rearranged before the person
// presses the button that says so, and what a kit never carries is stated where it is published.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Dialog, ErrorNote, Field, Select, Spinner, TextArea } from "@mini/kit";
import { explain } from "../api/client";
import { captureLayout, type SavedLayout } from "../state/savedLayouts";
import { sameContext } from "../state/contextSwitch";
import { activeContext, activeWorkspaceId, appById, layout, maxPanes, toast } from "../state/store";
import {
  adoptKitUpdate, adoptionOf, applyKit, checkKitUpdate, fetchKit, kitAdoptions, kitVersionText, listKits, nextKitVersion, previewKit, publishableLayouts, publishKit, skipKitUpdate, viewName,
  type KitSummary, type KitUpdate, type KitVersion,
} from "../state/kitActions";
import { kitBrowseOpen, kitPublishOpen, kitSlug, kitTeamInfo, kitUpdateFor } from "../state/kitUi";
import { describeKitLayout, exportKit, MAX_KIT_INSTRUCTIONS, type KitDeclined } from "../state/workspaceKit";
import { focusFrontView, useDialogKeepsFocus } from "./focusReturn";

const appName = (id: string) => appById.value.get(id)?.manifest.name ?? id;
const names = (ids: readonly string[]) => ids.map(appName).join(", ");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What every kit leaves out, said once and the same way wherever a kit is published or previewed. */
export const KIT_NEVER_CARRIES = "Never included: sessions and conversations, tab and file paths on this computer, view settings, secrets, commands.";

/** A dialog's list: its long names and addresses wrap in the dialog's own width. A line that is a tick box has its box where the bullet would be. */
const KIT_LIST = { margin: 0, paddingLeft: "18px", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "var(--sp-1)", overflowWrap: "anywhere" } as const;
const KIT_CHECK = { listStyle: "none", marginInlineStart: "-18px" } as const;

const Section = ({ title, children }: { title: string; children: preact.ComponentChildren }) => (
  <section style={{ display: "grid", gap: "var(--sp-15)" }} aria-label={title}>
    <div style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)" }}>{title}</div>
    {children}
  </section>
);

// ------------------------------------------------------------------ publish
const CURRENT = "__current__";

/** An admin publishes the workspace in front (or one of their saved recipes) as a kit for the organisation. */
export function KitPublishDialog() {
  const team = kitTeamInfo();
  const recipes = publishableLayouts();
  const open = layout.value.items.length > 0;
  const [source, setSource] = useState(open ? CURRENT : recipes[0]?.id ?? "");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [optional, setOptional] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // The kits already published, to say which version this publish becomes (the same read the browse dialog makes).
  const [published, setPublished] = useState<{ kits: KitSummary[] | null; failed: boolean }>({ kits: null, failed: false });
  useEffect(() => {
    if (!team?.admin) return;
    let live = true;
    listKits(team).then((kits) => { if (live) setPublished({ kits, failed: false }); }, () => { if (live) setPublished({ kits: null, failed: true }); });
    return () => { live = false; };
  }, [team?.account, team?.org, team?.admin]);
  const close = () => { kitPublishOpen.value = false; };

  const chosen: SavedLayout | null = source === CURRENT
    ? (open ? captureLayout(layout.value, maxPanes.value, { id: "kit-current", name: "This workspace", kind: "recipe", pinned: false, now: Date.now() }) : null)
    : recipes.find((r) => r.id === source) ?? null;
  const slug = kitSlug(name);
  const version = kitVersionText(nextKitVersion(published.kits, slug), published.failed);
  // The payload exactly as it would be sent: what the person reads below is what the Portal receives.
  const x = chosen ? exportKit({ layout: chosen, optionalApps: [...optional], instructions: instructions.trim() || undefined }) : null;
  const kit = x?.kit ?? null;
  const canPublish = !!team?.admin && !!kit && !!slug && !busy;

  const publish = async () => {
    if (!team || !chosen || !canPublish) return;
    setBusy(true); setErr("");
    const r = await publishKit(team, slug, description.trim(), { layout: chosen, optionalApps: [...optional], instructions: instructions.trim() || undefined });
    if (r.ok) { toast(`Published “${slug}” as version ${r.version} for ${team.orgName}.`, { icon: "check" }); close(); return; }
    setBusy(false); setErr(r.problems.join(" ") || "The kit could not be published.");
  };
  const toggleOptional = (id: string, leave: boolean) => setOptional((s) => { const n = new Set(s); if (leave) n.add(id); else n.delete(id); return n; });

  const options = [
    ...(open ? [{ value: CURRENT, label: "This workspace, as it is now" }] : []),
    ...recipes.map((r) => ({ value: r.id, label: `Saved ${r.kind}: ${r.name}` })),
  ];

  return (
    <Dialog title="Publish as a team kit" sub={team ? `Everyone in ${team.orgName} can start a workspace from it.` : "Sign in to your organisation to publish a kit."} width={560} onClose={close} label="Publish as a team kit"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!canPublish} onClick={() => void publish()}>Publish kit</Button></>}>
      {!team?.admin && <div role="alert" style={{ fontSize: "var(--fs-body)" }}>Only an owner or admin of the organisation can publish a kit.</div>}
      {options.length > 0
        ? <Select label="What to publish" value={source} options={options} onChange={setSource} />
        : <div role="note" style={{ fontSize: "var(--fs-body)" }}>Open some apps in this workspace, or save a recipe, then publish it.</div>}
      <Field label="Kit name" value={name} onInput={setName} placeholder="design-review" autoFocus
        hint={slug ? `Published as “${slug}”. Using a name that exists adds its next version.` : "Letters, digits, - and _."} />
      {slug && team?.admin && (
        <section aria-label="Version" data-kit-version>
          <div class="lbl">Version</div>
          <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{version.value}</div>
          <div class="hint">{version.note}</div>
        </section>
      )}
      <Field label="Description (optional)" value={description} onInput={setDescription} placeholder="Our starting workspace for reviewing designs" />
      <TextArea label="Team instructions (optional)" value={instructions} onInput={setInstructions} rows={3} maxLength={MAX_KIT_INSTRUCTIONS}
        hint="Shown to a teammate before they apply the kit; they can leave it out. Do not put secrets or paths here." />
      {kit && (
        <>
          <Section title="Included in the kit">
            <ul style={{ ...KIT_LIST, listStyle: "none", paddingLeft: 0 }}>
              {kit.apps.map((a) => (
                <li key={a.appId}>
                  <Checkbox checked={optional.has(a.appId)} onChange={(v) => toggleOptional(a.appId, v)} label={`${appName(a.appId)}: teammates may leave it out`} sub={a.required === false ? "Optional" : "Required"} />
                </li>
              ))}
            </ul>
            <div>Arrangement: {describeKitLayout(kit.layout, viewName)}</div>
            {kit.instructions && <div>Team instructions: {kit.instructions.length} characters</div>}
          </Section>
          <div role="note" style={{ fontSize: "var(--fs-sm)" }}>
            {KIT_NEVER_CARRIES}
            {x && x.dropped.length > 0 && <> Also left out of this one: {x.dropped.join(", ")}.</>}
          </div>
        </>
      )}
      {x && !kit && <div role="alert">{x.problems.join(" ")}</div>}
      {kit && x && x.problems.length > 0 && <div role="alert">{x.problems.join(" ")}</div>}
      <ErrorNote error={err} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ browse, preview, apply
/** A teammate browses the organisation's kits, previews one (what is missing, what is optional) and creates a workspace. */
export function KitBrowseDialog() {
  const team = kitTeamInfo();
  const [kits, setKits] = useState<KitSummary[] | null>(null);
  const [err, setErr] = useState("");
  const [kit, setKit] = useState<KitVersion | null>(null);
  const [workspace, setWorkspace] = useState("");
  const [declined, setDeclined] = useState<{ apps: Set<string>; links: Set<string>; instructions: boolean }>({ apps: new Set(), links: new Set(), instructions: false });
  const [busy, setBusy] = useState(false);
  const created = useRef(false);
  const close = () => { kitBrowseOpen.value = false; };

  const load = () => {
    if (!team) return;
    setErr(""); setKits(null);
    listKits(team).then(setKits, (e) => setErr(explain(e)));
  };
  useEffect(load, []);

  const pick = (name: string) => {
    if (!team) return;
    setBusy(true); setErr("");
    fetchKit(team, name).then((k) => {
      setKit(k); setWorkspace(k.name); setDeclined({ apps: new Set(), links: new Set(), instructions: false }); setBusy(false);
    }, (e) => { setErr(explain(e)); setBusy(false); });
  };

  if (!team) {
    return <Dialog title="New workspace from a team kit" sub="Sign in to your organisation to see its kits." width={520} onClose={close} footer={<Button kind="primary" onClick={close}>Close</Button>}>{null}</Dialog>;
  }

  if (!kit) {
    return (
      <Dialog title="New workspace from a team kit" sub={`Starting points published by ${team.orgName}. Nothing is created until you choose one and confirm.`} width={520} onClose={close} label="Team kits"
        footer={<Button kind="ghost" onClick={close}>Close</Button>}>
        <ErrorNote error={err} />
        {err && <div><Button kind="ghost" onClick={load}>Try again</Button></div>}
        {!kits && !err && <div role="status" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}><Spinner /> Loading kits…</div>}
        {kits && kits.length === 0 && <div role="note">No kits yet. An owner or admin can publish one from the command bar: “Publish this workspace as a team kit”.</div>}
        {kits && kits.length > 0 && (
          <ul aria-label="Team kits" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "var(--sp-15)" }}>
            {kits.map((k) => (
              <li key={k.name}>
                <Button kind="ghost" disabled={busy} onClick={() => pick(k.name)} label={`Preview kit ${k.name}, version ${k.version}`}
                  style={{ width: "100%", justifyContent: "flex-start", textAlign: "left", height: "auto", padding: "var(--sp-2) var(--sp-25)", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                  <span style={{ display: "grid", minWidth: 0 }}>
                    <b>{k.name} <span class="muted">v{k.version}</span></b>
                    <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{k.description || "No description"}{k.publishedBy?.name ? ` · by ${k.publishedBy.name}` : ""}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    );
  }

  const asked: KitDeclined = { apps: [...declined.apps], links: [...declined.links], instructions: declined.instructions };
  const plan = previewKit(kit.body, workspace, asked);
  const flip = <T,>(set: Set<T>, v: T, on: boolean) => { const n = new Set(set); if (on) n.add(v); else n.delete(v); return n; };
  const links = kit.body.links ?? [];
  const create = async () => {
    setBusy(true);
    const r = await applyKit(team, kit, { workspace, declined: asked }, async () => true);
    if (r.ok) { created.current = true; close(); focusFrontView(); } else setBusy(false);
  };

  return (
    <Dialog key="preview" title={`Preview “${kit.name}”`} sub={`Version ${kit.version}${kit.description ? `: ${kit.description}` : ""}`} width={560} onClose={close} label={`Preview kit ${kit.name}`}
      footer={<><Button kind="ghost" disabled={busy} onClick={() => { setKit(null); setErr(""); }}>Back</Button><Button kind="primary" disabled={busy || plan.status === "blocked"} onClick={() => void create()}>Create workspace</Button></>}>
      <Field label="New workspace name" value={workspace} onInput={setWorkspace} onEnter={() => plan.status === "ready" && void create()} />
      {plan.status === "blocked" && (
        <Banner tone="danger" title="This kit cannot be applied yet.">
          {plan.problems.map((p) => <div key={p}>{p}</div>)}
        </Banner>
      )}
      <Section title="Apps">
        <ul style={KIT_LIST}>
          {kit.body.apps.map((a) => {
            const missing = !appById.value.get(a.appId) || appById.value.get(a.appId)?.enabled === false;
            if (a.required !== false) return <li key={a.appId}>{appName(a.appId)}: required{missing ? ", not installed here" : ""}</li>;
            return (
              <li key={a.appId} style={KIT_CHECK}>
                <Checkbox checked={!missing && !declined.apps.has(a.appId)} disabled={missing} onChange={(v) => setDeclined((d) => ({ ...d, apps: flip(d.apps, a.appId, !v) }))}
                  label={`Include ${appName(a.appId)} (optional)`} sub={missing ? "Not installed here, so it is left out" : undefined} />
              </li>
            );
          })}
        </ul>
        {plan.incompatibleHost && <div role="note">This kit needs Mini {kit.body.host?.minVersion} or newer; update Mini first.</div>}
        <div>Arrangement: {describeKitLayout(kit.body.layout, viewName)}</div>
      </Section>
      {links.length > 0 && (
        <Section title="Entry links">
          <ul style={KIT_LIST}>
            {links.map((l) => (
              <li key={l.url} style={l.optional ? KIT_CHECK : undefined}>
                {l.optional
                  ? <Checkbox checked={!declined.links.has(l.url)} onChange={(v) => setDeclined((d) => ({ ...d, links: flip(d.links, l.url, !v) }))} label={`Keep ${l.title} (optional)`} sub={l.url} />
                  : <span>{l.title} <span class="muted">{l.url}</span></span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {kit.body.instructions && (
        <Section title="Team instructions">
          <Checkbox checked={!declined.instructions} onChange={(v) => setDeclined((d) => ({ ...d, instructions: !v }))} label="Keep the team's instructions" />
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "var(--fs-sm)" }} aria-label="The team's instructions">{kit.body.instructions}</pre>
        </Section>
      )}
      <div role="note" style={{ fontSize: "var(--fs-sm)" }}>
        Creates a new workspace and switches to it. The workspace you have open is not changed. Nothing is installed or run.
        {plan.missingOptional.length > 0 && <> Not installed, left out: {names(plan.missingOptional)}.</>}
      </div>
      <ErrorNote error={err} />
    </Dialog>
  );
}

// ------------------------------------------------------------------ update
type Load = { state: "loading" } | { state: "error"; message: string } | { state: "done"; update: KitUpdate | null };

/** A workspace made from a kit has a newer version: show what would change, then Adopt or Keep current. */
export function KitUpdateDialog({ workspace }: { workspace: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const review = useRef(0);
  const reviewContext = useRef(activeContext.peek());
  const close = () => { review.current++; kitUpdateFor.value = null; };
  const run = () => {
    const id = ++review.current;
    reviewContext.current = activeContext.peek();
    setLoad({ state: "loading" });
    checkKitUpdate(workspace).then(
      (update) => { if (review.current === id) setLoad({ state: "done", update }); },
      (e) => { if (review.current === id) setLoad({ state: "error", message: explain(e) }); },
    );
  };
  useEffect(() => { run(); return () => { review.current++; }; }, [workspace]);

  const adoption = adoptionOf(workspace);
  const update = load.state === "done" ? load.update : null;
  const live = update?.available ? update : null;
  const adopt = async () => {
    if (!live || pending.current) return;
    const source = reviewContext.current;
    if (source?.workspace !== workspace || !sameContext(source, activeContext.peek())) {
      setLoad({ state: "error", message: "Switch back to the kit’s workspace and review the update again." });
      return;
    }
    pending.current = true;
    setBusy(true);
    const id = review.current;
    const target = kitUpdateFor.peek();
    let sameScope = true;
    const unsubscribe = activeContext.subscribe((context) => { if (!sameContext(context, source)) sameScope = false; });
    const open = () => review.current === id && kitUpdateFor.peek() === target;
    const ok = await adoptKitUpdate(workspace, live, () => open() && sameScope, () => {
      if (open()) setLoad({ state: "error", message: "Review the latest kit before adopting it." });
    }).finally(unsubscribe);
    pending.current = false;
    if (!open()) return;
    if (ok) close(); else setBusy(false);
  };
  const keep = () => {
    if (!live) return;
    skipKitUpdate(workspace, live.latest.version);
    toast(`Keeping version ${live.adoption.version} of “${live.latest.name}”. Version ${live.latest.version} will not be offered again.`, { icon: "check" });
    close();
  };

  useDialogKeepsFocus(".kit-update", [load.state, !!live]);
  const title = adoption ? `Update “${adoption.kit}”` : "Kit update";
  const footer = live
    ? <>
        <Button kind="ghost" disabled={busy} onClick={close}>Not now</Button>
        <Button kind="ghost" disabled={busy} onClick={keep}>Keep current</Button>
        <Button kind="primary" disabled={busy || live.plan?.status === "blocked"} onClick={() => void adopt()}>Adopt version {live.latest.version}</Button>
      </>
    : <Button kind="primary" onClick={close}>Close</Button>;

  return (
    <Dialog class="kit-update" title={title} sub={adoption ? `This workspace was made from version ${adoption.version}.` : undefined} width={560} onClose={close} label={title} footer={footer}>
      {load.state === "loading" && <div role="status" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}><Spinner /> Checking for a newer version…</div>}
      {load.state === "error" && <><ErrorNote error={load.message} /><div><Button kind="ghost" onClick={run}>Try again</Button></div></>}
      {load.state === "done" && !update && <div role="status">This workspace was not made from a kit.</div>}
      {update && !live && (
        <div role="status">
          {update.latest.version > update.adoption.version
            ? `You kept version ${update.adoption.version}. Version ${update.latest.version} will be offered again only when a newer one is published.`
            : `Up to date: version ${update.adoption.version} is the newest.`}
        </div>
      )}
      {live && <UpdateBody update={live} workspace={workspace} />}
    </Dialog>
  );
}

function UpdateBody({ update, workspace }: { update: KitUpdate; workspace: string }) {
  const { adoption, latest, diff, plan } = update;
  const stays = [
    ...adoption.declined.apps.map(appName),
    ...adoption.declined.links,
    ...(adoption.declined.instructions ? ["the team's instructions"] : []),
  ];
  return (
    <>
      <div>Version {latest.version} is available (you have {adoption.version}). Your workspace stays exactly as it is until you adopt it.</div>
      <Section title="What would change">
        {diff && diff.summary.length > 0
          ? <ul style={KIT_LIST}>{diff.summary.map((l) => <li key={l}>{l}</li>)}</ul>
          : <div>No change to the apps, arrangement or links.</div>}
        {diff?.layout.changed && <div>Arrangement: {diff.layout.from ?? "unknown"} → {diff.layout.to}</div>}
        <div>{activeWorkspaceId.value === workspace ? "The panes on screen are rearranged in place." : "It is rearranged the next time you open it."}</div>
      </Section>
      {stays.length > 0 && <div role="note">Still left out, as you chose: {stays.join(", ")}.</div>}
      {plan && plan.missingOptional.length > 0 && <div role="note">Not installed here, left out: {names(plan.missingOptional)}.</div>}
      {plan?.status === "blocked" && (
        <Banner tone="danger" title="This update cannot be applied yet.">
          {plan.problems.map((p) => <div key={p}>{p}</div>)}
        </Banner>
      )}
    </>
  );
}

// ------------------------------------------------------------------ mount
const announced = new Set<string>();

/**
 * Mounts whichever kit dialog is open, and tells the person once when the workspace in front (made from a kit) has a newer
 * version. The check only reads; the workspace is not changed until the update dialog's Adopt.
 */
export function KitMount() {
  const ws = activeWorkspaceId.value;
  const adopted = ws ? kitAdoptions.value[ws] : undefined;
  useEffect(() => {
    if (!ws || !adopted) return;
    let live = true;
    checkKitUpdate(ws).then((u) => {
      if (!live || !u?.available) return;
      const key = `${ws}:${u.latest.version}`;
      if (announced.has(key)) return;
      announced.add(key);
      toast(`A newer version of the kit “${u.latest.name}” is available for this workspace.`, { icon: "layers", action: "Review", onAction: () => { kitUpdateFor.value = ws; } });
    }, () => { /* offline or signed out: nothing to announce */ });
    return () => { live = false; };
  }, [ws, adopted?.kit, adopted?.version, adopted?.skippedVersion]);
  return (
    <>
      {kitPublishOpen.value && <KitPublishDialog />}
      {kitBrowseOpen.value && <KitBrowseDialog />}
      {kitUpdateFor.value && <KitUpdateDialog key={kitUpdateFor.value} workspace={kitUpdateFor.value} />}
    </>
  );
}
