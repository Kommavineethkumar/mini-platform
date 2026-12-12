// What it can touch, from the pane (Labs `labs.touch`, round sixty-three; frame/PaneTouch.tsx opens it). The app's installed
// map, over the pane it runs in, in the map's compact form (portal.html#touch: "In a split pane it shrinks to the compact
// 2-column form"): lit for what the app holds now, amber when sensitive, with when an agent last used each tile, one line on
// what agents may do in the app without asking (the Trust ledger's yeses, read only), and Open in Library to manage the rest.
// A press on a lit tile revokes it through the same path as the app's Library page (CapabilityMap.tsx `useMapRevoke`), so a
// revoke Mini can put back keeps its 10-minute put-back and shows on the Library page and in Settings too; an install or
// dev-folder grant says there is no undo here, as everywhere else. Nothing here grants, widens or allows anything new.
import type { ActivityEvent, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api } from "../api/client";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../pages/common/CapabilityMap";
import { agentUse, heldLines, heldSince, lastUsedByAgent, type RevokeApi } from "../pages/common/touchMap";
import { useLoad } from "../pages/common/hooks";
import { hostLedgerLines } from "../pages/settings/trustLogic";
import { appAgentSummary, appAgentYeses } from "../pages/library/appAgentYeses";
import { openCore, toast } from "../state/store";
import "../pages/common/touchMap.css";

/** What the sheet reads and the one change it can make (a revoke and its put-back). Nothing that grants is here. */
export type PaneTouchApi = RevokeApi & {
  app: (id: string) => Promise<InstalledApp & { grants: Grant[] }>;
  activity: (f: { app?: string; q?: string; limit?: number }) => Promise<ActivityEvent[]>;
  trust: () => Promise<{ lines: HostTrustLine[] } | null>;
};

/** The line under the title. */
export const PANE_TOUCH_SUB = "Press a lit area to revoke it. Where Mini can put it back, Undo lasts 10 minutes. Nothing here allows anything new.";

/** What agents may do in the app without asking, in one line, or nothing when the ledger can't be read. */
export function paneAgentLine(lines: readonly HostTrustLine[] | null | undefined, a: Pick<InstalledApp, "id" | "manifest">, now = Date.now()): string | undefined {
  if (!lines) return undefined;
  const actions = a.manifest.actions ?? [];
  const yeses = appAgentYeses(hostLedgerLines([...lines], now), a.id, actions);
  if (!yeses.length) return `No yes you gave lets an agent use ${a.manifest.name} without asking.`;
  return `${appAgentSummary(yeses, a.manifest.name, actions.length)} You can take them back in the Library.`;
}

export function PaneTouchSheet(props: { appId: string; onClose: () => void; api?: PaneTouchApi; notify?: MapNotify; openLibrary?: (appId: string) => void }) {
  const client: PaneTouchApi = props.api ?? api;
  const notify: MapNotify = props.notify ?? ((t, o) => { toast(t, o); });
  const app = useLoad(() => client.app(props.appId), [props.appId]);
  const a = app.data;
  const name = a?.manifest.name ?? "This app";
  const mapRevoke = useMapRevoke({ api: client, grants: a?.grants ?? [], appId: props.appId, appName: name, notify, reload: () => { void app.reload(); } });
  // The host logs `capability.call` only for an agent's calls, so this is "last used by an agent" and agent use in 30 days.
  const use = useLoad(() => client.activity({ app: props.appId, q: "capability.call", limit: 1000 })
    .then((rows) => ({ last: lastUsedByAgent(rows), use: agentUse(rows, Date.now(), 1000) })).catch(() => undefined), [props.appId, a?.grants.length]);
  // A host without the ledger answers null, and a failed read says nothing: the line is left out rather than guessed.
  const ledger = useLoad(() => client.trust().catch(() => null), [props.appId]);
  const agents = a ? paneAgentLine(ledger.data?.lines, a) : undefined;
  const lines = a ? heldLines(a.manifest.capabilities ?? [], a.grants) : [];
  const open = () => {
    props.onClose();
    if (props.openLibrary) props.openLibrary(props.appId);
    else openCore("library", "", { appId: props.appId });
  };
  return (
    <Dialog title={a ? `What ${name} can touch` : "What it can touch"} sub={PANE_TOUCH_SUB} width={440} onClose={props.onClose}
      footer={<>
        <Button kind="ghost" onClick={open}>Open in Library</Button>
        <Button kind="primary" onClick={props.onClose}>Done</Button>
      </>}>
      <div data-testid="pane-touch" style={{ display: "grid", gap: "var(--sp-2)" }}>
        {!a && app.error && <ErrorNote error={`Mini couldn't read what this app can reach. ${app.error}`} />}
        {!a && !app.error && <p class="muted" style={{ margin: 0 }}>Reading what it can reach…</p>}
        {a && (lines.length
          ? <CapabilityMap lines={lines} appName={name} compact busy={mapRevoke.busy} onRevoke={(id) => { void mapRevoke.revoke(id); }}
              recent={mapRevoke.recent} lastUsed={use.data?.last} use={use.data?.use} heldSince={heldSince(a.grants)} />
          : <p class="muted" style={{ margin: 0 }} data-testid="pane-touch-none">{name} holds no access you gave it. It asks before it reaches anything.</p>)}
        <ErrorNote error={mapRevoke.error} />
        {agents && <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="pane-touch-agents">{agents}</p>}
      </div>
    </Dialog>
  );
}
