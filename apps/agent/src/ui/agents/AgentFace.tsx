// The one way the Agent app draws a sub-agent. A bot keeps its own round face (BotFace); anything else that works for
// a run (a role, a file agent, a background helper) gets a rounded tile in a colour drawn from who it is, with its
// role's mark inside. Both wear the same state dot on the corner, for the state of this piece of work (a bot's own
// chat may be at rest while it works for another run); the kit's ring and badge are hidden under it. Round means a
// bot you made; a tile means a helper of a run.
import { BotAvatar, Icon, type BotAvatarSize, type BotAvatarState, type IconName } from "@mini/kit";
import { BotFace } from "../BotFace";
import type { botAvatarOf } from "../bot";
import type { StartedState } from "../bots/startedWork";
import type { UiState } from "../uiState";
import { botOfRole } from "./family";

/** What a tile's state dot shows for each state a piece of work can be in. Waiting is on the person; a queued piece is drawn thinking. */
export const FACE_STATE: Record<StartedState, BotAvatarState> = { running: "working", waiting: "needs-you", done: "idle", failed: "trouble", stopped: "paused", interrupted: "paused", lost: "trouble" };

const ROLE_MARK: Record<string, IconName> = { explore: "search", planner: "list", worker: "wand", reviewer: "eye", researcher: "globe" };
const SIZES: Record<BotAvatarSize, number> = { xs: 16, sm: 20, md: 28, lg: 40, xl: 64, hero: 96 };

/**
 * The state dot on a face's corner: one mark at every size, where the kit's ring (28px and up) and badge (below) differ.
 * Nothing for a face at rest. Decoration: the avatar's own label says the state in words.
 */
export function FaceState({ state }: { state: BotAvatarState }) {
  return state === "idle" ? null : <span class="ag-face-state" data-state={state} aria-hidden="true"><span class="ag-face-pip" /></span>;
}

/** The state a tile draws: a queued piece is thinking, one with no state is at rest. */
export const faceState = (state: StartedState | undefined, queued?: boolean): BotAvatarState => (queued ? "thinking" : state ? FACE_STATE[state] : "idle");

/** The mark inside a tile: the role's own for a built-in role, a chip for a background helper, the agent mark otherwise. */
export function agentMark(role: string | undefined, kind?: string): IconName {
  if (kind === "helper") return "cpu";
  return (role && ROLE_MARK[role]) || "agent";
}

/** What a tile's colour is drawn from: the role, so every explorer looks alike, or the piece itself when it has none. */
export function agentSeed(o: { role?: string | undefined; id?: string | undefined; kind?: string | undefined }): string {
  return o.role ? `role:${o.role}` : o.kind === "helper" ? "role:helper" : `agent:${o.id ?? ""}`;
}

export interface AgentFaceProps {
  s: Parameters<typeof botAvatarOf>[0] & Partial<Pick<UiState, "convs">>;
  /** The role id the piece was given; a "bot:<id>" role draws that bot. */
  role?: string | undefined;
  botId?: string | undefined;
  /** The piece's own id, for a colour when it has no role. */
  id?: string | undefined;
  kind?: string | undefined;
  state?: StartedState | undefined;
  /** Waiting for a slot rather than for the person. */
  queued?: boolean | undefined;
  size?: BotAvatarSize;
  /** The name to say where the face stands alone; leave out beside a visible name. */
  label?: string | undefined;
  /** Leave the state dot off a tile: in a stack, where the line beside it says the state. */
  bare?: boolean | undefined;
}

/** A sub-agent's face: the bot's own when it is one this view lists, otherwise a tile for its role. */
export function AgentFace({ s, role, botId, id, kind, state, queued, size = "sm", label, bare }: AgentFaceProps) {
  const bid = botOfRole(role, botId);
  const bot = bid ? s.convs?.find((x) => x.bot && x.id === bid) : undefined;
  const shown = faceState(state, queued);
  if (bot) {
    // In a stack the bot is drawn at rest with no dot. With no state given it shows its own chat's, as anywhere else.
    if (bare) return <BotFace s={s} bot={bot} size={size} still {...(label ? { label } : {})} />;
    if (!state && !queued) return <BotFace s={s} bot={bot} size={size} {...(label ? { label } : {})} />;
    return (
      <span class="ag-face" data-shape="round" data-kind={kind ?? "sub-task"} data-size={size}>
        <BotFace s={s} bot={bot} size={size} state={shown} {...(label ? { label } : {})} />
        <FaceState state={shown} />
      </span>
    );
  }
  const px = SIZES[size];
  return (
    <span class="ag-face" data-shape="tile" data-kind={kind ?? "sub-task"} data-size={size}>
      <BotAvatar orb seed={agentSeed({ role, id, kind })} size={px} state={shown} {...(label ? { label } : {})} />
      <span class="ag-face-mark" aria-hidden="true"><Icon name={agentMark(role, kind)} size={Math.round(px * 0.56)} /></span>
      {!bare && <FaceState state={shown} />}
    </span>
  );
}

/** Up to `max` faces overlapped, then how many more. No state dots: the next face would cut them, and the count beside the stack says the state. */
export function AgentFaceStack({ s, agents, max = 3, size = "sm" }: { s: AgentFaceProps["s"]; agents: readonly { id: string; role?: string | undefined; botId?: string | undefined; kind?: string | undefined; state?: StartedState | undefined; queued?: boolean | undefined }[]; max?: number; size?: BotAvatarSize }) {
  const shown = agents.slice(0, max);
  const more = agents.length - shown.length;
  return (
    <span class="ag-face-stack" aria-hidden="true">
      {shown.map((a) => <AgentFace key={a.id} s={s} role={a.role} botId={a.botId} id={a.id} kind={a.kind} state={a.state} queued={a.queued} size={size} bare />)}
      {more > 0 && <span class="ag-face-more num">+{more}</span>}
    </span>
  );
}
