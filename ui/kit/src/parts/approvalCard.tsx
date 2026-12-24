// ApprovalCard: the four-cell approval card from the design language (mini-vision language.html, "Four-cell approval
// card") and TRUST-SPEC section 5. Whoever asks (the agent, orange; a guest, violet) asks the same way: a badge naming who,
// a risk label (with a coloured edge, never colour alone), the action as a title, one "Because" line, the same four cells
// in the same order (What, Where, Cost, Undo) and the same verbs in the same order, safest first (Don't allow, Allow once,
// Allow for this task, Always for <scope>). Which verbs are offered follows TRUST-SPEC 5.4 (`approvalDecisions`): send,
// pay and delete never offer Always; pay never offers "for this task"; send and delete only offer a task yes bound to a
// place (`taskScope`); high risk and an action that cannot be undone offer only Allow once and Don't allow. A caller's
// `decisions` can narrow that table, never widen it. The Undo cell always carries a glyph and words for its state.
//
// Safety (TRUST-SPEC 5.10): a new card never takes focus unless the host asks (`autoFocus`, for the dialog), and then it
// lands on Don't allow at high risk or for an action that cannot be undone. The verbs that grant are inert for
// GUARD_MS after the card mounts or its content changes (a request replaced under the pointer); this is not an
// animation, so reduced motion keeps it. One decision is sent at a time: a second click (or a click after a pending
// one) is ignored until the host clears `busy` without deciding, or shows an `error`. Inert verbs use aria-disabled, not
// `disabled`, so the button the person pressed keeps focus; when the verbs give way to the result line, focus moves to
// that line if it was inside the card.
//
// Keyboard: the verbs are ordinary buttons in Tab order. There is no shortcut for a yes or a no; Escape is left to the
// host (a dialog closes without deciding). Mod+Enter is Review, as in the thread card, when there is a Review action.
// The `compact` variant is the thread form (5.11): no because line, sub lines or preview, and no decision verbs (only
// Review, its primary button, and `actions`). Composition: Icon from the kit's components.tsx, modPressed/isApplePlatform from platform.ts.
// CSS in approvalCard.css (.mini-approval*). A press dispatched by the remote hand (the paired phone's cursor) decides only
// Don't allow: every other verb ignores it (`handPressing`).
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Icon } from "../components";
import { isApplePlatform, modPressed } from "../platform";
import { handPressing } from "@mini/types/remoteHand";
import "./approvalCard.css";

export type ApprovalWho = "agent" | "guest";
export type ApprovalKind = "read" | "change" | "send" | "pay" | "delete";
export type ApprovalRisk = "low" | "medium" | "high";
export type ApprovalDecision = "once" | "task" | "always" | "deny";
export type ApprovalUndoState = "undoable" | "partly" | "no" | "readonly";
/** A cell value: plain content, or a headline with a muted second line. */
export type ApprovalCell = ComponentChildren | { text: ComponentChildren; sub?: ComponentChildren };

const KIND_ICON: Record<ApprovalKind, string> = { read: "eye", change: "edit", send: "send", pay: "tag", delete: "trash" };
const WHO_WORD: Record<ApprovalWho, string> = { agent: "Agent", guest: "Guest" };
const RISK_WORD: Record<ApprovalRisk, string> = { low: "Low risk", medium: "Medium risk", high: "High risk" };
/** The risk a kind carries when the host does not say (TRUST-SPEC 5.4: pay is only ever high). */
const KIND_RISK: Record<ApprovalKind, ApprovalRisk> = { read: "low", change: "medium", send: "medium", pay: "high", delete: "medium" };
const UNDO_ICON: Record<ApprovalUndoState, string> = { undoable: "history", partly: "clock", no: "warn", readonly: "eye" };
const UNDO_WORD: Record<ApprovalUndoState, string> = { undoable: "Can be undone", partly: "Partly undoable", no: "Cannot be undone", readonly: "Read only" };
/** Click-through guard (TRUST-SPEC 5.10): how long the granting verbs stay inert after mount or a content change. */
export const GUARD_MS = 500;

/**
 * The guard for a button that grants outside the card: false for GUARD_MS after it appears and whenever `key` changes (another
 * request under the pointer, the same one in another place, or one that now asks for something else), then true. Disable the
 * button while it is false; saying no never waits.
 */
export function useGrantReady(key: string): boolean {
  const [ready, setReady] = useState<string>();
  useEffect(() => {
    const t = setTimeout(() => setReady(key), GUARD_MS);
    return () => clearTimeout(t);
  }, [key]);
  return ready === key;
}
/** When the expiry is announced, once (TRUST-SPEC 5.10). */
const LAST_MINUTE_MS = 60_000;

export interface ApprovalCardProps {
  /** Who asks: the agent (orange) or a guest (violet ring). */
  who: ApprovalWho;
  /** The asker's name, shown in the badge: "Mini", "codex-bridge". */
  source: string;
  /** The action, as a short imperative: "Read the Q3 sheet". */
  title: string;
  /** The kind of action, drawn as a glyph by the title; it also decides which verbs are offered. Default "change". */
  kind?: ApprovalKind;
  /** The risk class. Default by kind: read low, pay high, the rest medium. */
  risk?: ApprovalRisk;
  /** The words beside the risk edge ("Sends or publishes"). Default "Low risk" / "Medium risk" / "High risk". */
  riskLabel?: string;
  /** One sentence that starts with "Because". */
  because?: ComponentChildren;
  /** The four cells, always in this order. Each may carry a muted `sub` line. A cell the host has no data for is left
   * out (null or undefined) rather than filled with a guess; the others keep their order. */
  what?: ApprovalCell;
  where?: ApprovalCell;
  cost?: ApprovalCell;
  undo?: ApprovalCell;
  /** What undo means here, drawn as a glyph next to the words. "no" turns the cell to danger and offers only once/deny. */
  undoState?: ApprovalUndoState;
  /** The thing "Always" covers ("this sheet", "this folder"). Without it there is no Always button. */
  alwaysScope?: string;
  /** The place a task yes is bound to ("northwind.example"). Send and delete offer no task yes without one. */
  taskScope?: string;
  /** Replaces the task verb's words ("Allow for this conversation", "Allow northwind.example for this task"). */
  taskLabel?: string;
  /** Narrows the verbs offered (never widens what kind and risk allow); shown in the fixed order. */
  decisions?: ApprovalDecision[];
  /** The answer already given. The verbs give way to a status line that says what happened. */
  decided?: ApprovalDecision;
  /** A decision being sent: its button is busy and every verb is inert. */
  busy?: ApprovalDecision;
  /** Sending the answer failed. */
  error?: string;
  /** "Expires in 4 min." Shown, not spoken; the card announces the last minute once when `expiresAt` is set. */
  expires?: string;
  /** When the request expires (an ISO date-time), for the <time> element and the last-minute announcement. */
  expiresAt?: string;
  /** "full" (default) or "compact", the thread form: cells only, Review and actions, no decision verbs. */
  variant?: "full" | "compact";
  /** The line under the verbs: what Mini does with the answer. */
  note?: ComponentChildren;
  /** A preview of what would change or be sent (a diff, the outgoing text). */
  children?: ComponentChildren;
  /** Show a Review button (opens the proposed change read-only). Mod+Enter inside the card is Review. */
  onReview?: () => void;
  reviewLabel?: string;
  /** More actions after the verbs ("Deny & steer…", "Block in this chat"), composed by the host. */
  actions?: ComponentChildren;
  /** Move focus into the card when it appears (the dialog only; a card in a list never takes focus). */
  autoFocus?: boolean;
  onDecide: (decision: ApprovalDecision) => void;
  id?: string;
  /** Added after the kit's own class. */
  class?: string;
  /** Extra attributes for the root (data-* hooks for tests and the region map). */
  attrs?: JSX.HTMLAttributes<HTMLElement> & Record<string, unknown>;
}

/** The fixed order, safest first (TRUST-SPEC 5.10 Tab order). */
const ORDER: ApprovalDecision[] = ["deny", "once", "task", "always"];

/** The risk a card is treated as having: the host's, or its kind's default. */
export function approvalRisk(p: Pick<ApprovalCardProps, "kind" | "risk">): ApprovalRisk {
  return p.risk ?? KIND_RISK[p.kind ?? "change"];
}

/** The verbs a card offers, in the fixed order (TRUST-SPEC 5.4). Exported for hosts that render the verbs elsewhere. */
export function approvalDecisions(p: Pick<ApprovalCardProps, "decisions" | "kind" | "risk" | "undoState" | "alwaysScope" | "taskScope">): ApprovalDecision[] {
  const kind = p.kind ?? "change";
  const allowed = new Set<ApprovalDecision>(["deny", "once"]);
  if (approvalRisk(p) !== "high" && p.undoState !== "no" && kind !== "pay") {
    const placeBound = kind === "send" || kind === "delete";
    if (!placeBound || p.taskScope) allowed.add("task");
    if (!placeBound && p.alwaysScope) allowed.add("always");
  }
  const want = p.decisions ?? ORDER;
  return ORDER.filter((d) => allowed.has(d) && want.includes(d));
}

/** The verb drawn as primary: Allow for this task at low risk when offered, otherwise Allow once (never Don't allow). */
export function approvalPrimary(verbs: ApprovalDecision[], risk: ApprovalRisk): ApprovalDecision | undefined {
  return risk === "low" && verbs.includes("task") ? "task" : verbs.includes("once") ? "once" : undefined;
}

export interface ApprovalScope { alwaysScope?: string; taskScope?: string; taskLabel?: string }

export function decisionLabel(d: ApprovalDecision, s: ApprovalScope = {}): string {
  if (d === "task") return s.taskLabel ?? (s.taskScope ? `Allow for this task, ${s.taskScope} only` : "Allow for this task");
  return d === "once" ? "Allow once" : d === "always" ? `Always for ${s.alwaysScope ?? "this"}` : "Don't allow";
}

/** What the status line says once an answer is given. */
export function decisionResult(d: ApprovalDecision, s: ApprovalScope = {}): string {
  if (d === "task") return s.taskScope ? `Allowed for this task, ${s.taskScope} only.` : "Allowed for this task.";
  return d === "once" ? "Allowed once." : d === "always" ? `Always allowed for ${s.alwaysScope ?? "this"}.` : "Not allowed. Nothing happened.";
}

const isParts = (c: ApprovalCell): c is { text: ComponentChildren; sub?: ComponentChildren } =>
  typeof c === "object" && c !== null && !Array.isArray(c) && "text" in c && !("props" in c);
const cellText = (c: ApprovalCell): string => {
  const v = isParts(c) ? c.text : c;
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
};

function CellValue({ value, sub }: { value: ApprovalCell; sub: boolean }) {
  if (!isParts(value)) return <span class="mini-approval-val">{value}</span>;
  return (
    <span class="mini-approval-val">
      <span>{value.text}</span>
      {sub && value.sub != null && value.sub !== false && <span class="mini-approval-sub">{value.sub}</span>}
    </span>
  );
}

export function ApprovalCard(props: ApprovalCardProps) {
  const { who, source, title, kind = "change", riskLabel, because, what, where, cost, undo, undoState = "undoable", alwaysScope, taskScope, taskLabel,
    decided, busy, error, expires, expiresAt, variant = "full", note, children, onReview, reviewLabel = "Review", actions, autoFocus, onDecide,
    id: rootId, class: cls, attrs } = props;
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const risk = approvalRisk(props);
  const compact = variant === "compact";
  const verbs = compact ? [] : approvalDecisions({ ...props, kind });
  const primary = approvalPrimary(verbs, risk);
  const scope: ApprovalScope = { alwaysScope, taskScope, taskLabel };
  const live = decided === undefined;
  const safeFirst = risk === "high" || undoState === "no";

  // Click-through guard: re-armed whenever the request under the pointer changes.
  const content = [kind, title, cellText(what), cellText(where), cellText(cost), cellText(undo), undoState, risk].join("\u0000");
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), GUARD_MS);
    return () => clearTimeout(t);
  }, [content]);

  // One send at a time. Cleared when a send fails (busy clears without a decision, or an error arrives) or the request changes.
  const sent = useRef<ApprovalDecision | null>(null);
  useEffect(() => { if (busy === undefined && decided === undefined) sent.current = null; }, [busy, decided, error, content]);
  const inert = (d: ApprovalDecision) => !!busy || (d !== "deny" && !armed);
  const decide = (d: ApprovalDecision) => {
    if (!live || inert(d) || sent.current !== null || !verbs.includes(d)) return;
    // Phone as a remote hand (labs): a press from the paired phone's cursor may say no, never yes. The shell refuses it first;
    // this is the card's own check of where the click came from (`@mini/types/remoteHand`).
    if (d !== "deny" && handPressing(box.current?.ownerDocument ?? undefined)) return;
    sent.current = d;
    onDecide(d);
  };

  useEffect(() => {
    if (!autoFocus || !live) return;
    const pick = safeFirst || !primary ? "deny" : primary;
    box.current?.querySelector<HTMLButtonElement>(`.mini-approval-verbs button[data-decision="${pick}"]`)?.focus();
  }, [autoFocus]);

  // Keep the person's place when the verbs give way to the result: read where focus is before this render commits (false
  // on the first render, so a card that mounts already decided never takes focus).
  const focusWasInside = useRef(false);
  focusWasInside.current = !!box.current && typeof document !== "undefined" && box.current.contains(document.activeElement);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (decided === undefined) return;
    const now = document.activeElement;
    if (focusWasInside.current && (!now || now === document.body || !box.current?.contains(now))) status.current?.focus();
  }, [decided]);

  // The expiry is shown, not read on every pass; the last minute is announced once in the status line.
  const [lastMinute, setLastMinute] = useState(false);
  useEffect(() => {
    setLastMinute(false);
    const end = expiresAt ? Date.parse(expiresAt) : NaN;
    if (!live || Number.isNaN(end)) return;
    const left = end - Date.now();
    if (left <= 0) return;
    if (left <= LAST_MINUTE_MS) { setLastMinute(true); return; }
    const wait = left - LAST_MINUTE_MS;
    if (wait > 2 ** 31 - 1) return;
    const t = setTimeout(() => setLastMinute(true), wait);
    return () => clearTimeout(t);
  }, [expiresAt, live]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!onReview || e.repeat || e.key !== "Enter" || !modPressed(e)) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    e.preventDefault();
    e.stopPropagation();
    onReview();
  };

  const cell = (label: string, value: ApprovalCell) => value == null ? null : (
    <div class="mini-approval-cell"><dt class="cap">{label}</dt><dd><CellValue value={value} sub={!compact} /></dd></div>
  );

  return (
    <section {...attrs} ref={box} id={rootId} class={["mini-approval", cls].filter(Boolean).join(" ")} data-who={who} data-kind={kind} data-risk={risk}
      data-variant={variant} data-decided={decided} role="group" aria-labelledby={`${id}-t`}
      aria-describedby={because && !compact ? `${id}-b` : undefined} aria-busy={busy ? "true" : undefined} onKeyDown={onKeyDown}>
      <header class="mini-approval-head">
        <span class="mini-approval-badge"><span class="mini-approval-who">{WHO_WORD[who]}</span>{source.trim().toLowerCase() !== WHO_WORD[who].toLowerCase() && <><span aria-hidden="true"> · </span>{source}</>}</span>
        <span class="mini-approval-risk" data-risk={risk}>{riskLabel ?? RISK_WORD[risk]}</span>
        {expires && (expiresAt
          ? <time class="mini-approval-expires" dateTime={expiresAt} aria-hidden="true">{expires}</time>
          : <span class="mini-approval-expires" aria-hidden="true">{expires}</span>)}
      </header>
      <h3 class="mini-approval-title" id={`${id}-t`}>
        <Icon name={KIND_ICON[kind]} size={14} />
        <span>{title}</span>
      </h3>
      {because && !compact && <p class="mini-approval-because" id={`${id}-b`}>{because}</p>}
      {(what ?? where ?? cost ?? undo) != null && <dl class="mini-approval-cells">
        {cell("What", what)}
        {cell("Where", where)}
        {cell("Cost", cost)}
        {undo != null && <div class="mini-approval-cell" data-undo={undoState}>
          <dt class="cap">Undo</dt>
          <dd>
            <Icon name={UNDO_ICON[undoState]} size={12} />
            <span class="sr-only">{UNDO_WORD[undoState]}: </span>
            <CellValue value={undo} sub={!compact} />
          </dd>
        </div>}
      </dl>}
      {children && !compact && <div class="mini-approval-preview">{children}</div>}
      {live && (verbs.length > 0 || onReview || actions) ? (
        <div class="mini-approval-verbs" role="group" aria-label="Your answer">
          {verbs.map((d) => (
            <ApprovalVerb key={d} d={d} label={decisionLabel(d, scope)} primary={d === primary} busy={busy === d} inert={inert(d)} onClick={() => decide(d)} />
          ))}
          {onReview && (
            <button type="button" class={`btn ${compact ? "primary" : "ghost"} sm`} data-action="review" aria-keyshortcuts={isApplePlatform() ? "Meta+Enter" : "Control+Enter"} onClick={() => onReview()}>
              <Icon name="eye" size={14} />
              {reviewLabel}
            </button>
          )}
          {actions}
        </div>
      ) : null}
      <div ref={status} tabIndex={-1} class={decided === undefined ? "mini-approval-status sr-only" : "mini-approval-status"} role="status"
        data-result={decided === undefined ? undefined : decided === "deny" ? "deny" : "allow"}>
        {decided !== undefined
          ? <><Icon name={decided === "deny" ? "x" : "check"} size={12} /><span>{decisionResult(decided, scope)}</span></>
          : lastMinute ? `One minute left to answer: ${title}.` : `${source} is waiting for you to allow: ${title}.`}
      </div>
      {error && <div class="mini-approval-error" role="alert"><Icon name="warn" size={12} /><span>{error}</span></div>}
      {note && <p class="mini-approval-note">{note}</p>}
    </section>
  );
}

/** A verb button. Inert (busy, or a grant inside the click-through guard) is aria-disabled, not disabled, so focus stays. */
function ApprovalVerb({ d, label, primary, busy, inert, onClick }: { d: ApprovalDecision; label: string; primary: boolean; busy: boolean; inert: boolean; onClick: () => void }) {
  return (
    <button type="button" class={["btn", "sm", primary ? "primary" : ""].filter(Boolean).join(" ")} data-decision={d}
      aria-disabled={inert ? "true" : undefined} aria-busy={busy ? "true" : undefined} onClick={onClick}>
      {label}
    </button>
  );
}
