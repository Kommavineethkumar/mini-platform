// The two halves of the glance relay that run in the main shell and need no signals: sending the model out without flooding the
// desktop, and doing what a presenter (menu bar popover, notch island) said the person pressed. glanceBoot.ts connects them to state.
import { glanceAllows, parseGlanceAct, type GlanceModel, type GlanceTarget } from "./glanceModel";
import { refusalWords } from "./refusalWords";

/** A burst of changes (an activity ticking, several requests arriving) becomes one message. A timer, not a frame: the main window may be hidden. */
export const GLANCE_PUBLISH_MS = 100;
const GONE = "No longer available";

export interface GlancePublisher {
  offer(model: GlanceModel): void;
  /** Send the latest model again (a presenter window was just created). */
  resend(): void;
  stop(): void;
}

export function createGlancePublisher(post: (model: GlanceModel) => void, delayMs = GLANCE_PUBLISH_MS): GlancePublisher {
  let next: GlanceModel | null = null, last: GlanceModel | null = null, lastJson = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    if (!next) return;
    const json = JSON.stringify(next);
    const m = next;
    next = null;
    if (json === lastJson) return;
    lastJson = json; last = m;
    post(m);
  };
  return {
    offer(model) { next = model; timer ??= setTimeout(flush, delayMs); },
    resend() { if (last) post(last); },
    stop() { if (timer) clearTimeout(timer); timer = null; next = null; },
  };
}

/** What the main shell can do for a presenter. Each one is an existing shell function; see glanceBoot.ts. */
export interface GlanceEnv {
  /** Rejects with a message the person can read. */
  decide(id: string, decision: "allow" | "deny"): Promise<void>;
  routeActivity(key: string, action: string): "ok" | "ignored";
  invokeAction(appId: string, id: string): Promise<void>;
  open(target: GlanceTarget): void;
}

export interface GlanceResult { ok: boolean; message?: string }

/** Check the press against the model the person was looking at, then do it. Never throws. */
export async function performGlanceAct(model: GlanceModel, raw: unknown, env: GlanceEnv): Promise<GlanceResult> {
  const act = parseGlanceAct(raw);
  if (!act || !glanceAllows(model, act)) return { ok: false, message: GONE };
  try {
    switch (act.kind) {
      case "decide": await env.decide(act.id, act.decision); break;
      case "activity": if (env.routeActivity(act.key, act.action) !== "ok") return { ok: false, message: GONE }; break;
      case "action": await env.invokeAction(act.appId, act.id); break;
      case "open": env.open(act.target); break;
    }
    return { ok: true };
  } catch (e) {
    // A decision the host refused is said in the card's own plain words (TRUST-HOST.md "Decide"); the row keeps Allow and Deny.
    const plain = (x: unknown) => (x instanceof Error && x.message ? x.message : "That did not work");
    return { ok: false, message: (act.kind === "decide" ? refusalWords(e, plain) : plain(e)).slice(0, 200) };
  }
}
