import { useState } from "preact/hooks";
import { TipButton } from "./TipButton";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { api } from "../api/client";
import { lockedNow } from "../state/audience";
import { navigate } from "../state/store";
import { useLoad } from "../pages/common/hooks";
import { REMOTE_LABEL } from "../pages";
import type { useRelayStatus } from "../pages/relay/useRelayStatus";

const STATE = { starting: "Starting…", running: "Running", error: "Error" } as const;
const HEAD = { starting: "Remote access is starting", running: "Remote access is on", error: "Remote access has a problem" } as const;

/** The chip's menu (SYN-07): what remote access is doing, who is connected, and the way to its settings. Sessions load when it opens. */
function RelayMenu({ x, y, state, onClose }: { x: number; y: number; state: keyof typeof HEAD; onClose: () => void }) {
  const load = useLoad(() => api.relaySessions(), []);
  const sessions = load.data?.sessions ?? [];
  const open = () => { onClose(); navigate("settings/relay"); };
  return <Popover x={x} y={y} width={260} onClose={onClose} label={REMOTE_LABEL}>
    <div class="sb-mh" data-testid="relay-menu-head">{HEAD[state]}</div>
    {!load.data && !load.error && <div class="sb-mh say">Loading devices…</div>}
    {load.error && <div class="sb-mh say">Connected devices could not be listed.</div>}
    {load.data && !sessions.length && <div class="sb-mh say">No devices connected</div>}
    {sessions.map((s) => (
      <MenuItem key={s.id} icon="laptop" sub={s.scope === "full" ? "Full access" : "Read-only"} onClick={open}>{s.label || "Unnamed device"}</MenuItem>
    ))}
    <MenuSep />
    <MenuItem icon="gear" onClick={open}>Remote access settings…</MenuItem>
  </Popover>;
}

export function RelayIndicator({ load }: { load: ReturnType<typeof useRelayStatus> }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const status = load.data?.status;
  if (lockedNow.value || load.unavailable || load.error || !status || status.state === "stopped") return null;
  const state = STATE[status.state];
  const sessions = status.sessions ?? 0;
  const devices = `${sessions} device${sessions === 1 ? "" : "s"} connected`;
  const label = `${REMOTE_LABEL}: ${state}, ${devices}. Show devices and settings`;
  // Running, the chip says only what is live ("2 running"); starting and an error keep the Remote name so they read on their own.
  const running = status.state === "running";
  const tip = running ? `Remote access: ${devices}` : label;
  return <>
    <TipButton class="tb-st nodrag" data-testid="relay-indicator" data-tint={status.state === "error" ? "danger" : "accent"}
      aria-label={label} tip={tip} aria-haspopup="menu" aria-expanded={!!at}
      onClick={(e) => {
        if (at) { setAt(null); return; }
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt({ x: r.right - 260, y: r.bottom + 4 });
      }}>
      <Icon name="link" size={15} />
      <span class="tb-st-t" aria-live="polite">{running ? `${sessions} running` : `Remote · ${state}`}</span>
    </TipButton>
    {at && <RelayMenu x={at.x} y={at.y} state={status.state} onClose={() => setAt(null)} />}
  </>;
}
