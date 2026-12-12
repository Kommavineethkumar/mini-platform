// Lab "What it can touch", round forty-nine: "Don't allow any of it" under an installed app's map on its Library page
// (dontAllowAll.ts). One press strikes every permission the person allowed when the app asked, through the Trust ledger, one
// line at a time; one Undo for 10 minutes (and the toast's, while it shows) puts back exactly those lines, once. Grants
// from the install review or a dev folder stay and are named. It only takes away, on the person's press; nothing grants.
// Round fifty-seven: the press also strikes the agent yeses that reach only this app (the lines "Ask me first in <app>"
// strikes), after the app's own permissions, and the same one Undo puts those very lines back too. Yeses for every app's
// actions, an organisation's and a harness's stay and are named.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Grant } from "@mini/types";
import { Button } from "@mini/kit";
import { useAction } from "../common/hooks";
import { TOUCH_UNDO_MS, undoRefusal, type RevokeApi } from "../common/touchMap";
import {
  DONT_ALLOW_UNDO_MS, dontAllowAgentStayText, dontAllowAgents, dontAllowLabel, dontAllowPlan, dontAllowRestoredText, dontAllowStayText,
  dontAllowStruckText, dontAllowText,
} from "./dontAllowPlan";
import type { AppAgentYes } from "./appAgentYeses";

type DGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;
type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/** What the last press struck and its Undo has not put back yet, shown with one Undo while its window lasts. */
export interface DontAllowDone { struck: DGrant[]; agents: AppAgentYes[]; undoing?: boolean }

/** The Trust line a grant given on a request is kept as. */
const grantLine = (g: Pick<Grant, "id">): string => `grant:${g.id}`;
const agentLine = (y: AppAgentYes): string => y.hold.line.id;

/** A host without the ledger answers 404 to a strike: nothing it could put back, so the press stops there. */
const NO_LEDGER = "This Mini can't put these permissions back, so nothing more was revoked here. Revoke each on its tile instead.";

export function useDontAllow(o: {
  api: Pick<RevokeApi, "revokeTrust" | "restoreTrust">; appName: string; notify: Notify; reload: () => void;
  /** Read the agent yeses again after a press or its Undo changed them (the Agents in this app section). */
  reloadAgents?: () => void;
}) {
  const act = useAction();
  const [done, setDone] = useState<DontAllowDone>();
  // The lines struck by a press whose Undo has not run yet: an Undo restores only these, and each once.
  const struck = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const live = useRef(o);
  live.current = o;
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  const undo = async (x: DontAllowDone) => {
    const todo = x.struck.filter((g) => struck.current.has(grantLine(g)));
    const todoAgents = x.agents.filter((y) => struck.current.has(agentLine(y)));
    if (!todo.length && !todoAgents.length) return;
    for (const g of todo) struck.current.delete(grantLine(g));
    for (const y of todoAgents) struck.current.delete(agentLine(y));
    const { api, appName, notify, reload, reloadAgents } = live.current;
    setDone((cur) => (cur === x ? { ...x, undoing: true } : cur));
    act.setError(undefined);
    const back: DGrant[] = [];
    const agentsBack: AppAgentYes[] = [];
    let refusal: string | undefined;
    for (const g of todo) {
      // Restore re-inserts the very grant the press struck (same id, limits and end); it never makes a new one.
      try { await api.restoreTrust(grantLine(g)); back.push(g); } catch (e) { refusal ??= undoRefusal(e); }
    }
    for (const y of todoAgents) {
      // The very agent line the press struck, with its limits and end; the host refuses one that ended meanwhile.
      try { await api.restoreTrust(agentLine(y)); agentsBack.push(y); } catch (e) { refusal ??= undoRefusal(e); }
    }
    notify(dontAllowRestoredText(appName, back, todo.length, refusal, { back: agentsBack, of: todoAgents.length }));
    if (refusal) act.setError(refusal);
    setDone((cur) => (cur && cur.struck === x.struck && cur.agents === x.agents ? undefined : cur));
    reload();
    if (todoAgents.length) reloadAgents?.();
  };

  const press = async (grants: readonly DGrant[], yeses: readonly AppAgentYes[] = []) => {
    const plan = dontAllowPlan(grants);
    const agentPlan = dontAllowAgents(yeses);
    if ((!plan.strike.length && !agentPlan.strike.length) || act.busy) return;
    const { api, appName, notify, reload, reloadAgents } = live.current;
    const now: DGrant[] = [];
    const nowAgents: AppAgentYes[] = [];
    // One line at a time, the app's own permissions first. A failure stops there: what was struck keeps its Undo and the
    // error is said, so the press never hides what it did. A strike is never turned into a delete, because a delete could
    // not be put back.
    await act.run(async () => {
      for (const g of plan.strike) {
        try { await api.revokeTrust(grantLine(g)); }
        catch (e) { if ((e as { status?: number } | null)?.status === 404) throw new Error(NO_LEDGER); throw e; }
        now.push(g);
        struck.current.add(grantLine(g));
      }
      for (const y of agentPlan.strike) {
        await api.revokeTrust(agentLine(y));
        nowAgents.push(y);
        struck.current.add(agentLine(y));
      }
    });
    if (now.length || nowAgents.length) {
      // A second press within the window joins the first, so one Undo still puts back everything not yet back.
      const x: DontAllowDone = {
        struck: [...(done?.struck ?? []).filter((g) => struck.current.has(grantLine(g))), ...now],
        agents: [...(done?.agents ?? []).filter((y) => struck.current.has(agentLine(y))), ...nowAgents],
      };
      setDone(x);
      const t = setTimeout(() => {
        timers.current.delete(t);
        setDone((cur) => {
          if (cur !== x) return cur;
          for (const g of x.struck) struck.current.delete(grantLine(g));
          for (const y of x.agents) struck.current.delete(agentLine(y));
          return undefined;
        });
      }, DONT_ALLOW_UNDO_MS);
      timers.current.add(t);
      notify(dontAllowStruckText(appName, now, nowAgents), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    }
    reload();
    if (nowAgents.length || agentPlan.strike.length) reloadAgents?.();
  };

  /** Capabilities whose permissions this press struck and can still put back (for the Undo cell). */
  const held = done && !done.undoing ? [...new Set(done.struck.filter((g) => struck.current.has(grantLine(g))).map((g) => g.capability))] : [];
  return { press, undo, done, held, busy: act.busy, error: act.error };
}

/**
 * The press under the map, what it leaves and why, and once pressed, what it did with one Undo. Shown only when the app
 * holds a permission given on a request or an agent yes reaches only this app, or a press is still in its Undo window.
 */
export function DontAllowAll(props: {
  appName: string; grants: readonly DGrant[]; state: ReturnType<typeof useDontAllow>; busy?: boolean;
  /** The agent yeses that reach this app now (AppAgentTouch's `onYeses`). Left out: the press is the app's own only. */
  agents?: readonly AppAgentYes[];
}) {
  const { state, appName } = props;
  const plan = dontAllowPlan(props.grants);
  const agentPlan = dontAllowAgents(props.agents ?? []);
  const done = state.done;
  const any = plan.strike.length > 0 || agentPlan.strike.length > 0;
  if (!any && !done) return null;
  const stay = any ? [dontAllowStayText(plan.stay), dontAllowAgentStayText(appName, agentPlan.stay)].filter(Boolean).join(" ") : "";
  const n = (done?.struck.length ?? 0) + (done?.agents.length ?? 0);
  const what = done && done.agents.length ? (n === 1 ? "the one you just revoked" : `the ${n} you just revoked`) : n === 1 ? "the permission you just revoked" : `the ${n} permissions you just revoked`;
  return (
    <div data-testid="dont-allow-all" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-3)" }}>
      {done && (
        <div data-testid="dont-allow-done" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>
            {dontAllowStruckText(appName, done.struck, done.agents)} You can undo this for 10 minutes.
          </span>
          <Button size="sm" disabled={done.undoing} onClick={() => { void state.undo(done); }} label={`Undo: put back ${what}`}>
            {done.undoing ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {any && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={state.busy || props.busy} onClick={() => { void state.press(props.grants, props.agents ?? []); }} label={dontAllowLabel(appName, plan.strike, agentPlan.strike)}>
            Don't allow any of it
          </Button>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="dont-allow-text">{dontAllowText(appName, plan.strike, agentPlan.strike)}</span>
        </div>
      )}
      {stay && <span class="muted" style={{ fontSize: "var(--fs-meta)" }} data-testid="dont-allow-stay">{stay}</span>}
    </div>
  );
}
