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

/** Direct mode runs no tunnel: only the gateway and the configured address are real steps. */
function deriveDirectProgress(status: RelaySnapshot["status"], publicUrl: string): RelayProgress {
  const address = publicUrl || "Not set";
  if (status.state === "stopped") {
    return {
      visible: false,
      percent: 0,
      summary: "Remote access is off.",
      steps: [
        { id: "gateway", label: "Mini on this computer", detail: "Waiting to start", state: "pending" },
        { id: "url", label: "Address", detail: address, state: "pending" },
      ],
    };
  }
  const isRun = status.state === "running";
  const isErr = status.state === "error";
  return {
    visible: true,
    percent: isRun ? 100 : isErr ? 0 : 50,
    summary: isRun ? `Remote access is on at ${address}.` : isErr ? status.error || "Remote access could not start." : "Starting…",
    steps: [
      { id: "gateway", label: "Mini on this computer", detail: isRun ? "Ready" : isErr ? "Failed" : "Starting…", state: isRun ? "done" : isErr ? "error" : "active" },
      { id: "url", label: "Address", detail: address, state: isRun ? "done" : "pending" },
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
      summary: "Remote access is off.",
      steps: [
        { id: "binary", label: "Connection program", detail: capabilities.cloudflaredAvailable ? "Ready" : "Not installed", state: capabilities.cloudflaredAvailable ? "done" : "pending" },
        { id: "edge", label: "Cloudflare", detail: "Not connected", state: "pending" },
        { id: "url", label: "Address", detail: config.mode === "named" ? (config.publicHostname || "Your domain") : "Temporary address", state: "pending" },
        { id: "ready", label: "Ready to connect", detail: "Waiting to start", state: "pending" },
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
    ? "Remote access is on."
    : isErr
      ? status.error || "Remote access could not start."
      : !binaryReady
        ? "Getting the connection program ready…"
        : !edgeConnected
          ? "Connecting to Cloudflare…"
          : !routeReady
            ? "Waiting for an address…"
            : "Almost ready…";

  return {
    visible: true,
    percent,
    summary,
    steps: [
      { id: "binary", label: "Connection program", detail: binaryReady ? "Ready" : "Checking…", state: step1 },
      { id: "edge", label: "Cloudflare", detail: edgeConnected ? "Connected" : "Connecting…", state: step2 },
      { id: "url", label: "Address", detail: routeReady ? "Ready" : "Not yet", state: step3 },
      { id: "ready", label: "Ready to connect", detail: isRun ? "Ready" : isErr ? "Failed" : "Waiting", state: step4 },
    ],
  };
}
