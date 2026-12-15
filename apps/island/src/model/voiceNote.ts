// What the Island's main view says about Voice. Connected is good news; not installed, turned off or still starting are normal
// states and read calmly; only a real fault (too old, not answering, stopped, refused, missing features, unknown) is a warning.
import type { LinkStatus } from "@mini/sdk/link";

const WHY: Record<string, string> = {
  no_provider: "Voice is not installed, so the island shows activities only.", disabled: "Voice is turned off, so the island shows activities only.",
  incompatible: "The installed Voice is too old for this Island. Update Voice.", timeout: "Voice is not answering.", crashed: "Voice stopped. Trying again.", stopped: "Voice stopped. Trying again.",
  refused: "Voice did not accept the Island.", missing_features: "Voice lacks something the Island needs. Update Voice.", no_handler: "Voice is still starting.",
};
const QUIET = new Set(["no_provider", "disabled", "no_handler"]);

export interface VoiceNote { tone: "ok" | "quiet" | "warn"; icon: "check" | "info" | "warn"; text: string }

export function noteFor(status: LinkStatus): VoiceNote {
  if (status.state === "up") return { tone: "ok", icon: "check", text: "Voice is connected. A voice session takes over the bar." };
  const reason = status.reason ?? "no_provider";
  const text = WHY[reason] ?? "Voice is not available.";
  return QUIET.has(reason) ? { tone: "quiet", icon: "info", text } : { tone: "warn", icon: "warn", text };
}
