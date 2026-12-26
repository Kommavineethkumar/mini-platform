// The line Home shows somebody who is the only one in a team's workspace: bring in whoever they work with. Without a teammate nothing
// that is made for a team shows, so this is the one place that says how to get one. When it shows is in state/inviteStore.ts. It
// looks like the other suggestions and is the last of them.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import type { MiniEvent } from "@mini/types";
import { teamPlace } from "../state/homeTeamStore";
import { canInvite, inviteOffer, lookInvites, noInviteNow, openInvite } from "../state/inviteStore";
import { placeName } from "../state/starters";
import { alone } from "../state/teamSize";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";

const came = (ev: MiniEvent): void => { const e = ev as unknown as Record<string, unknown>; if (ev.type === "portal.event" && typeof e.action === "string" && e.action.startsWith("invite.")) void lookInvites(); };

/** `quiet`: Mini is locked, or the person is presenting. */
export function InviteCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), can = canInvite.value, by = alone.value, scope = inviteOffer.value;
  useHomeTaps(place, came);
  useEffect(() => { void lookInvites(); }, [place, can, by]);
  useHomeCard("invite", scope?.key, quiet);
  if (!scope || quiet) return null;
  return (
    <section class="next-thing invite-offer" data-home-card="invite" aria-labelledby="invite-title" aria-describedby="invite-because">
      <h2 class="next-thing-title" id="invite-title">You are the only one in {placeName(scope)}</h2>
      <p class="next-thing-because" id="invite-because">Invite the people you work with, and you see each other’s changes, comments and tasks here.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => { openInvite(); }}>Invite people…</Button>
        <Button size="sm" kind="ghost" onClick={() => { noInviteNow(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
