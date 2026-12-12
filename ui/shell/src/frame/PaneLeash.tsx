// The leash glyph in a pane header (TRUST-SPEC.md 6.12, plan row 9c). Three beads with the app's leash level, the end date
// on hover and focus, and a press that opens that line in the Trust ledger (Settings, Agent and access), as a step's
// "Allowed by your yes" mark does. Shown only for a line the earned leash touched (`state/paneLeash.ts`); otherwise nothing.
// It reads `/trust` whatever the Earned leash lab says: a widening accepted while the lab was on keeps running to its end
// after the lab is turned off, and the glyph keeps saying so. With no touched line it shows nothing.
import "./leashProposal.css";
import type { TrustLine } from "@mini/types";
import { effect, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { api } from "../api/client";
import { CORE, type ViewItem } from "../state/layout";
import { paneLeashFor, paneLeashParams } from "../state/paneLeash";
import { appById, openCore, rulesTick } from "../state/store";
import { LeashBeads } from "./LeashProposal";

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

export function PaneLeash({ item }: { item: ViewItem }) {
  const actions = item.appId === CORE ? [] : (appById.value.get(item.appId)?.manifest.actions ?? []);
  const has = actions.length > 0;
  // Only an app with actions of its own can have a line; a core page or an app without actions never reads `/trust`.
  useEffect(() => { if (has) watchPaneLeash(); }, [has]);
  const lines = paneTrustLines.value;
  const p = has && lines ? paneLeashFor(lines, actions.map((a) => a.id), Date.now()) : undefined;
  if (!p) return null;
  const label = `Earned leash: ${p.label}. ${p.ends}. Open it in the Trust ledger`;
  return (
    <button type="button" class="pl-glyph nodrag" aria-label={label} title={`${p.label}. ${p.ends}.`} data-level={p.level}
      onClick={(e) => { e.stopPropagation(); openCore("settings", "", paneLeashParams(p)); }}>
      <LeashBeads level={p.level} decorative />
      <span class="pl-end" aria-hidden="true">{p.ends}</span>
    </button>
  );
}
