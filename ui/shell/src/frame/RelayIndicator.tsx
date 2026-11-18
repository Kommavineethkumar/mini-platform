import { Icon } from "@mini/kit";
import { lockedNow } from "../state/audience";
import { navigate } from "../state/store";
import type { useRelayStatus } from "../pages/relay/useRelayStatus";

export function RelayIndicator({ load }: { load: ReturnType<typeof useRelayStatus> }) {
  const status = load.data?.status;
  if (lockedNow.value || load.unavailable || load.error || !status || status.state === "stopped") return null;
  const state = { starting: "Starting…", running: "Running", error: "Error" }[status.state];
  const sessions = status.sessions ?? 0;
  const label = `Mini Relay: ${state}, ${sessions} paired session${sessions === 1 ? "" : "s"}. Open Mini Relay`;
  return <button type="button" class="tb-st nodrag" data-testid="relay-indicator" data-tint={status.state === "error" ? "danger" : "accent"}
    aria-label={label} title={label} onClick={() => navigate("relay")}>
    <Icon name="link" size={15} />
    <span class="tb-st-t" aria-live="polite">Relay · {state} · {sessions}</span>
  </button>;
}
