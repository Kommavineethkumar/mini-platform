// Reasoning effort as the composer shows it (Low → Max), mapped onto the `thinking` level a run sends.
// The host knows three levels, so High and Max both ask for long reasoning; Max is kept so the choice survives.
import type { EffortLevel } from "@mini/kit";
import type { Thinking } from "../core/types";

/** Where the last chosen effort is kept (`storage.kv`), so a new chat starts from it. */
export const EFFORT_KEY = "ui:effort";
export const EFFORT_LEVELS: readonly EffortLevel[] = ["low", "medium", "high", "max"];

export const isEffort = (v: unknown): v is EffortLevel => typeof v === "string" && (EFFORT_LEVELS as readonly string[]).includes(v);

export function thinkingFor(e: EffortLevel): Thinking {
  return e === "low" ? "off" : e === "medium" ? "on" : "hard";
}

/** The effort a thinking level stands for. `prev` keeps Max when the level is still the hardest one. */
export function effortFor(t: Thinking, prev?: EffortLevel): EffortLevel {
  if (t === "off") return "low";
  if (t === "on") return "medium";
  return prev === "max" ? "max" : "high";
}

export const EFFORT_INFO: Record<EffortLevel, { label: string; sub: string }> = {
  low: { label: "Low", sub: "Answers directly. Fastest and cheapest." },
  medium: { label: "Medium", sub: "Reasons before answering when it helps." },
  high: { label: "High", sub: "Reasons at length. Slower, uses more tokens." },
  max: { label: "Max", sub: "The longest reasoning the model allows." },
};
