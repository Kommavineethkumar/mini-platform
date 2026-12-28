import { Banner, Button } from "@mini/kit";
import type { Loss } from "../core/app/keeps";
import { movedTo } from "../core/app/moved";
import { plainName } from "../core/fieldsEdit";
import { capital } from "../core/screensRead";

/** At most this many things are named; the rest are counted. */
const SHOWN = 4;

/** The page with what is gone shown in `to`, and the words of that step in the chat. */
export type MoveField = (html: string, ask: string) => void;
export const moveInto = (html: string, l: Required<Pick<Loss, "move">>, to: { name: string; label: string }, keep: MoveField) =>
  keep(movedTo(html, l.move.table, l.move.from, to.name), `Show what people put in ${l.move.from.label ?? plainName(l.move.from.name)} in ${to.label}`);

/**
 * What people would stop seeing if this version took the place of the one they have (core/app/keeps.ts). `onMove` shows what they put in
 * a field that is gone in one of the new ones (core/app/moved.ts), for a field that only got another name.
 */
export function LossNote({ losses, onMove }: { losses: readonly Loss[]; onMove?: ((loss: Loss & Required<Pick<Loss, "move">>, to: { name: string; label: string }) => void) | undefined }) {
  const more = losses.length - SHOWN;
  return (
    <Banner class="note" tone="warn" role="status" title="People would stop seeing some of what they put in">
      <ul class="bd-loss">
        {losses.slice(0, SHOWN).map((l) => {
          const { move } = l;
          return (
            <li key={l.what}>
              {l.what}
              {onMove && move && (
                <span class="bd-loss-move">
                  {move.to.map((to) => <Button key={to.name} size="sm" onClick={() => onMove({ ...l, move }, to)}>{`Show it in ${capital(to.label)}`}</Button>)}
                </span>
              )}
            </li>
          );
        })}
        {more > 0 && <li key="more">{more} more</li>}
      </ul>
      It is hidden, not deleted: it shows again in a version that has it.
    </Banner>
  );
}
