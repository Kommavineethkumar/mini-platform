import type { RelayConfig, RelaySnapshot } from "./model";

export type CheckpointState = "pending" | "active" | "done" | "error";

export interface RelayCheckpoint {
  id: string;
  label: string;
  detail: string;
  state: CheckpointState;
}

export interface RelayProgress {
  visible: boolean;
  percent: number;
  summary: string;
  steps: RelayCheckpoint[];
}

const PROTO_LABEL: Record<RelayConfig["tunnelProtocol"], string> = {
  http2: "HTTP/2",
  quic: "QUIC",
  auto: "Automatic",
};

/** Direct mode runs no tunnel: only the gateway and the configured address are real steps. */
function deriveDirectProgress(status: RelaySnapshot["status"], publicUrl: string): RelayProgress {
  const address = publicUrl || "Not set";
  if (status.state === "stopped") {
    return {
      visible: false,
      percent: 0,
      summary: "Relay is stopped.",
      steps: [
        { id: "gateway", label: "Gateway", detail: "Waiting to start", state: "pending" },
        { id: "url", label: "Public address", detail: address, state: "pending" },
      ],
    };
  }
  const isRun = status.state === "running";
  const isErr = status.state === "error";
  return {
    visible: true,
    percent: isRun ? 100 : isErr ? 0 : 50,
    summary: isRun ? `Serving ${address}` : isErr ? status.error || "Relay failed to start" : "Starting the gateway…",
    steps: [
      { id: "gateway", label: "Gateway", detail: isRun ? "Listening" : isErr ? "Failed" : "Starting…", state: isRun ? "done" : isErr ? "error" : "active" },
      { id: "url", label: "Public address", detail: address, state: isRun ? "done" : "pending" },
    ],
  };
}

/** Derive human-readable progress bar & checkpoints from live Relay status + cloudflared logs. */
export function deriveRelayProgress(
  status: RelaySnapshot["status"],
  config: Pick<RelayConfig, "mode" | "tunnelProtocol" | "publicHostname"> & { publicUrl?: string },
  capabilities: Pick<RelaySnapshot["capabilities"], "cloudflaredAvailable">,
): RelayProgress {
  if (config.mode === "direct") return deriveDirectProgress(status, config.publicUrl ?? "");
  const logs = status.logs.join("\n");
  const proto = PROTO_LABEL[config.tunnelProtocol] ?? config.tunnelProtocol;
  const routeReady = !!status.url;
  const edgeConnected =
    status.state === "running" ||
    routeReady ||
    /registered tunnel connection|connection .* registered|connected to/i.test(logs);
  const binaryReady =
    capabilities.cloudflaredAvailable ||
    edgeConnected ||
    logs.length > 0 ||
    status.state === "running";

  if (status.state === "stopped") {
    return {
      visible: false,
      percent: 0,
      summary: "Tunnel is stopped.",
      steps: [
        { id: "binary", label: "Tunnel client", detail: capabilities.cloudflaredAvailable ? "Ready" : "Not installed", state: capabilities.cloudflaredAvailable ? "done" : "pending" },
        { id: "edge", label: "Cloudflare edge", detail: proto, state: "pending" },
        { id: "url", label: "Public URL", detail: config.mode === "named" ? (config.publicHostname || "Named host") : "Quick URL", state: "pending" },
        { id: "ready", label: "Ready to pair", detail: "Waiting to start", state: "pending" },
      ],
    };
  }

  const isErr = status.state === "error";
  const isRun = status.state === "running";

  const step1: CheckpointState = !binaryReady ? (isErr ? "error" : "active") : "done";
  const step2: CheckpointState = !binaryReady ? "pending" : edgeConnected ? "done" : isErr ? "error" : "active";
  const step3: CheckpointState = !edgeConnected ? "pending" : routeReady || isRun ? "done" : isErr ? "error" : "active";
  const step4: CheckpointState = isRun ? "done" : isErr && routeReady ? "error" : "pending";

  const doneCount = [step1, step2, step3, step4].filter((s) => s === "done").length;
  const activeBonus = [step1, step2, step3, step4].some((s) => s === "active") ? 12 : 0;
  const percent = isRun ? 100 : Math.min(92, doneCount * 25 + activeBonus);

  const summary = isRun
    ? `Connected via ${proto}`
    : isErr
      ? status.error || "Tunnel failed to start"
      : !binaryReady
        ? "Preparing cloudflared…"
        : !edgeConnected
          ? `Connecting to Cloudflare (${proto})…`
          : !routeReady
            ? "Waiting for public URL…"
            : "Finalizing tunnel…";

  return {
    visible: true,
    percent,
    summary,
    steps: [
      { id: "binary", label: "Tunnel client", detail: binaryReady ? "Ready" : "Checking…", state: step1 },
      { id: "edge", label: "Cloudflare edge", detail: edgeConnected ? proto : `Connecting (${proto})`, state: step2 },
      { id: "url", label: "Public URL", detail: routeReady ? "Assigned" : "Provisioning…", state: step3 },
      { id: "ready", label: "Ready to pair", detail: isRun ? "Live" : isErr ? "Failed" : "Waiting", state: step4 },
    ],
  };
}
