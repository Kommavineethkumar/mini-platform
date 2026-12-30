// ErrorCard: the plain three-part error of Pre-mended's first step (design hub settings.html#premended, "Kind failures: the
// copy rules"; BUILD.md queue row 11). ① What happened, ② What is safe, ③ One thing to do, one primary action, and the
// technical words behind a Details button. It is FailureCard (failureCard.tsx) narrowed to that anatomy: no
// agent offer, no second or extra actions, so a page's error state cannot grow into a toolbar. Pre-mended's second step
// adds FailureCard's staged fix: `staged` replaces ③ with "Already staged" and its diff, the one action then applies it, and
// `undo` is the one other button, drawn once the fix ran (tone "ok" says it worked, as a status rather than an alert). The
// fourth step lets a staged fix have one quieter button of its own, `secondary` ("Try it on a copy"), and nothing else.
//
// Honesty: `safe` is optional on purpose. Only the caller knows what its failure left untouched, so a card with nothing true
// to say there leaves the line out (the facts then read 1, 2) rather than reassure falsely.
//
// Roles are FailureCard's: the root is a group named by the title; the head and sentences are an alert for error and blocked
// (announced at once, as the shell's old ErrorState was) and a status for warn. The action is a kit Button, so it is
// focusable and named by its label; `focusAction` moves focus to it when the card appears. CSS: failureCard.css.
import type { ComponentChildren, JSX } from "preact";
import { FailureCard, type FailureAction, type FailureFix, type FailureLabels } from "./failureCard";

export type ErrorCardTone = "error" | "warn" | "blocked" | "ok";

export interface ErrorCardProps {
  /** What failed, as a short title ("Mini cannot load activity"). */
  title: ComponentChildren;
  /** ① What happened, in plain words. */
  happened: ComponentChildren;
  /** ② What is safe: what this failure did not change or lose. Leave it out unless it is true for this failure. */
  safe?: ComponentChildren;
  /** ③ The one thing to do, as a sentence ("Try again."). */
  todo?: ComponentChildren;
  /** The one primary action, the button for ③ (Try again, with icon "refresh"). */
  action?: FailureAction;
  /** Pre-mended: a fix Mini has staged (one sentence and its diff). Replaces ③; `action` is then the button that applies it. */
  staged?: FailureFix;
  /** Undo for the staged fix once it ran, drawn after the action. */
  undo?: FailureAction;
  /** Only with `staged`: the one quieter button beside the fix ("Try it on a copy"). Ignored otherwise, so a plain error
   *  state keeps its one action. */
  secondary?: FailureAction;
  /** Technical details (a code, a log line), behind a Details button. A string is set in monospace. */
  details?: ComponentChildren;
  tone?: ErrorCardTone;
  /** Make the title a heading at this level, so the card can be reached by heading. Defaults to 2. */
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Move focus to the action when the card appears (use after a failure the person triggered), unless they are typing. */
  focusAction?: boolean;
  labels?: Partial<FailureLabels>;
  class?: string;
  id?: string;
  attrs?: JSX.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}

export function ErrorCard({ title, happened, safe, todo, action, staged, undo, secondary, details, tone = "error", level = 2, focusAction, labels, class: cls, id, attrs }: ErrorCardProps) {
  return (
    <FailureCard
      title={title}
      happened={happened}
      safe={safe}
      todo={todo}
      action={action}
      staged={staged}
      undo={undo}
      secondary={staged ? secondary : undefined}
      details={details}
      tone={tone}
      level={level}
      focusAction={focusAction}
      labels={labels}
      class={["mini-error-card", cls].filter(Boolean).join(" ")}
      id={id}
      attrs={attrs}
    />
  );
}
