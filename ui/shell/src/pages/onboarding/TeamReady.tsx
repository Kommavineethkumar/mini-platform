// The last screen for somebody who came with an invite: they are in the team's workspace, their own one stays theirs, and one button
// opens the team's page. What to do first is that page's to say (frame/NewHereCard.tsx), so nothing of it is said here. The starter
// apps go in meanwhile, and go on when the person leaves.
import type { ComponentChildren, FunctionComponent } from "preact";
import { Button, Icon } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, relaySessionId } from "../../state/store";
import { JoinResult } from "../common/JoinApps";
import { useLoad } from "../common/hooks";
import { findActive } from "../common/scopes";
import { leaveToTeam } from "../common/shell";
import { RequiredAppsReadiness } from "./RequiredAppsReadiness";
import { privateLine } from "./inviteWords";

/** Whether a team's workspace is open now. */
export const inTeam = (): boolean => findActive(contexts.value ?? undefined)?.local === false;

export function TeamReady({ frame: Frame, busy, total, settled, progress, problems, keep, onLeave }: {
  frame: FunctionComponent<{ title: string; sub?: string; left?: ComponentChildren; right?: ComponentChildren; children?: ComponentChildren }>;
  busy: boolean; total: number; settled: number; progress: ComponentChildren; problems: ComponentChildren; keep: ComponentChildren; /** They go now: what has not begun yet begins without them. */ onLeave: () => void;
}) {
  const at = findActive(contexts.value ?? undefined), active = contexts.value?.active;
  const org = at?.orgName ?? "your team", place = at?.wsName ?? "your team’s workspace", account = at?.account;
  const rules = useLoad(() => api.rules(), [active?.workspace]);
  const set = (rules.data ?? []).filter((r) => r.source !== "local").length;
  const ws = active?.workspace ?? "", bare = account && ws.startsWith(`${account.id}/`) ? ws.slice(account.id.length + 1) : ws;
  return (
    <Frame title={`You’re in ${place}`} sub={`Next is the page your team at ${org} shares: who is here, and what to do first.`}
      left={busy ? <span class="onb-count">{total ? `Adding your apps, ${settled} of ${total}` : "Adding your apps"}</span> : undefined}
      right={<Button kind="primary" onClick={() => { onLeave(); leaveToTeam(); }}>Open {place}<Icon name="right" size={13} /></Button>}>
      {busy && <div class="onb-goals-progress">{progress}</div>}
      <p class="onb-note"><Icon name="lock" size={13} /><span>{privateLine(org)} Switch between the two at the top of the sidebar.</span></p>
      {set > 0 && <p class="onb-note"><Icon name="shield" size={13} /><span>{org} sets {set} {set === 1 ? "rule" : "rules"} for the Agent in {place}.</span></p>}
      {problems}
      <div class="onb-later">
        <div class="onb-pills">{keep}</div>
        {account && active?.org && <details class="onb-setup">
          <summary>What {org} set up<Icon name="down" size={12} /></summary>
          <div class="join-form join-set">
            <RequiredAppsReadiness account={account.id} memberId={account.user.id} orgId={active.org} workspaceId={bare} remote={!!relaySessionId.value} />
            <JoinResult workspace={ws} />
          </div>
        </details>}
      </div>
    </Frame>
  );
}
