// Settings, Privacy and data: What your apps can touch (lab "What it can touch", round twenty-one). Every app installed
// here on one map (portal.html#touch: "you see at a glance that Terminal Buddy reaches your machine and Meeting Notes
// reaches your microphone, and that nothing else is lit"). A lit tile names the apps that can reach it; a press picks it
// and lists those apps under the map, each with how it came to hold it and its own Revoke. It only shows and revokes,
// on the person's press: nothing here grants, and Undo puts back only the very grant a press took (touchMap.ts).
// Round twenty-seven: the agents too. A standing yes in the Trust ledger that lets the Agent, a guest or a harness reach a
// tile without asking lights that tile and is listed under the picked tile's apps, with Revoke and Undo where the host
// restores the very same line, and Open in the Trust ledger where it can't (touchAgents.ts). Still nothing here grants.
import { useEffect, useRef, useState } from "preact/hooks";
import type { InstalledApp } from "@mini/types";
import { Button, ErrorNote } from "@mini/kit";
import { api } from "../../api/client";
import { CapabilityMap } from "../common/CapabilityMap";
import { capabilityInfo } from "../common/capabilities";
import { humanizeId } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import {
  TOUCH_UNDO_MS, acrossApps, acrossSummary, andList, holdText, holderUndoable, revokeFromMap, tileName, touchAreas, undoMapRevoke, undoRefusal,
  type AcrossApp, type Holder, type MapRevoke, type RevokeApi,
} from "../common/touchMap";
import { ErrorState, Loading } from "../common/ui";
import {
  agentHolds, agentNames, agentRestoredText, agentRevokedText, agentSummary, holdNotes, holdWhat, withAgentLines, type AgentHold,
} from "../common/touchAgents";
import { hostLedgerLines, restoreRefusal } from "./trustLogic";
import { labTouch } from "../../state/labs";
import { apps as appsSignal, toast } from "../../state";
import { SettingGroup } from "./SettingsUi";

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/** The installed apps as the across map reads them. */
export const acrossAppsOf = (apps: readonly InstalledApp[]): AcrossApp[] =>
  apps.map((a) => ({ id: a.id, name: a.manifest?.name?.trim() || humanizeId(a.id), asked: a.manifest?.capabilities ?? [] }));

export function TouchSection(props: { navigate?: (page: string, params?: Record<string, unknown>) => void }) {
  if (!labTouch.value) return null;
  return <TouchAcross navigate={props.navigate} />;
}

/** A revoke a moment ago, shown in the list with its Undo while the window lasts. */
interface Recent { appId: string; name: string; cap: string; r: MapRevoke; undoing?: boolean }

/** An agent's yes revoked a moment ago, shown with its Undo while the window lasts. */
interface RecentAgent { hold: AgentHold; undoing?: boolean }

type TouchApi = RevokeApi & Pick<typeof api, "apps" | "grants"> & Partial<Pick<typeof api, "trust">>;

export function TouchAcross(props: { navigate?: (page: string, params?: Record<string, unknown>) => void; api?: TouchApi; notify?: Notify }) {
  const client: TouchApi = props.api ?? api;
  const notify: Notify = props.notify ?? ((t, o) => { toast(t, o); });
  const data = useLoad(async () => {
    // The agents' yeses are read beside the apps; a host without the ledger (null) or a failed read leaves the apps' map as it was.
    const [apps, grants, trust] = await Promise.all([
      client.apps(), client.grants(),
      client.trust ? client.trust().then((t) => ({ lines: t?.lines ?? null, failed: false }), () => ({ lines: null, failed: true })) : Promise.resolve({ lines: null, failed: false }),
    ]);
    return { apps, grants, trust };
  }, [appsSignal.value]);
  const [picked, setPicked] = useState<string>();
  const [recent, setRecent] = useState<Recent[]>([]);
  const [recentAgents, setRecentAgents] = useState<RecentAgent[]>([]);
  const spentLines = useRef(new Set<string>());
  const act = useAction();
  const spent = useRef(new WeakSet<MapRevoke>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  if (!data.data) {
    return (
      <SettingGroup id="touch-across" title="What your apps can touch">
        {data.error ? <ErrorState error={data.error} cause={data.cause} onRetry={data.reload} title="Mini cannot read what your apps can reach" safe="Nothing your apps can reach was changed." /> : <Loading rows={3} />}
      </SettingGroup>
    );
  }

  const across = acrossApps(acrossAppsOf(data.data.apps), data.data.grants);
  const areas = touchAreas(across.lines);
  const holds = data.data.trust.lines ? agentHolds(hostLedgerLines(data.data.trust.lines, Date.now())) : {};
  const holders: Record<string, string[]> = {};
  for (const c of Object.values(across.byCap)) if (c.holders.length) holders[c.id] = c.holders.map((h) => h.name);
  for (const [id, hs] of Object.entries(holds)) holders[id] = [...(holders[id] ?? []), ...agentNames(hs)];
  const cap = picked ? across.byCap[picked] : undefined;

  const dropAgent = (lineId: string) => setRecentAgents((cur) => cur.filter((x) => x.hold.line.id !== lineId));
  const undoAgent = async (x: RecentAgent) => {
    const id = x.hold.line.id;
    if (spentLines.current.has(id)) return;
    spentLines.current.add(id);
    setRecentAgents((cur) => cur.map((y) => (y.hold.line.id === id ? { ...y, undoing: true } : y)));
    act.setError(undefined);
    try {
      // Restore puts back the very line the press struck (same limits and end); the host refuses one that ended meanwhile.
      await client.restoreTrust(id);
      notify(agentRestoredText(x.hold));
    } catch (e) {
      act.setError(restoreRefusal(e) ?? undoRefusal(e));
    }
    dropAgent(id);
    void data.reload();
  };
  const revokeAgent = async (hold: AgentHold) => {
    if (hold.revoke !== "undo") return;
    const id = hold.line.id;
    const r = await act.run(() => client.revokeTrust(id));
    if (r === undefined) { void data.reload(); return; }
    spentLines.current.delete(id);
    const x: RecentAgent = { hold };
    setRecentAgents((cur) => [...cur.filter((y) => y.hold.line.id !== id), x]);
    const t = setTimeout(() => { timers.current.delete(t); dropAgent(id); }, TOUCH_UNDO_MS);
    timers.current.add(t);
    notify(agentRevokedText(hold), { action: "Undo", onAction: () => { void undoAgent(x); }, ttl: TOUCH_UNDO_MS });
    void data.reload();
  };

  const drop = (r: MapRevoke) => setRecent((cur) => cur.filter((x) => x.r !== r));
  const undo = async (x: Recent) => {
    if (!x.r.undoable || spent.current.has(x.r)) return;
    spent.current.add(x.r);
    setRecent((cur) => cur.map((y) => (y.r === x.r ? { ...y, undoing: true } : y)));
    act.setError(undefined);
    try {
      await undoMapRevoke(client, x.r);
      notify(`${x.name} can reach ${tileName(x.cap)} again`);
    } catch (e) {
      act.setError(undoRefusal(e));
    }
    drop(x.r);
    void data.reload();
  };
  const revoke = async (id: string, h: Holder) => {
    const r = await act.run(() => revokeFromMap(client, h.grants, id));
    // A revoke that failed may still have taken something; show what the host holds now, not what it held before.
    if (!r) { void data.reload(); return; }
    const x: Recent = { appId: h.appId, name: h.name, cap: id, r };
    setRecent((cur) => [...cur.filter((y) => !(y.appId === h.appId && y.cap === id)), x]);
    const t = setTimeout(() => { timers.current.delete(t); drop(r); }, TOUCH_UNDO_MS);
    timers.current.add(t);
    const said = `${h.name} can no longer reach ${tileName(id)}`;
    if (r.undoable) notify(said, { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    else notify(`${said}. ${h.how === "install" ? "Allowed when it was installed, so there is no undo here" : "There is no undo here"}.`);
    void data.reload();
  };

  return (
    <SettingGroup id="touch-across" title="What your apps can touch" sub="Every app installed here, on one map. Press a lit area to see which apps can reach it." data-testid="touch-across">
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="touch-across-summary">{[...acrossSummary(areas, across.apps), ...agentSummary(holds)].join(" ")}</p>
        {data.data.trust.failed && <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="touch-agents-unread">Mini couldn't read the yeses you gave agents, so this map shows apps only.</p>}
        <CapabilityMap lines={withAgentLines(across.lines, holds)} title="Across your apps" holders={holders} picked={picked}
          onPick={(id) => setPicked((p) => (p === id ? undefined : id))} />
        {act.error && <ErrorNote error={act.error} />}
        {picked && (
          <Picked id={picked} holders={cap?.holders ?? []} refused={cap?.refused ?? []} busy={act.busy}
            recent={recent.filter((x) => x.cap === picked)}
            agents={holds[picked] ?? []} recentAgents={recentAgents.filter((x) => x.hold.cap === picked)}
            onAgentRevoke={(h) => { void revokeAgent(h); }} onAgentUndo={(x) => { void undoAgent(x); }}
            onOpenLine={props.navigate ? (line) => props.navigate?.("settings", { section: "agent", row: "trust", line }) : undefined}
            onRevoke={(h) => { void revoke(picked, h); }} onUndo={(x) => { void undo(x); }}
            onOpen={props.navigate ? (appId) => props.navigate?.("library", { appId }) : undefined}
            onClose={() => setPicked(undefined)} />
        )}
      </div>
    </SettingGroup>
  );
}

/** The picked tile's apps: each with how it holds the access and a Revoke of its own (automatic ones have none). */
function Picked(props: {
  id: string; holders: readonly Holder[]; refused: readonly { appId: string; name: string }[]; busy: boolean; recent: readonly Recent[];
  onRevoke: (h: Holder) => void; onUndo: (x: Recent) => void; onOpen?: (appId: string) => void; onClose: () => void;
  agents?: readonly AgentHold[]; recentAgents?: readonly RecentAgent[];
  onAgentRevoke?: (h: AgentHold) => void; onAgentUndo?: (x: RecentAgent) => void; onOpenLine?: (lineId: string) => void;
}) {
  const name = tileName(props.id);
  const sentence = capabilityInfo(props.id).sentence;
  const hid = `touch-picked-${props.id.replace(/[^a-z0-9]/gi, "-")}`;
  const gone = props.recent.filter((x) => !props.holders.some((h) => h.appId === x.appId));
  // An app revoked a moment ago has its own row with Undo; it joins "not allowed now" once that row goes.
  const refused = props.refused.filter((r) => !gone.some((x) => x.appId === r.appId));
  return (
    <section class="cmap-says" aria-labelledby={hid} data-testid="touch-picked" data-cap={props.id}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)" }}>
        <div class="cmap-says-h" id={hid} style={{ flex: 1 }}>{props.holders.length ? `Apps that can reach ${name}` : `No app can reach ${name} now`}</div>
        <Button size="sm" onClick={props.onClose} label={`Close the list for ${name}`}>Close</Button>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", marginBottom: "var(--sp-1)" }}>{sentence}.</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list">
        {props.holders.map((h) => (
          <li key={h.appId} data-testid="touch-holder" data-app={h.appId} style={{ alignItems: "center" }}>
            <span class="cmap-says-text" style={{ flex: 1 }}>
              <span style={{ fontWeight: "var(--fw-semibold)" }}>{h.name}</span>
              <span class="cmap-says-notes">{holdText(h)}</span>
            </span>
            {props.onOpen && <Button size="sm" onClick={() => props.onOpen?.(h.appId)} label={`Open ${h.name}'s page in the Library`}>Open</Button>}
            {/* Every Revoke on this map comes with Undo; an install or dev-folder grant has none, so it is revoked from the app's own Library page. */}
            {h.how !== "auto" && holderUndoable(h) && (
              <Button size="sm" disabled={props.busy} onClick={() => props.onRevoke(h)} label={`Revoke ${name} for ${h.name}`}>Revoke</Button>
            )}
          </li>
        ))}
        {gone.map((x) => (
          <li key={`gone-${x.appId}`} data-testid="touch-revoked" data-app={x.appId} style={{ alignItems: "center" }}>
            <span class="cmap-says-text muted" style={{ flex: 1 }}>
              <span>{x.name}</span>
              <span class="cmap-says-notes">{x.r.undoable ? "Revoked." : "Revoked. There is no undo here."}</span>
            </span>
            {x.r.undoable && <Button size="sm" disabled={x.undoing} onClick={() => props.onUndo(x)} label={`Undo: allow ${name} for ${x.name} again`}>{x.undoing ? "Undoing…" : "Undo"}</Button>}
          </li>
        ))}
        {refused.length > 0 && (
          <li data-testid="touch-refused">
            <span class="cmap-says-text muted">Asked for it and not allowed now: {andList(refused.map((r) => r.name))}.</span>
          </li>
        )}
      </ul>
      <AgentList name={name} agents={props.agents ?? []} recent={props.recentAgents ?? []} busy={props.busy}
        onRevoke={props.onAgentRevoke} onUndo={props.onAgentUndo} onOpenLine={props.onOpenLine} />
    </section>
  );
}

/**
 * The picked tile's agents: each standing yes that lets one reach it without asking, what it allows, how long, how much it
 * was used, and Revoke with Undo where the host puts back the very same line. A harness's yes ends its conversation when
 * struck, and an organisation's is not the person's to strike, so those open the Trust ledger instead of a Revoke here.
 */
function AgentList(props: {
  name: string; agents: readonly AgentHold[]; recent: readonly RecentAgent[]; busy: boolean;
  onRevoke?: (h: AgentHold) => void; onUndo?: (x: RecentAgent) => void; onOpenLine?: (lineId: string) => void;
}) {
  const gone = props.recent.filter((x) => !props.agents.some((h) => h.line.id === x.hold.line.id));
  if (!props.agents.length && !gone.length) return null;
  return (
    <div data-testid="touch-agents" style={{ marginTop: "var(--sp-2)" }}>
      <div class="cmap-says-h">Agents allowed without asking</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list">
        {props.agents.map((h) => (
          <li key={h.line.id} data-testid="touch-agent" data-line={h.line.id} style={{ alignItems: "center" }}>
            <span class="cmap-says-text" style={{ flex: 1 }}>
              <span style={{ fontWeight: "var(--fw-semibold)" }}>{h.name}</span>
              <span class="cmap-says-notes">{holdWhat(h)} {holdNotes(h)}</span>
            </span>
            {h.revoke !== "undo" && props.onOpenLine && (
              <Button size="sm" onClick={() => props.onOpenLine?.(h.line.id)} label={`Open ${h.name}'s yes for ${props.name} in the Trust ledger`}>Open</Button>
            )}
            {h.revoke === "undo" && props.onRevoke && (
              <Button size="sm" disabled={props.busy} onClick={() => props.onRevoke?.(h)} label={`Revoke ${h.name}'s yes for ${props.name}`}>Revoke</Button>
            )}
          </li>
        ))}
        {gone.map((x) => (
          <li key={`gone-${x.hold.line.id}`} data-testid="touch-agent-revoked" data-line={x.hold.line.id} style={{ alignItems: "center" }}>
            <span class="cmap-says-text muted" style={{ flex: 1 }}>
              <span>{x.hold.name}</span>
              <span class="cmap-says-notes">Revoked. It will ask before it uses {props.name} again.</span>
            </span>
            {props.onUndo && <Button size="sm" disabled={x.undoing} onClick={() => props.onUndo?.(x)} label={`Undo: put back ${x.hold.name}'s yes for ${props.name}`}>{x.undoing ? "Undoing…" : "Undo"}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
