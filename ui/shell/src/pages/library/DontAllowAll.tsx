// Lab "What it can touch", round forty-nine: "Don't allow any of it" under an installed app's map on its Library page
// (dontAllowAll.ts). One press strikes every permission the person allowed when the app asked, through the Trust ledger, one
// line at a time; one Undo for 10 minutes (and the toast's, while it shows) puts back exactly those lines, once. Grants
// from the install review or a dev folder stay and are named. It only takes away, on the person's press; nothing grants.
// Round fifty-seven: the press also strikes the agent yeses that reach only this app (the lines "Ask me first in <app>"
// strikes), after the app's own permissions, and the same one Undo puts those very lines back too. Yeses for every app's
// actions, an organisation's and a harness's stay and are named.
// Round fifty-nine, "tick an area again" (portal.html#touch, Installed: "All access revoked. Undo for 10 minutes: tick an area
// again."): each area the press took is also kept as that area's own put-back (touchPutBack.ts), so its tile on the map stays
// a revoked button for 10 minutes that puts back just that area's lines, and Settings lists it under Revoked in the last 10
// minutes too. The one Undo puts back whatever is still off, never a line twice, and never one a newer yes holds again.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Grant } from "@mini/types";
import { Button } from "@mini/kit";
import { useAction } from "../common/hooks";
import { TOUCH_UNDO_MS, andList, heldAnew, tileName, undoRefusal, type MapRevoke, type RevokeApi } from "../common/touchMap";
import { claimPutBack, keepPutBack, putBackSpent, putBacks } from "../common/touchPutBack";
import { dropTaken, noteTaken } from "../common/touchTaken";
import { capsGone, tellAccess, withTold } from "../../frame/touchTold";
import {
  DONT_ALLOW_UNDO_MS, dontAllowAgentStayText, dontAllowAgents, dontAllowLabel, dontAllowPlan, dontAllowRestoredText, dontAllowStayText,
  dontAllowStruckText, dontAllowText, dontAllowUndoText,
} from "./dontAllowPlan";
import type { AppAgentYes } from "./appAgentYeses";

type DGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;
type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/**
 * What the last press struck and its Undo has not put back yet, shown with one Undo while its window lasts. `areas`: the
 * struck grants by capability, each kept as that area's own put-back, so its tile can put back just that one.
 */
export interface DontAllowDone { struck: DGrant[]; agents: AppAgentYes[]; areas: MapRevoke[]; undoing?: boolean }

/** The struck grants by area, one put-back each: exactly the Trust lines the press struck for that capability. */
export function areaRevokes(struck: readonly Pick<Grant, "id" | "capability">[]): MapRevoke[] {
  const by = new Map<string, string[]>();
  for (const g of struck) by.set(g.capability, [...(by.get(g.capability) ?? []), grantLine(g)]);
  return [...by].map(([capability, lines]) => ({ capability, struck: lines, deleted: [], undoable: true }));
}

/** What a press still holds off: its grants whose area was not put back since (from a tile or Settings), and its agent permissions. */
export function stillOff(x: DontAllowDone, struck: ReadonlySet<string>): { struck: DGrant[]; agents: AppAgentYes[] } {
  const spentLines = new Set(x.areas.filter(putBackSpent).flatMap((r) => r.struck));
  return {
    struck: x.struck.filter((g) => struck.has(grantLine(g)) && !spentLines.has(grantLine(g))),
    agents: x.agents.filter((y) => struck.has(agentLine(y))),
  };
}

/** The Trust line a grant given on a request is kept as. */
const grantLine = (g: Pick<Grant, "id">): string => `grant:${g.id}`;
const agentLine = (y: AppAgentYes): string => y.hold.line.id;

/** A host without the ledger answers 404 to a strike: nothing it could put back, so the press stops there. */
const NO_LEDGER = "This Mini can't put these permissions back, so nothing more was revoked here. Revoke each on its tile instead.";

export function useDontAllow(o: {
  api: Pick<RevokeApi, "revokeTrust" | "restoreTrust">; appName: string; notify: Notify; reload: () => void;
  /** Read the agent permissions again after a press or its Undo changed them (the Agents in this app section). */
  reloadAgents?: () => void;
  /**
   * The app's id, as the map's own revokes are kept (useMapRevoke's `appId`). With it, each area the press took is kept as
   * its own put-back, so its tile can put back just that area for 10 minutes ("tick an area again"). Left out: one Undo only.
   */
  appId?: string;
  /** The app's grants as the page reads them now: an area a newer yes holds again is never put back on top of it. */
  grants?: readonly DGrant[];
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
    const { api, appName, appId, notify, reload, reloadAgents, grants } = live.current;
    // An area put back from its tile (or Settings) is spent and stays as it is. An area a newer yes holds again is left too,
    // so the Undo never adds a second grant. Taking the rest's put-backs here means no tile can restore them a second time.
    const lines = new Set<string>();
    const anew: string[] = [];
    for (const r of x.areas) {
      if (putBackSpent(r)) continue;
      if (grants && heldAnew(r, grants)) { claimPutBack(r); anew.push(r.capability); continue; }
      if (claimPutBack(r)) for (const l of r.struck) lines.add(l);
    }
    const todo = x.struck.filter((g) => struck.current.has(grantLine(g)) && lines.has(grantLine(g)));
    const todoAgents = x.agents.filter((y) => struck.current.has(agentLine(y)));
    for (const g of x.struck) struck.current.delete(grantLine(g));
    if (!todo.length && !todoAgents.length) {
      if (anew.length) notify(`${appName} can already reach ${andList(anew.map(tileName))} again, from a newer yes. Nothing was put back.`);
      setDone((cur) => (cur === x ? undefined : cur));
      return;
    }
    for (const y of todoAgents) struck.current.delete(agentLine(y));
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
    // Round sixty-nine: the app's open views hear what it can reach again (frame/touchTold.ts); an area another grant kept
    // was never lost, so it is not named.
    const tell = tellAccess(appId, [], capsGone(grants ?? [], back));
    // Round one hundred: an area whose every line came back is held again, so its record of being taken back goes.
    const backLines = new Set(back.map(grantLine));
    for (const r of x.areas) if (r.struck.every((l) => backLines.has(l))) dropTaken(r);
    notify(withTold(dontAllowRestoredText(appName, back, todo.length, refusal, { back: agentsBack, of: todoAgents.length }), appName, tell ? await tell : false));
    if (refusal) act.setError(refusal);
    setDone((cur) => (cur && cur.struck === x.struck && cur.agents === x.agents ? undefined : cur));
    reload();
    if (todoAgents.length) reloadAgents?.();
  };

  const press = async (grants: readonly DGrant[], yeses: readonly AppAgentYes[] = []) => {
    const plan = dontAllowPlan(grants);
    const agentPlan = dontAllowAgents(yeses);
    if ((!plan.strike.length && !agentPlan.strike.length) || act.busy) return;
    const { api, appName, notify, reload, reloadAgents, appId } = live.current;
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
      // Each area this press took is its own put-back, so its tile can bring back just that one ("tick an area again").
      const fresh = areaRevokes(now);
      if (appId) for (const r of fresh) keepPutBack({ appId, appName, r });
      // What the earlier press still holds off: an area put back from its tile since is no longer part of this Undo.
      const before = done ? stillOff(done, struck.current) : { struck: [], agents: [] };
      const x: DontAllowDone = {
        struck: [...before.struck, ...now],
        agents: [...before.agents, ...nowAgents],
        areas: [...(done?.areas ?? []).filter((r) => !putBackSpent(r)), ...fresh],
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
      // Round sixty-nine: the app's open views are told at once what it can no longer reach (frame/touchTold.ts); an area an
      // install grant still holds is not lost, so it is not named.
      const tell = tellAccess(appId, capsGone(grants, now));
      // Round one hundred: each area's tile keeps a record of when it was taken back and whether the app heard it
      // (touchTaken.ts); an area an install grant still holds was not lost, and its record never shows.
      if (appId) for (const r of fresh) noteTaken({ appId, appName, r }, tell);
      const said = withTold(dontAllowStruckText(appName, now, nowAgents), appName, tell ? await tell : false);
      notify(said, { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    }
    reload();
    if (nowAgents.length || agentPlan.strike.length) reloadAgents?.();
  };

  // Read the window's put-backs here, so a tile put back from the map (or Settings) redraws what is still off.
  void putBacks.value;
  const left = done && !done.undoing ? stillOff(done, struck.current) : undefined;
  /** Capabilities whose permissions this press struck and can still put back (for the Undo cell). */
  const held = left ? [...new Set(left.struck.map((g) => g.capability))] : [];
  /** How many agent permissions this press struck that its Undo can still put back (for the Undo cell). */
  const heldAgents = left ? left.agents.length : 0;
  /** Whether an area the press took can be put back on its own from its tile. */
  const tickable = Boolean(o.appId && left?.struck.length);
  return { press, undo, done, left, held, heldAgents, tickable, busy: act.busy, error: act.error };
}

/**
 * The press under the map, what it leaves and why, and once pressed, what it did with one Undo. Shown only when the app
 * holds a permission given on a request or an agent yes reaches only this app, or a press is still in its Undo window.
 */
export function DontAllowAll(props: {
  appName: string; grants: readonly DGrant[]; state: ReturnType<typeof useDontAllow>; busy?: boolean;
  /** The agent permissions that reach this app now (AppAgentTouch's `onYeses`). Left out: the press is the app's own only. */
  agents?: readonly AppAgentYes[];
}) {
  const { state, appName } = props;
  const plan = dontAllowPlan(props.grants);
  const agentPlan = dontAllowAgents(props.agents ?? []);
  // What the press still holds off: an area put back from its tile since drops out, and with nothing left the line goes.
  const off = state.done?.undoing ? state.done : state.left;
  const done = state.done && off && (state.done.undoing || off.struck.length + off.agents.length > 0) ? state.done : undefined;
  const any = plan.strike.length > 0 || agentPlan.strike.length > 0;
  if (!any && !done) return null;
  const stay = any ? [dontAllowStayText(plan.stay), dontAllowAgentStayText(appName, agentPlan.stay)].filter(Boolean).join(" ") : "";
  const n = (off?.struck.length ?? 0) + (off?.agents.length ?? 0);
  const what = off?.agents.length ? (n === 1 ? "the one you just revoked" : `the ${n} you just revoked`) : n === 1 ? "the permission you just revoked" : `the ${n} permissions you just revoked`;
  return (
    <div data-testid="dont-allow-all" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-3)" }}>
      {done && off && (
        <div data-testid="dont-allow-done" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>
            {dontAllowStruckText(appName, off.struck, off.agents)} {dontAllowUndoText(state.tickable, new Set(off.struck.map((g) => g.capability)).size)}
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
