// FailureCard: the vision's kind failure (language.html, "The failure card"; Components.dc "Kind-failure card"). Three honest
// sentences and one button, drawn inside the failing pane only: ① what happened, in words with no codes, ② what is safe (what
// was not changed), said before the fix, ③ the one thing to do. Pre-mended: when the fix is already staged, ③ becomes
// "Already staged" with its diff, and the actions are Apply and Undo; given onToggleLine, every diff line has a tick so the
// person can cut the fix down, and each line can show its pass / fail on a copy. The agent's offer is a sentence of its own;
// with no model connected the caller leaves it out (hidden, never greyed). Technical details (codes, logs) sit behind a
// Details disclosure.
//
// StatePanel (statePanel.tsx) stays the one-line state of a whole region (loading, empty, error, offline); this card is the
// longer anatomy for a failure the person needs to understand and recover from. It reuses the kit's Button, Checkbox and Icon.
// Tone is never colour alone: each tone has its own glyph shape (error is the kit's "danger" octagon, warn the triangle) and a word for
// screen readers (Error / Warning / Blocked). Roles follow Banner: error and blocked are an alert, warn, info and ok a status.
// Only the head and the three sentences are live; the diff, the offer, the actions and the details sit outside it, so a
// changing offer, a ticked line or opening Details is not announced again. Escape closes open details and gives focus back to
// their button. CSS in failureCard.css.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Icon, useFieldId } from "../components";
import type { IconName } from "../icons";
import type { EmptyAction } from "./emptyState";
import "./failureCard.css";

/** blocked: stopped by a rule, a policy or a missing sign-in (the vision's "lock" and "pol"); pass `icon` for the policy glyph. */
export type FailureTone = "error" | "warn" | "info" | "ok" | "blocked";

/** An action of the card: a label, a click, and what a Button can say about itself (icon, disabled, haspopup). */
export type FailureAction = EmptyAction;

/** One line of a staged diff. A line starting with "-" / "−" is a removal, "+" an addition; the sign stays in the text. */
export interface FailureDiffLine {
  text: string;
  /** Whether the line is in the fix (its tick). Defaults to true. Only drawn when the fix has onToggleLine. */
  checked?: boolean;
  /** The line's result after "Try it on a copy". */
  result?: "pass" | "fail";
  /** The "+" line that goes with this "−" line in one change: drawn under it, inside the same tick. */
  to?: string;
  /** A few words on the result ("Agent tasks would use the provider default."), drawn under the line. */
  note?: ComponentChildren;
}

/** Pre-mended: a fix Mini has already staged. */
export interface FailureFix {
  /** What the staged fix does, in one sentence. */
  change: ComponentChildren;
  diff?: readonly (string | FailureDiffLine)[];
  /** Given, every diff line gets a tick so the person can cut the fix down before it runs. */
  onToggleLine?: (index: number, checked: boolean) => void;
  /** A line about the fix that changes as the person works with it (a try on a copy, the time left to undo), drawn after the
   *  diff as a polite status, so a tick or a result is said once without repeating the card's alert. */
  status?: ComponentChildren;
}

/** The words of the card's own labels, for translation. */
export interface FailureLabels {
  happened: string;
  safe: string;
  todo: string;
  staged: string;
  details: string;
  diff: string;
  pass: string;
  fail: string;
}

const LABELS: FailureLabels = {
  happened: "What happened", safe: "What is safe", todo: "One thing to do", staged: "Already staged", details: "Details", diff: "Staged change",
  pass: "Passed", fail: "Failed",
};


const GLYPH: Record<Exclude<FailureTone, "error">, IconName> = { warn: "warn", info: "info", ok: "check", blocked: "lock" };
const ROLE: Record<FailureTone, "alert" | "status"> = { error: "alert", blocked: "alert", warn: "status", info: "status", ok: "status" };
/** Said before the title to a screen reader. info and ok carry no word: their title says it. */
const TONE_WORD: Record<FailureTone, string> = { error: "Error", warn: "Warning", blocked: "Blocked", info: "", ok: "" };

export interface FailureCardProps {
  title: ComponentChildren;
  /** ① What happened and why, in plain words (no error codes; those go in `details`). */
  happened: ComponentChildren;
  /** ② What is safe: what was not changed or lost. Leave it out when nothing can be said truthfully; the card then numbers
   *  its facts 1, 2 (data-step keeps naming the part: 1 happened, 2 safe, 3 the thing to do). */
  safe?: ComponentChildren;
  /** ③ The one thing to do. Replaced by the staged fix when `staged` is set. */
  todo?: ComponentChildren;
  /** Pre-mended: the fix is already staged. */
  staged?: FailureFix;
  tone?: FailureTone;
  /** Replaces the tone's glyph (shield for an organisation's policy, clock, cloudoff). */
  icon?: IconName | string;
  /** The word a screen reader hears before the title; "" for none. Defaults to Error / Warning / Blocked by tone. */
  toneLabel?: string;
  /** Make the title a heading at this level (role="heading"), so the card can be reached by heading. */
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  /** The agent's offer to do it ("I can retry for you every 30 seconds."). Leave it out when no model is connected. */
  offer?: ComponentChildren;
  /** The offer's own button ("Retry for me"), drawn in the offer line. */
  offerAction?: FailureAction;
  /** The one primary action: Retry (pass icon "refresh"), Choose folder, Apply the fix. */
  action?: FailureAction;
  /** A second, quieter action (Open logs, Save as file, Not now). */
  secondary?: FailureAction;
  /** Anything else for the action row, after the two buttons (a segmented control, a LinkButton). */
  actions?: ComponentChildren;
  /** Undo for a staged or applied fix ("Undo for 10 minutes"). */
  undo?: FailureAction;
  /** Technical details (a code, a log line), shown behind a Details button. A string is set in monospace. */
  details?: ComponentChildren;
  /** Move focus to the first action when the card appears (use after a failure the person triggered). */
  focusAction?: boolean;
  labels?: Partial<FailureLabels>;
  class?: string;
  id?: string;
  /** Extra attributes for the root (data-* hooks for tests and the region map). */
  attrs?: JSX.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}

const sign = (line: string): "del" | "ins" | undefined => (/^[-−]/.test(line) ? "del" : line.startsWith("+") ? "ins" : undefined);
const given = (c: ComponentChildren) => c != null && c !== false && c !== "";

export function FailureCard({ title, happened, safe, todo, staged, tone = "error", icon, toneLabel, level, offer, offerAction, action, secondary, actions, undo, details, focusAction, labels, class: cls, id, attrs }: FailureCardProps) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useFieldId("fail-t");
  const detailsId = useFieldId("fail-d");
  const L = { ...LABELS, ...labels };
  const word = toneLabel ?? TONE_WORD[tone];
  const hasDetails = given(details);

  useEffect(() => {
    if (!focusAction) return;
    // Someone who went on typing while the save was failing keeps the keyboard: their next words would be lost, and a space or
    // Enter would press the button. The card is an alert, so it is said to them all the same.
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.matches('textarea, input, [contenteditable]:not([contenteditable="false"])')) return;
    const el = box.current;
    (el?.querySelector<HTMLButtonElement>(".mini-fail-acts .primary:not(:disabled)") ?? el?.querySelector<HTMLButtonElement>("button:not(:disabled)"))?.focus();
  }, [focusAction]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    box.current?.querySelector<HTMLButtonElement>(".mini-fail-more")?.focus();
  };

  // The shown number counts the facts drawn, so a card with no "What is safe" reads 1, 2; data-step names the part.
  let shown = 0;
  const step = (n: 1 | 2 | 3, label: string, body: ComponentChildren) => (
    <div class="mini-fail-fact" data-step={n}>
      <dt class="cap"><span class="mini-fail-n" aria-hidden="true">{++shown}</span>{label}</dt>
      <dd>{body}</dd>
    </div>
  );

  const button = (a: FailureAction | undefined, kind: "primary" | "", size: "" | "sm" = "") => a && (
    <Button kind={kind} size={size} icon={a.icon} onClick={a.onClick} disabled={a.disabled} haspopup={a.haspopup}>{a.label}</Button>
  );

  const toggle = staged?.onToggleLine;
  const diff = staged?.diff?.length ? (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="mini-fail-diff" aria-label={L.diff}>
      {staged.diff.map((d, i) => {
        const line: FailureDiffLine = typeof d === "string" ? { text: d } : d;
        const code = line.to
          ? <span class="mini-fail-pair"><code data-sign={sign(line.text)}>{line.text}</code><code data-sign={sign(line.to)}>{line.to}</code>{given(line.note) && <span class="mini-fail-note">{line.note}</span>}</span>
          : given(line.note) ? <span class="mini-fail-pair"><code>{line.text}</code><span class="mini-fail-note">{line.note}</span></span> : <code>{line.text}</code>;
        return (
          <li key={i} data-sign={line.to ? "change" : sign(line.text)} data-result={line.result} data-off={toggle && line.checked === false ? "true" : undefined}>
            {toggle ? <Checkbox checked={line.checked ?? true} onChange={v => toggle(i, v)} label={code} /> : code}
            {line.result && (
              <span class="mini-fail-result">
                <Icon name={line.result === "pass" ? "check" : "x"} size={14} />
                <span class="sr-only">{line.result === "pass" ? L.pass : L.fail}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  ) : undefined;

  const status = given(staged?.status) ? <p class="mini-fail-status" role="status">{staged?.status}</p> : undefined;

  const hasActs = action || secondary || given(actions) || undo || hasDetails;

  return (
    <div {...attrs} class={["mini-fail-card", cls].filter(Boolean).join(" ")} id={id} data-tone={tone} data-staged={staged ? "true" : undefined} role="group" aria-labelledby={titleId} ref={box} onKeyDown={onKeyDown}>
      <div class="mini-fail-say" role={ROLE[tone]}>
        <div class="mini-fail-head">
          <span class="mini-fail-glyph" aria-hidden="true">
            {icon ? <Icon name={icon} size={14} /> : tone === "error" ? <Icon name="danger" size={14} /> : <Icon name={GLYPH[tone]} size={14} />}
          </span>
          <div class="mini-fail-title" id={titleId} role={level ? "heading" : undefined} aria-level={level}>
            {word && <span class="sr-only">{word}: </span>}
            {title}
          </div>
        </div>
        <dl class="mini-fail-facts">
          {step(1, L.happened, happened)}
          {given(safe) && step(2, L.safe, safe)}
          {staged ? step(3, L.staged, staged.change) : todo != null && step(3, L.todo, todo)}
        </dl>
      </div>
      {diff}
      {status}
      {offer != null && (
        <div class="mini-fail-offer">
          <span class="mini-fail-offer-mark" aria-hidden="true"><Icon name="agent" size={14} /></span>
          <span class="mini-fail-offer-text">{offer}</span>
          {button(offerAction, "", "sm")}
        </div>
      )}
      {hasActs && (
        <div class="mini-fail-acts">
          {button(action, "primary")}
          {button(secondary, "")}
          {given(actions) && actions}
          {button(undo, "")}
          {hasDetails && (
            <Button kind="ghost" size="sm" class="mini-fail-more" icon={open ? "down" : "right"} expanded={open} describedBy={titleId} onClick={() => setOpen(o => !o)}>
              {L.details}
            </Button>
          )}
        </div>
      )}
      {hasDetails && open && (
        <section class="mini-fail-details" id={detailsId} aria-label={L.details}>
          {typeof details === "string" ? <pre class="mono">{details}</pre> : details}
        </section>
      )}
    </div>
  );
}
