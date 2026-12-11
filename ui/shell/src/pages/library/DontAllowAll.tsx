// Lab "What it can touch", round forty-nine: "Don't allow any of it" under an installed app's map on its Library page
// (dontAllowAll.ts). One press strikes every permission the person allowed when the app asked, through the Trust ledger, one
// line at a time; one Undo for 10 minutes (and the toast's, while it shows) puts back exactly those lines, once. Grants
// from the install review or a dev folder stay and are named. It only takes away, on the person's press; nothing grants.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Grant } from "@mini/types";
import { Button } from "@mini/kit";
import { useAction } from "../common/hooks";
import { TOUCH_UNDO_MS, undoRefusal, type RevokeApi } from "../common/touchMap";
import {
  DONT_ALLOW_UNDO_MS, dontAllowLabel, dontAllowPlan, dontAllowRestoredText, dontAllowStayText, dontAllowStruckText, dontAllowText,
} from "./dontAllowPlan";

type DGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;
type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/** What the last press struck and its Undo has not put back yet, shown with one Undo while its window lasts. */
export interface DontAllowDone { struck: DGrant[]; undoing?: boolean }

/** A host without the ledger answers 404 to a strike: nothing it could put back, so the press stops there. */
const NO_LEDGER = "This Mini can't put these permissions back, so nothing more was revoked here. Revoke each on its tile instead.";

export function useDontAllow(o: { api: Pick<RevokeApi, "revokeTrust" | "restoreTrust">; appName: string; notify: Notify; reload: () => void }) {
  const act = useAction();
  const [done, setDone] = useState<DontAllowDone>();
  // The lines struck by a press whose Undo has not run yet: an Undo restores only these, and each once.
  const struck = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const live = useRef(o);
  live.current = o;
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  const undo = async (x: DontAllowDone) => {
    const todo = x.struck.filter((g) => struck.current.has(g.id));
    if (!todo.length) return;
    for (const g of todo) struck.current.delete(g.id);
    const { api, appName, notify, reload } = live.current;
    setDone((cur) => (cur === x ? { ...x, undoing: true } : cur));
    act.setError(undefined);
    const back: DGrant[] = [];
    let refusal: string | undefined;
    for (const g of todo) {
      // Restore re-inserts the very grant the press struck (same id, limits and end); it never makes a new one.
      try { await api.restoreTrust(`grant:${g.id}`); back.push(g); } catch (e) { refusal ??= undoRefusal(e); }
    }
    notify(dontAllowRestoredText(appName, back, todo.length, refusal));
    if (refusal) act.setError(refusal);
    setDone((cur) => (cur && cur.struck === x.struck ? undefined : cur));
    reload();
  };

  const press = async (grants: readonly DGrant[]) => {
    const plan = dontAllowPlan(grants);
    if (!plan.strike.length || act.busy) return;
    const { api, appName, notify, reload } = live.current;
    const now: DGrant[] = [];
    // One line at a time. A failure stops there: what was struck keeps its Undo and the error is said, so the press never
    // hides what it did. A strike is never turned into a delete, because a delete could not be put back.
    await act.run(async () => {
      for (const g of plan.strike) {
        try { await api.revokeTrust(`grant:${g.id}`); }
        catch (e) { if ((e as { status?: number } | null)?.status === 404) throw new Error(NO_LEDGER); throw e; }
        now.push(g);
        struck.current.add(g.id);
      }
    });
    if (now.length) {
      // A second press within the window joins the first, so one Undo still puts back everything not yet back.
      const x: DontAllowDone = { struck: [...(done?.struck ?? []).filter((g) => struck.current.has(g.id)), ...now] };
      setDone(x);
      const t = setTimeout(() => {
        timers.current.delete(t);
        setDone((cur) => {
          if (cur !== x) return cur;
          for (const g of x.struck) struck.current.delete(g.id);
          return undefined;
        });
      }, DONT_ALLOW_UNDO_MS);
      timers.current.add(t);
      notify(dontAllowStruckText(appName, now), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    }
    reload();
  };

  /** Capabilities whose permissions this press struck and can still put back (for the Undo cell). */
  const held = done && !done.undoing ? [...new Set(done.struck.filter((g) => struck.current.has(g.id)).map((g) => g.capability))] : [];
  return { press, undo, done, held, busy: act.busy, error: act.error };
}

/**
 * The press under the map, what it leaves and why, and once pressed, what it did with one Undo. Shown only when the app
 * holds a permission given on a request, or a press is still in its Undo window.
 */
export function DontAllowAll(props: { appName: string; grants: readonly DGrant[]; state: ReturnType<typeof useDontAllow>; busy?: boolean }) {
  const { state, appName } = props;
  const plan = dontAllowPlan(props.grants);
  const done = state.done;
  if (!plan.strike.length && !done) return null;
  const stay = plan.strike.length ? dontAllowStayText(plan.stay) : "";
  const n = done?.struck.length ?? 0;
  return (
    <div data-testid="dont-allow-all" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-3)" }}>
      {done && (
        <div data-testid="dont-allow-done" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>
            {dontAllowStruckText(appName, done.struck)} You can undo this for 10 minutes.
          </span>
          <Button size="sm" disabled={done.undoing} onClick={() => { void state.undo(done); }} label={`Undo: put back the ${n === 1 ? "permission" : `${n} permissions`} you just revoked`}>
            {done.undoing ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {plan.strike.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={state.busy || props.busy} onClick={() => { void state.press(props.grants); }} label={dontAllowLabel(appName, plan.strike)}>
            Don't allow any of it
          </Button>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="dont-allow-text">{dontAllowText(appName, plan.strike)}</span>
        </div>
      )}
      {stay && <span class="muted" style={{ fontSize: "var(--fs-meta)" }} data-testid="dont-allow-stay">{stay}</span>}
    </div>
  );
}
