// `builder.vibe.check.v1`: the vibe check without a window (docs/design/builder-styles.md). Mini asks for it when an app is shared,
// when an admin runs it, and when a workspace's bot does (crates/mini-host/src/vibe.rs). It reads what it is given and nothing
// else: it keeps nothing, and lets nothing through.
import { type Ask, type VibeResult, vibeCheck } from "./check";
import { readStyle, STANDARD } from "./styles";
import { invalid } from "../draftCreate";

export interface VibeCheckInput { name: string; html: string; /** The style, as the place keeps it. Mini's own by id alone. */ style?: unknown }
export const HTML_MAX = 2_000_000;

export function checkFromRequest(input: VibeCheckInput | undefined, ask: Ask | null): Promise<VibeResult> {
  if (typeof input?.html !== "string" || !input.html.trim()) throw invalid("html is required.");
  if (input.html.length > HTML_MAX) throw invalid("That app is too large to check.");
  return vibeCheck({ name: typeof input.name === "string" ? input.name : "", html: input.html }, readStyle(input.style) ?? STANDARD, ask);
}
