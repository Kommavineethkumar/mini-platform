// Putting right what a vibe check found (docs/design/builder-styles.md), for Builder's window and for the Agent (action.ts). The
// colours, the size and the headings are written by code. The rest is one change for Builder to make, like any the person asks for:
// it can be undone, and what the app may reach is asked as ever. Then the app is checked again. Pure.
import { inOrder, type VibeItem, type VibeResult } from "@mini/types/vibe";
import { applyStyle, readStyle } from "../app/look";
import { ALL_READ, measuredLook } from "./check";
import { type HouseStyle, restyled } from "./styles";

export interface VibeFix {
  /** The page in the look of the style. The same page where that was right already. */
  html: string;
  /** What Builder is asked for. Empty when the look was all. */
  ask: string;
}

const row = (i: VibeItem): string => `- ${i.rule}${i.why ? `: ${i.why}` : ""}${i.where ? ` (at “${i.where}”)` : ""}`;

export function fixOf(html: string, style: HouseStyle, found: VibeResult): VibeFix {
  const look = measuredLook(html, style), wrong = look.some((i) => i.state !== "ok");
  const rows = inOrder(found.items).filter((i) => i.state !== "ok" && i.rule !== ALL_READ && !look.some((l) => l.rule === i.rule));
  return {
    html: wrong ? applyStyle(html, restyled(readStyle(html), style)) : html,
    ask: rows.length ? `The vibe check for the style “${style.name}” found this. Put it right and leave everything else as it is.\n${rows.map(row).join("\n")}` : "",
  };
}

/** Whether there is something here that Builder can put right. */
export const canFix = (r: VibeResult | null | undefined): boolean => r?.verdict === "look" && r.items.some((i) => i.state !== "ok" && i.rule !== ALL_READ);

/** What the turn that changes the look says in the app's own story. */
export const lookTurn = (style: Pick<HouseStyle, "name">) => ({ ask: "Put the look right for the vibe check", say: `Changed the colours, size and headings to ${style.name}.`, status: "done" as const });
