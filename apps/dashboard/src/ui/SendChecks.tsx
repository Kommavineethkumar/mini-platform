import { Button, Disclosure } from "@mini/kit";
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useRef, useState } from "preact/hooks";

type Navigation = Pick<typeof mini, "cap" | "context" | "on" | "onActive">;
const destinations = [
  { id: "agent", name: "Agent", appId: "dev.mini.agent", viewId: "agent-send-checks" },
  { id: "browser", name: "Browser", appId: "dev.mini.browser", viewId: "packet-send-checks" },
  { id: "playbooks", name: "Playbook", appId: "dev.mini.agent", viewId: "playbook-checks" },
  { id: "invites", name: "Portal", appId: "dev.mini.portal", viewId: "invite-batch-checks" },
] as const;

function scope(nav: Navigation) {
  try {
    const { account, org, workspace, project } = nav.context ?? {};
    return isTeamWorkspace({ account, workspace }) ? JSON.stringify([account, org, workspace, project]) : "";
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "not_ready") throw error;
    return "";
  }
}

const sources = [
  { kind: "browser", op: "readPacketCheck", copy: {
    idle: "",
    loading: "Checking saved Browser status…",
    pending: "A saved Browser item needs a check before it is sent.",
    clear: "No saved Browser item needs a check here.",
    unknown: "No status yet for saved Browser items in this project.",
    unavailable: "Saved Browser status is unavailable in this project.",
    timeout: "Browser status check timed out.",
    unsupported: "This version of Mini can’t show saved Browser status here.",
  } },
  { kind: "agent", op: "readAgentCheck", copy: {
    idle: "",
    loading: "Checking Agent plan status…",
    pending: "An Agent plan needs a check before it is sent.",
    clear: "Agent status isn’t known here. Open Agent checks for older sends.",
    unknown: "Agent status isn’t known here. Open Agent checks for older sends.",
    unavailable: "Agent plan status is unavailable in this project.",
    timeout: "Agent status check timed out.",
    unsupported: "This version of Mini can’t show Agent plan status here.",
  } },
  { kind: "playbooks", op: "readPlaybookCheck", copy: {
    idle: "",
    loading: "Checking saved playbook status…",
    pending: "A saved playbook check is pending.",
    clear: "Playbook status isn’t known here. Open Playbook checks to see your saved checks.",
    unknown: "Playbook status isn’t known here. Open Playbook checks to see your saved checks.",
    unavailable: "Playbook status is unavailable in this project.",
    timeout: "Playbook status check timed out.",
    unsupported: "This version of Mini can’t show saved playbook status here.",
  } },
] as const;
type Source = typeof sources[number]["kind"];
type Status = keyof (typeof sources)[number]["copy"] | "preparation";

function CheckStatuses({ nav, ownerScope, onPending }: { nav: Navigation; ownerScope: string; onPending?: (n: number) => void }) {
  const [active, setActive] = useState(false);
  const [status, setStatus] = useState<Record<Source, Status>>({ agent: "idle", browser: "idle", playbooks: "idle" });
  const [refresh, setRefresh] = useState(0);
  const unsupported = useRef(new Set<Source>());
  useEffect(() => nav.onActive(setActive), [nav]);
  useEffect(() => {
    const context = nav.context;
    if (!active || scope(nav) !== ownerScope || !context?.org || !context.project) return;
    let live = true;
    const current = () => live && scope(nav) === ownerScope;
    const update = (source: Source, value: Status) => setStatus(prev => ({ ...prev, [source]: value }));
    const pending = new Set(sources.filter(({ kind }) => !unsupported.current.has(kind)).map(({ kind }) => kind));
    if (!pending.size) return;
    const deadline = setTimeout(() => {
      if (current()) for (const kind of pending) update(kind, "timeout");
      pending.clear();
    }, 5_000);
    const settled = (kind: Source) => {
      if (!current() || !pending.delete(kind)) return false;
      if (!pending.size) clearTimeout(deadline);
      return true;
    };
    for (const { kind, op } of sources) {
      if (!pending.has(kind)) continue;
      update(kind, "loading");
      void nav.cap<{ status?: unknown }>("shell.views", op, { expectedContext: { ...context } })
        .then(reply => {
          if (!settled(kind)) return;
          const result = reply?.status;
          update(kind, result === "pending" || result === "clear" || result === "unknown"
            || (kind === "browser" && result === "preparation") ? result : "unavailable");
        }, (error: { code?: string } | null) => {
          if (!settled(kind)) return;
          if (error?.code === "not_found") unsupported.current.add(kind);
          update(kind, unsupported.current.has(kind) ? "unsupported" : "unavailable");
        });
    }
    return () => { live = false; clearTimeout(deadline); };
  }, [active, nav, ownerScope, refresh]);
  // How many kinds wait on a check: the folded row opens itself and says so.
  const waiting = sources.filter(({ kind }) => status[kind] === "pending" || status[kind] === "preparation").length;
  useEffect(() => { onPending?.(waiting); }, [waiting]);
  useEffect(() => () => onPending?.(0), []);

  return <div>
    {sources.map(({ kind, copy }) => {
      const value = status[kind];
      return <p key={kind} class="muted" role="status">{value === "preparation"
        ? "A saved Browser item preparation needs a check." : copy[value]}</p>;
    })}
    <Button size="sm" disabled={!active || sources.some(({ kind }) => status[kind] === "loading")}
      onClick={() => {
        // Keep automatic reads quiet on older hosts, but let an explicit refresh discover an update.
        unsupported.current.clear();
        setRefresh(n => n + 1);
      }}>Refresh check status</Button>
  </div>;
}

/** Read only app-owned status flags. The apps themselves check the exact receipts. */
export function SendChecks({ nav = mini }: { nav?: Navigation }) {
  const [ownerScope, setOwnerScope] = useState(() => scope(nav));
  const [contextEpoch, setContextEpoch] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string>();
  const [waiting, setWaiting] = useState(0);
  // The person's own fold or unfold; null follows the state (open while a check waits or a message shows).
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  useEffect(() => { setUnfolded(null); }, [waiting, message]);
  const request = useRef(0);
  const active = useRef<number>();
  useEffect(() => {
    const off = nav.on("context", () => {
      request.current++;
      active.current = undefined;
      setOwnerScope(scope(nav)); setContextEpoch(n => n + 1); setMessage(""); setBusy(undefined);
    });
    return () => { request.current++; active.current = undefined; off(); };
  }, [nav]);
  // No Portal-scoped playbook destination outside a project. Read the context only once the SDK is ready.
  const inOrg = !!ownerScope && scope(nav) === ownerScope && !!nav.context?.org;
  const inProject = inOrg && !!nav.context?.project;
  const available = (kind: typeof destinations[number]["id"]) =>
    kind === "invites" ? inOrg : kind === "playbooks" ? inProject : true;
  const open = async (target: typeof destinations[number]) => {
    if (!ownerScope || ownerScope !== scope(nav) || active.current !== undefined || !available(target.id)) return;
    const subject = target.id === "invites" ? "Invitation checks" : target.id === "playbooks" ? "Playbook checks" : `${target.name} send checks`;
    const appName = target.id === "playbooks" ? "Agent" : target.name;
    const id = ++request.current;
    active.current = id;
    setBusy(target.id); setMessage("");
    const current = () => id === request.current && scope(nav) === ownerScope;
    try {
      // Older hosts reject this operation rather than opening a different pane.
      const result = await nav.cap<{ appId?: string; viewId?: string }>("shell.views", "openHere", {
        appId: target.appId, viewId: target.viewId,
        expectedContext: { ...nav.context },
      });
      if (current() && (result?.appId !== target.appId || result.viewId !== target.viewId)) {
        setMessage(`Mini couldn’t open ${subject} in this workspace.`);
      }
    } catch (error) {
      if (current()) {
        const code = (error as { code?: string } | null)?.code;
        setMessage(code === "not_found" ? `${subject} aren’t available here. Update Mini or install the latest ${appName} to use them.`
          : `Mini couldn’t open ${subject} in this workspace.`);
      }
    } finally {
      if (active.current === id) active.current = undefined;
      if (current()) setBusy(undefined);
    }
  };
  if (!ownerScope || ownerScope !== scope(nav)) return null;
  // Folded at rest, below the grid. It opens itself while a check waits or a message needs reading; the body stays mounted,
  // so the status reads go on while it is folded.
  return <section class="setup-wrap send-checks" aria-label="Needs a check">
    <Disclosure title={waiting ? `Checks before sending · ${waiting} waiting` : "Checks before sending"}
      open={unfolded ?? (waiting > 0 || !!message)} onToggle={setUnfolded}>
      <p class="muted">Open a private check in its app. Nothing is sent or run from Dashboard.</p>
      {inProject && <CheckStatuses key={`${ownerScope}:${contextEpoch}`} nav={nav} ownerScope={ownerScope} onPending={setWaiting} />}
      <div class="row-c">{destinations.filter(target => available(target.id)).map(target =>
        <Button key={target.id} size="sm" disabled={!!busy} onClick={() => void open(target)}>Open {target.id === "invites" ? "invitation" : target.name} checks</Button>)}</div>
      {message && <p role="status">{message}</p>}
    </Disclosure>
  </section>;
}
