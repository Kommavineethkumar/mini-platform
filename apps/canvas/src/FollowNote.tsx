// Follow along (Labs, follow.ts): the ring round the board in the colour of whoever I ride along with, and the note
// at the top that says so (with Stop), or that offers to follow someone a tab just took me to.
import type { JSX } from "preact";
import { Button, useLeaving } from "@mini/kit";
import type { FollowWho } from "./follow";

export function FollowNote(p: { offer: FollowWho | null; following: FollowWho | null; start(who: FollowWho): void; stop(): void }): JSX.Element | null {
  const leaves = useLeaving<HTMLDivElement>();
  const { following, offer } = p;
  const who = following ?? offer;
  if (!who) return null;
  return (
    <>
      {following && <div class="follow-ring" data-peer-hue={following.hue % 8} aria-hidden="true" />}
      <div ref={leaves} class="follow-pill" role="status" data-peer-hue={who.hue % 8}>
        <span class="follow-dot" aria-hidden="true" />
        {following ? <>
          <span>Following {following.name}. Move the board to stop.</span>
          <Button size="sm" kind="ghost" onClick={p.stop}>Stop</Button>
        </> : <>
          <span>At {who.name}'s pointer.</span>
          <Button size="sm" kind="ghost" onClick={() => p.start(who)}>Follow</Button>
        </>}
      </div>
    </>
  );
}
