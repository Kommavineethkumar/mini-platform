import { Button, Icon } from "@mini/kit";

/** A change that waits because the others have something this app does not, or a teammate made the same (core/ownCopy.ts). */
export interface ApartView {
  ask: string;
  say: string;
  more: string;
  /** The best way on, where there is one: bring it in, or look at it. */
  act?: { label: string; onAct: () => void };
  /** The change as it was asked for, whatever the others have. */
  anyway: string;
  onAnyway: () => void;
  onNotNow: () => void;
  busy: boolean;
  problem?: string;
}

export function ApartFirst({ view, onNotNow }: { view: ApartView; onNotNow: () => void }) {
  const { say, more, act, anyway, onAnyway, busy, problem } = view;
  return (
    <div class="bd-turn-problem">
      <p class="bd-turn-line"><span class="bd-turn-mark" aria-hidden="true"><Icon name="users" size={14} /></span><span><b>{say}</b> {problem ?? more}</span></p>
      <div class="bd-turn-foot">
        {act && <Button size="sm" disabled={busy} onClick={act.onAct}>{act.label}</Button>}
        <Button {...(act ? { kind: "ghost" as const } : {})} size="sm" disabled={busy} onClick={onAnyway}>{anyway}</Button>
        <Button kind="ghost" size="sm" disabled={busy} onClick={onNotNow}>Not now</Button>
      </div>
    </div>
  );
}
