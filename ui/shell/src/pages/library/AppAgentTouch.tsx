// "What it can touch", agents on an app's own page (lab "What it can touch"). The app's Library page maps what the app can
// reach; this section says what agents may do in the app without asking you first, from the standing yeses in the Trust
// ledger, and which of its actions each one covers (appAgentTouch.ts). Revoke strikes that one line, with Undo for 10
// seconds that puts back the very same line; a yes the host can't put back (a harness's, an organisation's) opens the Trust
// ledger instead. It only shows and takes away, on the person's press: nothing here makes or widens a yes.
// Round fifty-one: "Ask me first in <app>" strikes every agent yes that reaches only this app, one line at a time, and a
// narrower press strikes only those no agent used in 30 days (appAskFirst.ts). One Undo for 10 minutes puts back exactly
// those lines, once. A yes for every app's actions, a harness's and an organisation's stay, and are named.
// Round sixty-five: that Undo is kept in this window's memory (askFirstPutBack.ts), shared with the same press on the app's
// pane (frame/PaneTouchSheet.tsx), so it outlasts leaving the page.
// Round two hundred and eighty-nine: with 300 yeses for one app, each draw of this list wrote up to four dates a row, each with a
// new formatter (about 40 to 130 ms of dates alone for one draw), and a press here (Revoke, its Undo, Ask me first) drew every row
// again at least twice. The dates now come from kept formatters (`clock` and `dayHeading`, pages/common/format.ts), and a row
// (`AgentYesRow`) is drawn again only when what it shows changes (`sameYesRow`), its presses reaching this list's current state
// through one ref, as the Trust ledger's rows have since round two hundred and eighty-three. Every row is still drawn, in order.
import { useEffect, useRef, useState } from "preact/hooks";
import { memo } from "preact/compat";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { Button, ErrorNote, Section } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { holdNotes, holdWhat, unusedNote } from "../common/touchAgents";
import { TOUCH_UNDO_MS, undoRefusal } from "../common/touchMap";
import { hostLedgerLines, restoreRefusal } from "../settings/trustLogic";
import { toast } from "../../state";
import {
  appAgentSummary, appAgentYeses, appRestoredText, appRevokedText, reachText, revokeLabel, weightText,
  type AppActionLike, type AppAgentYes,
} from "./appAgentYeses";
import {
  appAskFirstLabel, appAskFirstPlan, appAskFirstRestoredText, appAskFirstStayText, appAskFirstStruckText, appAskFirstText,
  appUnusedLabel, appUnusedPlan, appUnusedText,
} from "./appAskFirst";
import { askedFor, keepAsked, undoAsked, type AskedPress } from "./askFirstPutBack";
import "../common/touchMap.css";

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;
type AgentApi = { trust: () => Promise<{ lines: HostTrustLine[] } | null>; revokeTrust: (id: string) => Promise<unknown>; restoreTrust: (id: string) => Promise<unknown> };

/** A yes revoked a moment ago, shown with its Undo while the window lasts. */
interface Recent { yes: AppAgentYes; undoing?: boolean }

export function AppAgentTouch(props: {
  appId: string; appName: string; actions: readonly AppActionLike[];
  /** Told which permissions reach this app each time they are read, so the page can mark the actions they cover. */
  onYeses?: (yeses: AppAgentYes[]) => void;
  /** Open one line in the Trust ledger (Settings), for a yes this page can't revoke with Undo. */
  onOpenLine?: (lineId: string) => void;
  api?: AgentApi; notify?: Notify;
  /** A new value reads the ledger again: "Don't allow any of it" above struck or put back permissions here. */
  readAgain?: unknown;
}) {
  const client: AgentApi = props.api ?? api;
  const notify: Notify = props.notify ?? ((t, o) => { toast(t, o); });
  // A host without the ledger answers null; a failed read is said, and the rest of the page is as it was.
  const data = useLoad(() => client.trust().then((t) => ({ lines: t?.lines ?? null, failed: false }), () => ({ lines: null, failed: true })), [props.appId, props.readAgain]);
  const act = useAction();
  const [recent, setRecent] = useState<Recent[]>([]);
  const spent = useRef(new Set<string>());
  // The last "Ask me first" press for this app whose Undo still stands, made here or on the app's pane.
  const asked = askedFor(props.appId);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  const rowActs = useRef<YesRowActs>({ revoke: () => {}, open: () => {} });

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
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="app-agents-unread">Mini couldn't read what you allowed agents to do, so this page can't say what they may do here without asking.</p>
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

  // "Ask me first": strike each line in the plan, one by one. A failure stops there; what was struck keeps its Undo and the
  // error is said, so the press never hides what it did.
  const askFirst = async (strike: readonly AppAgentYes[]) => {
    if (!strike.length || act.busy) return;
    const struck: AppAgentYes[] = [];
    await act.run(async () => {
      for (const y of strike) {
        await client.revokeTrust(y.hold.line.id);
        struck.push(y);
      }
    });
    // A second press within the window joins the first, so one Undo still puts back everything not yet back.
    const x = keepAsked({ appId: props.appId, appName: props.appName, struck });
    if (x) notify(appAskFirstStruckText(props.appName, struck), { action: "Undo", onAction: () => { void undoAsk(x); }, ttl: TOUCH_UNDO_MS });
    void data.reload();
  };
  const undoAsk = async (x: AskedPress) => {
    act.setError(undefined);
    const r = await undoAsked(client, x);
    if (!r) return;
    notify(appAskFirstRestoredText(props.appName, r.back, r.of, r.refusal));
    if (r.refusal) act.setError(r.refusal);
    void data.reload();
  };

  // Round two hundred and eighty-nine: a row's presses, through one ref that always holds this draw's, so a row that is not drawn
  // again presses with the yes as it is now (found again by its line's id) and with this list's current state.
  rowActs.current = {
    revoke: (id) => { const y = yeses.find((x) => x.hold.line.id === id); if (y) void revoke(y); },
    open: (id) => props.onOpenLine?.(id),
  };

  const gone = recent.filter((x) => !yeses.some((y) => y.hold.line.id === x.yes.hold.line.id));
  const hid = `app-agents-${props.appId.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <div data-app-section="agents" data-testid="app-agents"><Section title="Agents in this app" sub="What you allowed agents to do in this app without asking you first.">
      <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="app-agents-summary">
        {appAgentSummary(yeses, props.appName, props.actions.length)}
      </p>
      <AskFirst appName={props.appName} yeses={yeses} asked={asked} busy={act.busy}
        onAsk={(strike) => { void askFirst(strike); }} onUndo={(x) => { void undoAsk(x); }} />
      {act.error && <ErrorNote error={act.error} />}
      {(yeses.length > 0 || gone.length > 0) && (
        <section class="cmap-says" aria-labelledby={hid} style={{ marginTop: "var(--sp-2)" }}>
          <div class="cmap-says-h" id={hid}>Agents allowed without asking in {props.appName}</div>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
          <ul role="list">
            {yeses.map((y) => (
              <AgentYesRow key={y.hold.line.id} words={yesRowWords(y, props.appName, !!props.onOpenLine)} busy={act.busy} acts={rowActs} />
            ))}
            {gone.map((x) => (
              <li key={`gone-${x.yes.hold.line.id}`} data-testid="app-agent-revoked" data-line={x.yes.hold.line.id} style={{ alignItems: "center" }}>
                <span class="cmap-says-text muted" style={{ flex: 1 }}>
                  <span>{x.yes.hold.name}</span>
                  <span class="cmap-says-notes">Revoked. {appRevokedText(x.yes, props.appName)}.</span>
                </span>
                <Button size="sm" disabled={x.undoing} onClick={() => { void undo(x); }} label={`Undo: put back ${x.yes.hold.name}'s permission`}>{x.undoing ? "Undoing…" : "Undo"}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Section></div>
  );
}

/** Round two hundred and eighty-nine: what one yes's row shows, worked out by the list on each draw (see `AgentYesRow`). */
interface YesRowWords {
  id: string; name: string; notes: string;
  /** Revoke with Undo here, Open in the Trust ledger, or neither. */
  press: "revoke" | "open" | "none"; label: string;
}
/** A row's presses: the list's own, as it holds them on its latest draw. */
interface YesRowActs { revoke: (lineId: string) => void; open: (lineId: string) => void }

/** The words one row shows, the same as the list drew inline before (its notes read against the time now). */
function yesRowWords(y: AppAgentYes, appName: string, canOpen: boolean): YesRowWords {
  const press = y.hold.revoke === "undo" ? "revoke" : canOpen ? "open" : "none";
  return {
    id: y.hold.line.id, name: y.hold.name,
    notes: [holdWhat(y.hold), reachText(y, appName), weightText(y), holdNotes(y.hold), unusedNote(y.hold)].filter(Boolean).join(" "),
    press, label: press === "revoke" ? revokeLabel(y, appName) : press === "open" ? `Open ${y.hold.name}'s permission in What you've allowed` : "",
  };
}

interface YesRowProps { words: YesRowWords; busy: boolean; acts: { readonly current: YesRowActs } }
const sameWords = (a: YesRowWords, b: YesRowWords): boolean =>
  a.id === b.id && a.name === b.name && a.notes === b.notes && a.press === b.press && a.label === b.label;
/** Whether a row would draw the same: its words the same, and `busy` only where it has a Revoke that reads it. */
const sameYesRow = (a: YesRowProps, b: YesRowProps): boolean =>
  sameWords(a.words, b.words) && a.acts === b.acts && (a.busy === b.busy || b.words.press !== "revoke");

/**
 * Round two hundred and eighty-nine: one yes in Agents in this app, drawn as the list drew it inline before, and drawn again only
 * when what it shows changes (`sameYesRow`).
 */
const AgentYesRow = memo(function AgentYesRow({ words: w, busy, acts }: YesRowProps) {
  return (
    <li data-testid="app-agent" data-line={w.id} style={{ alignItems: "center" }}>
      <span class="cmap-says-text" style={{ flex: 1 }}>
        <span style={{ fontWeight: "var(--fw-semibold)" }}>{w.name}</span>
        <span class="cmap-says-notes">{w.notes}</span>
      </span>
      {w.press === "open" && <Button size="sm" onClick={() => acts.current.open(w.id)} label={w.label}>Open</Button>}
      {w.press === "revoke" && <Button size="sm" disabled={busy} onClick={() => acts.current.revoke(w.id)} label={w.label}>Revoke</Button>}
    </li>
  );
}, sameYesRow);

/**
 * "Ask me first in <app>", under the summary: the press, the narrower press for what went unused, what they leave and why,
 * and once pressed, what was struck with one Undo. Shown only when a yes here can be struck with Undo, or a press is still
 * in its Undo window.
 */
function AskFirst(props: {
  appName: string; yeses: readonly AppAgentYes[]; asked?: AskedPress; busy: boolean;
  onAsk: (strike: readonly AppAgentYes[]) => void; onUndo: (x: AskedPress) => void;
}) {
  const { appName, asked } = props;
  const plan = appAskFirstPlan(props.yeses);
  if (!plan.strike.length && !asked) return null;
  const unused = appUnusedPlan(props.yeses);
  // The narrower press only when it would leave some yeses standing; when every yes went unused, the line alone says so.
  const narrower = unused.length > 0 && unused.length < plan.strike.length;
  const stay = plan.strike.length ? appAskFirstStayText(appName, plan.stay) : "";
  const n = asked?.struck.length ?? 0;
  return (
    <div data-testid="app-ask-first" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
      {asked && (
        <div data-testid="app-ask-first-done" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>
            {appAskFirstStruckText(appName, asked.struck)} You can undo this for 10 minutes, or restore each one from What you've allowed.
          </span>
          <Button size="sm" disabled={asked.undoing} onClick={() => props.onUndo(asked)} label={`Undo: put back the ${n === 1 ? "permission" : `${n} permissions`} you just revoked in ${appName}`}>
            {asked.undoing ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {plan.strike.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={props.busy} onClick={() => props.onAsk(plan.strike)} title={appAskFirstLabel(appName, plan.strike)}>
            Ask me first in {appName}
          </Button>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="app-ask-first-text">{appAskFirstText(appName)}</span>
        </div>
      )}
      {unused.length > 0 && (
        <div data-testid="app-unused" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {narrower && (
            <Button size="sm" disabled={props.busy} onClick={() => props.onAsk(unused)} title={appUnusedLabel(appName, unused)}>
              Ask me first for what went unused
            </Button>
          )}
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="app-unused-text">
            {appUnusedText(appName, unused)}{narrower ? " What agents do use stays allowed." : ""}
          </span>
        </div>
      )}
      {stay && <span class="muted" style={{ fontSize: "var(--fs-meta)" }} data-testid="app-ask-first-stay">{stay}</span>}
    </div>
  );
}
