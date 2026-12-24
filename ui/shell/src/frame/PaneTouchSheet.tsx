// What it can touch, from the pane (Labs `labs.touch`, round sixty-three; frame/PaneTouch.tsx opens it). The app's installed
// map, over the pane it runs in, in the map's compact form (portal.html#touch: "In a split pane it shrinks to the compact
// 2-column form"): lit for what the app holds now, amber when sensitive, with when an agent last used each tile, one line on
// what agents may do in the app without asking (the Trust ledger's yeses, read only), and Open in Library to manage the rest.
// A press on a lit tile revokes it through the same path as the app's Library page (CapabilityMap.tsx `useMapRevoke`), so a
// revoke Mini can put back keeps its 10-minute put-back and shows on the Library page and in Settings too; an install or
// dev-folder grant says there is no undo here, as everywhere else. Nothing here grants, widens or allows anything new.
// Round sixty-five, agent yeses from the sheet (round sixty-three's not built): under the line on agents, "Ask me first in
// Notes" takes back every agent yes that reaches only this app, one Trust ledger line at a time, as the Library page's
// press does (appAskFirst.ts plans it). Its Undo is kept for 10 minutes in this window's memory (askFirstPutBack.ts), so it
// stays after the sheet closes and shows on the Library page too, and the toast's Undo is the same one. A yes for every
// app, an organisation's and a harness's stay and are named. It only takes away and puts back the same lines.
// Round sixty-seven, two gaps rounds sixty-three and sixty-five left. The trial note: while the update that put this version
// in is recent, the sheet marks the tiles it added as Added and says, as the Library page does (library/trialTouch.ts),
// what the update asked for, what is not allowed, how long Mini tries it out and what goes back if it fails to start. It
// only shows, from the app's update history and the probation list the shell already holds. And the narrower press: beside
// Ask me first, "Ask me first for what went unused" takes back only the yeses here given 30 or more days ago that the host
// counted no use for (appAskFirst.ts `appUnusedPlan`), shown only when it would leave some in place, with the same
// 10-minute Undo kept in this window's memory. Neither grants or widens anything.
// Round one hundred and ninety-nine: beside the line on agents, Open the Trust ledger opens the ledger over the pane, narrowed
// to this app's lines (PaneTrustSheet.tsx, TRUST-SPEC.md 6.11). Shown only once the ledger was read; it only opens a sheet.
import type { ActivityEvent, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { useAction } from "../pages/common/hooks";
import { api } from "../api/client";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../pages/common/CapabilityMap";
import { agentUse, heldLines, heldSince, lastUsedByAgent, type RevokeApi } from "../pages/common/touchMap";
import { useLoad } from "../pages/common/hooks";
import { hostLedgerLines } from "../pages/settings/trustLogic";
import { appAgentSummary, appAgentYeses, type AppAgentYes } from "../pages/library/appAgentYeses";
import { appAskFirstLabel, appAskFirstPlan, appAskFirstRestoredText, appAskFirstStayText, appAskFirstStruckText, appAskFirstText } from "../pages/library/appAskFirst";
import { askedFor, keepAsked, undoAsked, type AskedPress } from "../pages/library/askFirstPutBack";
import { TOUCH_UNDO_MS } from "../pages/common/touchMap";
import { openCore, toast } from "../state/store";
import { labLibRollBack } from "../state/labs";
import { probation, type ProbationRow } from "../state/probation";
import type { HistoryRow } from "../state/updatesModel";
import { recentUpdate, updateNote, withUpdateMarks, type RecentUpdate, type UpdateNote } from "../pages/library/trialTouch";
import { UpdateTrialNote } from "../pages/library/UpdateTrialNote";
import { appUnusedLabel, appUnusedPlan, appUnusedText } from "../pages/library/appAskFirst";
import { PANE_TRUST_BUTTON } from "../pages/settings/trustForApp";
import "../pages/common/touchMap.css";

/** What the sheet reads and the one change it can make (a revoke and its put-back). Nothing that grants is here. */
export type PaneTouchApi = RevokeApi & {
  app: (id: string) => Promise<InstalledApp & { grants: Grant[] }>;
  activity: (f: { app?: string; q?: string; limit?: number }) => Promise<ActivityEvent[]>;
  trust: () => Promise<{ lines: HostTrustLine[] } | null>;
};

/** The line under the title. */
export const PANE_TOUCH_SUB = "Press a lit area to revoke it. Where Mini can put it back, Undo lasts 10 minutes. Nothing here allows anything new.";

/** The agent permissions that reach the app now, or nothing when the ledger can't be read. Reads only. */
export function paneAgentYeses(lines: readonly HostTrustLine[] | null | undefined, a: Pick<InstalledApp, "id" | "manifest">, now = Date.now()): AppAgentYes[] | undefined {
  return lines ? appAgentYeses(hostLedgerLines([...lines], now), a.id, a.manifest.actions ?? []) : undefined;
}

/**
 * What agents may do in the app without asking, in one line, or nothing when the ledger can't be read. When the sheet's
 * own press can take every one of them back, the line stops at the summary; otherwise it points to the Library for the rest.
 */
export function paneAgentLine(lines: readonly HostTrustLine[] | null | undefined, a: Pick<InstalledApp, "id" | "manifest">, now = Date.now()): string | undefined {
  const yeses = paneAgentYeses(lines, a, now);
  if (!yeses) return undefined;
  if (!yeses.length) return `Nothing you allowed lets an agent use ${a.manifest.name} without asking.`;
  const summary = appAgentSummary(yeses, a.manifest.name, (a.manifest.actions ?? []).length);
  const plan = appAskFirstPlan(yeses);
  if (!plan.strike.length) return `${summary} You can take them back in the Library.`;
  return plan.stay.length ? `${summary} The press below takes back the ones that reach only ${a.manifest.name}.` : summary;
}

/** The app as the host reads it, with the update history GET /apps/{id} also sends. */
type HistoryApp = InstalledApp & { updateHistory?: HistoryRow[] };

/**
 * What the update that put this version in added, while it is recent, and the note that says it, as the Library page's
 * (library/trialTouch.ts). `held` is the map's lines. Nothing when the newest update is not recent. Reads only.
 */
export function paneUpdate(a: HistoryApp, held: Parameters<typeof updateNote>[2], rows: readonly ProbationRow[], now: number, rollBack: boolean): { recent: RecentUpdate; note: UpdateNote } | undefined {
  const recent = recentUpdate(Array.isArray(a.updateHistory) ? a.updateHistory : undefined, a, rows, now);
  return recent ? { recent, note: updateNote(recent, a.manifest.name, held, now, rollBack) } : undefined;
}

/** The line under a press whose Undo still stands, here or on the Library page. */
export const paneAskedText = (app: string, struck: readonly AppAgentYes[]): string =>
  `${appAskFirstStruckText(app, struck)} You can undo this for 10 minutes, here or on the app's Library page.`;

export function PaneTouchSheet(props: {
  appId: string; onClose: () => void; api?: PaneTouchApi; notify?: MapNotify; openLibrary?: (appId: string) => void;
  /** Open the app's Trust ledger sheet in place of this one (frame/PaneTouch.tsx `openPaneTrust`); no button without it. */
  openTrust?: (appId: string) => void;
}) {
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
  const yeses = a ? paneAgentYeses(ledger.data?.lines, a) ?? [] : [];
  const lines = a ? heldLines(a.manifest.capabilities ?? [], a.grants) : [];
  // Round sixty-seven: the newest update's added access and the trial note, while that update is recent.
  const now = Date.now();
  const update = a ? paneUpdate(a, lines, probation.value, now, labLibRollBack.value) : undefined;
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
        {update && <UpdateTrialNote note={update.note} />}
        {a && (lines.length
          ? <CapabilityMap lines={withUpdateMarks(lines, update?.recent)} appName={name} compact busy={mapRevoke.busy} onRevoke={(id) => { void mapRevoke.revoke(id); }}
              recent={mapRevoke.recent} taken={mapRevoke.taken} lastUsed={use.data?.last} use={use.data?.use} heldSince={heldSince(a.grants)} />
          : <p class="muted" style={{ margin: 0 }} data-testid="pane-touch-none">{name} holds no access you gave it. It asks before it reaches anything.</p>)}
        <ErrorNote error={mapRevoke.error} />
        {agents && (
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <p class="muted" style={{ margin: 0, flex: 1, fontSize: "var(--fs-sm)" }} data-testid="pane-touch-agents">{agents}</p>
            {props.openTrust && (
              <Button size="sm" kind="ghost" onClick={() => { const go = props.openTrust; props.onClose(); go?.(props.appId); }}
                title={`Everything you've allowed or blocked in ${name}`}>{PANE_TRUST_BUTTON}</Button>
            )}
          </div>
        )}
        {a && <PaneAskFirst appId={a.id} appName={name} yeses={yeses} api={client} notify={notify} reload={() => { void ledger.reload(); }} />}
      </div>
    </Dialog>
  );
}

/**
 * "Ask me first in Notes" in the sheet: the press, what it leaves and why, and, while a press made here or on the Library page
 * still stands, what it struck with one Undo. Shown only when a yes here can be struck with Undo, or a press can still be
 * undone. Every strike and put-back is one Trust ledger line, on the person's press.
 */
function PaneAskFirst(props: {
  appId: string; appName: string; yeses: readonly AppAgentYes[];
  api: Pick<PaneTouchApi, "revokeTrust" | "restoreTrust">; notify: MapNotify; reload: () => void;
}) {
  const { appId, appName, api: client, notify } = props;
  const act = useAction();
  const asked = askedFor(appId);
  const plan = appAskFirstPlan(props.yeses);
  if (!plan.strike.length && !asked) return act.error ? <ErrorNote error={act.error} /> : null;

  const undo = async (x: AskedPress) => {
    act.setError(undefined);
    const r = await undoAsked(client, x);
    if (!r) return;
    notify(appAskFirstRestoredText(appName, r.back, r.of, r.refusal));
    if (r.refusal) act.setError(r.refusal);
    props.reload();
  };
  // One line at a time; a failure stops there, and what was struck keeps its Undo while the error is said.
  const ask = async (strike: readonly AppAgentYes[]) => {
    if (act.busy || !strike.length) return;
    const struck: AppAgentYes[] = [];
    await act.run(async () => {
      for (const y of strike) {
        await client.revokeTrust(y.hold.line.id);
        struck.push(y);
      }
    });
    const x = keepAsked({ appId, appName, struck });
    if (x) notify(appAskFirstStruckText(appName, struck), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    props.reload();
  };
  const stay = plan.strike.length ? appAskFirstStayText(appName, plan.stay) : "";
  const n = asked?.struck.length ?? 0;
  // The narrower press only when it would leave some yeses standing; when every yes went unused, the line alone says so.
  const unused = appUnusedPlan(props.yeses);
  const narrower = unused.length > 0 && unused.length < plan.strike.length;
  return (
    <div data-testid="pane-ask-first" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {asked && (
        <div data-testid="pane-ask-first-done" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>{paneAskedText(appName, asked.struck)}</span>
          <Button size="sm" disabled={asked.undoing} onClick={() => { void undo(asked); }} label={`Undo: put back the ${n === 1 ? "permission" : `${n} permissions`} you just revoked in ${appName}`}>
            {asked.undoing ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {plan.strike.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={act.busy} onClick={() => { void ask(plan.strike); }} title={appAskFirstLabel(appName, plan.strike)}>
            Ask me first in {appName}
          </Button>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="pane-ask-first-text">{appAskFirstText(appName)}</span>
        </div>
      )}
      {unused.length > 0 && (
        <div data-testid="pane-unused" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {narrower && (
            <Button size="sm" disabled={act.busy} onClick={() => { void ask(unused); }} title={appUnusedLabel(appName, unused)}>
              Ask me first for what went unused
            </Button>
          )}
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="pane-unused-text">
            {appUnusedText(appName, unused)}{narrower ? " What agents do use stays allowed." : ""}
          </span>
        </div>
      )}
      {stay && <span class="muted" style={{ fontSize: "var(--fs-meta)" }} data-testid="pane-ask-first-stay">{stay}</span>}
      <ErrorNote error={act.error} />
    </div>
  );
}
