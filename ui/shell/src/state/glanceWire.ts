// The two halves of the glance relay that run in the main shell and need no signals: sending the model out without flooding the
// desktop, and doing what a presenter (menu bar popover, notch island) said the person pressed. glanceBoot.ts connects them to state.
import type { WidgetWhen } from "@mini/types/widgetWhen";
import type { MicSaid } from "./micElsewhere";
import { glanceAllows, parseGlanceAct, type GlanceAct, type GlanceKeep, type GlanceModel, type GlanceSwitch, type GlanceTarget, type GlanceWidgetButton } from "./glanceModel";
import type { GlanceAskTo } from "./glanceChat";
import type { GlanceFile } from "./glanceFiles";
import { refusalWords } from "./refusalWords";
import { decideRefusal, type OfferId } from "./trustModel";

/** A burst of changes (an activity ticking, several requests arriving) becomes one message. A timer, not a frame: the main window may be hidden. */
export const GLANCE_PUBLISH_MS = 100;
const GONE = "No longer available";

export interface GlancePublisher {
  /** `now`: do not wait for more changes. A window in the background looks at its clock once a second, too late for a talk. */
  offer(model: GlanceModel, now?: boolean): void;
  /** Send the latest model again (a presenter window was just created). */
  resend(): void;
  /** Send what was offered last without waiting, so the answer to a press never reaches the presenter before what the press changed. */
  flush(): void;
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
    offer(model, now) {
      next = model;
      if (now) { if (timer) clearTimeout(timer); flush(); } else timer ??= setTimeout(flush, delayMs);
    },
    resend() { if (last) post(last); },
    flush() { if (timer) { clearTimeout(timer); flush(); } },
    stop() { if (timer) clearTimeout(timer); timer = null; next = null; },
  };
}

/** Work shorter than this never shows on the menu bar icon, and the icon stays at work this long after it, so a run's gaps do not blink. */
export const BUSY_ON_MS = 700;
export const BUSY_OFF_MS = 1500;

/** Passes `true` on once it has been so for `BUSY_ON_MS`, and `false` once for `BUSY_OFF_MS`. */
export function createSteady(set: (on: boolean) => void): (on: boolean) => void {
  let shown = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (on) => {
    if (on === shown) { if (timer) clearTimeout(timer); timer = null; return; }
    timer ??= setTimeout(() => { timer = null; shown = on; set(on); }, on ? BUSY_ON_MS : BUSY_OFF_MS);
  };
}

/** The surface a decision was made on, as the host records it (`via`, TRUST-HOST.md "Surfaces"). */
export type GlanceSurface = "menubar" | "island";
/**
 * The surface of a presenter window. `from` is the desktop's own name for the window that sent the press (the menu bar popover
 * or the notch island), never something the presenter says about itself. Anything else counts as the menu bar.
 */
export const glanceSurface = (from: string | undefined): GlanceSurface => (from === "island" ? "island" : "menubar");

/** What the main shell can do for a presenter. Each one is an existing shell function; see glanceBoot.ts. */
export interface GlanceEnv {
  /**
   * Allow once (`allow`) or Don't allow, sent `via` the surface it was pressed on. Never a task or lasting yes: the host refuses
   * those from here (`once_only_here`, safety rule 7). Rejects with a message the person can read.
   */
  decide(id: string, decision: "allow" | "deny", via: GlanceSurface): Promise<void>;
  /** The host refused a decision on this request and left these offers; the row narrows to them. */
  refused?(id: string, keep: readonly OfferId[]): void;
  routeActivity(key: string, action: string): "ok" | "ignored";
  invokeAction(appId: string, id: string): Promise<void>;
  /** The button of a widget's row. Looks it up again in the data the shell holds now; rejects with words the person can read. */
  pressWidget?(appId: string, widget: string, button: GlanceWidgetButton & { row?: string }): Promise<void>;
  /** Open a widget's row in place in the menu bar window, or fold it (state/glanceUnfold.ts). */
  unfold?(appId: string, widget: string, on: boolean): void;
  /** Hand a typed line to the widget's own `add`, looked up again like its buttons. */
  addToWidget?(appId: string, widget: string, id: string, text: string, read?: { day?: string; when?: WidgetWhen; minutes?: number }): Promise<void>;
  open(target: GlanceTarget): void;
  /** The menu bar's box and what it made (state/glanceAsk.ts). Only the menu bar has a box, so only it may ask. */
  ask?(to: GlanceAskTo, text: string, bot?: string, files?: GlanceFile[]): void;
  chat?(op: "stop" | "clear"): void;
  /** Hands words to the run that is going. Rejects when it did not take them. */
  steer?(text: string): Promise<void>;
  clearMade?(): void;
  /** Talking in the menu bar window (state/glanceTalk.ts). Rejects when Voice is not there to listen. */
  talk?(act: Extract<GlanceAct, { kind: "talk" }>): Promise<void>;
  mic?(id: string, said: MicSaid): void;
  /** Rejects with words the person can read when the chat has to stay in the Agent. */
  resume?(key: string): Promise<void>;
  /** Stop a run listed under Working now, with its own row's Stop. False when the run has gone. */
  stopWork?(key: string): Promise<boolean>;
  /** Do Not Disturb and Presenting, from the menu bar's control panel. */
  setSwitch?(name: GlanceSwitch, on: boolean, until?: number): void;
  /** Remember what the menu bar window was left with. */
  keep?(keep: GlanceKeep): void;
}

export interface GlanceResult { ok: boolean; message?: string }

/** Check the press against the model the person was looking at, then do it. `from` is the window it came from. Never throws. */
export async function performGlanceAct(model: GlanceModel, raw: unknown, env: GlanceEnv, from?: string): Promise<GlanceResult> {
  const act = parseGlanceAct(raw);
  if (!act || !glanceAllows(model, act)) return { ok: false, message: GONE };
  if ((act.kind === "widget" || act.kind === "unfold" || act.kind === "widgetAdd" || act.kind === "ask" || act.kind === "steer" || act.kind === "switch" || act.kind === "resume" || act.kind === "keep" || act.kind === "talk" || act.kind === "mic") && glanceSurface(from) !== "menubar") return { ok: false, message: GONE };
  try {
    switch (act.kind) {
      case "decide": await env.decide(act.id, act.decision, glanceSurface(from)); break;
      case "activity": if (env.routeActivity(act.key, act.action) !== "ok") return { ok: false, message: GONE }; break;
      case "action": await env.invokeAction(act.appId, act.id); break;
      case "widget": await env.pressWidget?.(act.appId, act.widget, { id: act.id, label: act.label, ...(act.row === undefined ? {} : { row: act.row }) }); break;
      case "unfold": env.unfold?.(act.appId, act.widget, act.on); break;
      case "widgetAdd": await env.addToWidget?.(act.appId, act.widget, act.id, act.text, ...(act.day || act.when || act.minutes ? [{ ...(act.day ? { day: act.day } : {}), ...(act.when ? { when: act.when } : {}), ...(act.minutes ? { minutes: act.minutes } : {}) }] : [])); break;
      case "open": env.open(act.target); break;
      case "ask": env.ask?.(act.to, act.text, act.bot, act.files); break;
      case "chat": env.chat?.(act.op); break;
      case "steer": await env.steer?.(act.text); break;
      case "made": env.clearMade?.(); break;
      case "talk": await env.talk?.(act); break;
      case "mic": env.mic?.(act.id, act.said); break;
      case "resume": await env.resume?.(act.key); break;
      case "switch": env.setSwitch?.(act.name, act.on, act.until); break;
      case "keep": env.keep?.(act.keep); break;
      case "stop": if (!(await env.stopWork?.(act.key))) return { ok: false, message: GONE }; break;
    }
    return { ok: true };
  } catch (e) {
    // A decision the host refused is said in the card's own plain words (TRUST-HOST.md "Decide"), and the row keeps only the
    // offers the refusal leaves: a refused Allow once leaves Review.
    const plain = (x: unknown) => (x instanceof Error && x.message ? x.message : "That did not work");
    const no = act.kind === "decide" ? decideRefusal(e) : undefined;
    if (no && act.kind === "decide") env.refused?.(act.id, no.keep);
    return { ok: false, message: (act.kind === "decide" ? refusalWords(e, plain) : plain(e)).slice(0, 200) };
  }
}
