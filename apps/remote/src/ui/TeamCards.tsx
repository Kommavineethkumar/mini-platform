// "From your team" on the paired phone: what a teammate handed to the person, and who asks them to join, each with the answers it
// takes. Only on a paired phone, and it only names the button that was pressed. The pure part is ../teamcard.ts.
import { useRef, useState } from "preact/hooks";
import { ago } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { entrySays, entryWhere, lockedSays, type TeamDigest, type TeamEntry, type TeamPress, type TeamWire } from "../teamcard";

export interface TeamCardsProps {
  /** What the computer publishes; null while nothing waits. */
  digest: TeamDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: TeamWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

const NOT_TAKEN = "Your computer did not take that. Try again.";
/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Pair it again with full access to answer from it.";

export function TeamCards({ digest, online, send, haptic, newId = newCmdId }: TeamCardsProps) {
  /** The last press and what the link said of it. What the computer did comes in the digest. */
  const [mine, setMine] = useState<{ cmd: string; item: string; say: string } | null>(null);
  const latest = useRef("");
  const last = digest?.last && digest.last.cmd === mine?.cmd ? digest.last : null;
  const said = online ? mine?.say || last?.say || "" : "Waiting for your computer.";
  if (!digest || (!digest.count && !said)) return null;
  const press = (e: TeamEntry, what: TeamPress) => {
    if (!online) return;
    haptic?.();
    const cmd = newId();
    latest.current = cmd;
    setMine({ cmd, item: e.id, say: "" });
    const failed = (say: string) => { if (latest.current === cmd) setMine({ cmd, item: "", say }); };
    void send({ team: 1, item: e.id, press: what, cmd }).then((r) => { if (!r.ok) failed(r.error?.code === "forbidden" ? MAY_NOT : r.error?.message ?? NOT_TAKEN); }, () => failed(NOT_TAKEN));
  };
  return (
    <section class="deck-sec tm" aria-labelledby="team-h">
      <h2 id="team-h" class="m-h">From your team</h2>
      {digest.locked && digest.count > 0 && <p>{lockedSays(digest.count)}</p>}
      {digest.items.map((e) => {
        // Sent, and not answered yet by the computer.
        const busy = mine?.item === e.id && !last;
        return (
          <article key={e.id} class="tm-one" aria-label={`${entrySays(e)}: ${entryWhere(e)}`} aria-busy={busy || undefined}>
            <span class="tm-who"><span>{entrySays(e)}</span>{e.kind === "handed" && e.at > 0 && <span class="num">{ago(e.at)}</span>}</span>
            <strong class="tm-what">{entryWhere(e)}</strong>
            <div class="pp-acts">
              {e.reply && <button type="button" class="tb-btn" disabled={!online || busy} onClick={() => press(e, "reply")}>On it</button>}
              <button type="button" class="tb-btn" disabled={!online || busy} onClick={() => press(e, "open")}>{e.kind === "join" ? "Join on computer" : "Open on computer"}</button>
              <button type="button" class="tb-btn" disabled={!online || busy} onClick={() => press(e, "later")}>Not now</button>
            </div>
          </article>
        );
      })}
      {!digest.locked && digest.count > digest.items.length && <p>{digest.count - digest.items.length} more on your computer.</p>}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}
