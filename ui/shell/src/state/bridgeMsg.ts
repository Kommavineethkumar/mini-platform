// Validation of messages that arrive from app iframes (CONTRACT § 5). Pure: callers pass in the expected source.
// Anything that fails validation is dropped silently, an app can never crash the shell with a malformed message.
import { COLLAB_ROLES, SUGGESTION_OPS, type ApprovalRequest, type CollabRole, type Context, type QuestionAnswer, type Slot, type SuggestionOp } from "@mini/types";
import { parseLinkMessage, type LinkIn } from "@mini/sdk/link";
import { parseModeRequest, type TakeoverMode } from "./island";
import type { EngineActionRequest, TabDragState } from "@mini/types";
import { parseEngineAction } from "./engineActions";
import { parseTabDrag } from "./tabDrop";
import { parseMicMessage, type MicMessage } from "./mic";
import { parseToolbarState, type ToolbarState } from "@mini/types/toolbar";

export type AppMessage =
  /**
   * `doc`: the SDK's token for its document, the same in every repeat of its `hello`. `handoff: 1`: the SDK completes
   * pop-out handoffs explicitly (state/popHandoff.ts). Both absent from older SDKs.
   */
  | { type: "hello"; id?: string; doc?: string; handoff?: 1 }
  /** The document finished applying its init's pop-out handoff `handoff` (`init.view.handoff`). */
  | { type: "handoff.done"; handoff: string; ok: boolean }
  /** The document's handoff completion consumer came (`complete: true`) or went after its `hello`. */
  | { type: "handoff.mode"; complete: boolean }
  | ({ type: "ui/engineAction"; id: string } & EngineActionRequest)
  | ({ type: "ui/tabDrag"; end?: { x: number; y: number; unhandled: boolean } } & TabDragState)
  | { type: "setTitle"; title: string; subtitle?: string }
  | { type: "island"; state: string; text: string; progress?: unknown }
  | { type: "openView"; app?: string; view: string; slot?: Slot; params?: unknown; context?: Context; instance?: string; newInstance?: boolean }
  | { type: "toast"; text: string; action?: string }
  | { type: "focus" }
  | { type: "requestRect"; id?: string }
  | { type: "occlude"; on: boolean }
  | { type: "contextMenu"; id?: string; items: MenuSpec[]; x?: number; y?: number }
  | { type: "commandResult"; re: string; output?: unknown; error?: { code?: string; message?: string } }
  | { type: "intent.send"; id: string; intent: string; data: Record<string, unknown>; choose: boolean }
  // The Island app (CONTRACT § 5 "Island takeover"). Only that app's frames are acted on: frame/voice/IslandHost.tsx checks the sender.
  | { type: "island.mode"; id?: string; mode: TakeoverMode }
  | { type: "island.dock"; w: number; h: number }
  | { type: "island.act"; op: string; key: string; action?: string }
  | { type: "island.start" }
  // App links (docs/INTEGRATION.md): validated by `@mini/sdk/link`, brokered by state/islandLink.ts.
  | LinkIn
  | { type: "developerMode.ask"; id: string }
  // Widget suggestions (AK10): an app suggests one of its widgets (`mini.widgets.suggest`, answered with `widgets.suggest.result`); the
  // Dashboard's shelf tells the shell what the person pressed and whether it is on screen.
  | { type: "widgets.suggest"; id: string; widget: string; reason: string; until?: number; level?: string }
  | { type: "suggestion.act"; card: string; op: SuggestionOp }
  | { type: "suggestions.watch"; visible: boolean }
  // An app's own thread (the Agent's question and request cards): `request.review` only opens the shell's review dialog;
  // `question.answer` answers or cancels a `question` that app asked (checked by `questionDecision`), answered with
  // `question.answer.result {re}` when it has an id. Nothing else (permissions, actions, installs, credentials) is decided.
  | { type: "request.review"; requestId: string }
  | QuestionAnswerMsg
  // Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.5): the scope question, the same-device
  // relay (the payload is not interpreted, only capped), the room's status for the pill, the personal-copy switch.
  | { type: "collab.scope.get"; id: string }
  | { type: "collab.local"; room: string; scopeKey: string; payload: Record<string, unknown> }
  | ({ type: "collab.status" } & CollabStatusReport)
  | { type: "collab.mode"; mode: "personal" | "team" }
  // A sandboxed app speaking through the shell's live region (§ 6.3); the shell rate-limits it per frame.
  | { type: "announce"; text: string; priority: "polite" | "assertive" }
  // An app's own navigation bar handed to the top band (docs/design/browser-chrome-in-topbar.md): its state (`null` takes it back), and a
  // keyboard route into the band's address field (⌘L pressed where only the app hears it).
  | { type: "toolbar.state"; state: ToolbarState | null }
  | { type: "toolbar.omnibox"; op: "focus" }
  | MicMessage;

export interface QuestionAnswerMsg { type: "question.answer"; id?: string; requestId: string; decision: "answer" | "deny"; choiceId?: string; text?: string; done?: true }

export interface CollabStatusPeer { id: string; name: string; role: CollabRole; hue: number; editing?: string }
/** What a room tells the shell about itself (`collab.status`). */
export interface CollabStatusReport { room: string; status: "loading" | "live" | "offline" | "closed"; readOnly: boolean; peers: CollabStatusPeer[] }
/** `collab.local`: the serialised payload the shell relays at most; `announce`: the longest sentence; the most peers a pill lists. */
export const COLLAB_LOCAL_MAX = 64 * 1024;
export const ANNOUNCE_MAX = 200;
const COLLAB_PEERS_MAX = 64;
const COLLAB_STATUSES: readonly string[] = ["loading", "live", "offline", "closed"];

export interface MenuSpec { id: string; label: string; icon?: string; danger?: boolean; separator?: boolean; disabled?: boolean }

export const SLOTS: readonly string[] = ["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window"];
const LIMITS = { title: 200, text: 500, id: 200, items: 30 };
/** An inline answer: the host takes at most 2000 characters of text (it checks again). */
export const ANSWER_LIMITS = { text: 2000, choiceId: 200 };
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
/** Largest intent `data` the shell passes on (serialised JSON); the host checks the shape (CONTRACT § 3.8). */
export const INTENT_DATA_MAX = 3 * 1024 * 1024;
/** The most the Island app may ask for in the band (px). */
export const DOCK_MAX = { w: 560, h: 440 };
const INTENT_NAME = /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const optStr = (v: unknown, max: number): string | undefined | null => (v === undefined ? undefined : str(v, max) ?? null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export interface RawEvent { data: unknown; source: unknown; origin: string }

/**
 * The `context` of an `openView` (CONTRACT § 5): an object with a non-empty string `workspace` and optional non-empty
 * `account`, `org` and `project` strings. `undefined` when absent, `null` when malformed (the message is dropped).
 */
export function parseOpenContext(v: unknown): Context | undefined | null {
  if (v === undefined) return undefined;
  if (!isObj(v)) return null;
  const workspace = str(v.workspace, LIMITS.id * 2)?.trim();
  if (!workspace) return null;
  const out: Context = { workspace };
  for (const k of ["account", "org", "project"] as const) {
    if (v[k] === undefined || v[k] === null || v[k] === "") continue;
    const s = str(v[k], LIMITS.id)?.trim();
    if (!s) return null;
    out[k] = s;
  }
  return out;
}

/**
 * @param expectedSource the iframe's contentWindow
 * @param hostOrigin allowed in addition to the opaque "null" origin of the sandbox
 */
export function parseAppMessage(ev: RawEvent, expectedSource: unknown, hostOrigin?: string): AppMessage | null {
  if (!expectedSource || ev.source !== expectedSource) return null;
  if (ev.origin !== "null" && ev.origin !== hostOrigin) return null;
  const d = ev.data;
  if (!isObj(d) || d.mini !== 1 || typeof d.type !== "string") return null;
  const id = optStr(d.id, LIMITS.id);
  if (id === null) return null;

  switch (d.type) {
    case "ui/engineAction": {
      const request = parseEngineAction(d);
      return id && request ? { type: "ui/engineAction", id, ...request } : null;
    }
    case "ui/tabDrag": {
      if (d.active === false) {
        const end = isObj(d.end) && num(d.end.x) !== undefined && num(d.end.y) !== undefined
          ? { x: d.end.x as number, y: d.end.y as number, unhandled: d.end.unhandled === true } : undefined;
        return { type: "ui/tabDrag", active: false, ...(end ? { end } : {}) };
      }
      const tab = parseTabDrag(d.tab);
      return d.active === true && tab ? { type: "ui/tabDrag", active: true, tab } : null;
    }
    case "hello":
      return {
        type: "hello", id,
        ...(typeof d.doc === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(d.doc) ? { doc: d.doc } : {}),
        ...(d.handoff === 1 ? { handoff: 1 as const } : {}),
      };
    case "handoff.done":
      return typeof d.handoff === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(d.handoff) ? { type: "handoff.done", handoff: d.handoff, ok: d.ok !== false } : null;
    case "handoff.mode":
      return typeof d.complete === "boolean" ? { type: "handoff.mode", complete: d.complete } : null;
    case "focus":
      return { type: "focus" };
    case "requestRect":
      return { type: "requestRect", id };
    case "occlude": // pop-up room over the app's native pages (CONTRACT § 5)
      return typeof d.on === "boolean" ? { type: "occlude", on: d.on } : null;
    case "setTitle": {
      const title = str(d.title, LIMITS.title);
      const sub = optStr(d.subtitle, LIMITS.title);
      if (title === undefined || sub === null) return null;
      return { type: "setTitle", title, subtitle: sub };
    }
    case "island": {
      const state = str(d.state, 40);
      const text = str(d.text, LIMITS.text) ?? (d.text === undefined ? "" : undefined);
      if (state === undefined || text === undefined) return null;
      return { type: "island", state, text, progress: d.progress };
    }
    case "openView": {
      const view = str(d.view, LIMITS.id);
      const app = optStr(d.app, LIMITS.id);
      if (!view || app === null) return null;
      if (d.slot !== undefined && (typeof d.slot !== "string" || !SLOTS.includes(d.slot))) return null;
      if (d.instance !== undefined && (typeof d.instance !== "string" || !d.instance.trim() || d.instance.length > 128 || /[\p{Cc}\p{Cf}]/u.test(d.instance))) return null;
      if (d.newInstance !== undefined && typeof d.newInstance !== "boolean") return null;
      if (d.popout !== undefined && typeof d.popout !== "boolean") return null;
      const context = parseOpenContext(d.context);
      if (context === null) return null;
      return { type: "openView", app, view, slot: d.popout === true ? "window" : d.slot as Slot | undefined, ...(d.instance !== undefined ? { instance: d.instance as string } : {}), ...(d.newInstance !== undefined ? { newInstance: d.newInstance as boolean } : {}), params: d.params, ...(context ? { context } : {}) };
    }
    case "toast": {
      const text = str(d.text, LIMITS.text);
      const action = optStr(d.action, 60);
      if (!text || action === null) return null;
      return { type: "toast", text, action };
    }
    case "contextMenu": {
      if (!Array.isArray(d.items) || d.items.length > LIMITS.items) return null;
      const items: MenuSpec[] = [];
      for (const [i, raw] of d.items.entries()) {
        if (!isObj(raw)) return null;
        if (raw.separator === true) { items.push({ id: `sep${i}`, label: "", separator: true }); continue; }
        const label = str(raw.label, 120);
        if (!label) return null;
        items.push({ id: str(raw.id, LIMITS.id) ?? String(i), label, icon: str(raw.icon, 30), danger: raw.danger === true, disabled: raw.disabled === true });
      }
      return { type: "contextMenu", id, items, x: num(d.x), y: num(d.y) };
    }
    case "commandResult": {
      const re = str(d.re, LIMITS.id);
      if (!re) return null;
      const e = isObj(d.error) ? { code: str(d.error.code, 60), message: str(d.error.message, LIMITS.text) } : undefined;
      return { type: "commandResult", re, output: d.output, error: e };
    }
    case "intent.send": { // CONTRACT § 3.8: needs an id (the answer is `intent.result {re}`)
      if (!id || typeof d.intent !== "string" || !INTENT_NAME.test(d.intent) || !d.intent.includes(".") || !isObj(d.data)) return null;
      let size = Infinity;
      try { size = JSON.stringify(d.data).length; } catch { /* cyclic: drop */ }
      if (size > INTENT_DATA_MAX) return null;
      return { type: "intent.send", id, intent: d.intent, data: d.data, choose: d.choose === true };
    }
    case "developerMode.ask": // the Browser's Inspect Element while developer mode is off: the shell asks the person
      return id ? { type: "developerMode.ask", id } : null;
    case "widgets.suggest": { // needs an id (the answer is `widgets.suggest.result {re}`); the words are cut and cleaned by the shell
      const widget = str(d.widget, 80), reason = str(d.reason, 400), level = optStr(d.level, 20);
      if (!id || !widget || !reason || level === null) return null;
      const until = d.until === undefined ? undefined : num(d.until);
      if (d.until !== undefined && until === undefined) return null;
      return { type: "widgets.suggest", id, widget, reason, until, level };
    }
    case "suggestion.act": { // the Dashboard shelf's buttons; the shell checks the sender is the Dashboard
      const card = str(d.card, 300);
      if (!card || typeof d.op !== "string" || !(SUGGESTION_OPS as readonly string[]).includes(d.op)) return null;
      return { type: "suggestion.act", card, op: d.op as SuggestionOp };
    }
    case "suggestions.watch":
      return typeof d.visible === "boolean" ? { type: "suggestions.watch", visible: d.visible } : null;
    case "request.review": {
      const requestId = str(d.requestId, LIMITS.id);
      return requestId && REQUEST_ID.test(requestId) ? { type: "request.review", requestId } : null;
    }
    case "question.answer": {
      const requestId = str(d.requestId, LIMITS.id);
      if (!requestId || !REQUEST_ID.test(requestId) || (d.decision !== "answer" && d.decision !== "deny")) return null;
      if (d.decision === "deny") return { type: "question.answer", id, requestId, decision: "deny" }; // a cancel carries nothing else
      const choiceId = optStr(d.choiceId, ANSWER_LIMITS.choiceId);
      const text = optStr(d.text, ANSWER_LIMITS.text);
      if (choiceId === null || text === null || (d.done !== undefined && typeof d.done !== "boolean")) return null;
      const t = text?.trim() ? text : undefined;
      if (!choiceId && !t && d.done !== true) return null;
      return { type: "question.answer", id, requestId, decision: "answer", ...(choiceId ? { choiceId } : {}), ...(t ? { text: t } : {}), ...(d.done === true ? { done: true as const } : {}) };
    }
    case "mic.start": case "mic.stop": case "mic.cancel": case "mic.devices":
      return parseMicMessage(d); // needs an id (every answer is addressed to it)
    case "island.mode": {
      const r = parseModeRequest(d);
      return r ? { type: "island.mode", id: r.id, mode: r.mode } : null;
    }
    case "island.dock": { // the size the presenter wants in the band's centre (px, capped)
      const w = num(d.w), h = num(d.h);
      if (w === undefined || h === undefined) return null;
      return { type: "island.dock", w: Math.max(0, Math.min(DOCK_MAX.w, Math.round(w))), h: Math.max(0, Math.min(DOCK_MAX.h, Math.round(h))) };
    }
    case "island.act": {
      const key = str(d.key, 160), op = str(d.op, 20), action = optStr(d.action, 64);
      if (!key || !op || action === null) return null;
      return { type: "island.act", op, key, action };
    }
    case "island.start":
      return { type: "island.start" };
    case "link.hello": case "link.bye": case "link.ping": case "link.publish": case "link.call":
      return parseLinkMessage(d);
    case "collab.scope.get": // a request: the answer is `collab.scope {re}`
      return id ? { type: "collab.scope.get", id } : null;
    case "collab.local": {
      const room = str(d.room, 64), scopeKey = str(d.scopeKey, LIMITS.id * 4);
      if (!room || !scopeKey || !isObj(d.payload)) return null;
      try { if (JSON.stringify(d.payload).length > COLLAB_LOCAL_MAX) return null; } catch { return null; }
      return { type: "collab.local", room, scopeKey, payload: d.payload };
    }
    case "collab.status": {
      const room = str(d.room, 64), status = str(d.status, 20);
      if (!room || !status || !COLLAB_STATUSES.includes(status) || typeof d.readOnly !== "boolean" || !Array.isArray(d.peers) || d.peers.length > COLLAB_PEERS_MAX) return null;
      const peers: CollabStatusPeer[] = [];
      for (const p of d.peers) {
        if (!isObj(p)) return null;
        const pid = str(p.id, LIMITS.id), name = str(p.name, LIMITS.title), role = str(p.role, 20), hue = num(p.hue), editing = optStr(p.editing, LIMITS.id);
        if (!pid || name === undefined || !role || !(COLLAB_ROLES as readonly string[]).includes(role) || hue === undefined || editing === null) return null;
        peers.push({ id: pid, name, role: role as CollabRole, hue, ...(editing ? { editing } : {}) });
      }
      return { type: "collab.status", room, status: status as CollabStatusReport["status"], readOnly: d.readOnly, peers };
    }
    case "collab.mode":
      return d.mode === "personal" || d.mode === "team" ? { type: "collab.mode", mode: d.mode } : null;
    case "announce": {
      const text = str(d.text, ANNOUNCE_MAX)?.trim();
      if (!text || (d.priority !== undefined && d.priority !== "polite" && d.priority !== "assertive")) return null;
      return { type: "announce", text, priority: d.priority === "assertive" ? "assertive" : "polite" };
    }
    case "toolbar.state": {
      if (d.state === null) return { type: "toolbar.state", state: null };
      const state = parseToolbarState(d.state);
      return state ? { type: "toolbar.state", state } : null;
    }
    case "toolbar.omnibox":
      return d.op === "focus" ? { type: "toolbar.omnibox", op: "focus" } : null;
    default:
      return null; // includes messages meant for the app (init, theme …) bounced back at us
  }
}

/** The request was made by `appId` itself (as the app, or as its agent run). */
export const requestFromApp = (r: Pick<ApprovalRequest, "actor">, appId: string): boolean =>
  (r.actor?.kind === "agent" || r.actor?.kind === "app") && r.actor.appId === appId;

export type QuestionDecision = { ok: true; decision: "answer" | "deny"; answer?: QuestionAnswer } | { ok: false; reason: string };

/**
 * May the app `appId` answer request `r` the way `msg` says, and with what? Only a pending `question` that this very app
 * asked, routed to the person; the answer must fit the question (one of its choices, text only when it takes text, Done
 * only when it waits for a tab). Everything else is refused: an app can never approve permissions, actions, installs or
 * credentials through this, nor answer another app's question.
 */
export function questionDecision(r: ApprovalRequest | undefined, msg: Pick<QuestionAnswerMsg, "requestId" | "decision" | "choiceId" | "text" | "done">, appId: string): QuestionDecision {
  const gone = "This question has already been answered or has expired.";
  if (!r || r.id !== msg.requestId) return { ok: false, reason: gone };
  if (r.kind !== "question") return { ok: false, reason: "Only a question can be answered from here. Review this request in Mini." };
  if (!requestFromApp(r, appId)) return { ok: false, reason: "This question was asked by another app." };
  if (r.status !== "pending") return { ok: false, reason: gone };
  if (r.routedTo && r.routedTo !== "user") return { ok: false, reason: "An admin of your organization answers this question." };
  if (msg.decision === "deny") return { ok: true, decision: "deny" };
  const d = (r.detail ?? {}) as { choices?: unknown; allowText?: unknown; waitFor?: unknown };
  const choices = Array.isArray(d.choices) ? d.choices.filter((c): c is { id: string } => !!c && typeof (c as { id?: unknown }).id === "string").map((c) => c.id) : [];
  const answer: QuestionAnswer = {};
  if (msg.choiceId) {
    if (!choices.includes(msg.choiceId)) return { ok: false, reason: "That is not one of the choices." };
    answer.choiceId = msg.choiceId;
  }
  const text = msg.text?.trim();
  if (text) {
    if (d.allowText !== true) return { ok: false, reason: "This question does not take a typed answer." };
    if (text.length > ANSWER_LIMITS.text) return { ok: false, reason: `Keep the answer under ${ANSWER_LIMITS.text} characters.` };
    answer.text = text;
  }
  if (msg.done) {
    if (!d.waitFor) return { ok: false, reason: "This question is not waiting for a tab." };
    answer.done = true;
  }
  if (!answer.choiceId && !answer.text && !answer.done) return { ok: false, reason: "Choose an option or write an answer." };
  return { ok: true, decision: "answer", answer };
}
