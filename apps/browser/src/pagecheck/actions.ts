// The three actions of Page checks other parts of Mini may call (the Tests app): list, run and record. Registered at boot, so this
// file stays small; the feature's own code loads on the first call. Who may ask is core/store.ts `mayUseChecks`.
import { MiniApiError, type UiHandlerCtx } from "@mini/sdk";
import { mayUseChecks, REFUSED, TURNED_OFF } from "./core/store";
import { mini } from "../mini";
import { settings } from "../state";

export const PAGE_CHECK_UI_ACTIONS = ["browser.checks.run.v1", "browser.checks.record.v1"] as const;

const allowed = (ctx: UiHandlerCtx | undefined) => {
  if (!mayUseChecks(ctx)) throw new MiniApiError("forbidden", REFUSED);
  if (settings.peek().labsPageChecks !== true) throw new MiniApiError("conflict", TURNED_OFF, 409, { reason: "labs_off" });
};
const sorry = (e: unknown) => (e instanceof MiniApiError ? e : new MiniApiError("conflict", (e as Error)?.message || "The page check could not be started."));

export async function runAction(input: { id?: unknown; values?: unknown } | undefined, ctx?: UiHandlerCtx) {
  allowed(ctx);
  if (typeof input?.id !== "string" || !input.id) throw new MiniApiError("invalid_input", "id must be the id of a page check.");
  const values = input.values;
  if (values !== undefined && (typeof values !== "object" || values === null || Array.isArray(values) || Object.values(values).some((v) => typeof v !== "string"))) throw new MiniApiError("invalid_input", "values must give a text for each name.");
  const [{ loadChecks, checkById }, { runCheck }] = await Promise.all([import("./checks"), import("./run")]);
  await loadChecks();
  if (!checkById(input.id)) throw new MiniApiError("not_found", "There is no page check with that id.");
  try {
    const { outcome: o, hasPicture } = await runCheck(input.id, { values });
    return {
      ok: o.ok, ms: Math.round(o.ms), said: o.said,
      steps: o.steps.map((s) => ({ say: s.say, state: s.state === "passed" || s.state === "failed" ? s.state : "skipped", ms: Math.round(s.ms), ...(s.note ? { note: s.note } : {}) })),
      ...(Object.keys(o.kept).length ? { kept: o.kept } : {}), hasPicture,
    };
  } catch (e) { throw sorry(e); }
}

export async function recordAction(_input: unknown, ctx?: UiHandlerCtx) {
  allowed(ctx);
  try { await (await import("./record")).startRecording(); return { recording: true }; } catch (e) { throw sorry(e); }
}

/** Answer the actions in this view. The list is answered by the worker (worker.ts), so it needs no open Browser. */
export function registerPageChecks(): void {
  mini.handle("browser.checks.run.v1", runAction as (input: unknown, ctx?: UiHandlerCtx) => Promise<unknown>);
  mini.handle("browser.checks.record.v1", recordAction);
}
