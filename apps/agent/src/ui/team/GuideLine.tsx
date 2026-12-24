// Over the message box of someone whose agent follows the team's guidelines: a teammate changed them. Nothing changes for the
// person's agent until they have read it. Loaded only once they are turned on. docs/design/agent-shared-chats.md
import { Avatar, Button, IconButton } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useState } from "preact/hooks";
import type { Kept } from "../../core/team/guide";
import type { Controller } from "../controller";
import { useTeamGuide } from "./guideDesk";
import "./team.css";

export function GuideLine({ c, scope, kept, onSee }: { c: Controller; scope: CollabScope; kept: Kept; onSee: () => void }) {
  const desk = useTeamGuide(c, scope);
  // Put away for now. The next change says so again.
  const [away, setAway] = useState<number>();
  const guide = desk.now?.guide;
  if (desk.state !== "live" || !guide || guide.text === kept.text || away === guide.at) return null;
  return <div class="ag-strip-wrap"><section class="ag-strip tc-tipline" aria-label="Team guidelines changed">
    <Avatar name={guide.by.name} size={20} />
    <span class="tc-tipline-text" role="status"><strong>{desk.mine(guide.by) ? "You" : guide.by.name}</strong> changed the team guidelines. Your agent follows the old ones.</span>
    <Button size="sm" onClick={onSee}>See what changed</Button>
    <IconButton icon="x" label="Not now" onClick={() => setAway(guide.at)} />
  </section></div>;
}
