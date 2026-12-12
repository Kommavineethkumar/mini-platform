// BecauseLine: the one sentence that explains a choice Mini or an agent made for you.
// It starts with "Because", names its source (you, your work, your organisation, an agent) and
// ends with a way out ("Not this"), unless the choice is locked by policy, when it says who set it.
// Where the choice comes from a rule the person can edit (Mise en place), it says so, shows the trigger
// and offers "Edit rule".
// Three shapes from the vision: "inline" (a quiet line under a row or card, the reason folds out
// behind "Why?"), "rule" (the same line set off by an inline-start rule, for use inside a card) and
// "block" (a tinted strip with the reason always shown and the actions at the end).
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon, useFieldId } from "../components";
import type { IconName } from "../icons";
import "./becauseLine.css";

/** Who the choice came from. Colours the lead mark; "org" choices are usually also `locked`. */
export type BecauseSource = "you" | "work" | "agent" | "org";
export type BecauseVariant = "inline" | "rule" | "block";

const SOURCE_ICON: Record<BecauseSource, IconName> = { you: "user", work: "history", agent: "agent", org: "org" };

/** An editable rule behind the choice: `trigger` is shown as "This is a rule: {trigger}", `onEdit` opens the editor. */
export interface BecauseRule {
  trigger: ComponentChildren;
  onEdit: () => void;
  editLabel?: string;
}

export interface BecauseLineProps {
  /** The sentence after the lead, e.g. "Dana asked twice and your calendar is free." */
  children: ComponentChildren;
  source?: BecauseSource;
  variant?: BecauseVariant;
  /** The bold opening word, "Because" by default. `false` drops it, for sentences that already carry their own opening. */
  lead?: ComponentChildren | false;
  /** The glyph before the sentence; defaults to the source's icon (or a lock when `locked`). `false` draws none. */
  mark?: IconName | false;
  /** Where the reason came from, shown behind "Why?" (inline, rule) or under the sentence (block). */
  detail?: ComponentChildren;
  /** The way out. Omitted or `locked`: no "Not this" button. */
  onNotThis?: () => void;
  notThisLabel?: string;
  /** The choice comes from a rule the person can edit; hidden actions when `locked`. */
  rule?: BecauseRule;
  /** A policy choice the person cannot undo; `lockedBy` names who set it. */
  locked?: boolean;
  lockedBy?: string;
  /** Controlled disclosure of `detail` (inline, rule); uncontrolled when omitted. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  class?: string;
}

export function BecauseLine(props: BecauseLineProps) {
  const { source = "work", variant = "inline", lead = "Because", detail, onNotThis, notThisLabel = "Not this", rule, locked = false, lockedBy = "your organisation" } = props;
  const [own, setOwn] = useState(props.defaultOpen ?? false);
  const open = props.open ?? own;
  const id = useFieldId("bec");
  const textId = `${id}-text`;
  const detailId = `${id}-why`;
  const foldable = variant !== "block" && detail != null;
  const showDetail = detail != null && (variant === "block" || open);
  const canOut = onNotThis != null && !locked;
  const canEdit = rule != null && !locked;
  const mark = props.mark === false ? null : props.mark ?? (locked ? "lock" : SOURCE_ICON[source]);
  const toggle = () => { const next = !open; if (props.open === undefined) setOwn(next); props.onOpenChange?.(next); };
  const cls = ["mini-because", props.class].filter(Boolean).join(" ");
  return (
    <div class={cls} data-variant={variant} data-source={source} data-locked={locked ? "" : undefined} role="note" aria-labelledby={textId}>
      {mark && <span class="mini-because-mark" aria-hidden="true"><Icon name={mark} size={12} /></span>}
      <div class="mini-because-body">
        <p class="mini-because-text" id={textId}>{lead !== false && <><b class="mini-because-lead">{lead}</b>{" "}</>}{props.children}</p>
        {rule && <p class="mini-because-rule">This is a rule: <span class="mini-because-trigger">{rule.trigger}</span></p>}
        {showDetail && <p class="mini-because-detail" id={detailId}>{detail}</p>}
        {locked && <p class="mini-because-locked">Set by {lockedBy}. You cannot change it here.</p>}
      </div>
      {(foldable || canOut || canEdit) && (
        <div class="mini-because-actions">
          {/* Raw button: Button has no aria-controls. Same classes and attributes Button would render. */}
          {foldable && <button type="button" class="btn ghost sm mini-because-why" aria-expanded={open} aria-controls={open ? detailId : undefined} aria-describedby={textId} onClick={toggle}>Why?</button>}
          {canEdit && <Button kind="ghost" size="sm" class="mini-because-edit" describedBy={textId} onClick={rule.onEdit}>{rule.editLabel ?? "Edit rule"}</Button>}
          {canOut && <Button kind="ghost" size="sm" class="mini-because-out" describedBy={textId} onClick={onNotThis}>{notThisLabel}</Button>}
        </div>
      )}
    </div>
  );
}
