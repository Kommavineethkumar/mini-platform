// "What it can touch", agents on an app's own page (lab "What it can touch"). The app's Library page maps what the app can
// reach; this section says what agents may do in the app without asking you first, from the standing yeses in the Trust
// ledger, and which of its actions each one covers (appAgentTouch.ts). Revoke strikes that one line, with Undo for 10
// seconds that puts back the very same line; a yes the host can't put back (a harness's, an organisation's) opens the Trust
// ledger instead. It only shows and takes away, on the person's press: nothing here makes or widens a yes.
import { useEffect, useRef, useState } from "preact/hooks";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { Button, ErrorNote, Section } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { holdNotes, holdWhat } from "../common/touchAgents";
import { TOUCH_UNDO_MS, undoRefusal } from "../common/touchMap";
import { hostLedgerLines, restoreRefusal } from "../settings/trustLogic";
import { toast } from "../../state";
import {
  appAgentSummary, appAgentYeses, appRestoredText, appRevokedText, reachText, revokeLabel, weightText,
  type AppActionLike, type AppAgentYes,
} from "./appAgentYeses";
import "../common/touchMap.css";

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;
type AgentApi = { trust: () => Promise<{ lines: HostTrustLine[] } | null>; revokeTrust: (id: string) => Promise<unknown>; restoreTrust: (id: string) => Promise<unknown> };

/** A yes revoked a moment ago, shown with its Undo while the window lasts. */
interface Recent { yes: AppAgentYes; undoing?: boolean }

export function AppAgentTouch(props: {
  appId: string; appName: string; actions: readonly AppActionLike[];
  /** Told which yeses reach this app each time they are read, so the page can mark the actions they cover. */
  onYeses?: (yeses: AppAgentYes[]) => void;
  /** Open one line in the Trust ledger (Settings), for a yes this page can't revoke with Undo. */
  onOpenLine?: (lineId: string) => void;
  api?: AgentApi; notify?: Notify;
}) {
  const client: AgentApi = props.api ?? api;
  const notify: Notify = props.notify ?? ((t, o) => { toast(t, o); });
  // A host without the ledger answers null; a failed read is said, and the rest of the page is as it was.
  const data = useLoad(() => client.trust().then((t) => ({ lines: t?.lines ?? null, failed: false }), () => ({ lines: null, failed: true })), [props.appId]);
  const act = useAction();
  const [recent, setRecent] = useState<Recent[]>([]);
  const spent = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  const lines = data.data?.lines;
  const yeses = lines ? appAgentYeses(hostLedgerLines(lines, Date.now()), props.appId, props.actions) : [];
  const key = yeses.map((y) => `${y.hold.line.id}:${y.actions.map((a) => a.id).join(",")}`).join("|");
  const onYeses = useRef(props.onYeses);
  onYeses.current = props.onYeses;
  useEffect(() => { onYeses.current?.(yeses); }, [key]);

  if (!data.data) return null;
  if (data.data.failed) {
    return (
      <div data-app-section="agents"><Section title="Agents in this app">
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="app-agents-unread">Mini couldn't read the yeses you gave agents, so this page can't say what they may do here without asking.</p>
      </Section></div>
    );
  }
  // An older host without the ledger: nothing to say, and nothing claimed.
  if (!lines) return null;

  const drop = (id: string) => setRecent((cur) => cur.filter((x) => x.yes.hold.line.id !== id));
  const undo = async (x: Recent) => {
    const id = x.yes.hold.line.id;
    if (spent.current.has(id)) return;
    spent.current.add(id);
    setRecent((cur) => cur.map((y) => (y.yes.hold.line.id === id ? { ...y, undoing: true } : y)));
    act.setError(undefined);
    try {
      // Restore puts back the very line the press struck (same limits and end); the host refuses one that ended meanwhile.
      await client.restoreTrust(id);
      notify(appRestoredText(x.yes, props.appName));
    } catch (e) {
      act.setError(restoreRefusal(e) ?? undoRefusal(e));
    }
    drop(id);
    void data.reload();
  };
  const revoke = async (y: AppAgentYes) => {
    if (y.hold.revoke !== "undo") return;
    const id = y.hold.line.id;
    const r = await act.run(() => client.revokeTrust(id));
    if (r === undefined) { void data.reload(); return; }
    spent.current.delete(id);
    const x: Recent = { yes: y };
    setRecent((cur) => [...cur.filter((z) => z.yes.hold.line.id !== id), x]);
    const t = setTimeout(() => { timers.current.delete(t); drop(id); }, TOUCH_UNDO_MS);
    timers.current.add(t);
    notify(appRevokedText(y, props.appName), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    void data.reload();
  };

  const gone = recent.filter((x) => !yeses.some((y) => y.hold.line.id === x.yes.hold.line.id));
  const hid = `app-agents-${props.appId.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <div data-app-section="agents" data-testid="app-agents"><Section title="Agents in this app" sub="Yeses you gave in the Trust ledger that let an agent use this app without asking you first.">
      <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="app-agents-summary">
        {appAgentSummary(yeses, props.appName, props.actions.length)}
      </p>
      {act.error && <ErrorNote error={act.error} />}
      {(yeses.length > 0 || gone.length > 0) && (
        <section class="cmap-says" aria-labelledby={hid} style={{ marginTop: "var(--sp-2)" }}>
          <div class="cmap-says-h" id={hid}>Agents allowed without asking in {props.appName}</div>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
          <ul role="list">
            {yeses.map((y) => (
              <li key={y.hold.line.id} data-testid="app-agent" data-line={y.hold.line.id} style={{ alignItems: "center" }}>
                <span class="cmap-says-text" style={{ flex: 1 }}>
                  <span style={{ fontWeight: "var(--fw-semibold)" }}>{y.hold.name}</span>
                  <span class="cmap-says-notes">{[holdWhat(y.hold), reachText(y, props.appName), weightText(y), holdNotes(y.hold)].filter(Boolean).join(" ")}</span>
                </span>
                {y.hold.revoke !== "undo" && props.onOpenLine && (
                  <Button size="sm" onClick={() => props.onOpenLine?.(y.hold.line.id)} label={`Open ${y.hold.name}'s yes in the Trust ledger`}>Open</Button>
                )}
                {y.hold.revoke === "undo" && (
                  <Button size="sm" disabled={act.busy} onClick={() => { void revoke(y); }} label={revokeLabel(y, props.appName)}>Revoke</Button>
                )}
              </li>
            ))}
            {gone.map((x) => (
              <li key={`gone-${x.yes.hold.line.id}`} data-testid="app-agent-revoked" data-line={x.yes.hold.line.id} style={{ alignItems: "center" }}>
                <span class="cmap-says-text muted" style={{ flex: 1 }}>
                  <span>{x.yes.hold.name}</span>
                  <span class="cmap-says-notes">Revoked. {appRevokedText(x.yes, props.appName)}.</span>
                </span>
                <Button size="sm" disabled={x.undoing} onClick={() => { void undo(x); }} label={`Undo: put back ${x.yes.hold.name}'s yes`}>{x.undoing ? "Undoing…" : "Undo"}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Section></div>
  );
}
