// What joining an organisation did, on screen (flows ACC-03, ACC-04, ACC-06): "You joined Acme as Member", what the
// organisation's template installed, its suggested apps each with Add or Skip (Skip unless the person presses Add; Add
// opens the usual install flow with its scope and permission prompts), and "Sidebar updated: N apps added".
// Shown in first run's Managed step, and outside first run once per workspace, from a toast, when the host reports that
// it applied the template (state/orgJoinStore.ts). Model in state/orgJoin.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree, InstalledApp } from "@mini/types";
import { Button, Dialog, ErrorNote, Icon, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";
import { installSource } from "../library/logic";
import { AppIcon } from "./ui";
import { useLoad } from "./hooks";
import { findActive } from "./scopes";
import { activeWorkspaceId, appById, catalogVersion, contexts, isRuntimeWindow, onboarded, refreshApps, toast } from "../../state/store";
import {
  choiceOf, joinedLine, resultFor, sameWorkspace, sidebarSummary, suggestedApps, templateLine,
  type SuggestChoice, type SuggestableEntry,
} from "../../state/orgJoin";
import { joinAppsFor, markOffered, templateResults, wasOffered } from "../../state/orgJoinStore";

/** How long to wait before marking the template install report as unconfirmed. */
export const TEMPLATE_WAIT_MS = 8000;

/** The organisation and role of the workspace, from the contexts tree. */
export function orgOf(tree: ContextsTree | null | undefined, workspace: string): { name: string; role?: string } | undefined {
  for (const a of tree?.accounts ?? []) for (const o of a.orgs) {
    if (o.workspaces.some((w) => sameWorkspace(w.id, workspace))) return { name: o.name, role: o.role };
  }
  const f = findActive(tree ?? undefined);
  return f?.orgName && sameWorkspace(tree?.active.workspace, workspace) ? { name: f.orgName, role: f.orgRole } : undefined;
}

function joinContext(tree: ContextsTree | null | undefined, workspace: string): string | undefined {
  const active = tree?.active;
  if (!workspace || active?.workspace !== workspace || !active.account || !active.org) return;
  const account = tree?.accounts.find(row => row.id === active.account);
  if (account?.status !== "online" || !account.user.id) return;
  return JSON.stringify([active.account, account.user.id, active.org, workspace]);
}

/** The joined line, the template line, the suggested apps and the sidebar count, for one workspace. */
export function JoinResult({ workspace }: { workspace: string }) {
  const scope = joinContext(contexts.value, workspace);
  return scope ? <ScopedJoinResult key={scope} workspace={workspace} scope={scope} />
    : <p role="status">Open the joined workspace to review its apps.</p>;
}

function ScopedJoinResult({ workspace, scope }: { workspace: string; scope: string }) {
  const current = () => joinContext(contexts.peek(), workspace) === scope;
  const result = resultFor(templateResults.value, workspace);
  const [waiting, setWaiting] = useState(true);
  useEffect(() => { const t = setTimeout(() => setWaiting(false), TEMPLATE_WAIT_MS); return () => clearTimeout(t); }, [workspace]);
  useEffect(() => { if (result) markOffered(workspace); }, [workspace, !!result]);
  const org = orgOf(contexts.value, workspace);
  const joined = joinedLine(org?.name, org?.role);
  const catalogRevision = catalogVersion.value;
  const catalog = useLoad(async () => {
    if (!current()) throw new Error("The joined workspace is no longer active.");
    const revision = catalogVersion.peek();
    const rows = await api.catalog() as SuggestableEntry[];
    if (!current()) throw new Error("The joined workspace is no longer active.");
    return { revision, rows };
  }, [catalogRevision, workspace]);
  const checkingCatalog = catalog.loading || (!catalog.error && catalog.data?.revision !== catalogRevision);
  const visibleCatalog = checkingCatalog || catalog.error || catalog.data?.revision !== catalogRevision ? undefined : catalog.data;
  const latestOffer = useRef(visibleCatalog);
  latestOffer.current = visibleCatalog;
  const retrying = useRef(false);
  const latestError = useRef(catalog.error);
  latestError.current = catalog.error;
  const canChoose = () => current() && catalogVersion.peek() === catalogRevision &&
    !!visibleCatalog && latestOffer.current === visibleCatalog && !retrying.current;
  const retryCatalog = async () => {
    if (!current() || catalogVersion.peek() !== catalogRevision || checkingCatalog ||
        !catalog.error || latestError.current !== catalog.error || retrying.current) return;
    retrying.current = true;
    try { await catalog.reload(); } finally { retrying.current = false; }
  };
  const nameOf = (id: string) => appById.value.get(id)?.manifest.name ?? visibleCatalog?.rows.find((e) => e.packageId === id)?.name ?? id;
  return (
    <div class="join-result" data-join-result style={{ display: "grid", gap: "var(--sp-2)" }}>
      {joined && <p style={{ margin: 0 }}>{joined}</p>}
      <p role="status" style={{ margin: 0 }} data-template-line>{templateLine(result, nameOf, waiting)}</p>
      <SuggestedApps workspace={workspace} current={current} canChoose={canChoose} catalog={visibleCatalog?.rows ?? []}
        loading={checkingCatalog} error={catalog.error} onRetry={() => void retryCatalog()} fromEvent={result?.suggested ?? []} templateInstalled={result?.installed} nameOf={nameOf} />
    </div>
  );
}

/** Suggested apps beside the required ones: Add opens the install flow for that app; Skip (the default) adds nothing. */
export function SuggestedApps(p: {
  workspace: string; current: () => boolean; canChoose: () => boolean; catalog: SuggestableEntry[]; loading?: boolean; error?: string;
  onRetry: () => void; fromEvent: readonly string[];
  templateInstalled?: readonly string[]; nameOf: (id: string) => string;
}) {
  const [choices, setChoices] = useState<Record<string, SuggestChoice>>({});
  const [adding, setAdding] = useState<SuggestableEntry | undefined>();
  const added = Object.entries(choices).filter(([, c]) => c === "added").map(([id]) => id);
  // A row stays on screen after its app is added here, so the person sees Added where they pressed Add.
  const mine = new Set(added);
  const installedIds = new Set([...appById.value.keys()].filter((id) => !mine.has(id)));
  const rows = suggestedApps(p.catalog.map((e) => (mine.has(e.packageId) ? { ...e, installed: false } : e)), installedIds, p.fromEvent);
  const catalogIds = new Set(p.catalog.map(entry => entry.packageId));
  const withoutOffer = p.loading || p.error ? [] : [...new Set(p.fromEvent)].filter(id =>
    !catalogIds.has(id) && !installedIds.has(id) && !mine.has(id));
  const set = (id: string, c: SuggestChoice) => setChoices((x) => ({ ...x, [id]: c }));
  const done = (e: SuggestableEntry, app?: InstalledApp) => {
    if (!p.current()) return;
    set(e.packageId, app ? "added" : "skip");
    setAdding(undefined);
    if (app) void refreshApps();
  };
  return (
    <section aria-label="Suggested apps" style={{ display: "grid", gap: "var(--sp-15)" }}>
      <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>Suggested apps</div>
      {p.loading ? <div class="muted" role="status">Reading your organisation's suggestions…</div>
        : p.error ? <><ErrorNote error={`Mini could not read the suggested apps: ${p.error}`} />
          <Button size="sm" onClick={p.onRetry}>Retry suggested apps</Button></>
        : !rows.length ? (withoutOffer.length ? null : <div class="muted">Your organisation suggests no other apps for this workspace.</div>)
        : (
          <ul class="onb-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((e) => {
              const c = choiceOf(choices, e.packageId);
              return (
                <li key={e.packageId} class="onb-prov" data-suggested={e.packageId}>
                  <AppIcon icon={e.icon} appId={e.packageId} name={e.name} size={24} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{e.name}</div>
                    <div class="muted ell" style={{ fontSize: "var(--fs-sm)" }}>{e.description || "Suggested by your organisation"}</div>
                  </div>
                  {c === "added"
                    ? <span class="muted" style={{ fontSize: textPx(12), display: "inline-flex", gap: "var(--sp-1)", alignItems: "center" }}><Icon name="check" size={12} />Added</span>
                    : (
                      <fieldset aria-label={`${e.name}: add or skip`} style={{ display: "inline-flex", gap: "var(--sp-1)", flex: "none", border: "none", margin: 0, padding: 0, minWidth: 0 }}>
                        <Button size="sm" kind={c === "skip" ? "primary" : ""} pressed={c === "skip"} disabled={!!adding} onClick={() => { if (p.canChoose()) set(e.packageId, "skip"); }} label={`Skip ${e.name}`}>Skip</Button>
                        <Button size="sm" pressed={false} disabled={!!adding} onClick={() => { if (p.canChoose()) { set(e.packageId, "adding"); setAdding(e); } }} label={`Add ${e.name}`}>Add</Button>
                      </fieldset>
                    )}
                </li>
              );
            })}
          </ul>
        )}
      {withoutOffer.length > 0 && <ul aria-label="Suggested apps without a catalog offer" class="muted">
        {withoutOffer.map(id => <li key={id}><strong>{p.nameOf(id)}</strong> · Not offered in this workspace’s catalog. Ask your admin about availability.</li>)}
      </ul>}
      {p.templateInstalled && <div role="status" data-sidebar-summary style={{ fontSize: "var(--fs-sm)" }}>{sidebarSummary(p.templateInstalled, added, p.nameOf)}</div>}
      {adding && p.current() && (
        <InstallFlow target={{ source: installSource(adding), name: adding.name, icon: adding.icon, category: adding.category }} tree={contexts.value ?? undefined}
          onDone={(app) => done(adding, app)} onClose={() => done(adding)} toast={(t) => { if (p.current()) toast(t); }} />
      )}
    </section>
  );
}

/** Outside first run: the joined workspace's apps, in a dialog opened from the toast. */
export function JoinAppsDialog({ workspace }: { workspace: string }) {
  const close = () => { joinAppsFor.value = null; };
  const org = orgOf(contexts.value, workspace);
  return (
    <Dialog title={org ? `Apps from ${org.name}` : "Apps from your organisation"} sub="Required apps are installed for you. Add any suggested app you want; the rest are skipped."
      width={560} onClose={close} label="Apps from your organisation" footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <JoinResult workspace={workspace} />
    </Dialog>
  );
}

/**
 * Tells the person once per workspace what the organisation's template did when its workspace first opened here, with
 * Review for the suggested apps. First run's Managed step shows the same thing in place, so nothing is said until then.
 */
export function JoinAppsMount() {
  const ws = activeWorkspaceId.value;
  const result = resultFor(templateResults.value, ws);
  // The main window says it; a pop-out window shows the same workspace and would say it twice.
  const done = onboarded.value && !isRuntimeWindow;
  const scope = joinContext(contexts.value, ws);
  const offer = useRef({ scope });
  if (offer.current.scope !== scope) offer.current = { scope };
  const activeOffer = offer.current;
  const openedOffer = useRef<typeof activeOffer>();
  const opened = joinAppsFor.value;
  const show = opened === ws && !!scope && openedOffer.current === activeOffer;
  useLayoutEffect(() => {
    if (opened && !show && joinAppsFor.peek() === opened) joinAppsFor.value = null;
  }, [opened, show]);
  useEffect(() => {
    if (!done || !scope || !result || wasOffered(ws)) return;
    const missing = result.suggested.filter((id) => !appById.peek().has(id));
    if (!result.installed.length && !missing.length) return;
    markOffered(ws);
    const name = (id: string) => appById.peek().get(id)?.manifest.name ?? id;
    const line = result.installed.length ? templateLine(result, name, false) : "Your organisation suggests apps for this workspace.";
    toast(line, missing.length ? { icon: "grid", action: "Review", onAction: () => {
      if (offer.current !== activeOffer || joinContext(contexts.peek(), ws) !== scope) return;
      openedOffer.current = activeOffer;
      joinAppsFor.value = ws;
    } } : { icon: "check" });
  }, [ws, result?.at, done, scope]);
  return show && !isRuntimeWindow ? <JoinAppsDialog key={scope} workspace={ws} /> : null;
}
