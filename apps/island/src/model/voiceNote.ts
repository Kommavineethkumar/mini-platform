// Checking and a missing reply are separate from the broker’s reported connection status.
import type { LinkStatus } from "@mini/sdk/link";

export type VoiceReadiness = "checking" | "unconfirmed" | LinkStatus;

const WHY: Record<string, string> = {
  no_provider: "No installed app offers Voice here, so the island shows activities only.", disabled: "Voice is turned off, so the island shows activities only.",
  incompatible: "This version of Voice is not compatible with the Island.", timeout: "Voice is not answering.", crashed: "The Island lost its connection to Voice.", stopped: "Voice isn’t connected to the Island.",
  refused: "Voice did not accept the Island.", missing_features: "Voice lacks something the Island needs. Update Voice.", no_handler: "Voice is still starting.",
};
const QUIET = new Set(["no_provider", "disabled", "no_handler"]);

export interface VoiceNote { tone: "ok" | "quiet" | "warn"; icon: "check" | "info" | "warn"; text: string }

export function noteFor(status: VoiceReadiness): VoiceNote {
  if (status === "checking") return { tone: "quiet", icon: "info", text: "Checking whether Voice is available…" };
  if (status === "unconfirmed") return { tone: "quiet", icon: "info", text: "Mini couldn’t check Voice availability." };
  if (status.state === "up") return { tone: "ok", icon: "check", text: "Voice is connected. A voice session takes over the bar." };
  const reason = status.reason ?? "";
  const text = WHY[reason] ?? "Voice is not available.";
  return QUIET.has(reason) ? { tone: "quiet", icon: "info", text } : { tone: "warn", icon: "warn", text };
}
