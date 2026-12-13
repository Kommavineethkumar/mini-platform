// The leash glyph in a pane header (TRUST-SPEC.md 6.12, plan row 9c). Three beads with the app's leash level, the end date
// on hover and focus, and a press that opens that line in the Trust ledger (Settings, Agent and access), as a step's
// "Allowed by your yes" mark does. Shown only for a line the earned leash touched (`state/paneLeash.ts`); otherwise nothing.
// It reads `/trust` whatever the Earned leash lab says: a widening accepted while the lab was on keeps running to its end
// after the lab is turned off, and the glyph keeps saying so. With no touched line it shows nothing.
// Round two hundred and two (TRUST-SPEC.md 6.11, "With a split pane open, the ledger opens as a sheet filtered to the focused
// pane's app"): the glyph is drawn only in a pane's header, so with What it can touch on its press opens the pane's own Trust
// ledger sheet (PaneTrustSheet.tsx) at that line, over the pane, instead of taking the person to Settings. With the switch off,
// or a line the sheet would not list, it opens Settings › Trust at the line as before. It only opens; nothing is struck.
import "./leashProposal.css";
import type { TrustLine } from "@mini/types";
import { effect, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { api } from "../api/client";
import { CORE, type ViewItem } from "../state/layout";
import { paneLeashFor, paneLeashParams, type PaneLeash as PaneLeashInfo } from "../state/paneLeash";
import { appById, openCore, rulesTick } from "../state/store";
import { labTouch } from "../state/labs";
import { reachOf, type AppActionLike } from "../pages/library/appAgentYeses";
import { LeashBeads } from "./LeashProposal";
import { openPaneTrust } from "./PaneTouch";

/** The `/trust` lines the pane headers read (ask lines included, so level 2 shows), or null before the first read or on an older host. */
export const paneTrustLines = signal<TrustLine[] | null>(null);

let watching: (() => void) | undefined;
let reads = 0;

/** Read the lines once for every pane header, and again whenever the rules or the ledger change (`trust.changed` bumps `rulesTick`). */
export function watchPaneLeash(): void {
  if (watching) return;
  watching = effect(() => {
    void rulesTick.value;
    const n = ++reads;
    void api.trust({ includeBlocks: true }).then(
      (r) => { if (n === reads) paneTrustLines.value = r?.lines ?? null; },
      () => { /* the host is away: keep what was read */ },
    );
  });
}

/** Stop and forget (tests). */
export function stopPaneLeash(): void {
  watching?.();
  watching = undefined;
  paneTrustLines.value = null;
}

/**
 * Whether the glyph's press opens the pane's Trust ledger sheet: What it can touch is on (the sheet rides it) and the line is
 * one the sheet lists for the app (an app's own grant, or a line whose action reaches one of its actions, as `reachesApp`).
 */
export function leashOpensSheet(lines: readonly TrustLine[], lineId: string, appId: string, actions: readonly AppActionLike[], touchOn: boolean): boolean {
  if (!touchOn) return false;
  const l = lines.find((x) => x.id === lineId);
  if (!l) return false;
  return l.who.kind === "app" ? l.who.id === appId : reachOf(l.action, appId, actions) !== undefined;
}

/** The glyph's words for a screen reader, naming where the press goes. */
export const paneLeashLabel = (p: Pick<PaneLeashInfo, "label" | "ends">, sheetFor?: string): string =>
  `Earned leash: ${p.label}. ${p.ends}. Open it in the Trust ledger${sheetFor ? ` for ${sheetFor}` : ""}`;

export function PaneLeash({ item }: { item: ViewItem }) {
  const app = item.appId === CORE ? undefined : appById.value.get(item.appId);
  const actions = app?.manifest.actions ?? [];
  const has = actions.length > 0;
  // Only an app with actions of its own can have a line; a core page or an app without actions never reads `/trust`.
  useEffect(() => { if (has) watchPaneLeash(); }, [has]);
  const lines = paneTrustLines.value;
  const p = has && lines ? paneLeashFor(lines, actions.map((a) => a.id), Date.now()) : undefined;
  if (!p || !lines) return null;
  const sheet = !!app && leashOpensSheet(lines, p.line, item.appId, actions, labTouch.value);
  const label = paneLeashLabel(p, sheet ? app?.manifest.name : undefined);
  const open = () => {
    if (sheet) openPaneTrust(item.appId, p.line);
    else openCore("settings", "", paneLeashParams(p));
  };
  return (
    <button type="button" class="pl-glyph nodrag" aria-label={label} title={`${p.label}. ${p.ends}.`} data-level={p.level}
      onClick={(e) => { e.stopPropagation(); open(); }}>
      <LeashBeads level={p.level} decorative />
      <span class="pl-end" aria-hidden="true">{p.ends}</span>
    </button>
  );
}
