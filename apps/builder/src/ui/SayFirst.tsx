import { Button, Icon } from "@mini/kit";
import type { Said } from "../core/types";

/** What people get, and what happens to what they put in, unless that is said beside it. */
function SaidLines({ said, only = false }: { said: Said; only?: boolean }) {
  return (
    <>
      {said.people.length > 0 && (
        <section>
          <p class="bd-turn-plan-h">For the people using it</p>
          {said.people.length === 1 ? <p>{said.people[0]}</p> : <ul>{said.people.map((line) => <li key={line}>{line}</li>)}</ul>}
        </section>
      )}
      {!only && (
        <section>
          <p class="bd-turn-plan-h">What they put in</p>
          <p>{said.records}</p>
        </section>
      )}
    </>
  );
}

/**
 * What a change means for the people who use the app, before Builder makes it (core/app/sayFirst.ts). It is there to read while the
 * change goes on; it asks only when some of what they put in would go, so that nobody finds that out afterwards.
 */
export function SayFirst({ said, asks, foot = "Everyone keeps the version they have until you share this one.", onGoOn, onNotNow }: { said: Said; asks: boolean; /** Who gets this change, and when. */ foot?: string; onGoOn?: () => void; onNotNow?: () => void }) {
  return (
    <div class="bd-said" data-goes={said.goes ? "" : undefined}>
      <div class="bd-said-body" role="status">
        <SaidLines said={said} />
        <p class="muted small">{foot}</p>
      </div>
      {asks && (
        <div class="bd-turn-foot">
          <Button size="sm" onClick={onGoOn}>Make the change</Button>
          <Button kind="ghost" size="sm" onClick={onNotNow}>Not now</Button>
        </div>
      )}
    </div>
  );
}

/** The same under a change that was made: closed, except for what people would no longer see. */
export function SaidOf({ said, onKeep, busy }: { said: Said; onKeep?: () => void; busy: boolean }) {
  return (
    <>
      {said.goes && (
        <p class="bd-turn-line bd-said-goes">
          <span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={14} /></span>
          <span>{said.records}</span>
        </p>
      )}
      {said.goes && onKeep && (
        <div class="bd-turn-foot bd-turn-skip"><Button size="sm" onClick={onKeep} disabled={busy} title="Writes the ask in the box for you to send">Keep it for them</Button></div>
      )}
      {said.people.length > 0 && (
        <details class="bd-turn-plan">
          <summary><Icon name="right" size={12} />What changes for people</summary>
          <div class="bd-turn-plan-body"><SaidLines said={said} only={said.goes === true} /></div>
        </details>
      )}
    </>
  );
}
