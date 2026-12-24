// The leash glyph in a pane header (TRUST-SPEC.md 6.12, plan row 9c). Three beads with the app's leash level, the end date
// on hover and focus, and a press that opens that line in the Trust ledger (Settings, Agent and access), as a step's
// "Allowed by your yes" mark does. Shown only for a line the earned leash touched (`state/paneLeash.ts`); otherwise nothing.
// It reads `/trust` whatever the Earned leash lab says: a widening accepted while the lab was on keeps running to its end
// after the lab is turned off, and the glyph keeps saying so. With no touched line it shows nothing.
// Round two hundred and two (TRUST-SPEC.md 6.11, "With a split pane open, the ledger opens as a sheet filtered to the focused
// pane's app"): the glyph is drawn only in a pane's header, so with What it can touch on its press opens the pane's own Trust
// ledger sheet (PaneTrustSheet.tsx) at that line, over the pane, instead of taking the person to Settings. With the switch off,
// or a line the sheet would not list, it opens Settings › Trust at the line as before. It only opens; nothing is struck.
// Round two hundred and thirty-five: while What it can touch is on, a split pane's header of an app with no actions of its own
// asks for the same lines too (`watchPaneTrustForMenu`), so the pane's View options can offer Trust ledger for that app when the
// sheet would list one of them (its own grant, a `notes.*` or `*` line). With the switch off that header reads nothing.
import "./leashProposal.css";
import type { TrustLine } from "@mini/types";
import { effect, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { api } from "../api/client";
import { CORE, type ViewItem } from "../state/layout";
import { paneLeashFor, paneLeashParams, type PaneLeash as PaneLeashInfo } from "../state/paneLeash";
import { appById, openCore, rulesTick } from "../state/store";
import { labTouch } from "../state/labs";
import type { AppActionLike } from "../pages/library/appAgentYeses";
import { LeashBeads } from "./LeashProposal";
import { openPaneTrust, paneSplit, paneTrustLines, sheetListsLine } from "./PaneTouch";

// Round two hundred and eight: the lines live beside the pane's menu (PaneTouch.tsx), which offers the ledger's sheet from them.
export { paneTrustLines };

let watching: (() => void) | undefined;
let reads = 0;
/** A pane header of an app with actions of its own asked for the lines (the beads; whatever the labs say, and kept once asked). */
const leashWanted = signal(false);
/** Round two hundred and thirty-five: how many split panes' headers of an app with no actions of its own want the lines for the
 *  menu's Trust ledger row. They count only while What it can touch is on. */
const menuWants = signal(0);

/** Read the lines while someone wants them, once and again whenever the rules or the ledger change (`trust.changed` bumps
 *  `rulesTick`). Wanted only for the menu and the switch off (or no such pane left), it reads nothing and forgets what it read. */
function watchLines(): void {
  if (watching) return;
  watching = effect(() => {
    // Short-circuits: with the leash's want, nothing else is looked at; with the switch off, the menu's count is not read.
    if (!leashWanted.value && !(labTouch.value && menuWants.value > 0)) {
      reads++;
      paneTrustLines.value = null;
      return;
    }
    void rulesTick.value;
    const n = ++reads;
    void api.trust({ includeBlocks: true }).then(
      (r) => { if (n === reads) paneTrustLines.value = r?.lines ?? null; },
      () => { /* the host is away: keep what was read */ },
    );
  });
}

/** Read the lines for every pane header of an app with actions of its own (the leash beads). */
export function watchPaneLeash(): void {
  leashWanted.value = true;
  watchLines();
}

/** Round two hundred and thirty-five: a split pane's header of an app with no actions of its own wants the lines for its menu's
 *  Trust ledger row, while What it can touch is on; the function returned gives the want back (unmount, the switch off). */
export function watchPaneTrustForMenu(): () => void {
  menuWants.value++;
  watchLines();
  let given = false;
  return () => {
    if (given) return;
    given = true;
    menuWants.value = Math.max(0, menuWants.value - 1);
  };
}

/** Stop and forget (tests). */
export function stopPaneLeash(): void {
  watching?.();
  watching = undefined;
  leashWanted.value = false;
  menuWants.value = 0;
  paneTrustLines.value = null;
}

/**
 * Whether the glyph's press opens the pane's Trust ledger sheet: What it can touch is on (the sheet rides it) and the line is
 * one the sheet lists for the app (an app's own grant, or a line whose action reaches one of its actions, as `reachesApp`).
 */
export function leashOpensSheet(lines: readonly TrustLine[], lineId: string, appId: string, actions: readonly AppActionLike[], touchOn: boolean): boolean {
  if (!touchOn) return false;
  const l = lines.find((x) => x.id === lineId);
  return !!l && sheetListsLine(l, appId, actions);
}

/** The glyph's words for a screen reader, naming where the press goes. */
export const paneLeashLabel = (p: Pick<PaneLeashInfo, "label" | "ends">, sheetFor?: string): string =>
  `More room for the Agent: ${p.label}. ${p.ends}. Open it in What you've allowed${sheetFor ? ` in ${sheetFor}` : ""}`;

export function PaneLeash({ item }: { item: ViewItem }) {
  const app = item.appId === CORE ? undefined : appById.value.get(item.appId);
  const actions = app?.manifest.actions ?? [];
  const has = actions.length > 0;
  // Only an app with actions of its own can have a leash line; a core page never reads `/trust`.
  useEffect(() => { if (has) watchPaneLeash(); }, [has]);
  // Round two hundred and thirty-five: an app with none can still hold lines the pane's sheet lists (its own grant, `notes.*`,
  // `*`), so while What it can touch is on its split pane asks for the same lines, for the menu's Trust ledger row. The switch is
  // read first: off, nothing else here is looked at and nothing is read.
  const forMenu = labTouch.value && !has && !!app && paneSplit(item);
  useEffect(() => (forMenu ? watchPaneTrustForMenu() : undefined), [forMenu]);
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
