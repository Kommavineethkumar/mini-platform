// The single place the widget runtime's output meets the shared redaction function (AK9 presentation levels, owned by the
// redaction module in `@mini/types`). `crates/mini-host/src/widgetrt.rs` names this file in `REDACTION_HOOK`: the host sends a
// widget's data as the app produced it and the shell filters it here, per audience, before anything is drawn.
import type { RedactedWidget, WidgetSurface } from "@mini/types";
import { redactForShell } from "./audience";
import { isCovered } from "./widgetsCovered";

/**
 * What may be drawn for `data` on `surface` right now (locked, presenting, org ceilings considered). `key` is the widget's instance key:
 * nothing of a covered one is drawn or can be pressed (state/widgetsCovered.ts), and one asked for with no key counts as covered.
 */
export function audienceFilter(data: unknown, privacy: string | undefined, surface: WidgetSurface = "sidebar", key?: string): RedactedWidget {
  if (isCovered(key)) return { level: "hidden", interactive: false };
  return redactForShell(data, privacy, surface);
}
