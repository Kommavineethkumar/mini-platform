// "Design review now covers your time for Write the launch post." with the next open time as one press, and Leave it (landedOn.ts).
// One line, above Week and Day or in the dialog of the planned time itself.
import { Button, Icon } from "@mini/kit";
import { landedSaid, moveLabel, type Move, type Said } from "./landedOn";
import type { Landed } from "./useLanded";

export const Words = ({ said }: { said: Said }) => <>{said.map((s, i) => (typeof s === "string" ? s : <bdi key={i} class="landed-name">{s.name}</bdi>))}</>;

export interface LandedLineProps {
  landed: Landed;
  /** What the line is about: everything that was landed on, or the one block that is open. */
  moves: Move[];
  now: number;
  hour12: boolean;
  /** Whether a day is drawn, so that it need not be said. */
  inSight: (day: number) => boolean;
  /** In the dialog of the block. `changed`: the form holds changes that are not saved, which a move would lose. */
  dialog?: { changed: boolean; onMoved: () => void };
}

export function LandedLine({ landed, moves, now, hour12, inSight, dialog }: LandedLineProps) {
  if (moves.length === 0) return null;
  const go = moveLabel(moves, now, hour12);
  return (
    <section class={dialog ? "landed-in" : "hold-line landed-line"} aria-label="Planned time">
      {!dialog && <Icon name="clock" size={13} />}
      <span class="hold-said" role="status"><Words said={landedSaid(moves, { now, inSight, open: !!dialog })} /></span>
      <span class="landed-acts">
        {go && <Button size="sm" title={go.title} disabled={landed.moving || dialog?.changed}
          onClick={() => void landed.move(moves).then((all) => { if (all) dialog?.onMoved(); })}>{landed.moving ? "Moving…" : go.label}</Button>}
        <Button size="sm" kind="ghost" disabled={landed.moving} onClick={() => landed.leave(moves)}>Leave it</Button>
      </span>
    </section>
  );
}
