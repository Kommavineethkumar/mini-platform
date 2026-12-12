// "Copy as call", a pasted line shown on the real control (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "paste
// a line into Mini and it performs it with its Visible hands on the real controls ... so a line someone sent you is shown, not
// run in the dark"). A pasted line still runs only from the palette's confirm step, through the palette's own path; what this
// adds is where that action lives on screen. Before the press the confirm step names the control, and once the line has run
// Mini points at it (frame/PastedHand.tsx). Nothing here presses a control or runs anything.
//
// This part is pure: it matches a pasted call to the focused app's top-bar strip and words the sentence. Finding the control in
// the page (a top-bar button, More, a sidebar widget's button) is PastedHand.tsx's job; a pinned tile on the Dashboard, drawn in
// the Dashboard's own frame, is found by asking that frame (pastedDash.ts).
import { sameInput } from "@mini/types/callLine";
import type { TopbarAction } from "@mini/types/topbar";

export { sameInput };

/** Where on screen a control that runs the pasted action sits. */
export type ControlWhere = "topbar" | "more" | "widget" | "dashboard";

export interface ControlMatch {
  where: ControlWhere;
  appId: string;
  actionId: string;
  /** The top-bar action's own id (`data-tbact`), for "topbar" and "more". */
  barId?: string;
  /** The pinned tile's id on the Dashboard (`data-call-tile`), for "dashboard". */
  tile?: string;
  /** The control's name as the person sees it: the top-bar action's title, a pinned tile's label, or the action's title for a widget button. */
  title: string;
  /** The control sends exactly the input the pasted line ran with. Never true for a widget button (its values are its own). */
  exact: boolean;
}

/** The slice of the top-bar strip this needs (state/topbarActions.ts `strip`). */
export interface StripLike {
  appId: string;
  preview?: boolean;
  model: { visible: readonly TopbarAction[]; more: readonly TopbarAction[] };
}

/**
 * The top-bar control that runs `actionId` of `appId`, or null. A shown button beats one under More, and one that sends exactly
 * `input` beats one that sends other values. A Builder preview is not installed, so its strip never counts.
 */
export function topbarMatch(strip: StripLike | null | undefined, appId: string, actionId: string, input: unknown): ControlMatch | null {
  if (!strip || strip.preview || strip.appId !== appId) return null;
  const pick = (list: readonly TopbarAction[], where: "topbar" | "more"): ControlMatch | null => {
    const same = list.filter((a) => a.action === actionId);
    const a = same.find((x) => sameInput(x.input ?? {}, input ?? {})) ?? same[0];
    return a ? { where, appId, actionId, barId: a.id, title: a.title, exact: sameInput(a.input ?? {}, input ?? {}) } : null;
  };
  const shown = pick(strip.model.visible, "topbar");
  const more = pick(strip.model.more, "more");
  if (shown?.exact || (shown && !more?.exact)) return shown;
  return more ?? shown;
}

/** The sentence that names the control: where it is, and whether it sends the same call or the same action with its own values. */
export function controlSentence(m: ControlMatch): string {
  const does = m.exact ? "sends this same call" : "runs the same action with its own values";
  if (m.where === "topbar") return `The ${m.title} button in the top bar ${does}.`;
  if (m.where === "more") return `${m.title}, under More actions in the top bar, ${does}.`;
  if (m.where === "dashboard") return `The ${m.title} tile on the Dashboard ${does}.`;
  return `The ${m.title} button in a sidebar widget ${does}.`;
}
