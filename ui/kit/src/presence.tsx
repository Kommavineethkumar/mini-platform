// Agent presence: small state marks for anything the agent does (sidebar, island, Agent app, Dashboard).
// CSS in tokens.css (.mini-think, .mini-breath, .mini-shimmer, .mini-attn, .mini-pline); every loop stops
// under reduced motion.
import type { ComponentChildren, JSX } from "preact";

/** Three dots cycling: the agent is thinking. */
export function Thinking({ label = "Thinking", color }: { label?: string; color?: string }) {
  return <span class="mini-think" role="img" aria-label={label} style={{ color: color ?? "var(--agent)" }}><i /><i /><i /></span>;
}

/** A status dot that breathes while something is live. `still` draws the dot without the pulse. */
export function Breath({ color = "var(--agent)", size = 7, still, label }: { color?: string; size?: number; still?: boolean; label?: string }) {
  return <span class={`mini-breath${still ? " still" : ""}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : "true"} style={{ width: size, height: size, "--c": color } as JSX.CSSProperties} />;
}

/** In-progress text: a light sweep over muted text ("Reading 6 of 12 sources"). */
export function Shimmer({ children, style }: { children?: ComponentChildren; style?: JSX.CSSProperties }) {
  return <span class="mini-shimmer" style={style}>{children}</span>;
}

/** Wraps something that needs the person: a soft ring pulses around it. */
export function NeedsRing({ children, on = true, radius = 999, style }: { children?: ComponentChildren; on?: boolean; radius?: number | string; style?: JSX.CSSProperties }) {
  return <span class={on ? "mini-attn" : undefined} style={{ display: "inline-flex", borderRadius: radius, ...style }}>{children}</span>;
}

/** A 2 px progress hairline. `value` 0..1; without a value it runs indeterminate. */
export function ProgressLine({ value, color, label = "Progress", style }: { value?: number; color?: string; label?: string; style?: JSX.CSSProperties }) {
  const v = value === undefined ? undefined : Math.max(0, Math.min(1, value));
  return (
    <span class={`mini-pline${v === undefined ? " indet" : ""}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v === undefined ? undefined : Math.round(v * 100)}
      style={{ display: "block", "--v": v ?? 0, "--c": color ?? "var(--agent)", ...style } as JSX.CSSProperties}><i /></span>
  );
}

export type AgentState = "working" | "thinking" | "idle" | "needs" | "blocked" | "offline" | "done";
const STATE_LABEL: Record<AgentState, string> = { working: "Working", thinking: "Thinking", idle: "Idle", needs: "Needs you", blocked: "Blocked", offline: "Offline", done: "Done" };
const STATE_COLOR: Record<AgentState, string> = { working: "var(--agent)", thinking: "var(--agent)", idle: "var(--faint)", needs: "var(--agent)", blocked: "var(--danger)", offline: "var(--hair3)", done: "var(--ok)" };

/** One line of agent state: a mark, live text and an optional progress hairline under it. */
export function AgentStatus({ state, text, progress, showProgress }: { state: AgentState; text?: ComponentChildren; progress?: number; showProgress?: boolean }) {
  const live = state === "working" || state === "thinking";
  const mark = state === "thinking" ? <Thinking />
    : state === "needs" ? <NeedsRing><Breath still color={STATE_COLOR[state]} /></NeedsRing>
    : <Breath still={!live} color={STATE_COLOR[state]} />;
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <span class="mini-status">
        {mark}
        <span class="tx" style={{ color: state === "needs" || state === "blocked" ? STATE_COLOR[state] : undefined }}>
          {live && text ? <Shimmer>{text}</Shimmer> : (text ?? STATE_LABEL[state])}
        </span>
      </span>
      {(showProgress || progress !== undefined) && live && <ProgressLine value={progress} />}
    </span>
  );
}
export const agentStateLabel = (s: AgentState) => STATE_LABEL[s];
